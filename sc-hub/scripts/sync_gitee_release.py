"""Mirror one published sc-hub release without rebuilding or moving tags."""

import hashlib
import json
import os
import subprocess
import tempfile
import time
from pathlib import Path

import requests

from release_notes import TAG_PATTERN

REPO = "latsummer/sc_pad"
API = f"https://gitee.com/api/v5/repos/{REPO}/releases"


def github_release(tag, directory):
    repo = os.environ["GITHUB_REPOSITORY"]
    release = json.loads(subprocess.check_output([
        "gh", "release", "view", tag, "--repo", repo,
        "--json", "tagName,name,body,isDraft,isPrerelease,assets",
    ]))
    if release["isDraft"] or release["tagName"] != tag:
        raise SystemExit("Expected a published GitHub Release for the requested tag.")
    archive = directory / f"{tag}-windows-x64.zip"
    asset = next((a for a in release["assets"] if a["name"] == archive.name), None)
    if not asset or not 0 < asset["size"] <= 100_000_000:
        raise SystemExit("Missing Windows ZIP or outside the Gitee attachment size limit.")
    subprocess.run([
        "gh", "release", "download", tag, "--repo", repo,
        "--pattern", archive.name, "--dir", str(directory),
    ], check=True)
    digest = "sha256:" + hashlib.sha256(archive.read_bytes()).hexdigest()
    if archive.stat().st_size != asset["size"] or asset.get("digest") not in (None, digest):
        raise SystemExit("Downloaded ZIP does not match the GitHub Release.")
    return release, archive


def push_tag(tag):
    ref = f"refs/tags/{tag}"
    commit = subprocess.check_output(
        ["git", "rev-parse", "--verify", f"{ref}^{{commit}}"], text=True
    ).strip()
    # The helper reads the secret at runtime. Never put it in the remote URL.
    helper = '!f() { if [ "$1" = get ]; then echo username=latsummer; echo "password=$GITEE_TOKEN"; fi; }; f'
    subprocess.run([
        "git", "-c", "credential.helper=", "-c", f"credential.helper={helper}",
        "push", f"https://gitee.com/{REPO}.git", f"{ref}:{ref}",
    ], check=True)
    return commit


class TransientError(RuntimeError):
    """Sanitized error for requests that may have reached Gitee."""


def error_types(exc):
    # requests wraps socket write timeouts in ConnectionError(ProtocolError(...)).
    # Log only class names, never exception messages, URLs or request bodies.
    names = []
    while exc is not None and len(names) < 6:
        names.append(type(exc).__name__)
        nested = next((arg for arg in exc.args if isinstance(arg, BaseException)), None)
        exc = nested or exc.__cause__ or exc.__context__
    return " -> ".join(names)


def api(method, path, *, data=None, files=None, missing_ok=False):
    auth = {"access_token": os.environ["GITEE_TOKEN"]}
    query = method in ("GET", "DELETE")
    download = path.endswith("/download")
    # requests 的 timeout=(连接超时, 读取超时)。urllib3 发送请求体时仍沿用
    # 第一个值，发完才切换到第二个值。慢速上传 ZIP 时，(10, 120) 可在
    # 写入约 10 秒后报 ConnectionError -> ProtocolError -> TimeoutError。
    # 因此上传要放宽第一个值，单独增加读取超时或重试次数无法解决写入超时。
    timeout = (120, 120) if files else (10, 120)
    started = time.monotonic()
    try:
        response = requests.request(
            method, API + path, params=auth if query else None,
            data=None if query else {**auth, **(data or {})}, files=files,
            timeout=timeout, allow_redirects=download,
        )
    except requests.RequestException as exc:
        # The URL in requests exceptions can contain the token.
        elapsed = time.monotonic() - started
        raise TransientError(
            f"Gitee {method} {path} failed after {elapsed:.1f}s: {error_types(exc)}"
        ) from None
    if missing_ok and response.status_code == 404:
        return None
    if not 200 <= response.status_code < 300:
        message = f"Gitee {method} {path} returned HTTP {response.status_code}."
        if response.status_code in (408, 429) or 500 <= response.status_code < 600:
            raise TransientError(message)
        raise SystemExit(message)
    if download:
        return response.content
    if method != "DELETE" and response.content:
        try:
            return response.json()
        except ValueError:
            raise TransientError(f"Gitee {method} {path} returned invalid JSON.") from None


def mirror(release, archive, commit):
    tag = release["tagName"]
    data = {
        "tag_name": tag, "name": release["name"] or tag,
        "body": release["body"] or tag,
        "prerelease": str(release["isPrerelease"]).lower(),
    }
    existing = api("GET", f"/tags/{tag}", missing_ok=True)
    if existing is None:
        existing = api("POST", "", data={**data, "target_commitish": commit})
    else:
        api("PATCH", f"/{existing['id']}", data=data)

    path = f"/{existing['id']}/attach_files"
    upload_zip(path, archive.name, archive.read_bytes())
    print(f"Published https://gitee.com/{REPO}/releases/tag/{tag}")


def find_attachment(path, name):
    attachments = api("GET", path + "?per_page=100")
    matches = [item for item in attachments if item["name"] == name]
    if len(matches) > 1 or len(attachments) == 100:
        raise SystemExit("Ambiguous Gitee attachment list. Check the release manually.")
    return matches[0] if matches else None


def uploaded(path, name, content):
    item = find_attachment(path, name)
    if not item:
        return False
    if item["size"] != len(content) or api("GET", f"{path}/{item['id']}/download") != content:
        raise SystemExit("Conflicting Gitee ZIP after upload. Keeping the remote file.")
    return True


def upload(path, name, content):
    # A connection can drop after Gitee commits the ZIP. Never blindly replay a POST.
    for attempt, delay in enumerate((0, 2, 4, 8), start=1):
        if delay:
            time.sleep(delay)
        try:
            if delay and uploaded(path, name, content):
                print("Verified ZIP on Gitee after interrupted upload.")
                return
            result = api("POST", path, files={"file": (name, content, "application/zip")})
            if not isinstance(result, dict) or "name" not in result or "size" not in result:
                raise TransientError("Gitee upload returned no attachment metadata.")
            if result["name"] != name or result["size"] != len(content):
                raise SystemExit("Unexpected Gitee attachment name or size.")
            return
        except TransientError as exc:
            print(f"Gitee upload attempt {attempt}/4: {exc}", flush=True)
    # Even the final attempt can succeed without delivering a response.
    if not uploaded(path, name, content):
        raise SystemExit("Gitee ZIP upload failed after retries.")


def upload_zip(path, name, content):
    # Gitee has no in-place attachment update. Keep the old ZIP for recovery.
    old = find_attachment(path, name)
    if not old:
        upload(path, name, content)
        return
    old_path = f"{path}/{old['id']}"
    backup = api("GET", old_path + "/download")
    if backup == content:
        return
    if len(backup) != old["size"] or not backup.startswith(b"PK"):
        raise SystemExit("Cannot verify previous Gitee ZIP. Keeping the existing file.")
    api("DELETE", old_path)
    try:
        upload(path, name, content)
    except (SystemExit, TransientError, ValueError, KeyError, TypeError):
        if not find_attachment(path, name):
            print("Upload failed. Attempting to restore the previous ZIP.")
            upload(path, name, backup)
        raise


def main():
    tag = os.environ["RELEASE_TAG"]
    if not TAG_PATTERN.fullmatch(tag):
        raise SystemExit("Invalid sc-hub tag.")
    if not os.environ.get("GITEE_TOKEN"):
        raise SystemExit("Set GITEE_TOKEN with Gitee repository and release write access.")
    with tempfile.TemporaryDirectory() as directory:
        release, archive = github_release(tag, Path(directory))
        mirror(release, archive, push_tag(tag))


if __name__ == "__main__":
    try:
        main()
    except TransientError as exc:
        raise SystemExit(str(exc)) from None
