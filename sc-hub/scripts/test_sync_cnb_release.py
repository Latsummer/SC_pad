"""Offline tests for verified CNB release uploads and recovery."""

import hashlib
import io
import secrets
import unittest
from unittest.mock import MagicMock, Mock, call, patch

import requests

import sync_cnb_release as sync

TAG = "sc-hub-v0.4.2"
NAME = f"{TAG}-windows-x64.zip"
ZIP = b"PKnew"
DIGEST = hashlib.sha256(ZIP).hexdigest()
FAKE_TOKEN = secrets.token_hex(16)
TICKET = {"upload_url": "https://upload.invalid/signed", "verify_url": "https://verify.invalid/signed"}


def response(data=None, status=200):
    result = Mock(status_code=status, content=data if isinstance(data, bytes) else b"json")
    result.json.return_value = data
    return result


def release(assets=()):
    return {"id": "r1", "tagName": TAG, "name": "SC Hub", "body": "- 更新", "assets": list(assets)}


def asset(content=ZIP, digest=DIGEST, name=NAME):
    return {"name": name, "size": len(content), "hash_algo": "sha256", "hash_value": digest}


@patch.dict(sync.os.environ, {"CNB_TOKEN": FAKE_TOKEN})
class UploadTests(unittest.TestCase):
    def setUp(self):
        self.api = self.enterContext(patch.object(sync, "api"))
        self.upload = self.enterContext(patch.object(sync, "upload_content"))
        self.confirm = self.enterContext(patch.object(sync, "confirm_upload"))
        self.sleep = self.enterContext(patch.object(sync.time, "sleep"))
        self.log = self.enterContext(patch("sys.stdout", new_callable=io.StringIO))

    def run_upload(self, *responses):
        self.api.side_effect = responses
        sync.upload_zip(TAG, "r1", NAME, ZIP, DIGEST)

    def test_upload_requests_permanent_overwrite_then_confirms_and_verifies(self):
        self.run_upload(TICKET, release([asset()]))
        self.assertEqual(self.api.call_args_list, [
            call("POST", "/r1/asset-upload-url", data={
                "asset_name": NAME, "size": len(ZIP), "ttl": 0, "overwrite": True,
            }),
            call("GET", f"/tags/{TAG}", missing_ok=True),
        ])
        self.upload.assert_called_once_with(TICKET["upload_url"], ZIP)
        self.confirm.assert_called_once_with(TICKET["verify_url"])
        self.sleep.assert_not_called()

    def test_matching_existing_zip_skips_upload(self):
        saved = release([asset()])
        with patch.object(sync, "ensure_release", return_value=saved), \
                patch.object(sync, "upload_zip") as upload:
            sync.mirror({
                "tagName": TAG, "name": "SC Hub", "body": "- 更新", "isPrerelease": False,
            }, ZIP, DIGEST, "abc")
            upload.assert_not_called()
        self.assertIn("skipping upload", self.log.getvalue())

    def test_conflicting_existing_zip_is_replaced_only_after_hash_check(self):
        old = b"PKold"
        saved = release([asset(old, hashlib.sha256(old).hexdigest())])
        with patch.object(sync, "ensure_release", return_value=saved), \
                patch.object(sync, "upload_zip") as upload:
            sync.mirror({
                "tagName": TAG, "name": "SC Hub", "body": "- 更新", "isPrerelease": False,
            }, ZIP, DIGEST, "abc")
            upload.assert_called_once_with(TAG, "r1", NAME, ZIP, DIGEST)

    def test_same_size_but_different_hash_is_not_accepted(self):
        self.assertFalse(sync.asset_matches(asset(ZIP, "0" * 64), NAME, ZIP, DIGEST))
        self.assertFalse(sync.asset_matches({**asset(), "hash_algo": "md5"}, NAME, ZIP, DIGEST))
        self.assertTrue(sync.asset_matches(asset(ZIP, DIGEST.upper()), NAME, ZIP, DIGEST))

    def test_interrupted_upload_is_not_blindly_repeated(self):
        self.upload.side_effect = sync.TransientError("write interrupted")
        self.run_upload(TICKET, release([asset()]))
        self.assertEqual(self.upload.call_count, 1)
        self.assertEqual(self.sleep.call_args_list, [call(2)])
        self.assertNotIn("VerificationError", self.log.getvalue())

    def test_transient_failure_gets_a_fresh_ticket_and_is_logged_without_secrets(self):
        self.upload.side_effect = [
            sync.TransientError("write timed out"), None,
        ]
        self.run_upload(TICKET, release(), TICKET, release([asset()]))
        self.assertEqual(self.upload.call_count, 2)
        self.assertEqual(self.api.call_count, 4)
        self.assertEqual(self.sleep.call_args_list, [call(2)])
        self.assertIn("attempt 1/4", self.log.getvalue())
        self.assertNotIn(FAKE_TOKEN, self.log.getvalue())
        self.assertNotIn(TICKET["upload_url"], self.log.getvalue())

    def test_failed_final_verification_does_not_report_success(self):
        self.api.side_effect = [TICKET, release()] + [release(), TICKET, release()] * 3 + [release()]
        with self.assertRaisesRegex(SystemExit, "upload failed after retries"):
            sync.upload_zip(TAG, "r1", NAME, ZIP, DIGEST)
        self.assertEqual(self.upload.call_count, 4)
        self.assertEqual(self.sleep.call_args_list, [call(2), call(4), call(8)])
        self.assertNotIn("Published", self.log.getvalue())

    def test_release_update_returns_refreshed_assets(self):
        self.api.side_effect = [release(), {}, release([asset()])]
        saved = sync.ensure_release({
            "tagName": TAG, "name": "SC Hub", "body": "- 更新", "isPrerelease": False,
        }, "abc")
        self.assertEqual(saved["assets"], [asset()])
        method, path = self.api.call_args_list[1].args
        self.assertEqual((method, path), ("PATCH", "/r1"))
        self.assertEqual(self.api.call_args_list[1].kwargs["data"]["prerelease"], False)


@patch.dict(sync.os.environ, {"CNB_TOKEN": FAKE_TOKEN})
class HttpTests(unittest.TestCase):
    def test_write_timeout_is_long_and_errors_never_expose_signed_urls_or_tokens(self):
        expected = sync.TransientError
        with patch.object(sync.requests, "request") as request:
            request.side_effect = requests.ConnectionError(
                requests.adapters.ProtocolError(TimeoutError(FAKE_TOKEN))
            )
            with self.assertRaises(expected) as raised:
                sync.upload_content(TICKET["upload_url"] + "?signature=" + FAKE_TOKEN, ZIP)
            error = str(raised.exception)
            self.assertIn("ConnectionError -> ProtocolError -> TimeoutError", error)
            self.assertNotIn(FAKE_TOKEN, error)
            self.assertNotIn("upload.invalid", error)
            timeout = request.call_args.kwargs["timeout"]
            self.assertEqual(timeout, (120, 120))

    def test_permission_denied_fails_immediately_without_leaking_response_body(self):
        with patch.object(sync.requests, "request", return_value=response(status=403)):
            with self.assertRaisesRegex(SystemExit, "HTTP 403") as raised:
                sync.release_by_tag(TAG)
            self.assertNotIn(FAKE_TOKEN, str(raised.exception))

    def test_authentication_uses_bearer_header_not_query_parameters(self):
        with patch.object(sync.requests, "request", return_value=response({})) as request:
            sync.release_by_tag(TAG)
            self.assertEqual(request.call_args.args[0], "GET")
            self.assertEqual(request.call_args.args[1], f"{sync.API}/tags/{TAG}")
            self.assertEqual(request.call_args.kwargs["headers"]["Authorization"], f"Bearer {FAKE_TOKEN}")
            self.assertNotIn(FAKE_TOKEN, request.call_args.args[1])

    def test_transient_metadata_status_is_retryable_but_bad_request_is_not(self):
        for status in (408, 429, 500, 503):
            with patch.object(sync.requests, "request", return_value=response(status=status)):
                with self.assertRaisesRegex(sync.TransientError, f"HTTP {status}"):
                    sync.release_by_tag(TAG)
        with patch.object(sync.requests, "request", return_value=response(status=400)):
            with self.assertRaisesRegex(SystemExit, "HTTP 400"):
                sync.release_by_tag(TAG)


if __name__ == "__main__":
    unittest.main()
