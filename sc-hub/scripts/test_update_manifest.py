"""Offline tests for the SC Hub mirror availability manifest."""

import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

import update_manifest as manifest

TAG = "sc-hub-v0.4.2"
NAME = f"{TAG}-windows-x64.zip"
SIZE = 12_463_087


class MirrorCheckTests(unittest.TestCase):
    def response(self):
        result = MagicMock(status_code=200, status=200, headers={"Content-Length": str(SIZE)})
        result.__enter__.return_value = result
        return result

    def test_public_head_request_requires_matching_zip_size(self):
        with patch.object(manifest, "urlopen", return_value=self.response()) as open_url:
            self.assertTrue(manifest.cnb_available(TAG, {"name": NAME, "size": SIZE}))
            request = open_url.call_args.args[0]
            self.assertEqual(request.method, "HEAD")
            self.assertEqual(request.full_url, f"{manifest.CNB_DOWNLOAD}/{TAG}/{NAME}")
            self.assertEqual(open_url.call_args.kwargs["timeout"], 10)

    def test_wrong_size_or_missing_file_falls_back_to_github_only(self):
        missing = HTTPError("https://cnb.invalid", 404, "Not Found", {}, io.BytesIO())
        for answer in (self.response(), missing):
            if answer is not missing:
                answer.headers["Content-Length"] = "0"
            with patch.object(manifest, "urlopen", return_value=answer) as open_url:
                if answer is missing:
                    open_url.side_effect = missing
                with patch("sys.stderr", new_callable=io.StringIO):
                    self.assertFalse(manifest.cnb_available(TAG, {"name": NAME, "size": SIZE}))

    def test_manifest_keeps_legacy_field_false_for_old_launchers(self):
        release = {
            "tag_name": TAG, "draft": False, "prerelease": False,
            "body": "- 更新\n- feat(sc-hub): [详情](https://example.invalid)",
            "assets": [{"name": NAME, "state": "uploaded", "size": SIZE}],
        }
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "sc-hub/latest.json"
            with patch.object(manifest.subprocess, "check_output", return_value=json.dumps([[release]])), \
                    patch.object(manifest, "cnb_available", return_value=True), \
                    patch("sys.argv", ["update_manifest.py", str(output)]):
                manifest.main()
            data = json.loads(output.read_text())
        self.assertEqual(data["version"], "0.4.2")
        self.assertIs(data["github"], True)
        self.assertIs(data["cnb"], True)
        self.assertIs(data["gitee"], False)
        self.assertEqual(data["notes"], ["更新", "feat(sc-hub): [详情](https://example.invalid)"])


if __name__ == "__main__":
    unittest.main()
