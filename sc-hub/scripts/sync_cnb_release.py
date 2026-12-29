"""Mirror one published sc-hub release to CNB without rebuilding or moving tags."""

import hashlib
import json
import os
import subprocess
import tempfile
import time
from pathlib import Path

import requests

from release_notes import TAG_PATTERN

REPO = "latsummer/SC_pad"
API = f"https://api.cnb.cool/{REPO}/-/releases"
WEB = f"https://cnb.cool/{REPO}/-"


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
        raise SystemExit("Missing Windows ZIP or file exceeds the safe upload limit.")
    subprocess.run([
        "gh", "release", "download", tag, "--repo", repo,
        "--pattern", archive.name, "--dir", str(directory),
    ], check=True)
    content = archive.read_bytes()
    digest = hashlib.sha256(content).hexdigest()
    if len(content) != asset["size"] or asset.get("digest") not in (None, f"sha256:{digest}"):
        raise SystemExit("Downloaded ZIP does not match the GitHub Release.")
    return release, content, digest


def push_tag(tag):
    ref = f"refs/tags/{tag}"
    commit = subprocess.check_output(
        ["git", "rev-parse", "--verify", f"{ref}^{{commit}}"], text=True
    ).strip()
    # The helper reads the secret at runtime. Never put it in the remote URL.
    helper = '!f() { if [ "$1" = get ]; then echo username=cnb; echo "password=$CNB_TOKEN"; fi; }; f'
    subprocess.run([
        "git", "-c", "credential.helper=", "-c", f"credential.helper={helper}",
        "push", f"https://cnb.cool/{REPO}.git", f"{ref}:{ref}",
    ], check=True)
    return commit


class TransientError(RuntimeError):
    """Sanitized error for a request that may have reached CNB."""


def error_types(exc):
    # Never log exception messages: upload URLs and request contexts can carry credentials.
    names = []
    while exc is not None and len(names) < 6:
        names.append(type(exc).__name__)
        nested = next((arg for arg in exc.args if isinstance(arg, BaseException)), None)
        exc = nested or exc.__cause__ or exc.__context__
    return " -> ".join(names)


def auth_headers():
    return {
        "Accept": "application/vnd.cnb.api+json",
        "Authorization": f"Bearer {os.environ['CNB_TOKEN']}",
    }


def api(method, path, *, data=None, missing_ok=False):
    started = time.monotonic()
    try:
        response = requests.request(
            method, API + path, headers=auth_headers(), json=data, timeout=(10, 30),
            allow_redirects=False,
        )
    except requests.RequestException as exc:
        raise TransientError(
            f"CNB {method} {path} failed after {time.monotonic() - started:.1f}s: "
            f"{error_types(exc)}"
        ) from None
    if missing_ok and response.status_code == 404:
        return None
    if not 200 <= response.status_code < 300:
        message = f"CNB {method} {path} returned HTTP {response.status_code}."
        if response.status_code in (408, 429) or 500 <= response.status_code < 600:
            raise TransientError(message)
        raise SystemExit(message)
    if response.content:
        try:
            return response.json()
        except ValueError:
            raise TransientError(f"CNB {method} {path} returned invalid JSON.") from None


def upload_content(upload_url, content):
    started = time.monotonic()
    try:
        response = requests.request(
            "PUT", upload_url, data=content, headers={"Content-Type": "application/octet-stream"},
            timeout=(120, 120), allow_redirects=False,
        )
    except requests.RequestException as exc:
        raise TransientError(
            f"CNB ZIP write failed after {time.monotonic() - started:.1f}s: {error_types(exc)}"
        ) from None
    if response.status_code in (408, 429) or 500 <= response.status_code < 600:
        raise TransientError(f"CNB ZIP write returned HTTP {response.status_code}.")
    if not 200 <= response.status_code < 300:
        raise SystemExit(f"CNB ZIP write returned HTTP {response.status_code}.")


def confirm_upload(verify_url):
    try:
        response = requests.request(
            "POST", verify_url, headers=auth_headers(), timeout=(10, 30), allow_redirects=False,
        )
    except requests.RequestException as exc:
        raise TransientError(f"CNB upload confirmation failed: {error_types(exc)}") from None
    if response.status_code in (408, 429) or 500 <= response.status_code < 600:
        raise TransientError(f"CNB upload confirmation returned HTTP {response.status_code}.")
    if not 200 <= response.status_code < 300:
        raise SystemExit(f"CNB upload confirmation returned HTTP {response.status_code}.")


def release_by_tag(tag):
    return api("GET", f"/tags/{tag}", missing_ok=True)


def asset_matches(asset, name, content, digest):
    return (
        asset["name"] == name
        and asset["size"] == len(content)
        and asset.get("hash_algo") == "sha256"
        and asset.get("hash_value", "").lower() == digest
    )


def matching_asset(release, name, content, digest):
    matches = [asset for asset in release["assets"] if asset["name"] == name]
    if len(matches) > 1:
        raise SystemExit("Ambiguous CNB release attachments. Check the release manually.")
    return bool(matches) and asset_matches(matches[0], name, content, digest)


def ensure_release(release, commit):
    tag = release["tagName"]
    data = {
        "name": release["name"] or tag,
        "body": release["body"] or tag,
        "draft": False,
        "prerelease": release["isPrerelease"],
        "make_latest": "false" if release["isPrerelease"] else "true",
    }
    existing = release_by_tag(tag)
    if existing is None:
        api("POST", "", data={**data, "tag_name": tag, "target_commitish": commit})
    else:
        api("PATCH", f"/{existing['id']}", data=data)
    saved = release_by_tag(tag)
    if saved is None:
        raise SystemExit("CNB release was not available after creation or update.")
    return saved


def uploaded(tag, name, content, digest):
    release = release_by_tag(tag)
    return release is not None and matching_asset(release, name, content, digest)


def upload_zip(tag, release_id, name, content, digest):
    for attempt, delay in enumerate((0, 2, 4, 8), start=1):
        if delay:
            time.sleep(delay)
        try:
            if delay and uploaded(tag, name, content, digest):
                print("Verified ZIP on CNB after interrupted upload.")
                return
            ticket = api("POST", f"/{release_id}/asset-upload-url", data={
                "asset_name": name, "size": len(content), "ttl": 0, "overwrite": True,
            })
            upload_content(ticket["upload_url"], content)
            confirm_upload(ticket["verify_url"])
            if not uploaded(tag, name, content, digest):
                raise TransientError("CNB did not confirm the uploaded ZIP and SHA-256.")
            return
        except TransientError as exc:
            print(f"CNB upload attempt {attempt}/4: {exc}", flush=True)
        except (KeyError, TypeError, ValueError) as exc:
            raise TransientError(f"Unexpected CNB upload response: {type(exc).__name__}") from None
    if not uploaded(tag, name, content, digest):
        raise SystemExit("CNB ZIP upload failed after retries.")
    print("Verified ZIP on CNB after interrupted upload.")


def mirror(release, content, digest, commit):
    tag = release["tagName"]
    existing = ensure_release(release, commit)
    name = f"{tag}-windows-x64.zip"
    if matching_asset(existing, name, content, digest):
        print("CNB already has the verified ZIP; skipping upload.")
    else:
        upload_zip(tag, existing["id"], name, content, digest)
    print(f"Published {WEB}/releases/tag/{tag}")


def main():
    tag = os.environ["RELEASE_TAG"]
    if not TAG_PATTERN.fullmatch(tag):
        raise SystemExit("Invalid sc-hub tag.")
    if not os.environ.get("CNB_TOKEN"):
        raise SystemExit("Set CNB_TOKEN with CNB repository and release write access.")
    with tempfile.TemporaryDirectory() as directory:
        release, content, digest = github_release(tag, Path(directory))
        mirror(release, content, digest, push_tag(tag))


if __name__ == "__main__":
    try:
        main()
    except TransientError as exc:
        raise SystemExit(str(exc)) from None
