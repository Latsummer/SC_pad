"""Mirror one published sc-hub release without rebuilding or moving tags."""

import hashlib
import json
import os
import subprocess
import tempfile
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


def api(method, path, *, data=None, files=None, missing_ok=False):
    auth = {"access_token": os.environ["GITEE_TOKEN"]}
    query = method in ("GET", "DELETE")
    download = path.endswith("/download")
    try:
        response = requests.request(
            method, API + path, params=auth if query else None,
            data=None if query else {**auth, **(data or {})}, files=files,
            timeout=(10, 120), allow_redirects=download,
        )
    except requests.RequestException:
        # The URL in requests exceptions can contain the token.
        raise SystemExit(f"Gitee {method} {path} failed. Check connectivity.") from None
    if missing_ok and response.status_code == 404:
        return None
    if not 200 <= response.status_code < 300:
        raise SystemExit(f"Gitee {method} {path} returned HTTP {response.status_code}.")
    if download:
        return response.content
    if method != "DELETE" and response.content:
        return response.json()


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


def upload_zip(path, name, content):
    def upload(payload):
        result = api("POST", path, files={"file": (name, payload, "application/zip")})
        if result["name"] != name or result["size"] != len(payload):
            raise SystemExit("Unexpected Gitee attachment name or size.")

    # Gitee has no in-place attachment update. Keep the old ZIP for recovery.
    attachments = api("GET", path + "?per_page=100")
    matches = [item for item in attachments if item["name"] == name]
    if len(matches) > 1 or len(attachments) == 100:
        raise SystemExit("Ambiguous Gitee attachment list. Check the release manually.")
    if not matches:
        upload(content)
        return
    old = matches[0]
    old_path = f"{path}/{old['id']}"
    backup = api("GET", old_path + "/download")
    if backup == content:
        return
    if len(backup) != old["size"] or not backup.startswith(b"PK"):
        raise SystemExit("Cannot verify previous Gitee ZIP. Keeping the existing file.")
    api("DELETE", old_path)
    try:
        upload(content)
    except (SystemExit, ValueError, KeyError, TypeError):
        print("Upload failed. Attempting to restore the previous ZIP.")
        upload(backup)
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
    main()
