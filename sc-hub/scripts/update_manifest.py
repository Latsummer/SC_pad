"""Generate the public SC Hub update manifest for the mining site."""
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

REPO = "Latsummer/SC_pad"
CNB_DOWNLOAD = "https://cnb.cool/latsummer/SC_pad/-/releases/download"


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


def cnb_available(tag, asset):
    try:
        request = Request(f"{CNB_DOWNLOAD}/{tag}/{asset['name']}", method="HEAD")
        with urlopen(request, timeout=10) as response:
            return (response.status == 200
                    and response.headers.get("Content-Length") == str(asset["size"]))
    except (OSError, HTTPError) as error:
        print(f"CNB ZIP not confirmed ({error}), offering GitHub only.", file=sys.stderr)
        return False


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
        "cnb": cnb_available(tag, asset),
        # Older launchers require this field. Keep it false so they stop offering Gitee.
        "gitee": False,
    }
    output = Path(sys.argv[1])
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Generated {output} for {tag}")


if __name__ == "__main__":
    main()
