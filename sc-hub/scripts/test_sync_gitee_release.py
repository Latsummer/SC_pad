"""Offline tests for interrupted Gitee release uploads."""
import io
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
import secrets
import unittest
from unittest.mock import Mock, call, patch

from urllib3.exceptions import ProtocolError

import sync_gitee_release as sync

PATH = "/123/attach_files"
FAKE_TOKEN = secrets.token_hex(16)
ZIP = b"PKnew"
ITEM = {"name": "test.zip", "size": len(ZIP), "id": 1}


def response(data=None, status=200):
    result = Mock(status_code=status, content=data if isinstance(data, bytes) else b"json")
    result.json.return_value = data
    return result


@patch.dict(sync.os.environ, {"GITEE_TOKEN": FAKE_TOKEN})
class UploadTests(unittest.TestCase):
    def setUp(self):
        self.request = self.enterContext(patch.object(sync.requests, "request"))
        self.sleep = self.enterContext(patch.object(sync.time, "sleep"))
        self.log = self.enterContext(patch("sys.stdout", new_callable=io.StringIO))

    def run_upload(self, *responses):
        def post(path, name, content):
            reply = self.request("POST", path, content=content)
            sync.check_status("POST", path, reply.status_code)
            return reply.json()

        self.enterContext(patch.object(sync, "post_zip", side_effect=post))
        self.request.side_effect = responses
        sync.upload_zip(PATH, ITEM["name"], ZIP)

    def methods(self):
        return [args[0] for args, _ in self.request.call_args_list]

    def test_wrapped_socket_timeout_is_visible_without_secrets(self):
        error = sync.requests.ConnectionError(ProtocolError(FAKE_TOKEN, TimeoutError(FAKE_TOKEN)))
        self.request.side_effect = error
        with self.assertRaises(sync.TransientError) as caught:
            sync.find_attachment(PATH, ITEM["name"])
        self.assertIn("ConnectionError -> ProtocolError -> TimeoutError", str(caught.exception))
        self.assertNotIn(FAKE_TOKEN, str(caught.exception))

    def test_disconnect_after_success(self):
        self.run_upload(response([]), sync.TransientError("curl exit=28"),
                        response([ITEM]), response(ZIP))
        self.assertEqual(self.methods(), ["GET", "POST", "GET", "GET"])
        self.assertIn("curl exit=28", self.log.getvalue())

    def test_transient_errors_recheck_before_each_retry(self):
        self.run_upload(response([]), sync.TransientError("timeout"), response([]), response(status=429),
                        response([]), response(status=503), response([]), response(ITEM))
        self.assertEqual(self.methods(), ["GET", "POST"] * 4)
        self.assertEqual(self.sleep.call_args_list, [call(2), call(4), call(8)])

    def test_final_timeout_still_checks_success(self):
        self.run_upload(*([response([]), sync.TransientError("timeout")] * 4),
                        response([ITEM]), response(ZIP))
        self.assertEqual(self.methods().count("POST"), 4)

    def test_exhausted_retries_fail(self):
        with self.assertRaisesRegex(SystemExit, "failed after retries"):
            self.run_upload(*([response([]), response(status=502)] * 4), response([]))
        self.assertEqual(self.methods().count("POST"), 4)

    def test_failed_verification_does_not_repeat_post(self):
        self.run_upload(response([]), sync.TransientError("timeout"), response(status=503),
                        response([ITEM]), response(ZIP))
        self.assertEqual(self.methods().count("POST"), 1)

    def test_conflict_after_timeout_preserves_remote_file(self):
        with self.assertRaisesRegex(SystemExit, "Conflicting"):
            self.run_upload(response([]), sync.TransientError("timeout"), response([ITEM]), response(b"PKold"))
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
        self.assertEqual(self.request.call_args.kwargs["content"], b"PKold")


@patch.dict(sync.os.environ, {"GITEE_TOKEN": FAKE_TOKEN})
class CurlTests(unittest.TestCase):
    def test_timeout_metrics_exclude_credentials(self):
        result = Mock(returncode=28, stdout=b"000 1234 100 12.34", stderr=FAKE_TOKEN.encode())
        with patch.object(sync.subprocess, "run", return_value=result) as run, patch("sys.stdout", new_callable=io.StringIO) as log:
            with self.assertRaises(sync.TransientError):
                sync.post_zip(PATH, ITEM["name"], ZIP)
        self.assertNotIn(FAKE_TOKEN, str(run.call_args.args))
        self.assertNotIn("GITEE_TOKEN", run.call_args.kwargs["env"])
        self.assertNotIn(FAKE_TOKEN, log.getvalue())
        self.assertIn("curl=28 HTTP=000 sent=1234", log.getvalue())

    def test_timeout_after_continue_is_retryable(self):
        result = Mock(returncode=28, stdout=b"100 4981045 20754 240.000532")
        with patch.object(sync.subprocess, "run", return_value=result):
            with self.assertRaisesRegex(sync.TransientError, "exit=28"):
                sync.post_zip(PATH, ITEM["name"], ZIP)

    def test_real_curl_multipart_on_loopback(self):
        payload = b"PK" + bytes(12463085)

        class Receiver(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def do_POST(self):
                self.server.body = self.rfile.read(int(self.headers["Content-Length"]))
                data = json.dumps(dict(ITEM, size=len(payload))).encode()
                self.send_response(201)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        with HTTPServer(("127.0.0.1", 0), Receiver) as server:
            server.timeout = 10
            thread = threading.Thread(target=server.handle_request, daemon=True)
            thread.start()
            with patch.object(sync, "API", f"http://127.0.0.1:{server.server_port}"), patch.dict(sync.os.environ, {"no_proxy": "127.0.0.1"}):
                result = sync.post_zip(PATH, ITEM["name"], payload)
            thread.join(10)
            self.assertEqual(result["size"], len(payload))
            self.assertIn(b'name="access_token"\r\n\r\n' + FAKE_TOKEN.encode() + b'\r\n', server.body)
            self.assertIn(b'name="file"; filename="test.zip"', server.body)
            self.assertIn(payload, server.body)
