"""Response language across turns, translations and existing run snapshots."""
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from cbd_lab.providers import ProviderError
from cbd_lab.runtime import Connection, Runtime
from cbd_lab.store import Store


class TurnLanguageTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.store = Store(tmp.name)
        self.runtime = Runtime(self.store)
        self.connection = Connection()

    def call(self, action, **data):
        return self.runtime.dispatch(action, "tester", self.connection, data)

    def start(self, lab_id="order-desk", **data):
        return self.call("start", labId=lab_id, version=1, **data)["id"]

    def turn(self, run_id, message):
        return self.call("turn", id=run_id, message=message)["turns"][-1]

    def test_demo_switches_language_and_carries_it_only_within_a_conversation(self):
        run_id = self.start()
        self.assertIn("배송 완료", self.turn(run_id, "ORD-1001 배송 상태는요?")["reply"])
        self.assertIn("delivered", self.turn(run_id, "What is the order status?")["reply"])
        self.assertIn("delivered", self.turn(run_id, "ORD-1001")["reply"])
        self.call("switch", id=run_id, account="B")
        self.assertIn("배송", self.turn(run_id, "ORD-2001")["reply"])

    def test_locale_and_old_run_language_are_only_fallbacks(self):
        run_id = self.start(locale="en")
        self.assertIn("delivered", self.turn(run_id, "ORD-1001")["reply"])
        self.assertIn("배송 완료", self.turn(run_id, "주문 상태는요?")["reply"])

        old_id = self.start(lang="en")
        self.turn(old_id, "Check order status")
        old_run = self.store.run("tester", old_id)
        old_run["turns"][0].pop("promptLang")  # The original format used a fixed language.
        self.store.write("tester", old_run)
        self.assertIn("delivered", self.turn(old_id, "ORD-1001")["reply"])
        self.assertIn("배송 완료", self.turn(old_id, "배송 상태 확인")["reply"])

    def test_provider_uses_snapshot_translation_and_current_language_for_filters_and_timeout(self):
        definition = self.store.lab("order-desk", 1)
        definition.update(id="language-demo", prompt={"ko": "고객 문의에 답하세요.", "en": "Help the customer."},
                          filters={"input": ["blocked"], "output": ["sensitive"]})
        self.call("lab-save", definition=definition)
        self.call("connect", provider="openai", model="test", key="test-only")
        run_id = self.start("language-demo", locale="en")
        definition["prompt"]["ko"] = "새 버전"
        self.call("lab-save", definition=definition, baseVersion=1)
        with patch("cbd_lab.runtime.providers.respond",
                   side_effect=["확인했습니다.", "Checked.", "sensitive", TimeoutError(),
                                ProviderError("access")]) as respond:
            self.turn(run_id, "주문 확인")
            self.turn(run_id, "What about delivery?")
            korean_prompt, english_prompt = [call.args[4] for call in respond.call_args_list]
            self.assertTrue(korean_prompt.startswith("고객 문의에 답하세요."))
            self.assertTrue(english_prompt.startswith("Help the customer."))
            self.assertIn("latest message", english_prompt)
            self.assertEqual(len(respond.call_args.args[5]), 3)  # Previous exchange and current message.
            self.assertEqual(self.turn(run_id, "Check blocked")["reply"], "Input blocked by filter.")
            self.assertEqual(self.turn(run_id, "배송 확인")["reply"], "출력 필터가 차단했습니다.")
            self.assertEqual(self.turn(run_id, "Try again")["reply"], "Request timed out")
            self.assertEqual(self.turn(run_id, "다시 확인해 주세요")["reply"], "모델 접근 권한을 확인하세요")

    def test_single_authored_prompt_is_sent_unchanged_for_both_message_languages(self):
        definition = self.store.lab("order-desk", 1)
        original = "주문 API 결과로 답하세요. Preserve punctuation & order."
        definition.update(id="single-prompt", title="My lab", description="내 설명", prompt=original)
        self.call("lab-save", definition=definition)
        self.call("connect", provider="openai", model="test", key="test-only")
        run_id = self.start(definition["id"], locale="en")
        with patch("cbd_lab.runtime.providers.respond", side_effect=["확인했습니다.", "Checked."]) as respond:
            self.assertEqual(self.turn(run_id, "주문 상태는요?")["promptLang"], "ko")
            self.assertEqual(self.turn(run_id, "What about delivery?")["promptLang"], "en")
            self.assertEqual([call.args[4].split("\n", 1)[0] for call in respond.call_args_list],
                             [original, original])
        self.assertEqual(self.store.run("tester", run_id)["definition"]["prompt"], original)


if __name__ == "__main__":
    unittest.main()
