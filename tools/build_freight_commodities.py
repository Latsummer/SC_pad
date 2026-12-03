#!/usr/bin/env python3
"""Extract Chinese freight commodity names from a local Star Citizen global.ini."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]
PREFIX = "items_commodities_"
CHINESE = re.compile(r"[\u4e00-\u9fff]")


def read_values(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
        if not line or line.lstrip().startswith((";", "#")) or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.split(",", 1)[0].strip()
        if value.startswith("P="):
            value = value[2:]
        if key:
            values[key] = value.strip()
    return values


def english_name(key: str) -> str:
    stem = key.removeprefix(PREFIX).replace("_", " ")
    stem = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1 \2", stem)
    stem = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", stem)
    stem = re.sub(r"\s+", " ", stem).strip()
    return stem[:1].upper() + stem[1:] if stem else ""


def build(path: Path) -> dict:
    raw = path.read_bytes()
    values = read_values(path)
    commodities: dict[str, dict] = {}
    for key, chinese in values.items():
        if not key.startswith(PREFIX):
            continue
        suffix = key.removeprefix(PREFIX)
        lowered = suffix.casefold()
        if lowered.startswith("type_") or lowered.endswith(("_desc", "_des", "desc")):
            continue
        if not chinese or chinese.startswith("<-=") or not CHINESE.search(chinese):
            continue
        current = commodities.get(chinese)
        if current and len(current["key"]) <= len(key):
            continue
        commodities[chinese] = {
            "key": key,
            "zh": chinese,
            "en": english_name(key),
        }
    rows = sorted(commodities.values(), key=lambda row: (row["zh"], row["en"], row["key"]))
    return {
        "schema_version": 1,
        "source": {
            "name": path.name,
            "sha256": hashlib.sha256(raw).hexdigest(),
            "key_count": len(values),
            "commodity_count": len(rows),
        },
        "commodities": rows,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("global_ini", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "scminer-local/data/freight-commodities.json")
    args = parser.parse_args()
    payload = build(args.global_ini)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(payload['commodities'])} commodity names to {args.output}")


if __name__ == "__main__":
    main()
