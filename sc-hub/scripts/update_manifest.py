"""Generate the public SC Hub update manifest for the mining site."""
import json
import os
import time
import re
import subprocess
import sys
from pathlib import Path
from urllib.request import urlopen

REPO = "Latsummer/SC_pad"
GITEE = f"https://gitee.com/api/v5/repos/{REPO.lower()}/releases"


def newest(releases):
    candidates = {}
    for release in releases:
        tag = release["tag_name"]
        if release["draft"] or release["prerelease"] or not re.fullmatch(
            r"sc-hub-v(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", tag
        ):
            continue
        for asset in release["assets"]:
            if (asset["name"] == f"{tag}-windows-x64.zip"
                    and asset["state"] == "uploaded" and asset["size"] > 0):
                candidates[tuple(map(int, tag.removeprefix("sc-hub-v").split(".")))] = release, asset
    if not candidates:
        raise SystemExit("No stable SC Hub release with a Windows ZIP found.")
    return candidates[max(candidates)]


def gitee_ready(tag, asset, commit):
    try:
        with urlopen(f"{GITEE}/tags/{tag}", timeout=10) as response:
            release = json.load(response)
        if (not release or release["tag_name"] != tag or release.get("prerelease")
                or release.get("target_commitish") != commit):
            return False
        with urlopen(f"{GITEE}/{int(release['id'])}/attach_files?per_page=100",
                     timeout=10) as response:
            return any(item["name"] == asset["name"] and int(item["size"]) > 0
                       for item in json.load(response))
    except (OSError, KeyError, TypeError, ValueError) as error:
        print(f"Gitee ZIP not confirmed ({error}), offering GitHub only.", file=sys.stderr)
        return False


def gitee_available(tag, asset, wait_seconds):
    # Independent MSVC and MinGW builds produce different ZIP sizes.
    try:
        commit = subprocess.check_output([
            "gh", "api", f"repos/{REPO}/commits/{tag}", "--jq", ".sha"
        ], text=True, timeout=20).strip()
    except (OSError, subprocess.SubprocessError):
        return False
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        return False
    deadline = time.monotonic() + wait_seconds
    while not gitee_ready(tag, asset, commit):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return False
        time.sleep(min(45, remaining))
    return True


def main():
    pages = json.loads(subprocess.check_output([
        "gh", "api", "--paginate", "--slurp", f"repos/{REPO}/releases?per_page=100"
    ]))
    release, asset = newest(item for page in pages for item in page)
    tag = release["tag_name"]
    manifest = {
        "version": tag.removeprefix("sc-hub-v"),
        "notes": [line[2:].split(" ([`", 1)[0] for line in (release["body"] or "").splitlines()
                  if line.startswith("- ")],
        "github": True,
        "gitee": gitee_available(tag, asset, int(os.getenv("GITEE_WAIT_SECONDS", "0"))),
    }
    output = Path(sys.argv[1])
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Generated {output} for {tag}")


if __name__ == "__main__":
    main()
