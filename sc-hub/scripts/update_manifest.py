"""Generate the public SC Hub update manifest for the mining site."""
import json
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


def mirrored(tag, asset):
    try:
        with urlopen(f"{GITEE}/tags/{tag}", timeout=10) as response:
            release = json.load(response)
        if not release or release["tag_name"] != tag or release.get("prerelease"):
            return False
        with urlopen(f"{GITEE}/{int(release['id'])}/attach_files?per_page=100",
                     timeout=10) as response:
            return any(item["name"] == asset["name"] and int(item["size"]) == asset["size"]
                       for item in json.load(response))
    except (OSError, KeyError, TypeError, ValueError) as error:
        print(f"Gitee ZIP not confirmed ({error}), offering GitHub only.", file=sys.stderr)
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
        "gitee": mirrored(tag, asset),
    }
    output = Path(sys.argv[1])
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Generated {output} for {tag}")


if __name__ == "__main__":
    main()
