#!/usr/bin/env python3
"""Build sc-hub release notes from commits that touch the sc-hub directory."""

from __future__ import annotations

import argparse
import os
import re
import subprocess
from pathlib import Path

TAG_PATTERN = re.compile(r"^sc-hub-v\d+\.\d+\.\d+(?:[-.][0-9A-Za-z.-]+)?$")


def git(*args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "-c", "core.quotepath=false", *args],
        check=check,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )


def resolve_tag(repository: str, requested: str) -> tuple[str, str, str | None]:
    tag = requested.strip() or os.environ.get("RELEASE_TAG", "").strip()
    if not TAG_PATTERN.fullmatch(tag):
        raise SystemExit(
            f"Invalid release tag {tag!r}; expected a name such as sc-hub-v0.1.0."
        )
    tag_exists = git(
        "rev-parse", "-q", "--verify", f"refs/tags/{tag}^{{commit}}", check=False
    ).returncode == 0
    target = tag if tag_exists else "HEAD"
    target_commit = git("rev-parse", target).stdout.strip()
    previous = None
    tags = git("tag", "--list", "sc-hub-v*", "--sort=-version:refname").stdout.splitlines()
    for candidate in tags:
        if candidate == tag:
            continue
        if git(
            "merge-base", "--is-ancestor", candidate, target_commit, check=False
        ).returncode == 0:
            previous = candidate
            break
    return tag, target, previous


def sc_hub_commits(revision_range: str) -> list[dict[str, str]]:
    output = git(
        "log",
        "--no-merges",
        "--format=%H%x1f%h%x1f%s",
        revision_range,
        "--",
        "sc-hub",
    ).stdout
    commits = []
    for line in output.splitlines():
        sha, short, subject = line.split("\x1f", 2)
        commits.append(
            {
                "sha": sha,
                "short": short,
                "subject": subject,
            }
        )
    return commits


def render_notes(
    repository: str, tag: str, target: str, previous: str | None
) -> str:
    commits = sc_hub_commits(f"{previous}..{target}" if previous else target)
    lines = ["## sc-hub 更新", ""]
    if not commits:
        lines.append("- 此版本没有 sc-hub 目录下的提交。")
    for commit in commits:
        sha = commit["sha"]
        lines.append(
            f"- {commit['subject']} "
            f"([`{commit['short']}`](https://github.com/{repository}/commit/{sha}))"
        )
    lines.extend(["", "---", ""])
    if previous:
        lines.append(
            f"提交范围：[`{previous}...{tag}`]"
            f"(https://github.com/{repository}/compare/{previous}...{tag})，仅统计 `sc-hub/` 目录。"
        )
    else:
        lines.append("提交范围：当前发布之前所有涉及 `sc-hub/` 目录的提交。")
    return "\n".join(lines) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag", default=os.environ.get("RELEASE_TAG", ""))
    parser.add_argument("--repository", default=os.environ.get("GITHUB_REPOSITORY", ""))
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    tag, target, previous = resolve_tag(args.repository, args.tag)
    notes = render_notes(args.repository, tag, target, previous)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(notes, encoding="utf-8")


if __name__ == "__main__":
    main()
