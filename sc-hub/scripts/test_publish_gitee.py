"""Offline tests for interrupted Gitee release uploads."""
import io
import secrets
import unittest
from unittest.mock import Mock, call, patch

from urllib3.exceptions import ProtocolError

import publish_gitee as sync

PATH = "/123/attach_files"
FAKE_TOKEN = secrets.token_hex(16)
ZIP = b"PKnew"
ITEM = {"name": "test.zip", "size": len(ZIP), "id": 1}


def response(data=None, status=200):
    result = Mock(status_code=status, content=data if isinstance(data, bytes) else b"json")
    result.json.return_value = data
    return result


@patch.dict(sync.os.environ, {"SC_HUB_RELEASE_TOKEN": FAKE_TOKEN})
class UploadTests(unittest.TestCase):
    def setUp(self):
        self.request = self.enterContext(patch.object(sync.requests, "request"))
        self.sleep = self.enterContext(patch.object(sync.time, "sleep"))
        self.log = self.enterContext(patch("sys.stdout", new_callable=io.StringIO))

    def run_upload(self, *responses):
        self.request.side_effect = responses
        sync.upload_zip(PATH, ITEM["name"], ZIP)

    def methods(self):
        return [args[0] for args, _ in self.request.call_args_list]

    def test_upload_has_longer_write_timeout_than_metadata_requests(self):
        self.run_upload(response([]), response(ITEM))
        lookup, upload = self.request.call_args_list
        self.assertEqual(lookup.kwargs["timeout"], (10, 120))
        self.assertEqual(upload.kwargs["timeout"], (120, 120))

    def test_wrapped_socket_timeout_is_visible_without_secrets(self):
        error = sync.requests.ConnectionError(ProtocolError(FAKE_TOKEN, TimeoutError(FAKE_TOKEN)))
        self.run_upload(response([]), error, response([]), response(ITEM))
        log = self.log.getvalue()
        self.assertIn("ConnectionError -> ProtocolError -> TimeoutError", log)
        self.assertNotIn(FAKE_TOKEN, log)

    def test_disconnect_after_success(self):
        self.run_upload(response([]), sync.requests.ConnectionError(f"token={FAKE_TOKEN}"),
                        response([ITEM]), response(ZIP))
        self.assertEqual(self.methods(), ["GET", "POST", "GET", "GET"])
        self.assertIn("ConnectionError", self.log.getvalue())
        self.assertNotIn(FAKE_TOKEN, self.log.getvalue())

    def test_transient_errors_recheck_before_each_retry(self):
        self.run_upload(response([]), sync.requests.Timeout(), response([]), response(status=429),
                        response([]), response(status=503), response([]), response(ITEM))
        self.assertEqual(self.methods(), ["GET", "POST"] * 4)
        self.assertEqual(self.sleep.call_args_list, [call(2), call(4), call(8)])

    def test_final_timeout_still_checks_success(self):
        self.run_upload(*([response([]), sync.requests.Timeout()] * 4),
                        response([ITEM]), response(ZIP))
        self.assertEqual(self.methods().count("POST"), 4)

    def test_exhausted_retries_fail(self):
        with self.assertRaisesRegex(SystemExit, "failed after retries"):
            self.run_upload(*([response([]), response(status=502)] * 4), response([]))
        self.assertEqual(self.methods().count("POST"), 4)

    def test_failed_verification_does_not_repeat_post(self):
        self.run_upload(response([]), sync.requests.Timeout(), response(status=503),
                        response([ITEM]), response(ZIP))
        self.assertEqual(self.methods().count("POST"), 1)

    def test_conflict_after_timeout_preserves_remote_file(self):
        with self.assertRaisesRegex(SystemExit, "Conflicting"):
            self.run_upload(response([]), sync.requests.Timeout(), response([ITEM]), response(b"PKold"))
        self.assertEqual(self.methods(), ["GET", "POST", "GET", "GET"])

    def test_permission_denied_fails_immediately(self):
        with self.assertRaisesRegex(SystemExit, "HTTP 403"):
            self.run_upload(response([]), response(status=403))
        self.sleep.assert_not_called()

    def test_replacement_failure_restores_backup(self):
        with self.assertRaisesRegex(SystemExit, "HTTP 422"):
            self.run_upload(response([ITEM]), response(b"PKold"), response(status=204),
                            response(status=422), response([]), response(ITEM))
        self.assertEqual(self.methods(), ["GET", "GET", "DELETE", "POST", "GET", "POST"])
        self.assertEqual(self.request.call_args.kwargs["files"]["file"][1], b"PKold")


class ReleaseTests(unittest.TestCase):
    @patch.dict(sync.os.environ, {"GITEE_BRANCH": "feat/sc-hub-gitee-build"}, clear=True)
    def test_branch_cannot_publish(self):
        with patch.object(sync, "package") as package, patch.object(sync, "publish") as publish:
            sync.main()
            self.assertEqual(package.call_args.args[-1].name, "sc-hub-preview-windows-x64.zip")
            publish.assert_not_called()

    @patch.dict(sync.os.environ, {"GITEE_TAG": "sc-hub-v1.2.3"}, clear=True)
    def test_mismatched_tag_rejected(self):
        with patch.object(sync, "git", side_effect=[Mock(stdout="aaa"), Mock(stdout="bbb")]):
            with self.assertRaisesRegex(SystemExit, "commit"):
                sync.release_tag()

    @patch.dict(sync.os.environ, {"GITEE_BRANCH": "refs/tags/sc-hub-v1.2.3"}, clear=True)
    def test_tag_ref(self):
        with patch.object(sync, "git", return_value=Mock(stdout="abc")):
            self.assertEqual(sync.release_tag(), "sc-hub-v1.2.3")

    def test_gitee_build_must_have_same_commit_but_can_differ_in_size(self):
        import update_manifest as manifest
        tag = "sc-hub-v1.2.3"
        asset = {"name": tag + "-windows-x64.zip", "size": 20}
        release = {"id": 1, "tag_name": tag, "target_commitish": "abc"}
        with patch.object(manifest, "urlopen"), patch.object(
            manifest.json, "load", side_effect=[release, release, [{**asset, "size": 12}],
                                               release, [{**asset, "size": 0}]]
        ):
            self.assertFalse(manifest.gitee_ready(tag, asset, "def"))
            self.assertTrue(manifest.gitee_ready(tag, asset, "abc"))
            self.assertFalse(manifest.gitee_ready(tag, asset, "abc"))
