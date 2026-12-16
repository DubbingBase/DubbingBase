"""Regression tests for the template-only Supabase deployment."""

import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location(
    "sync_auth_emails", Path(__file__).with_name("sync-auth-emails.py")
)
auth = importlib.util.module_from_spec(spec)
spec.loader.exec_module(auth)


class DeploymentTest(unittest.TestCase):
    def setUp(self):
        self.payload = auth.read_payload()
        self.remote = dict(self.payload, site_url="https://dubbingbase.com", smtp_host="example.test")
        self.calls = []

    def request(self, method, data=None):
        self.calls.append((method, data))
        if method == "PATCH":
            self.remote.update(data)
        return self.remote.copy()

    def test_only_uploads_changed_subjects_and_bodies_then_checks_again(self):
        self.remote["mailer_subjects_confirmation"] = "Old subject"
        key = auth.body_key("magic_link")
        self.remote[key] = '<a href="https://dubbingbase.com/auth/confirm?token_hash={{.TokenHash}}&type=email">Old copy</a>'
        auth.sync(self.request, self.payload, apply=True)
        self.assertEqual(self.calls, [
            ("GET", None),
            ("PATCH", {"mailer_subjects_confirmation": self.payload["mailer_subjects_confirmation"], key: self.payload[key]}),
            ("GET", None),
        ])
        self.assertEqual(self.remote["smtp_host"], "example.test")

    def test_defaults_are_safe_only_for_current_matching_flows(self):
        for name in ("recovery", "invite", "email_change", "reauthentication"):
            self.remote[auth.body_key(name)] = None
        auth.sync(self.request, self.payload, apply=False)
        self.assertEqual(self.calls, [("GET", None)])

    def test_does_not_replace_an_existing_different_action(self):
        self.remote[auth.body_key("magic_link")] = "<p>{{ .Token }}</p>"
        with self.assertRaisesRegex(ValueError, "magic_link action differs"):
            auth.sync(self.request, self.payload, apply=True)
        self.assertEqual(self.calls, [("GET", None)])

    def test_unchanged_run_makes_no_write(self):
        auth.sync(self.request, self.payload, apply=True)
        self.assertEqual(self.calls, [("GET", None)])

    def test_missing_live_template_fails_closed(self):
        del self.remote[auth.body_key("invite")]
        with self.assertRaisesRegex(ValueError, "did not return the existing invite"):
            auth.sync(self.request, self.payload, apply=True)
        self.assertEqual(self.calls, [("GET", None)])

    def test_phone_change_uses_management_api_field_names(self):
        subject_key = "mailer_subjects_phone_changed_notification"
        content_key = "mailer_templates_phone_changed_notification_content"
        self.assertIn(subject_key, self.payload)
        self.assertIn(content_key, self.payload)
        self.assertEqual(len(self.payload), 26)
        self.assertFalse(any("phone_number_changed_notification" in key for key in self.payload))
        self.remote[subject_key] = "Old subject"
        self.remote[content_key] = "Old body"
        auth.sync(self.request, self.payload, apply=True)
        self.assertEqual(self.calls[1], ("PATCH", {
            subject_key: self.payload[subject_key], content_key: self.payload[content_key],
        }))

    def test_api_readback_is_required(self):
        self.remote["mailer_subjects_confirmation"] = "Old subject"
        with self.assertRaisesRegex(ValueError, "read-back differs for: mailer_subjects_confirmation"):
            auth.sync(lambda method, data=None: self.remote.copy(), self.payload, apply=True)


if __name__ == "__main__":
    unittest.main()
