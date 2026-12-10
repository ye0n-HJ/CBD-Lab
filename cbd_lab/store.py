"""Durable, immutable lab definitions and private run snapshots."""
from contextlib import contextmanager
import hmac
import json
from pathlib import Path
import secrets
import sqlite3
import threading

from .domain import OrdersService, default_lab, identifier, normalize_lab_metadata, validate_lab


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def snapshot_labels(record):
    lab = record["definition"]
    labels = {"labTitle": lab["title"], "labDescription": lab["description"],
              "service": lab.get("service", OrdersService.id), "createdAt": record["createdAt"]}
    # Guardrail conversation comparisons pair two runs; the session list groups them.
    for key in ("comparisonId", "comparisonSide"):
        if key in record:
            labels[key] = record[key]
    return labels


class LabConflict(ValueError):
    status = 409


def checked_version(version):
    if type(version) is not int or not 1 <= version <= 1_000_000_000:
        raise ValueError("Invalid Lab version / Lab 버전을 확인하세요.")
    return version


def deletion_token(secret, version):
    scope = "all" if version is None else f"version:{version}"
    return hmac.digest(secret.encode("ascii"), scope.encode("ascii"), "sha256").hex()


class Store:
    def __init__(self, directory):
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True)
        self.path = self.directory / "cbd.sqlite3"
        self.locks = [threading.RLock() for _ in range(64)]
        with self.db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS labs(
                    id TEXT, version INTEGER, author TEXT NOT NULL, definition TEXT NOT NULL,
                    PRIMARY KEY (id, version));
                CREATE TABLE IF NOT EXISTS runs(
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL, summary TEXT NOT NULL,
                    record TEXT NOT NULL, updated TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS owner_runs ON runs(owner, updated);
                CREATE TABLE IF NOT EXISTS lab_delete_previews(id TEXT PRIMARY KEY, token TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS lab_version_counters(id TEXT PRIMARY KEY, highest INTEGER NOT NULL);
                CREATE TRIGGER IF NOT EXISTS record_lab_version AFTER INSERT ON labs BEGIN
                    INSERT INTO lab_version_counters VALUES (NEW.id, NEW.version)
                    ON CONFLICT(id) DO UPDATE SET highest=MAX(highest, excluded.highest);
                END;
                CREATE TRIGGER IF NOT EXISTS remove_lab_counter AFTER DELETE ON labs
                WHEN NOT EXISTS (SELECT 1 FROM labs WHERE id=OLD.id) BEGIN
                    DELETE FROM lab_version_counters WHERE id=OLD.id;
                END;
                CREATE TRIGGER IF NOT EXISTS invalidate_preview_insert AFTER INSERT ON labs BEGIN
                    DELETE FROM lab_delete_previews WHERE id=NEW.id;
                END;
                CREATE TRIGGER IF NOT EXISTS invalidate_preview_update AFTER UPDATE ON labs BEGIN
                    DELETE FROM lab_delete_previews WHERE id IN (OLD.id, NEW.id);
                END;
                CREATE TRIGGER IF NOT EXISTS invalidate_preview_delete AFTER DELETE ON labs BEGIN
                    DELETE FROM lab_delete_previews WHERE id=OLD.id;
                END;
            """)
            db.execute("BEGIN IMMEDIATE")
            if db.execute("PRAGMA user_version").fetchone()[0] < 1:
                # Seed a new installation or upgrade the previous schema once.
                lab = validate_lab(default_lab())
                db.execute("INSERT OR IGNORE INTO labs VALUES (?,?,?,?)",
                           (lab["id"], lab["version"], "", encode(lab)))
                for run_id, in db.execute("SELECT id FROM runs").fetchall():
                    summary, record = db.execute("SELECT summary, record FROM runs WHERE id=?", (run_id,)).fetchone()
                    enriched = {**json.loads(summary), **snapshot_labels(json.loads(record))}
                    db.execute("UPDATE runs SET summary=? WHERE id=?", (encode(enriched), run_id))
                db.execute("PRAGMA user_version=1")
            if db.execute("PRAGMA user_version").fetchone()[0] < 2:
                db.execute("""INSERT INTO lab_version_counters
                              SELECT id, MAX(version) FROM labs GROUP BY id
                              ON CONFLICT(id) DO UPDATE SET highest=MAX(highest, excluded.highest)""")
                # Pre-upgrade confirmation tokens were shared directly with clients.
                db.execute("DELETE FROM lab_delete_previews")
                db.execute("PRAGMA user_version=2")
            if db.execute("PRAGMA user_version").fetchone()[0] < 3:
                # Expose comparison pairing in summaries saved before grouped sessions.
                for run_id, summary, record in db.execute("SELECT id, summary, record FROM runs").fetchall():
                    enriched = {**json.loads(summary), **snapshot_labels(json.loads(record))}
                    db.execute("UPDATE runs SET summary=? WHERE id=?", (encode(enriched), run_id))
                db.execute("PRAGMA user_version=3")

    @contextmanager
    def db(self):
        connection = sqlite3.connect(self.path, timeout=10)
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def catalog(self):
        with self.db() as db:
            return [normalize_lab_metadata(json.loads(row[0])) for row in db.execute(
                "SELECT definition FROM labs ORDER BY id, version DESC")]

    def lab(self, lab_id, version):
        if not isinstance(lab_id, str) or type(version) is not int:
            raise ValueError("Invalid lab reference / Lab ID와 버전을 확인하세요.")
        with self.db() as db:
            row = db.execute("SELECT definition FROM labs WHERE id=? AND version=?",
                             (lab_id, version)).fetchone()
        if not row:
            raise ValueError("Lab version not found / Lab 버전을 찾을 수 없습니다.")
        return normalize_lab_metadata(json.loads(row[0]))

    def snapshot_installed(self, definition):
        with self.db() as db:
            row = db.execute("SELECT definition FROM labs WHERE id=? AND version=?",
                             (definition["id"], definition["version"])).fetchone()
        return row is not None and normalize_lab_metadata(json.loads(row[0])) == normalize_lab_metadata(definition)

    def preview_lab_deletion(self, lab_id):
        return self._preview_deletion(lab_id, None)

    def preview_version_deletion(self, lab_id, version):
        return self._preview_deletion(lab_id, checked_version(version))

    def _preview_deletion(self, lab_id, version):
        identifier(lab_id)
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            versions = [{"version": number, "title": json.loads(raw)["title"]} for number, raw in db.execute(
                "SELECT version, definition FROM labs WHERE id=? ORDER BY version DESC", (lab_id,))]
            if not versions:
                raise LabConflict("This Lab is no longer installed. / 이미 삭제된 Lab입니다.")
            if version is None:
                scope = {"versions": versions}
            else:
                selected = next((v for v in versions if v["version"] == version), None)
                if selected is None:
                    raise LabConflict("This version is no longer installed. / 이미 삭제된 버전입니다.")
                scope = {**selected, "remainingVersions": [v["version"] for v in versions if v["version"] != version]}
            db.execute("INSERT OR IGNORE INTO lab_delete_previews VALUES (?,?)",
                       (lab_id, secrets.token_urlsafe(32)))
            secret = db.execute("SELECT token FROM lab_delete_previews WHERE id=?", (lab_id,)).fetchone()[0]
        return {"labId": lab_id, **scope, "token": deletion_token(secret, version)}

    def delete_lab(self, lab_id, token):
        return self._delete(lab_id, None, token)

    def delete_version(self, lab_id, version, token):
        return self._delete(lab_id, checked_version(version), token)

    def _delete(self, lab_id, version, token):
        identifier(lab_id)
        if not isinstance(token, str) or not token or not token.isascii():
            raise ValueError("Review the Lab versions before deleting. / 삭제할 Lab 버전을 먼저 확인하세요.")
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT token FROM lab_delete_previews WHERE id=?", (lab_id,)).fetchone()
            if not row or not hmac.compare_digest(deletion_token(row[0], version), token):
                raise LabConflict("The versions have changed. Review them again. / 버전 목록이 변경되었습니다. 다시 확인하세요.")
            if version is None:
                db.execute("DELETE FROM labs WHERE id=?", (lab_id,))
                return {"deleted": lab_id}
            db.execute("DELETE FROM labs WHERE id=? AND version=?", (lab_id, version))
            return {"deleted": lab_id, "version": version}

    def save_lab(self, data, importing=False):
        lab = validate_lab(data.get("definition"))
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            if importing:
                row = db.execute("SELECT definition FROM labs WHERE id=? AND version=?",
                                 (lab["id"], lab["version"])).fetchone()
                if row:
                    if normalize_lab_metadata(json.loads(row[0])) == lab:
                        return lab
                    raise LabConflict("That Lab ID and version already contain another definition. "
                                      "/ 같은 Lab ID와 버전에 다른 구성이 저장되어 있습니다.")
            else:
                latest = db.execute("SELECT MAX(version) FROM labs WHERE id=?", (lab["id"],)).fetchone()[0]
                if "baseVersion" in data:
                    base = data["baseVersion"]
                    if type(base) is not int or base != latest:
                        raise LabConflict("Open the latest Lab version to save a revision. "
                                          "/ 최신 Lab 버전을 선택한 뒤 저장하세요.")
                    highest = db.execute("SELECT highest FROM lab_version_counters WHERE id=?",
                                         (lab["id"],)).fetchone()[0]
                    lab["version"] = highest + 1
                    if lab["version"] > 1_000_000_000:
                        raise LabConflict("Version limit reached. Use a new Lab ID. / 버전 한도에 도달했습니다. 새 Lab ID에 저장하세요.")
                elif latest is not None:
                    raise LabConflict("That Lab ID already exists. Choose an unused ID. "
                                      "/ 이미 사용 중인 Lab ID입니다. 새 ID를 입력하세요.")
                else:
                    lab["version"] = 1
            # Older databases require a value in the unused author column.
            db.execute("INSERT INTO labs VALUES (?,?,?,?)",
                       (lab["id"], lab["version"], "", encode(lab)))
        return lab

    def run(self, owner, run_id):
        if not isinstance(run_id, str):
            raise ValueError("Invalid run / 실행을 선택하세요.")
        with self.db() as db:
            row = db.execute("SELECT record FROM runs WHERE id=? AND owner=?",
                             (run_id, owner)).fetchone()
        if not row:
            raise ValueError("Run not found / 실행을 찾을 수 없습니다.")
        return json.loads(row[0])

    def delete_run(self, owner, run_id):
        with self.db() as db:
            deleted = db.execute("DELETE FROM runs WHERE id=? AND owner=?", (run_id, owner))
            if not deleted.rowcount:
                raise ValueError("Run not found / 실행을 찾을 수 없습니다.")
        return {"deleted": run_id}

    def write(self, owner, record, *, create=False):
        keys = ("id", "labId", "version", "lang", "account", "provider", "model", "updatedAt")
        summary = {**{k: record[k] for k in keys}, **snapshot_labels(record)}
        with self.db() as db:
            values = (encode(summary), encode(record), record["updatedAt"])
            if create:
                db.execute("INSERT INTO runs(id,owner,summary,record,updated) VALUES (?,?,?,?,?)",
                           (record["id"], owner, *values))
            else:
                updated = db.execute("UPDATE runs SET summary=?, record=?, updated=? WHERE id=? AND owner=?",
                                     (*values, record["id"], owner))
                if not updated.rowcount:
                    raise ValueError("Run not found / 실행을 찾을 수 없습니다.")

    def runs(self, owner):
        with self.db() as db:
            return [json.loads(row[0]) for row in db.execute(
                "SELECT summary FROM runs WHERE owner=? ORDER BY updated DESC", (owner,))]
