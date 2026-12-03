#!/usr/bin/env python3
"""Build the offline freight-planner location table from local snapshots."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[1]
SYSTEM_NAMES = {"stanton": "Stanton", "pyro": "Pyro", "nyx": "Nyx"}
JUMP_POINT_KEYS = {
    "stanton-pyro jump point": "Stanton_JumpPoint_Pyro",
    "pyro-stanton jump point": "Pyro_JumpPoint_Stanton",
    "pyro - nyx jump point": "Pyro_JumpPoint_Nyx",
    "nyx - pyro jump point": "Nyx_JumpPoint_Pyro",
}


def read_ini(path: Path | None) -> dict[str, str]:
    if not path:
        return {}
    values: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
        if not line or line.startswith((";", "#")) or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.split(",", 1)[0].strip()
        if value.startswith("P="):
            value = value[2:]
        if key:
            values[key] = value.strip()
    return values


def add_starmap_names(star_system: dict, names: dict[tuple[str, str], dict]) -> None:
    def walk(node: dict, system: str) -> None:
        if isinstance(node, list):
            for child in node:
                walk(child, system)
            return
        if not isinstance(node, dict):
            return
        fields = (
            ("StationNameEN", "StationNameCN", "StationID", "station"),
            ("PlaceNameEN", "PlaceNameCN", "PlaceID", "place"),
            ("PlanetNameEN", "PlanetNameCN", "PlanetID", "planet"),
            ("MoonNameEN", "MoonNameCN", "MoonID", "moon"),
        )
        for en_key, zh_key, id_key, kind in fields:
            english = node.get(en_key)
            if not english:
                continue
            names[(system.casefold(), re.sub(r"\s+", " ", english.strip()).casefold())] = {
                "name": english.strip(),
                "name_zh": (node.get(zh_key) or "").strip(),
                "id": node.get(id_key) or "",
                "kind": kind,
            }
        for value in node.values():
            if isinstance(value, (dict, list)):
                walk(value, system)

    for galaxy in star_system.get("Galaxies", []):
        system = galaxy.get("GalaxyNameEN", "")
        for star in galaxy.get("Stars", []):
            walk(star, system)


def build(
    star_system_path: Path,
    positions_path: Path,
    global_ini_path: Path | None,
    commodities_path: Path,
    output: Path,
) -> None:
    star_system = json.loads(star_system_path.read_text(encoding="utf-8"))
    positions = json.loads(positions_path.read_text(encoding="utf-8"))
    commodity_data = json.loads(commodities_path.read_text(encoding="utf-8"))
    ini = read_ini(global_ini_path)
    names: dict[tuple[str, str], dict] = {}
    add_starmap_names(star_system, names)

    system_names = {}
    for galaxy in star_system.get("Galaxies", []):
        english = galaxy.get("GalaxyNameEN", "")
        if not english:
            continue
        key = english.casefold()
        system_names[key] = {
            "name": english,
            "name_zh": ini.get(english, galaxy.get("GalaxyNameCN", "")),
        }

    random_uuids: dict[str, dict] = {}
    for item in positions.get("data", []):
        random_uuids[item["uuid"]] = item

    jump_ids = set()
    connections = []
    for connection in positions.get("connections", []):
        jump_ids.update((connection["entry_uuid"], connection["exit_uuid"]))
        connections.append(
            {
                "from": connection["entry_uuid"],
                "to": connection["exit_uuid"],
                "from_system": connection["entry_system"],
                "to_system": connection["exit_system"],
                "fuel_cost": connection.get("fuel_cost"),
            }
        )

    locations = []
    for item in positions.get("data", []):
        hidden = bool(item.get("hidden"))
        if hidden and item["uuid"] not in jump_ids:
            continue
        if item.get("type") == "unknown" or "uninitialized" in item["name"].casefold():
            continue
        english = item["name"].strip()
        system = item.get("system", "").casefold()
        matched = names.get((system, english.casefold()), {})
        name_zh = matched.get("name_zh", "")
        if not name_zh and english.casefold() in system_names:
            name_zh = system_names[english.casefold()]["name_zh"]
        if item["uuid"] in jump_ids:
            name_zh = ini.get(JUMP_POINT_KEYS.get(english.casefold(), ""), name_zh)
        elif matched.get("id") and matched["id"] in ini:
            name_zh = ini[matched["id"]]
        locations.append(
            {
                "id": item["uuid"],
                "name": english,
                "name_zh": name_zh if name_zh and name_zh != english else "",
                "system": system,
                "type": item.get("type", ""),
                "qt": bool(item.get("qt_valid")),
                "jump": item["uuid"] in jump_ids,
                "x": round(float(item["x"]), 2),
                "y": round(float(item["y"]), 2),
                "z": round(float(item["z"]), 2),
            }
        )

    locations.sort(key=lambda row: (row["system"], row["name"].casefold(), row["id"]))
    payload = {
        "starmap_version": star_system.get("Meta", {}).get("Version"),
        "positions_version": re.search(r"\d+\.\d+\.\d+-[A-Z]+\.\d+", positions_path.name).group(0),
        "systems": system_names,
        "connections": connections,
        "locations": locations,
    }
    browser_payload = {
        **payload,
        "commodity_source": commodity_data.get("source", {}),
        "commodities": commodity_data.get("commodities", []),
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    js_path = ROOT / "scminer-local/dist/freight-data.js"
    js_path.write_text(
        "window.XINGHANG_FREIGHT = Object.freeze("
        + json.dumps(browser_payload, ensure_ascii=False, separators=(",", ":"))
        + ");\n",
        encoding="utf-8",
    )
    translated = sum(1 for row in locations if row["name_zh"])
    commodity_count = len(browser_payload["commodities"])
    print(
        f"Wrote {len(locations)} locations ({translated} with Chinese names) "
        f"and {commodity_count} commodities to {output} and {js_path}"
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--star-system", type=Path, default=ROOT / "scminer-local/imports/freight/StarSystem-4.8.0.json")
    parser.add_argument(
        "--positions",
        type=Path,
        default=ROOT / "scminer-local/imports/freight/locations-positions-4.10.3-LIVE.13165946.json",
    )
    parser.add_argument("--global-ini", type=Path)
    parser.add_argument(
        "--commodities",
        type=Path,
        default=ROOT / "scminer-local/data/freight-commodities.json",
    )
    parser.add_argument("--output", type=Path, default=ROOT / "scminer-local/data/freight-locations.json")
    args = parser.parse_args()
    build(args.star_system, args.positions, args.global_ini, args.commodities, args.output)


if __name__ == "__main__":
    main()
