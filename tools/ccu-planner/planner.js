"use strict";

const el = (id) => document.getElementById(id);
const text = (value) => typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
const shipKey = (value) => text(value).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const priceByKey = new Map(Object.entries(PRICE_SNAPSHOT.bySlug).map(([key, price]) => [shipKey(key), price * 100]));
for (const [alias, slug] of Object.entries(PRICE_SNAPSHOT.aliases)) {
  const price = priceByKey.get(shipKey(slug));
  if (price !== undefined && !priceByKey.has(shipKey(alias))) priceByKey.set(shipKey(alias), price);
}
const shipKinds = /^(?:ships?|vehicles?|ground vehicles?)$/i;
const upgradePrefix = /^(?:ship\s+)?upgrade\b\s*[-–—:]?\s*/i;
const editionSuffix = /\s*(?:[-–—]\s*)?(?:\(warbond(?: edition)?\)|warbond(?: edition)?|\(standard edition\)|standard edition)\s*$/i;
const preloaded = el("hangar-preload");
const storageKey = preloaded ? "sc-pad-ccu-planner-personal-v1" : "sc-pad-ccu-planner-v1";
const nodeSize = { width: 178, height: 96 };
const step = 280;
const priceStep = 310;
const view = { x: 0, y: 0, scale: 1 };
const viewport = el("viewport");
const context = el("wires").getContext("2d");
let inventory;
let board = { nodes: [], chips: [] };
let selection = null;
let gesture = null;
let nodeElements = new Map();
let drawnEdges = [];

function createElement(tag, className, label) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (label !== undefined) element.textContent = label;
  return element;
}

function money(cents, currency = "USD") {
  if (cents === null || cents === undefined) return "待核实";
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}

function referencePrice(ship) {
  return priceByKey.get(ship.key) ?? priceByKey.get(shipKey(ship.label));
}

function shipPrice(ship) {
  const price = referencePrice(ship);
  return price === undefined ? "无参考价" : money(price);
}

function giftStatus(chip) {
  if (chip.giftable === true) return "可赠礼";
  return chip.giftable === false ? "不可赠礼" : "赠礼未知";
}

function groupCopies(chips) {
  const groups = new Map();
  for (const chip of chips) {
    const key = JSON.stringify([chip.from, chip.to, chip.cost, chip.currency, chip.giftable ?? null, chip.warbond]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(chip);
  }
  return [...groups.values()];
}

function total(chips) {
  const sums = new Map();
  let unknown = 0;
  for (const chip of chips) {
    if (chip.cost === null) unknown++;
    else sums.set(chip.currency, (sums.get(chip.currency) || 0) + chip.cost);
  }
  const values = [...sums].map(([currency, cents]) => money(cents, currency));
  if (unknown) values.push(`${unknown} 张金额待核实`);
  return values.join(" + ") || money(0);
}

function readHangar(data) {
  if (!data || !Array.isArray(data.pledges)) throw new Error("请选择 Hangar Link 导出的机库 JSON。");
  const fromHangarLink = data.type === "hangarlink";
  const ships = new Map();
  const chips = [];
  const seen = new Set();
  const known = new Map();
  let skipped = 0;

  function register(label, slug) {
    const key = shipKey(slug || label);
    if (!key) return "";
    if (!ships.has(key)) {
      ships.set(key, { key, label: label || slug.replaceAll("-", " "), owned: 0 });
    }
    return key;
  }

  const active = data.pledges.filter((pledge) => !pledge?.buyback);
  for (const [index, pledge] of active.entries()) {
    const label = text(pledge?.name || pledge?.pledgeName);
    if (!label) throw new Error(`第 ${index + 1} 条机库记录缺少商品名称。`);
    const id = String(pledge.pledgeId ?? "");
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    const items = Array.isArray(pledge.items) ? pledge.items : [];
    if (pledge.pledgeType === "upgrade" || upgradePrefix.test(label)) {
      known.set(index, { pledge, label });
      continue;
    }
    for (const item of items) {
      if (!shipKinds.test(text(item?.kind)) || !text(item.title)) continue;
      const key = register(text(item.title), text(item.slug));
      if (key) ships.get(key).owned++;
    }
  }

  for (const [index, { pledge, label }] of known) {
    const parts = label.replace(upgradePrefix, "").split(/\s+to\s+|\s*→\s*/i);
    const source = parts.length === 2 ? text(parts[0]) : "";
    const target = parts.length === 2 ? text(parts[1].replace(editionSuffix, "")) : "";
    const from = register(source, text(pledge.upgradeFrom));
    const to = register(target, text(pledge.upgradeTo));
    if (!from || !to || from === to) {
      skipped++;
      continue;
    }
    const raw = pledge.cost ?? pledge.pledgeValue;
    const value = /^\d+(?:\.\d+)?$/.test(String(raw ?? "").trim()) ? Number(raw) : NaN;
    const currency = /^[A-Z]{3}$/.test(pledge.currency) ? pledge.currency : "USD";
    const cents = Math.round(value * (pledge.cost === undefined ? 1 : 100));
    chips.push({
      id: pledge.pledgeId === undefined || pledge.pledgeId === null || pledge.pledgeId === "" ? `row:${index}` : `pledge:${pledge.pledgeId}`,
      label, from, to, cost: Number.isSafeInteger(cents) ? cents : null, currency,
      // Some Hangar Link exports report false for upgrades confirmed giftable in RSI.
      giftable: pledge.giftable === true ? true : !fromHangarLink && pledge.giftable === false ? false : null,
      giftStatusSource: "export",
      warbond: pledge.warbond === true || /\bwarbond\b/i.test(label),
    });
  }
  for (const ship of ships.values()) {
    // Hangar Link sometimes calls this model "600i Touring Module".
    if (ship.key === "600itouring") ship.label = "600i Touring";
  }
  return { ships: [...ships.values()], chips, skipped };
}

function example() {
  const pledges = [
    { pledgeId: "demo-ship", name: "Standalone Ship", items: [{ title: "Cutter", kind: "Ship", slug: "cutter" }] },
    { pledgeId: "demo-ship-2", name: "Standalone Ship", items: [{ title: "Raft", kind: "Ship", slug: "raft" }] },
    { pledgeId: "demo-ship-3", name: "Standalone Ship", items: [{ title: "Zeus Mk II CL", kind: "Ship", slug: "zeus-mk-ii-cl" }] },
    ...[
      ["Cutter", "Avenger Titan", "cutter", "avenger-titan", 10],
      ["Avenger Titan", "C1 Spirit", "avenger-titan", "c1-spirit", 15],
      ["C1 Spirit", "Vulture", "c1-spirit", "vulture", 20],
      ["C1 Spirit", "Prospector", "c1-spirit", "prospector", 15],
      ["Raft", "Cutlass Red", "raft", "cutlass-red", 10],
      ["Zeus Mk II CL", "Taurus", "zeus-mk-ii-cl", "constellation-mk-iv-taurus", 15],
      ["Raft", "Vulture", "raft", "vulture", 20],
      ["Cutter", "Avenger Titan", "cutter", "avenger-titan", 10],
    ].map(([from, to, upgradeFrom, upgradeTo, cost], index) => ({
      pledgeId: `demo-${index}`, name: `Upgrade - ${from} to ${to} Warbond Edition`,
      pledgeType: "upgrade", upgradeFrom, upgradeTo, cost, currency: "USD", giftable: index % 3 === 1,
    })),
  ];
  return {
    inventory: { ...readHangar({ pledges }), label: "演示机库", demo: true },
    board: {
      nodes: [
        { key: "cutter", x: 0, y: 15 },
        { key: "avengertitan", x: step, y: 15 },
        { key: "c1spirit", x: step * 2, y: 15 },
        { key: "vulture", x: step * 3, y: -78 },
        { key: "prospector", x: step * 3, y: 108 },
      ],
      chips: ["pledge:demo-0", "pledge:demo-1", "pledge:demo-2", "pledge:demo-3"],
    },
  };
}

function save() {
  if (inventory.demo) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify({ inventory, board }));
  } catch {
    status("浏览器无法保存本地路线，本次编辑仍可使用。", true);
  }
}

function status(message, error = false) {
  el("status").textContent = message;
  el("status").toggleAttribute("data-error", error);
}

function getShip(key) {
  return inventory.ships.find((ship) => ship.key === key);
}

function getNode(key) {
  return board.nodes.find((node) => node.key === key);
}

function getPlaced() {
  const placed = new Set(board.chips);
  return inventory.chips.filter((chip) => placed.has(chip.id));
}

function arrangeInventory() {
  const columns = new Map();
  const incoming = new Map();
  const outgoing = new Map();
  for (const { from, to } of inventory.chips) {
    if (!incoming.has(to)) incoming.set(to, new Set());
    if (!outgoing.has(from)) outgoing.set(from, new Set());
    incoming.get(to).add(from);
    outgoing.get(from).add(to);
  }
  for (const ship of inventory.ships) {
    const price = referencePrice(ship) ?? Infinity;
    if (!columns.has(price)) columns.set(price, []);
    columns.get(price).push(ship);
  }
  const ordered = [...columns].sort(([a], [b]) => a - b).map(([, ships]) =>
    ships.sort((a, b) => a.label.localeCompare(b.label)));
  const positions = new Map();
  function setRows(ships) {
    ships.forEach(({ key }, row) => positions.set(key, row - (ships.length - 1) / 2));
  }
  ordered.forEach(setRows);
  function alignColumns(priceColumns, neighbors) {
    const visited = new Set();
    for (const ships of priceColumns) {
      const averages = new Map(ships.map(({ key }) => {
        const rows = [...(neighbors.get(key) || [])].filter((id) => visited.has(id)).map((id) => positions.get(id));
        return [key, rows.length ? rows.reduce((sum, row) => sum + row, 0) / rows.length : positions.get(key)];
      }));
      ships.sort((a, b) => averages.get(a.key) - averages.get(b.key));
      setRows(ships);
      ships.forEach(({ key }) => visited.add(key));
    }
  }
  alignColumns(ordered, incoming);
  alignColumns(ordered.slice().reverse(), outgoing);
  board = {
    priceLayout: true,
    nodes: ordered.flatMap((ships, column) => ships.map(({ key }) => ({
      key, x: column * priceStep, y: positions.get(key) * 156,
    }))),
    chips: inventory.chips.map(({ id }) => id),
  };
  selection = null;
}

function inventoryStatus() {
  const giftable = inventory.chips.filter((chip) => chip.giftable === true).length;
  const blocked = inventory.chips.filter((chip) => chip.giftable === false).length;
  const unknown = inventory.chips.length - giftable - blocked;
  const skipped = inventory.skipped ? ` · ${inventory.skipped} 张缺少可识别的端点` : "";
  return `库存 ${inventory.chips.length} 张 · 可赠礼 ${giftable} · 不可赠礼 ${blocked}${unknown ? ` · 赠礼未知 ${unknown}` : ""}${skipped}`;
}

function listGroups() {
  const placed = new Set(board.chips);
  return groupCopies(inventory.chips).map((copies) => ({
    chip: copies[0], next: copies.find((copy) => !placed.has(copy.id)),
    count: copies.length, available: copies.filter((copy) => !placed.has(copy.id)).length,
  })).sort((a, b) => getShip(a.chip.from).label.localeCompare(getShip(b.chip.from).label)
    || getShip(a.chip.to).label.localeCompare(getShip(b.chip.to).label)
    || (a.chip.cost ?? Infinity) - (b.chip.cost ?? Infinity));
}

function makeDraggable(element, kind, id) {
  element.draggable = true;
  element.addEventListener("dragstart", (event) => {
    event.dataTransfer.setData("application/x-ccu-planner", JSON.stringify({ kind, id }));
    event.dataTransfer.effectAllowed = "copy";
  });
  element.addEventListener("dragend", () => viewport.classList.remove("drag-over"));
}

function renderSidebar() {
  const ships = inventory.ships.filter((ship) => ship.owned > 0).sort((a, b) => a.label.localeCompare(b.label));
  el("source-label").textContent = inventory.label;
  el("fleet-count").textContent = `${ships.reduce((count, ship) => count + ship.owned, 0)} 艘`;
  el("fleet").replaceChildren(...ships.map((ship) => {
    const card = createElement("button", "fleet-card");
    card.type = "button";
    card.title = "拖到画布或点击定位";
    card.append(createElement("strong", "", ship.owned > 1 ? `${ship.label} ×${ship.owned}` : ship.label),
      createElement("span", "fleet-value", shipPrice(ship)));
    makeDraggable(card, "ship", ship.key);
    card.addEventListener("click", () => placeShip(ship.key));
    return card;
  }));
  if (!ships.length) el("fleet").append(createElement("p", "muted", "导出中没有可识别的舰船。"));
  renderInventory();
}

function renderInventory() {
  const scrollTop = el("inventory").scrollTop;
  const query = text(el("search").value).toLowerCase();
  const groups = listGroups().filter(({ chip }) =>
    `${getShip(chip.from).label} ${getShip(chip.to).label} ${chip.label}`.toLowerCase().includes(query));
  el("ccu-count").textContent = `${inventory.chips.length - board.chips.length} / ${inventory.chips.length} 未放置`;
  el("inventory").replaceChildren(...groups.map(({ chip, next, count, available }) => {
    const card = createElement("article", "inventory-card");
    const route = createElement("div", "inventory-route");
    route.append(createElement("span", "", getShip(chip.from).label),
      createElement("span", "", "→"), createElement("span", "", getShip(chip.to).label));
    const meta = createElement("div", "inventory-meta");
    const price = createElement("div");
    if (chip.warbond) price.append(createElement("small", "warbond", "WB"));
    price.append(createElement("strong", "", money(chip.cost, chip.currency)));
    price.append(createElement("small", chip.giftable ? "giftable" : "gift-status", giftStatus(chip)));
    const remaining = createElement("small", "", `余 ${available}/${count}`);
    const add = createElement("button", "add-button", "加入");
    add.type = "button";
    add.disabled = !next;
    add.setAttribute("aria-label", `加入 ${getShip(chip.from).label} 到 ${getShip(chip.to).label}`);
    if (next) {
      makeDraggable(card, "ccu", next.id);
      add.addEventListener("click", () => placeChip(next.id));
    } else card.setAttribute("data-unavailable", "");
    meta.append(price, remaining, add);
    card.append(route, meta);
    return card;
  }));
  if (!groups.length) el("inventory").append(createElement("p", "muted", query ? "没有匹配的 CCU。" : "暂无已识别的 CCU。"));
  el("inventory").scrollTop = scrollTop;
}

function graphEdges() {
  const edges = new Map();
  for (const chip of getPlaced()) {
    const key = JSON.stringify([chip.from, chip.to]);
    if (!edges.has(key)) edges.set(key, { key, from: chip.from, to: chip.to, chips: [] });
    edges.get(key).chips.push(chip);
  }
  return [...edges.values()];
}

function currentReachability(edges) {
  const reached = new Set(board.nodes.filter(({ key }) => getShip(key).owned > 0).map(({ key }) => key));
  let size;
  do {
    size = reached.size;
    for (const edge of edges) {
      if (reached.has(edge.from)) reached.add(edge.to);
    }
  } while (size !== reached.size);
  return reached;
}

function renderBoard() {
  nodeElements = new Map();
  drawnEdges = graphEdges();
  const reached = currentReachability(drawnEdges);
  el("nodes").replaceChildren(...board.nodes.map((node) => {
    const ship = getShip(node.key);
    const button = createElement("button", "graph-node");
    button.type = "button";
    button.dataset.node = node.key;
    button.toggleAttribute("data-owned", ship.owned > 0);
    button.setAttribute("aria-pressed", String(selection?.kind === "ship" && selection.id === node.key));
    button.append(createElement("small", "", ship.owned ? "机库舰船" : reached.has(node.key) ? "路线舰船" : "缺少前段"),
      createElement("strong", "", ship.label),
      createElement("span", "", shipPrice(ship)));
    button.addEventListener("click", (event) => {
      if (event.detail === 0) select("ship", node.key);
    });
    nodeElements.set(node.key, button);
    return button;
  }));
  el("edge-labels").replaceChildren(...drawnEdges.map((edge) => {
    edge.gap = !reached.has(edge.from);
    const label = createElement("button", "edge-label");
    label.type = "button";
    const groups = groupCopies(edge.chips);
    for (const [chip, ...copies] of groups) {
      label.append(createElement("span", chip.giftable ? "giftable" : "gift-status",
        `${money(chip.cost, chip.currency)}${copies.length ? ` ×${copies.length + 1}` : ""} · ${giftStatus(chip)}${chip.warbond ? " · WB" : ""}`));
    }
    const route = `${getShip(edge.from).label} 到 ${getShip(edge.to).label}`;
    label.title = edge.gap ? `${route}，缺少前段` : route;
    label.setAttribute("aria-label", `${label.title}，${[...label.children].map((row) => row.textContent).join("，")}`);
    label.setAttribute("aria-pressed", String(selection?.kind === "edge" && selection.id === edge.key));
    label.toggleAttribute("data-gap", edge.gap);
    label.addEventListener("click", () => select("edge", edge.key));
    edge.element = label;
    return label;
  }));
  el("empty").hidden = board.nodes.length > 0;
  el("clear").disabled = !board.nodes.length;
  el("arrange").disabled = !inventory.chips.length;
  el("edge-count").textContent = `${board.chips.length} 张`;
  el("total-cost").textContent = total(getPlaced());
  renderInspector();
  updateView();
}

function renderInspector() {
  const panel = el("inspector");
  panel.replaceChildren();
  panel.hidden = !selection;
  if (!selection) return;
  const close = createElement("button", "add-button inspector-close", "关闭");
  close.type = "button";
  close.addEventListener("click", () => select(null));
  panel.append(close);
  if (selection.kind === "ship") {
    const ship = getShip(selection.id);
    panel.append(createElement("h3", "", ship.label));
    panel.append(createElement("p", "muted", `整船参考价 ${shipPrice(ship)}`));
    const remove = createElement("button", "add-button", "移除节点及其连线");
    remove.type = "button";
    remove.addEventListener("click", () => {
      const linked = new Set(getPlaced().filter((chip) => chip.from === ship.key || chip.to === ship.key).map((chip) => chip.id));
      board.chips = board.chips.filter((id) => !linked.has(id));
      board.nodes = board.nodes.filter(({ key }) => key !== ship.key);
      selection = null;
      commit("已移除舰船节点，相关 CCU 已退回库存。");
    });
    panel.append(remove);
    return;
  }
  const edge = drawnEdges.find(({ key }) => key === selection.id);
  if (!edge) { panel.hidden = true; return; }
  panel.append(createElement("h3", "", `${getShip(edge.from).label} → ${getShip(edge.to).label}`));
  if (edge.gap) panel.append(createElement("p", "muted", "从现有舰船到这段升级还有缺口。"));
  for (const [chip, ...copies] of groupCopies(edge.chips)) {
    const row = createElement("div", "inspector-row");
    row.append(createElement("span", "", `${chip.warbond ? "Warbond" : "普通"} · ${money(chip.cost, chip.currency)}${copies.length ? ` ×${copies.length + 1}` : ""} · ${giftStatus(chip)}`));
    const actions = createElement("div", "inspector-actions");
    const mark = createElement("select", "add-button");
    mark.setAttribute("aria-label", `修改一张 ${money(chip.cost, chip.currency)} ${giftStatus(chip)} CCU 的赠礼状态`);
    for (const [value, label] of [["", "标记一张"], ["yes", "可赠礼"], ["no", "不可赠礼"], ["unknown", "赠礼未知"]]) {
      const option = createElement("option", "", label);
      option.value = value;
      if (!value) option.disabled = true;
      mark.append(option);
    }
    mark.value = "";
    mark.addEventListener("change", () => {
      chip.giftable = mark.value === "unknown" ? null : mark.value === "yes";
      chip.giftStatusSource = "manual";
      commit(`已将一张 CCU 标为${giftStatus(chip)}。${inventoryStatus()}`);
    });
    const remove = createElement("button", "add-button", "移除一张");
    remove.type = "button";
    remove.addEventListener("click", () => {
      board.chips = board.chips.filter((id) => id !== chip.id);
      if (edge.chips.length === 1) selection = null;
      commit("已移除连线中的一张 CCU，并退回库存。");
    });
    actions.append(mark, remove);
    row.append(actions);
    panel.append(row);
  }
}

function select(kind, id) {
  selection = kind ? { kind, id } : null;
  for (const [key, button] of nodeElements) {
    button.setAttribute("aria-pressed", String(kind === "ship" && id === key));
  }
  for (const edge of drawnEdges) {
    edge.element.setAttribute("aria-pressed", String(kind === "edge" && id === edge.key));
  }
  renderInspector();
}

function screenToWorld(x, y) {
  return { x: (x - view.x) / view.scale, y: (y - view.y) / view.scale };
}

function center() {
  return screenToWorld(viewport.clientWidth / 2, viewport.clientHeight / 2);
}

function openSpot(key, x, y) {
  while (board.nodes.some((node) => Math.abs(node.x - x) < nodeSize.width + 22
    && Math.abs(node.y - y) < nodeSize.height + 25)) y += nodeSize.height + 33;
  const node = { key, x, y };
  board.nodes.push(node);
  return node;
}

function placeShip(key, point) {
  if (!getShip(key)) return;
  const existing = getNode(key);
  if (existing && point) {
    existing.x = point.x - nodeSize.width / 2;
    existing.y = point.y - nodeSize.height / 2;
  } else if (!existing) {
    const spot = point || center();
    openSpot(key, spot.x - nodeSize.width / 2, spot.y - nodeSize.height / 2);
  }
  commit(`已定位 ${getShip(key).label}。`);
  if (!point) ensureVisible([getNode(key)]);
}

function placeChip(id, point) {
  const chip = inventory.chips.find((entry) => entry.id === id);
  if (!chip || board.chips.includes(id)) return;
  let from = getNode(chip.from);
  let to = getNode(chip.to);
  if (!from && !to) {
    const spot = point || center();
    from = openSpot(chip.from, spot.x - (step + nodeSize.width) / 2, spot.y - nodeSize.height / 2);
  }
  if (!from) from = openSpot(chip.from, to.x - step, to.y);
  if (!to) to = openSpot(chip.to, from.x + step, from.y);
  board.chips.push(id);
  selection = null;
  commit(`已加入 ${getShip(chip.from).label} → ${getShip(chip.to).label}。`);
  ensureVisible([from, to]);
}

function commit(message) {
  if (message) status(message);
  renderInventory();
  renderBoard();
  save();
}

function fit() {
  if (!board.nodes.length) {
    Object.assign(view, { x: 0, y: 0, scale: 1 });
  } else {
    const left = Math.min(...board.nodes.map(({ x }) => x));
    const right = Math.max(...board.nodes.map(({ x }) => x + nodeSize.width));
    const top = Math.min(...board.nodes.map(({ y }) => y));
    const bottom = Math.max(...board.nodes.map(({ y }) => y + nodeSize.height));
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    view.scale = Math.max(.06, Math.min(1, (width - 72) / (right - left), (height - 90) / (bottom - top)));
    view.x = width / 2 - (left + right) * view.scale / 2;
    view.y = height / 2 - (top + bottom) * view.scale / 2;
  }
  updateView();
}

function showPriceLayout() {
  fit();
  if (!board.priceLayout || view.scale >= .68) return;
  const linked = new Set(getPlaced().flatMap(({ from, to }) => [from, to]));
  const first = board.nodes.find(({ key }) => linked.has(key)) || board.nodes[0];
  if (!first) return;
  view.scale = .68;
  view.x = 36 - first.x * view.scale;
  view.y = viewport.clientHeight / 2 - nodeSize.height * view.scale / 2;
  updateView();
}

function ensureVisible(nodes) {
  if (nodes.some((node) => view.x + node.x * view.scale < 12
    || view.y + node.y * view.scale < 12
    || view.x + (node.x + nodeSize.width) * view.scale > viewport.clientWidth - 12
    || view.y + (node.y + nodeSize.height) * view.scale > viewport.clientHeight - 12)) fit();
}

function zoom(factor, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
  const point = screenToWorld(x, y);
  view.scale = Math.min(2.5, Math.max(.06, view.scale * factor));
  view.x = x - point.x * view.scale;
  view.y = y - point.y * view.scale;
  updateView();
}

function wireGeometry(from, to) {
  const sameColumn = Math.abs(from.x - to.x) < nodeSize.width;
  const forward = to.x >= from.x;
  const x1 = from.x + (sameColumn || forward ? nodeSize.width : 0);
  const x2 = to.x + (sameColumn || !forward ? nodeSize.width : 0);
  const y1 = from.y + nodeSize.height / 2;
  const y2 = to.y + nodeSize.height / 2;
  const bend = sameColumn ? 65 : Math.min(120, Math.max(26, Math.abs(x2 - x1) * .44));
  const c1 = x1 + bend * (sameColumn || forward ? 1 : -1);
  const c2 = x2 + bend * (sameColumn || !forward ? 1 : -1);
  return { x1, y1, x2, y2, c1, c2, x: (x1 + 3 * c1 + 3 * c2 + x2) / 8, y: (y1 + y2) / 2 };
}

function updateView() {
  const transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  el("nodes").style.transform = transform;
  el("edge-labels").style.transform = transform;
  el("zoom-value").textContent = `${Math.round(view.scale * 100)}%`;
  viewport.style.backgroundPosition = `${view.x}px ${view.y}px`;
  const gridSize = Math.max(16, 24 * view.scale);
  viewport.style.backgroundSize = `${gridSize}px ${gridSize}px`;
  for (const node of board.nodes) {
    const element = nodeElements.get(node.key);
    if (element) { element.style.left = `${node.x}px`; element.style.top = `${node.y}px`; }
  }

  const canvas = el("wires");
  const ratio = window.devicePixelRatio || 1;
  const width = Math.round(viewport.clientWidth * ratio);
  const height = Math.round(viewport.clientHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width, height);
  context.setTransform(ratio * view.scale, 0, 0, ratio * view.scale, ratio * view.x, ratio * view.y);
  const top = Math.min(0, ...board.nodes.map(({ y }) => y));
  const bottom = Math.max(0, ...board.nodes.map(({ y }) => y + nodeSize.height));
  for (const [index, edge] of drawnEdges.entries()) {
    const { x1, y1, x2, y2, c1, c2, x, y } = wireGeometry(getNode(edge.from), getNode(edge.to));
    let labelX = x;
    let labelY = y;
    const color = edge.gap ? "#c5a370" : "#74c6ab";
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = 2;
    context.setLineDash(edge.gap ? [5, 5] : []);
    context.beginPath();
    context.moveTo(x1, y1);
    if (board.priceLayout && Math.abs(x2 - x1) > priceStep * 1.2) {
      const direction = Math.sign(x2 - x1);
      const lane = Math.floor(index / 2) % 5;
      const laneY = index % 2 ? top - 32 - lane * 28 : bottom + 32 + lane * 28;
      const start = x1 + 54 * direction;
      const end = x2 - 44 * direction;
      context.bezierCurveTo(start, y1, start - 18 * direction, laneY, start + 28 * direction, laneY);
      context.lineTo(end - 24 * direction, laneY);
      context.bezierCurveTo(end + 10 * direction, laneY, end, y2, x2, y2);
      labelX = start + 104 * direction;
      labelY = laneY;
    } else {
      context.bezierCurveTo(c1, y1, c2, y2, x2, y2);
    }
    context.stroke();
    const direction = Math.sign(x2 - c2);
    context.beginPath();
    context.moveTo(x2, y2);
    context.lineTo(x2 - direction * 10, y2 - 5);
    context.lineTo(x2 - direction * 10, y2 + 5);
    context.closePath();
    context.fill();
    edge.element.style.left = `${labelX}px`;
    edge.element.style.top = `${labelY}px`;
  }
}

el("search").addEventListener("input", renderInventory);
el("import-button").addEventListener("click", () => el("import-file").click());
el("import-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    const imported = readHangar(JSON.parse((await file.text()).replace(/^\uFEFF/, "")));
    if (!inventory.demo && board.nodes.length && !window.confirm("替换机库会清空当前画布。继续导入？")) return;
    inventory = { ...imported, label: "本地机库", demo: false };
    arrangeInventory();
    el("search").value = "";
    renderSidebar();
    commit(inventoryStatus());
    showPriceLayout();
  } catch (error) {
    status(error instanceof SyntaxError ? "无法读取 JSON，请检查导出文件。" : error.message, true);
  }
});

viewport.addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("application/x-ccu-planner")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
  viewport.classList.add("drag-over");
});
viewport.addEventListener("dragleave", (event) => {
  if (!viewport.contains(event.relatedTarget)) viewport.classList.remove("drag-over");
});
viewport.addEventListener("drop", (event) => {
  const data = event.dataTransfer.getData("application/x-ccu-planner");
  if (!data) return;
  event.preventDefault();
  viewport.classList.remove("drag-over");
  const rect = viewport.getBoundingClientRect();
  const point = screenToWorld(event.clientX - rect.left, event.clientY - rect.top);
  try {
    const { kind, id } = JSON.parse(data);
    if (kind === "ccu") placeChip(id, point);
    if (kind === "ship") placeShip(id, point);
  } catch {
    status("无法识别拖入的项目。", true);
  }
});

viewport.addEventListener("pointerdown", (event) => {
  if (event.button !== 0 || event.target.closest(".canvas-tools, .board-actions, .inspector, .edge-label")) return;
  const key = event.target.closest(".graph-node")?.dataset.node;
  const node = getNode(key);
  gesture = {
    id: event.pointerId, node, x: event.clientX, y: event.clientY,
    startX: node?.x ?? view.x, startY: node?.y ?? view.y, moved: false,
  };
  viewport.setPointerCapture(event.pointerId);
});
viewport.addEventListener("pointermove", (event) => {
  if (!gesture || gesture.id !== event.pointerId) return;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
  gesture.moved = true;
  viewport.classList.add("moving");
  if (gesture.node) {
    gesture.node.x = gesture.startX + dx / view.scale;
    gesture.node.y = gesture.startY + dy / view.scale;
  } else {
    view.x = gesture.startX + dx;
    view.y = gesture.startY + dy;
  }
  updateView();
});
function endGesture(event, activate) {
  if (!gesture || gesture.id !== event.pointerId) return;
  if (gesture.moved && gesture.node) save();
  if (!gesture.moved && activate) select(gesture.node ? "ship" : null, gesture.node?.key);
  gesture = null;
  viewport.classList.remove("moving");
}
viewport.addEventListener("pointerup", (event) => endGesture(event, true));
viewport.addEventListener("pointercancel", (event) => endGesture(event, false));
viewport.addEventListener("lostpointercapture", (event) => endGesture(event, false));
viewport.addEventListener("wheel", (event) => {
  if (event.target.closest(".inspector")) return;
  event.preventDefault();
  if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
    view.x -= event.deltaX || event.deltaY;
    updateView();
    return;
  }
  const rect = viewport.getBoundingClientRect();
  zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.clientX - rect.left, event.clientY - rect.top);
}, { passive: false });

el("zoom-out").addEventListener("click", () => zoom(1 / 1.2));
el("zoom-in").addEventListener("click", () => zoom(1.2));
el("fit").addEventListener("click", fit);
el("arrange").addEventListener("click", () => {
  arrangeInventory();
  commit(inventoryStatus());
  showPriceLayout();
});
el("clear").addEventListener("click", () => {
  if (!window.confirm("清空画布？已放置的 CCU 会回到库存。")) return;
  board = { nodes: [], chips: [] };
  selection = null;
  commit("已清空画布。");
  fit();
});
el("price-date").textContent = PRICE_SNAPSHOT.date;

let initial;
try { initial = JSON.parse(localStorage.getItem(storageKey)); } catch { /* Storage may be unavailable for local files. */ }
({ inventory, board } = initial || example());
const embedded = preloaded ? readHangar(JSON.parse(preloaded.textContent)) : null;
if (!initial && embedded) {
  inventory = { ...embedded, label: "本地机库", demo: false };
  arrangeInventory();
} else if (initial) {
  const byId = new Map(embedded?.chips.map((chip) => [chip.id, chip]));
  for (const chip of inventory.chips) {
    if (chip.giftStatusSource) continue;
    const seed = byId.get(chip.id);
    const sameChip = seed && seed.from === chip.from && seed.to === chip.to
      && seed.label === chip.label && seed.cost === chip.cost && seed.currency === chip.currency;
    chip.giftable = sameChip ? seed.giftable : chip.giftable === true ? true : null;
    chip.giftStatusSource = "export";
  }
}
if (!inventory.demo) { status(inventoryStatus()); save(); }
renderSidebar();
renderBoard();
showPriceLayout();
new ResizeObserver(updateView).observe(viewport);
