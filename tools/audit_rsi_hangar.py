#!/usr/bin/env python3
"""盘点 Hangar Link 或 Hangar Export 的本地 JSON 文件。"""

import argparse
from collections import Counter, defaultdict, deque
import json
from pathlib import Path
import re
import sys
import unicodedata


UPGRADE_PREFIX = re.compile(r"^(?:ship\s+)?upgrade\b\s*[-–—:]?\s*", re.I)
UPGRADE_SUFFIX = re.compile(
    r"\s*(?:[-–—]\s*)?(?:\(warbond(?: edition)?\)|warbond(?: edition)?|"
    r"\(standard edition\)|standard edition)\s*$", re.I
)
SHIP_KINDS = {"ship", "ships", "vehicle", "vehicles", "ground vehicle", "ground vehicles"}


def clean(value):
    if isinstance(value, str):
        return " ".join(value.split())
    return ""


def ship_key(name):
    return unicodedata.normalize("NFKC", name).casefold()


def load_pledges(path):
    with path.open(encoding="utf-8-sig") as source:
        export = json.load(source)
    if not isinstance(export, dict) or not isinstance(export.get("pledges"), list):
        raise ValueError("需要 Hangar Link 或 Hangar Export 导出的 JSON，文件应包含 pledges 列表。")
    pledges = []
    seen = {}
    buybacks = export.get("buybacks")
    buybacks = len(buybacks) if isinstance(buybacks, list) else None
    for row, pledge in enumerate(export["pledges"], 1):
        if isinstance(pledge, dict) and "pledgeType" in pledge:
            if pledge.get("buyback") is True:
                buybacks = (buybacks or 0) + 1
                continue
            pledge = {**pledge, "pledgeName": pledge.get("name"),
                      "pledgeValue": pledge.get("cost")}
        if not isinstance(pledge, dict) or not clean(pledge.get("pledgeName")):
            raise ValueError(f"第 {row} 条机库记录缺少商品名称。")
        raw_id = pledge.get("pledgeId")
        pledge_id = str(raw_id) if isinstance(raw_id, int) else clean(raw_id)
        if pledge_id in seen:
            previous = seen[pledge_id]
            if {k: v for k, v in previous.items() if k != "page"} != {
                k: v for k, v in pledge.items() if k != "page"
            }:
                raise ValueError(f"第 {row} 条机库记录重复且内容冲突，请重新导出。")
            continue
        if pledge_id:
            seen[pledge_id] = pledge
        pledges.append(pledge)
    return pledges, buybacks


def build_inventory(pledges):
    names = {}
    fleet = Counter()
    upgrades = defaultdict(list)
    unknown_upgrades = Counter()
    other = Counter()

    def remember(name, slug=None):
        key = ship_key(clean(slug) or name)
        names.setdefault(key, name)
        return key

    for pledge in pledges:
        name = clean(pledge["pledgeName"])
        items = pledge.get("items") or []
        if not isinstance(items, list) or any(not isinstance(item, dict) for item in items):
            raise ValueError(f"商品 {name} 的 items 格式不受支持。")
        prefix = UPGRADE_PREFIX.match(name)
        if prefix or pledge.get("pledgeType") == "upgrade" or any(
                         clean(item.get("kind")).casefold() in {"upgrade", "ship upgrade", "ccu"}
                         for item in items):
            label = name[prefix.end():] if prefix else name
            parts = re.split(r"\s+to\s+|\s*→\s*", label, flags=re.I)
            from_slug, to_slug = clean(pledge.get("upgradeFrom")), clean(pledge.get("upgradeTo"))
            source, target = "", ""
            if len(parts) == 2:
                source, target = clean(parts[0]), clean(UPGRADE_SUFFIX.sub("", parts[1]))
            if from_slug and to_slug:
                source = remember(source or from_slug, from_slug)
                target = remember(target or to_slug, to_slug)
            elif source and target:
                source, target = remember(source), remember(target)
            if source and target and source != target:
                upgrades[source, target].append(pledge)
                continue
            unknown_upgrades[name] += 1
            continue

        ships = [item for item in items if clean(item.get("kind")).casefold() in SHIP_KINDS
                 and clean(item.get("title"))]
        if ships:
            for item in ships:
                title = clean(item["title"])
                key = remember(title, item.get("slug") if "pledgeType" in pledge else None)
                names[key] = title
                fleet[key] += 1
        else:
            other[name] += 1
    return names, fleet, upgrades, unknown_upgrades, other


def shortest_paths(starts, graph):
    paths = {start: (start,) for start in starts}
    queue = deque(paths)
    while queue:
        current = queue.popleft()
        for following in sorted(graph[current]):
            if following not in paths:
                paths[following] = paths[current] + (following,)
                queue.append(following)
    return paths


def resolve_ship(query, names, allow_unlisted=False):
    label = clean(query)
    if not label:
        raise ValueError("舰名不能为空。")
    key = ship_key(label)
    if key in names:
        return key
    exact = [ship for ship, name in names.items() if key == ship_key(name)]
    matches = exact or [ship for ship in sorted(names) if key in ship or key in ship_key(names[ship])]
    if len(matches) == 1:
        return matches[0]
    if matches:
        raise ValueError(f"舰名「{query}」匹配多个结果：{', '.join(names[ship] for ship in matches)}")
    if allow_unlisted:
        names[key] = label
        return key
    raise ValueError(f"机库及 CCU 未识别到「{query}」，请使用报告里的英文舰名。")


def print_report(pledges, buybacks, base_queries, target_queries):
    names, fleet, upgrades, unknown, other = build_inventory(pledges)
    bases = list(dict.fromkeys(resolve_ship(query, names) for query in base_queries)) or sorted(fleet)
    targets = list(dict.fromkeys(resolve_ship(query, names, allow_unlisted=True) for query in target_queries))
    graph, reverse = defaultdict(set), defaultdict(set)
    for source, target in upgrades:
        graph[source].add(target)
        reverse[target].add(source)
    reachable = shortest_paths(bases, graph)
    towards_targets = shortest_paths(targets, reverse)

    print(f"机库商品 {len(pledges)} 项 · 已识别舰船/载具 {sum(fleet.values())} 艘 · "
          f"CCU {sum(map(len, upgrades.values())) + sum(unknown.values())} 张")
    if buybacks is not None:
        print(f"回购区 {buybacks} 项，未计入持有库存。")
    print("\n已识别舰船 / 载具")
    for ship, count in sorted(fleet.items()):
        print(f"  {names[ship]} ×{count}")
    if not fleet:
        print("  无。可用 --base 指定起始船名。")

    print("\n链路起点：" + ("、".join(names[ship] for ship in bases) or "无"))
    if targets:
        print("目标舰船：")
        for target in targets:
            if target in reachable:
                chain = " → ".join(names[ship] for ship in reachable[target])
                print(f"  {chain}" + ("（已作为起点）" if target in bases else ""))
            else:
                print(f"  {names[target]}：现有 CCU 未形成完整链")

    print("\nCCU 库存")
    for (source, target), copies in sorted(upgrades.items()):
        if targets and target in towards_targets:
            status = "可接入目标链" if source in reachable else "通往目标，前段缺口"
        elif targets:
            status = "目前未连到指定目标"
        else:
            status = "起点可达" if source in reachable else "目前缺前段"
        duplicate = " · 同路线多张" if len(copies) > 1 else ""
        print(f"  {names[source]} → {names[target]} ×{len(copies)} · {status}{duplicate}")
        for pledge in copies:
            raw_value = pledge.get("pledgeValue")
            value = str(raw_value) if isinstance(raw_value, (int, float)) else clean(raw_value)
            detail = f" · RSI 导出值 {value}" if value else ""
            print(f"    {clean(pledge['pledgeName'])}{detail}")
    for name, count in sorted(unknown.items()):
        print(f"  {name} ×{count} · 源船或目标船需人工确认")
    if not upgrades and not unknown:
        print("  无已识别的 CCU。")

    if other:
        print("\n其他机库商品 / 舰船待确认")
        for name, count in sorted(other.items()):
            print(f"  {name} ×{count}")
    print("\n链路按导出的舰名匹配，每个目标独立计算。应用资格、保险、折扣和回收价值请在 RSI 核实。")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", type=Path, help="hangarlink.json 或 hangarexport.json")
    parser.add_argument("--target", action="append", default=[], help="目标船英文名，可重复")
    parser.add_argument("--base", action="append", default=[], help="指定愿意用作起点的船，可重复")
    args = parser.parse_args()
    try:
        pledges, buybacks = load_pledges(args.export)
        print_report(pledges, buybacks, args.base, args.target)
    except (OSError, ValueError) as error:
        print(f"盘点失败：{error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
