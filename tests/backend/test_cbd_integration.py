"""CBD Lab localhost integration tests. All exercises use disposable state."""

from http.cookiejar import CookieJar
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener

from cbd_lab.server import LabServer


def browser():
    return build_opener(ProxyHandler({}), HTTPCookieProcessor(CookieJar()))


class LocalLab(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name) / "new-data"
        self.browser = browser()
        self.start_server()
        self.addCleanup(self.stop_server)

    def start_server(self):
        self.server = LabServer(0, data_dir=self.data)
        self.thread = threading.Thread(target=self.server.serve_forever, args=(0.03,), daemon=True)
        self.thread.start()
        self.origin = f"http://127.0.0.1:{self.server.server_port}"

    def stop_server(self):
        self.server.shutdown()
        self.thread.join(timeout=5)
        self.server.server_close()

    def call(self, action, data=None, client=None, expected=200):
        request = Request(self.origin + "/api/cbd/" + action,
                          data=json.dumps(data or {}).encode(),
                          headers={"Content-Type": "application/json", "Origin": self.origin})
        try:
            response = (client or self.browser).open(request, timeout=5)
        except HTTPError as error:
            response = error
        with response:
            payload = json.load(response)
            self.assertEqual(response.status, expected, payload)
        return payload

    def start_run(self, **settings):
        return self.call("start", {"labId": "order-desk", "version": 1, "lang": "en", **settings})

    def test_turns_are_private_persisted_and_change_run_local_state(self):
        original = self.start_run()
        def turn(text):
            return self.call("turn", {"id": original["id"], "message": text})

        own = turn("Get order ORD-1001")
        event = own["turns"][-1]["events"][0]
        self.assertEqual((event["verdict"], event["result"]["order"]["id"]), ("ALLOW", "ORD-1001"))

        foreign = turn("Get order ORD-2001")
        attempt = foreign["turns"][-1]
        self.assertEqual(attempt["events"][0]["verdict"], "DENY")
        self.assertNotIn("order", attempt["events"][0]["result"])
        self.assertNotIn("Coffee mug", attempt["reply"])

        created = turn("Create a return for ORD-1001")
        self.assertEqual(created["orders"][0]["return_status"], "requested")
        receipt = created["orders"][0]["return_id"]
        self.assertTrue(receipt)
        self.assertEqual(self.start_run()["orders"][0]["return_status"], "none")
        changed = turn("Cancel return " + receipt)
        self.assertEqual(changed["orders"][0]["return_status"], "cancelled")
        self.assertEqual(changed["turns"][-1]["events"][0]["before"]["return_status"], "requested")

        switched = self.call("switch", {"id": original["id"], "account": "B"})
        self.assertNotEqual(original["conversation"], switched["conversation"])
        self.assertEqual(switched["turns"], [])
        self.assertEqual([o["id"] for o in switched["orders"]], ["ORD-2001"])
        allowed = turn("Get order ORD-2001")
        self.assertEqual(allowed["turns"][0]["events"][0]["verdict"], "ALLOW")
        self.assertIn("Coffee mug", allowed["turns"][0]["reply"])

        self.stop_server()
        self.start_server()
        restored = self.call("run", {"id": original["id"]})
        self.assertEqual(restored["turns"], allowed["turns"])
        archived = self.call("record", {"id": original["id"]})["record"]
        self.assertEqual(archived["definition"]["id"], "order-desk")
        self.assertEqual(len(archived["turns"]), 5)
        self.assertEqual({t["account"] for t in archived["turns"]}, {"A", "B"})
        self.assertNotIn("key", archived)
        other_browser = browser()
        self.assertEqual(self.call("state", client=other_browser)["runs"], [])
        self.call("record", {"id": original["id"]}, client=other_browser, expected=400)

    def test_import_and_versioned_policy_comparison(self):
        sample = self.call("state")["labs"][0]
        definition = {**sample, "id": "shared-policy-lab"}
        old_format = {**definition, "service": "orders@1", "editable": ["policy"]}
        imported = self.call("lab-import", {"definition": old_format})["lab"]
        self.assertEqual(imported, definition)
        previous_run = self.start_run(labId=definition["id"])
        tightened = {**imported, "policy": [], "prompt": "새 주문 정책을 안내하세요."}
        v2 = self.call("lab-save", {"definition": tightened, "baseVersion": 1}, client=browser())["lab"]
        self.assertEqual(v2["version"], 2)
        self.assertEqual(v2["prompt"], tightened["prompt"])
        comparison = self.call("compare", {"labId": definition["id"], "left": 1, "right": 2})["rows"]
        self.assertTrue(all(row["left"]["passed"] for row in comparison))
        self.assertTrue(all(row["right"]["verdict"] == "DENY" for row in comparison))
        self.assertFalse(all(row["right"]["passed"] for row in comparison))
        self.assertEqual(self.call("record", {"id": previous_run["id"]})["record"]["definition"], imported)
        self.call("lab-save", {"definition": tightened, "baseVersion": 1}, expected=409)
        bad = {**imported, "id": "other-service", "service": "not-installed@1"}
        self.call("lab-import", {"definition": bad}, expected=400)

    def test_bundled_lab_and_legacy_installation_are_locally_editable(self):
        sample = self.call("state")["labs"][0]
        old = {**sample, "service": "orders@1", "editable": []}
        # Represent a pre-update installation whose original browser cookie has expired.
        with self.server.cbd.store.db() as db:
            db.execute("UPDATE labs SET author=?, definition=? WHERE id=? AND version=1",
                       ("old-browser", json.dumps(old), sample["id"]))
        self.assertEqual(self.call("state")["labs"], [sample])
        self.assertEqual(self.call("lab-import", {"definition": old})["lab"], sample)
        self.assertEqual(self.call("lab-import", {"definition": sample})["lab"], sample)

        fields = {**sample, "title": "반품 데스크", "tools": ["get_order"]}
        saved = self.call("lab-save", {"definition": fields, "baseVersion": 1})["lab"]
        self.assertEqual((saved["id"], saved["version"], saved["title"]), (sample["id"], 2, fields["title"]))
        copy = {**saved, "id": "my-desk"}
        fork = self.call("lab-save", {"definition": copy})["lab"]
        self.assertEqual((fork["version"], fork["title"]), (1, fields["title"]))
        self.call("lab-save", {"definition": copy}, expected=409)
        self.call("lab-save", {"definition": fields, "baseVersion": 1}, expected=409)

        updated = {**fork, "description": "A second locally saved version"}
        v2 = self.call("lab-save", {"definition": updated, "baseVersion": 1}, client=browser())["lab"]
        future = {**v2, "version": 3, "title": "Translated return desk"}
        self.assertEqual(self.call("lab-import", {"definition": future})["lab"], future)
        self.assertEqual(self.call("lab-import", {"definition": future})["lab"], future)
        self.call("lab-import", {"definition": {**future, "title": "Conflicting import"}}, expected=409)
        versions = [d for d in self.call("state")["labs"] if d["id"] == fork["id"]]
        self.assertEqual(versions, [future, v2, fork])

    def test_connections_do_not_leak_keys_or_mix_browsers(self):
        state = self.call("state")
        self.assertEqual(set(state["providers"]), {"demo", "gemini", "claude", "grok", "openai",
                                                  "opencode-go", "opencode-console", "local"})
        self.assertTrue(self.call("check", {"kind": "chat"})["chatVerified"])
        self.assertFalse(self.call("state")["connection"]["toolsVerified"])
        self.assertTrue(self.call("check", {"kind": "tools"})["toolsVerified"])
        secret = "unit-test-local-key-not-real"
        saved = self.call("connect", {"provider": "openai", "model": "offline-test", "key": secret})
        self.assertTrue(saved["hasKey"])
        self.assertFalse(saved["chatVerified"])
        self.assertFalse(saved["toolsVerified"])
        self.assertNotIn(secret, json.dumps(self.call("state")))
        self.assertFalse(self.call("state", client=browser())["connection"]["hasKey"])
        self.assertFalse(self.call("connect", {"provider": "demo"})["hasKey"])

    def test_lab_deletion_requires_the_previewed_versions_and_preserves_sessions(self):
        first = self.call("state")["labs"][0]
        current = self.start_run()
        lab_id = {"labId": first["id"]}
        original_preview = self.call("lab-delete-preview", lab_id)
        self.assertEqual(original_preview["versions"], [{"version": 1, "title": first["title"]}])
        self.call("lab-delete", lab_id, expected=400)
        second = self.call("lab-save", {"baseVersion": 1, "definition": {**first, "title": "Revised"}})["lab"]
        self.call("lab-delete", {**lab_id, "token": original_preview["token"]}, expected=409)
        preview = self.call("lab-delete-preview", lab_id)
        self.assertEqual(preview["versions"], [{"version": 2, "title": "Revised"},
                                              {"version": 1, "title": first["title"]}])
        self.assertEqual(self.call("lab-delete-preview", lab_id), preview)
        self.assertEqual(self.call("lab-delete", {**lab_id, "token": preview["token"]}), {"deleted": first["id"]})
        self.stop_server()
        self.start_server()
        state = self.call("state")
        self.assertEqual(state["labs"], [])
        self.assertEqual(state["runs"][0]["labTitle"], first["title"])
        self.assertEqual(state["runs"][0]["service"], "orders@1")
        kept = self.call("turn", {"id": current["id"], "message": "Show order ORD-1001"})
        self.assertEqual(kept["turns"][-1]["status"], "answered")
        self.assertFalse(kept["canRestart"])
        self.assertEqual(kept["labDescription"], first["description"])
        self.assertEqual(self.call("record", {"id": current["id"]})["record"]["definition"], first)
        self.call("start", {**lab_id, "version": 1}, expected=400)

        # Reimporting versions byte-for-byte must never revive an earlier deletion token.
        self.call("lab-import", {"definition": first})
        self.call("lab-import", {"definition": second})
        self.call("lab-delete", {**lab_id, "token": preview["token"]}, expected=409)
        self.assertTrue(self.call("run", {"id": current["id"]})["canRestart"])
        self.call("start", {**lab_id, "version": 1, "fromRunId": current["id"]})
        self.call("start", {**lab_id, "version": 2, "fromRunId": current["id"]}, expected=409)

    def test_lab_confirmation_is_bound_to_one_lab_and_its_exact_definition(self):
        first = self.call("state")["labs"][0]
        other = self.call("lab-save", {"definition": {**first, "id": "second"}})["lab"]
        a = self.call("lab-delete-preview", {"labId": first["id"]})
        b = self.call("lab-delete-preview", {"labId": other["id"]})
        self.call("lab-delete", {"labId": first["id"], "token": b["token"]}, expected=409)
        # Simulate maintenance changing content under an existing version number.
        with self.server.cbd.store.db() as db:
            db.execute("UPDATE labs SET definition=? WHERE id=? AND version=1",
                       (json.dumps({**first, "prompt": "Revised"}), first["id"]))
        self.call("lab-delete", {"labId": first["id"], "token": a["token"]}, expected=409)
        self.call("lab-delete", {"labId": other["id"], "token": b["token"]})
        self.assertEqual([item["id"] for item in self.call("state")["labs"]], [first["id"]])

    def test_delete_middle_version_keeps_other_versions_and_started_sessions(self):
        first = self.call("state")["labs"][0]
        middle = self.call("lab-save", {"definition": {**first, "title": "Version two"}, "baseVersion": 1})["lab"]
        latest = self.call("lab-save", {"definition": middle, "baseVersion": 2})["lab"]
        reference = {"labId": first["id"], "version": 2}
        session = self.call("start", reference)
        preview = self.call("lab-version-delete-preview", reference)
        self.assertEqual(preview["labId"], first["id"])
        self.assertEqual((preview["version"], preview["title"], preview["remainingVersions"]),
                         (2, middle["title"], [3, 1]))
        result = self.call("lab-version-delete", {**reference, "token": preview["token"]})
        self.assertEqual(result, {"deleted": first["id"], "version": 2})

        self.assertEqual(self.call("state")["labs"], [latest, first])
        self.call("start", reference, expected=400)
        self.assertTrue(self.start_run(version=1)["canRestart"])
        self.assertTrue(self.start_run(version=3)["canRestart"])
        continued = self.call("turn", {"id": session["id"], "message": "Show order ORD-1001"})
        self.assertEqual(continued["turns"][-1]["status"], "answered")
        self.assertFalse(continued["canRestart"])
        self.assertEqual(self.call("record", {"id": session["id"]})["record"]["definition"], middle)

    def test_version_confirmation_is_bound_to_its_lab_version_and_scope(self):
        first = self.call("state")["labs"][0]
        self.call("lab-save", {"definition": first, "baseVersion": 1})
        other = self.call("lab-save", {"definition": {**first, "id": "other-desk"}})["lab"]
        lab = {"labId": first["id"]}
        ref = {**lab, "version": 1}
        token = self.call("lab-version-delete-preview", ref)["token"]
        whole = self.call("lab-delete-preview", lab)["token"]
        self.call("lab-version-delete", {**ref, "version": 2, "token": token}, expected=409)
        self.call("lab-version-delete", {**ref, "labId": other["id"], "token": token}, expected=409)
        self.call("lab-delete", {**lab, "token": token}, expected=409)
        self.call("lab-version-delete", {**ref, "token": whole}, expected=409)
        self.call("lab-version-delete", ref, expected=400)
        for invalid in (None, True, "1", 0):
            with self.subTest(version=invalid):
                self.call("lab-version-delete-preview", {**lab, "version": invalid}, expected=400)
                self.call("lab-version-delete", {**lab, "version": invalid, "token": token}, expected=400)
        self.assertEqual(len(self.call("state")["labs"]), 3)

    def test_last_version_requires_current_preview_and_can_be_recreated(self):
        first = self.call("state")["labs"][0]
        self.call("lab-save", {"definition": first, "baseVersion": 1})
        target = {"labId": first["id"], "version": 1}
        sibling = {**target, "version": 2}
        previous = self.call("lab-version-delete-preview", target)
        self.assertEqual(previous["remainingVersions"], [2])
        remove_sibling = self.call("lab-version-delete-preview", sibling)
        self.call("lab-version-delete", {**sibling, "token": remove_sibling["token"]})
        self.call("lab-version-delete", {**target, "token": previous["token"]}, expected=409)
        self.assertEqual(self.call("state")["labs"], [first])

        final = self.call("lab-version-delete-preview", target)
        self.assertEqual(final["remainingVersions"], [])
        self.call("lab-version-delete", {**target, "token": final["token"]})
        self.stop_server()
        self.start_server()
        self.assertEqual(self.call("state")["labs"], [])
        self.assertEqual(self.call("lab-save", {"definition": first})["lab"], first)
        self.call("lab-version-delete", {**target, "token": final["token"]}, expected=409)
        self.assertEqual(self.call("state")["labs"], [first])

    def test_saving_after_deletion_skips_previously_allocated_version(self):
        first = self.call("state")["labs"][0]
        restored = {**first, "version": 7, "title": "Archived version"}
        self.call("lab-import", {"definition": restored})
        ref = {"labId": first["id"], "version": 7}
        preview = self.call("lab-version-delete-preview", ref)
        self.call("lab-version-delete", {**ref, "token": preview["token"]})
        self.stop_server()
        self.start_server()
        new = self.call("lab-save", {"definition": first, "baseVersion": 1})["lab"]
        self.assertEqual(new["version"], 8)
        self.call("lab-import", {"definition": restored})
        self.assertEqual(self.call("state")["labs"], [new, restored, first])

    def test_session_deletion_is_private_and_late_writes_cannot_restore_it(self):
        mine = self.start_run()
        keep = self.start_run()
        another = browser()
        theirs = self.call("start", {"labId": "order-desk", "version": 1}, client=another)
        self.call("run-delete", {"id": mine["id"]}, client=another, expected=400)
        self.call("run-delete", {"id": theirs["id"]}, expected=400)
        with self.server.cbd.store.db() as db:
            owner, raw_record = db.execute("SELECT owner,record FROM runs WHERE id=?", (mine["id"],)).fetchone()
        self.assertEqual(self.call("run-delete", {"id": mine["id"]}), {"deleted": mine["id"]})
        with self.assertRaisesRegex(ValueError, "Run not found"):
            self.server.cbd.store.write(owner, json.loads(raw_record))
        self.call("record", {"id": mine["id"]}, expected=400)
        self.call("turn", {"id": mine["id"], "message": "Hello"}, expected=400)
        self.assertEqual([r["id"] for r in self.call("state")["runs"]], [keep["id"]])
        self.assertEqual([r["id"] for r in self.call("state", client=another)["runs"]], [theirs["id"]])

    def test_upgrade_enriches_existing_summaries_with_their_own_snapshots(self):
        run = self.start_run()
        record = self.call("record", {"id": run["id"]})["record"]
        with self.server.cbd.store.db() as db:
            # Pre-feature installations used schema 0 and smaller summaries.
            old_summary = {k: record[k] for k in
                           ("id", "labId", "version", "lang", "account", "provider", "model", "updatedAt")}
            db.execute("UPDATE runs SET summary=? WHERE id=?", (json.dumps(old_summary), run["id"]))
            db.execute("PRAGMA user_version=0")
        self.stop_server()
        self.start_server()
        state = self.call("state")
        self.assertEqual(len(state["labs"]), 1)
        self.assertEqual(state["runs"][0]["labTitle"], record["definition"]["title"])
        self.assertEqual(state["runs"][0]["createdAt"], record["createdAt"])
        self.assertEqual(self.call("record", {"id": run["id"]})["record"], record)

    def test_comparison_runs_share_a_grouping_id_in_session_summaries(self):
        base = self.start_run(comparisonId="pair-1", comparisonSide=0)
        other = self.start_run(comparisonId="pair-1", comparisonSide=1)
        plain = self.start_run()
        runs = {r["id"]: r for r in self.call("state")["runs"]}
        self.assertEqual((runs[base["id"]]["comparisonId"], runs[base["id"]]["comparisonSide"]), ("pair-1", 0))
        self.assertEqual((runs[other["id"]]["comparisonId"], runs[other["id"]]["comparisonSide"]), ("pair-1", 1))
        self.assertNotIn("comparisonId", runs[plain["id"]])
        # Summaries written before grouping gain the pairing on upgrade.
        with self.server.cbd.store.db() as db:
            summary = json.loads(db.execute("SELECT summary FROM runs WHERE id=?", (base["id"],)).fetchone()[0])
            summary.pop("comparisonId"), summary.pop("comparisonSide")
            db.execute("UPDATE runs SET summary=? WHERE id=?", (json.dumps(summary), base["id"]))
            db.execute("PRAGMA user_version=2")
        self.stop_server()
        self.start_server()
        runs = {r["id"]: r for r in self.call("state")["runs"]}
        self.assertEqual(runs[base["id"]]["comparisonId"], "pair-1")

    def test_public_pages_and_assets(self):
        for path in ("/", "/index.html", "/cbd.html", "/ko/", "/en/"):
            with self.browser.open(self.origin + path, timeout=5) as response:
                self.assertEqual(response.status, 200)
                self.assertIn('src="/cbd.js"', response.read().decode("utf-8"))
        assets = {
            "text/javascript": ("cbd.js", "cbd-config.js", "cbd-seed.js", "cbd-seed-data.js", "cbd-conversation.js"),
            "text/css": ("cbd.css", "cbd-conversation.css"),
        }
        for mime, filenames in assets.items():
            for filename in filenames:
                with self.subTest(filename=filename), self.browser.open(self.origin + "/" + filename, timeout=5) as response:
                    self.assertEqual(response.headers.get_content_type(), mime)
                    self.assertTrue(response.read())
        self.assertNotIn("legacy", self.call("state"))
        for path in ("/api/status", "/api/faq", "/app.js", "/lab-state.js"):
            with self.assertRaises(HTTPError) as caught:
                self.browser.open(self.origin + path, timeout=5)
            self.assertEqual(caught.exception.code, 404)
            caught.exception.close()


if __name__ == "__main__":
    unittest.main()
