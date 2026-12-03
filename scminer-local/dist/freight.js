(() => {
  "use strict";

  const DATA = window.XINGHANG_FREIGHT;
  const CORE = window.FreightCore?.createPlanner(DATA);
  if (!DATA || !CORE) return;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));
  const normalize = (value) => String(value ?? "").normalize("NFKC").toLowerCase().replace(/[\s·・.,，。:：'"`()（）\[\]【】/\\_\-]+/g, "");
  const SIZES = [1, 2, 4, 8, 16, 32];
  const SYSTEMS = { stanton: "斯坦顿", pyro: "派罗", nyx: "尼克斯" };
  const STORAGE_KEY = "xinghang-freight-planner-v1";
  const COMMODITIES = Array.isArray(DATA.commodities) ? DATA.commodities : [];
  const PICK_LOCATIONS = DATA.locations.filter((location) => !location.jump);
  const LOCATION_BY_ID = new Map(PICK_LOCATIONS.map((location) => [location.id, location]));
  const NAME_INDEX = new Map();
  const COMMODITY_BY_NAME = new Map();
  const COMMON_NAMES = [
    "Port Tressler", "Everus Harbor", "Seraphim Station", "Baijini Point",
    "Lorville", "New Babbage", "Area18", "Orison", "Checkmate", "Levski",
  ];
  const CONTRACT_KINDS = {
    "one-to-one": {
      label: "一对一",
      hint: "所有货物共用同一个取货点和送货点。",
      shared: ["from", "to"],
    },
    "one-to-many": {
      label: "一对多",
      hint: "共用一个取货点，每段货送到不同地点。",
      shared: ["from"],
    },
    "many-to-one": {
      label: "多对一",
      hint: "每段货从不同地点取货，共用一个送货点。",
      shared: ["to"],
    },
  };
  const ALIAS_ENTRIES = Object.entries({
    "teasa spaceport": "Lorville",
    "riker memorial spaceport": "Area18",
    "august dunlow spaceport": "Orison",
    "nb int. spaceport": "New Babbage",
    "new babbage interstellar spaceport": "New Babbage",
    "area 18": "Area18",
    "checkmate entrance": "Checkmate",
    "checkmate clinic": "Checkmate",
    "checkmate refinery": "Checkmate",
    "orbituary entrance": "Orbituary",
    "orbituary clinic": "Orbituary",
    "orbituary refinery": "Orbituary",
    "ruin station entrance": "Ruin Station",
    "ruin station clinic": "Ruin Station",
    "ruin station refinery": "Ruin Station",
  });
  const ALIASES = new Map(ALIAS_ENTRIES.map(([alias, name]) => [normalize(alias), normalize(name)]));
  const ALIAS_BY_LOCATION = new Map();

  for (const location of PICK_LOCATIONS) {
    for (const value of [location.name, location.name_zh]) {
      const key = normalize(value);
      if (!key) continue;
      if (!NAME_INDEX.has(key)) NAME_INDEX.set(key, []);
      NAME_INDEX.get(key).push(location);
    }
  }
  for (const commodity of COMMODITIES) {
    for (const value of [commodity.zh, commodity.en, `${commodity.zh}${commodity.en}`]) {
      const key = normalize(value);
      if (key && !COMMODITY_BY_NAME.has(key)) COMMODITY_BY_NAME.set(key, commodity);
    }
  }
  for (const [alias, name] of ALIAS_ENTRIES) {
    const location = NAME_INDEX.get(normalize(name))?.[0];
    if (!location) continue;
    if (!ALIAS_BY_LOCATION.has(location.id)) ALIAS_BY_LOCATION.set(location.id, []);
    ALIAS_BY_LOCATION.get(location.id).push(alias);
  }

  const COMMON_IDS = COMMON_NAMES.map((name) => PICK_LOCATIONS.find((location) => location.name === name)?.id).filter(Boolean);
  const COMMON_ID_SET = new Set(COMMON_IDS);
  let toastTimer = 0;
  let history = [];

  function uid() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
  }

  function newBoxes(boxes = {}) {
    return Object.fromEntries(SIZES.map((size) => [size, Math.max(0, Math.trunc(Number(boxes[size]) || 0))]));
  }

  function newCargo(values = {}) {
    return {
      id: values.id || uid(),
      from: values.from || "",
      to: values.to || "",
      commodity: canonicalCommodity(values.commodity || ""),
      scu: values.scu == null || values.scu === "" ? null : Number(values.scu),
      boxes: newBoxes(values.boxes),
    };
  }

  function inferContractKind(cargo) {
    const fromCount = new Set(cargo.map((line) => line.from).filter(Boolean)).size;
    const toCount = new Set(cargo.map((line) => line.to).filter(Boolean)).size;
    if (fromCount > 1 && toCount === 1) return "many-to-one";
    if (fromCount <= 1 && toCount > 1) return "one-to-many";
    return "one-to-one";
  }

  function sharedLocationId(contract, side) {
    return contract.cargo.find((line) => line[side])?.[side] || "";
  }

  function setSharedLocation(contract, side, locationId) {
    contract.cargo.forEach((line) => {
      line[side] = locationId;
    });
  }

  function normalizeContractRoute(contract) {
    for (const side of CONTRACT_KINDS[contract.kind].shared) {
      setSharedLocation(contract, side, sharedLocationId(contract, side));
    }
  }

  function newContract(values = {}) {
    const cargo = Array.isArray(values.cargo)
      ? values.cargo.map((line) => newCargo(line))
      : [newCargo()];
    const contract = {
      id: values.id || uid(),
      name: values.name || "",
      kind: CONTRACT_KINDS[values.kind] ? values.kind : inferContractKind(cargo),
      totalOnly: values.totalOnly ?? !cargo.some((line) => line.scu > 0),
      totalScu: Number(values.totalScu) || 0,
      commodity: values.commodity ?? cargo.find((line) => line.commodity)?.commodity ?? "",
      collapsed: Boolean(values.collapsed),
      cargo,
    };
    normalizeContractRoute(contract);
    return contract;
  }

  function defaultState() {
    return {
      currentId: "",
      capacity: 640,
      mode: "interleaved",
      contracts: [newContract()],
      plan: null,
      planStale: false,
      done: {},
      pickupBoxes: {},
    };
  }

  function hasCompleteCargo(contracts) {
    return contracts.some((contract) => {
      const totalOnly = usesContractTotal(contract);
      return contract.cargo.some((cargo) =>
        cargo.from && cargo.to && (totalOnly ? contract.totalScu > 0 : cargo.scu > 0)
      );
    });
  }

  function usesContractTotal(contract) {
    return contract.kind === "many-to-one" && contract.totalOnly;
  }

  function restoreState() {
    const initial = defaultState();
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!saved || !Array.isArray(saved.contracts)) return initial;
      const contracts = saved.contracts.map((contract) => newContract(contract));
      const canRestorePlan = hasCompleteCargo(contracts);
      return {
        currentId: LOCATION_BY_ID.has(saved.currentId) ? saved.currentId : "",
        capacity: Number(saved.capacity) > 0 ? Number(saved.capacity) : 640,
        mode: saved.mode === "all" ? "all" : "interleaved",
        contracts,
        plan: canRestorePlan && saved.plan?.ok ? saved.plan : null,
        planStale: canRestorePlan && Boolean(saved.planStale),
        done: canRestorePlan && saved.done && typeof saved.done === "object" ? saved.done : {},
        pickupBoxes: canRestorePlan && saved.pickupBoxes && typeof saved.pickupBoxes === "object" ? saved.pickupBoxes : {},
      };
    } catch {
      return initial;
    }
  }

  let state = restoreState();

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {}
  }

  function locationLabel(location) {
    if (!location) return "";
    return location.name_zh ? `${location.name_zh}(${location.name})` : location.name;
  }

  function locationSystem(location) {
    return SYSTEMS[location?.system] || location?.system || "";
  }

  function canonicalCommodity(value) {
    const raw = String(value ?? "").trim();
    if (!raw) return "";
    const direct = COMMODITY_BY_NAME.get(normalize(raw));
    if (direct) return direct.zh;
    for (const part of raw.split(/\s*[/|｜]\s*/)) {
      const matched = COMMODITY_BY_NAME.get(normalize(part));
      if (matched) return matched.zh;
    }
    return raw;
  }

  function locationById(id) {
    return LOCATION_BY_ID.get(id);
  }

  function findByName(name) {
    const normalized = normalize(name);
    const direct = NAME_INDEX.get(normalized)?.[0];
    if (direct) return direct;
    const aliased = ALIASES.get(normalized);
    return aliased ? NAME_INDEX.get(aliased)?.[0] : null;
  }

  function resolveLocation(value) {
    const normalized = normalize(value);
    if (!normalized) return null;
    const direct = NAME_INDEX.get(normalized)?.[0];
    if (direct) return direct;
    const aliased = ALIASES.get(normalized);
    if (aliased) return NAME_INDEX.get(aliased)?.[0] || null;
    const stripped = normalized.replace(/(entrance|clinic|refinery|hangar\d*|maintenancearea.*|abandonedsection)$/, "");
    if (stripped !== normalized) return NAME_INDEX.get(stripped)?.[0] || null;
    return null;
  }

  function searchLocations(query, limit = 14) {
    const normalized = normalize(query);
    if (!normalized) {
      return PICK_LOCATIONS
        .filter((location) => COMMON_ID_SET.has(location.id))
        .sort((a, b) => locationLabel(a).localeCompare(locationLabel(b), "zh-CN"))
        .slice(0, limit);
    }
    const exact = resolveLocation(query);
    const scored = [];
    for (const location of PICK_LOCATIONS) {
      const english = normalize(location.name);
      const chinese = normalize(location.name_zh);
      const system = normalize(locationSystem(location));
      const aliases = (ALIAS_BY_LOCATION.get(location.id) || []).map(normalize);
      let score = Infinity;
      if (english === normalized || chinese === normalized) score = 0;
      else if (chinese.startsWith(normalized)) score = 1;
      else if (english.startsWith(normalized)) score = 2;
      else if (aliases.some((alias) => alias.startsWith(normalized))) score = 2.5;
      else if (chinese.includes(normalized)) score = 3;
      else if (english.includes(normalized)) score = 4;
      else if (aliases.some((alias) => alias.includes(normalized))) score = 5;
      else if (system.includes(normalized)) score = 6;
      if (score === Infinity) continue;
      scored.push({
        location,
        score: score - (COMMON_ID_SET.has(location.id) ? 0.25 : 0),
        exact: exact?.id === location.id ? 0 : 1,
      });
    }
    scored.sort((a, b) => a.exact - b.exact || a.score - b.score || locationLabel(a.location).localeCompare(locationLabel(b.location), "zh-CN"));
    return scored.slice(0, limit).map((item) => item.location);
  }

  function cargoBoxScu(cargo) {
    return SIZES.reduce((sum, size) => sum + size * (Number(cargo.boxes?.[size]) || 0), 0);
  }

  function cargoBoxText(cargo) {
    const parts = SIZES
      .map((size) => [size, Number(cargo.boxes?.[size]) || 0])
      .filter(([, count]) => count > 0)
      .map(([size, count]) => `${size} SCU × ${count}`);
    return parts.length ? parts.join(" + ") : "";
  }

  function cargoScu(cargo) {
    return Number(cargo.scu) > 0 ? Number(cargo.scu) : 0;
  }

  function contractLabel(contract, index) {
    return contract.name.trim() || `合同 ${String(index + 1).padStart(2, "0")}`;
  }

  function findContract(id) {
    return state.contracts.find((contract) => contract.id === id);
  }

  function findCargo(contractId, cargoId) {
    return findContract(contractId)?.cargo.find((cargo) => cargo.id === cargoId);
  }

  function locationFieldHtml(target, selectedId) {
    const location = locationById(selectedId);
    const attributes = target.scope === "current"
      ? 'data-location-scope="current"'
      : target.scope === "contract"
        ? `data-location-scope="contract" data-contract-id="${escape(target.contractId)}" data-side="${escape(target.side)}"`
        : `data-location-scope="cargo" data-contract-id="${escape(target.contractId)}" data-cargo-id="${escape(target.cargoId)}" data-side="${escape(target.side)}"`;
    return `<div class="freight-location" ${attributes}>
      <div class="location-control"><input class="location-input" type="text" value="${escape(locationLabel(location))}" placeholder="搜索中文或 English" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false"></div>
      <input type="hidden" data-location-id value="${escape(selectedId || "")}">
      <div class="location-results" role="listbox" hidden></div>
    </div>`;
  }

  function boxCheckHtml(cargo) {
    const recorded = cargoBoxScu(cargo);
    const total = cargoScu(cargo);
    if (!recorded) return '<p class="box-check">箱型未记录时只按总 SCU 计算路线。</p>';
    if (recorded !== total) return `<p class="box-check error">箱型合计 ${recorded} SCU，与总货量 ${total} SCU 不一致。</p>`;
    return `<p class="box-check ok">箱型合计 ${recorded} SCU，与总货量一致。</p>`;
  }

  function cargoCardHtml(contract, cargo, index) {
    const totalOnly = usesContractTotal(contract);
    const boxText = cargoBoxText(cargo);
    const boxesOpen = SIZES.some((size) => Number(cargo.boxes?.[size]) > 0) ? " open" : "";
    const variableSide = contract.kind === "one-to-many" ? "to" : contract.kind === "many-to-one" ? "from" : "";
    const route = variableSide
      ? `<div class="cargo-route single">
          <div class="cargo-location-block"><span>${variableSide === "to" ? "本段送货地点" : "本段取货地点"}</span>${locationFieldHtml({ scope: "cargo", contractId: contract.id, cargoId: cargo.id, side: variableSide }, cargo[variableSide])}</div>
        </div>`
      : "";
    return `<article class="cargo-card" data-contract-id="${escape(contract.id)}" data-cargo-id="${escape(cargo.id)}">
      <div class="cargo-card-head"><strong>${totalOnly ? "取货点" : "货物"} ${String(index + 1).padStart(2, "0")}</strong><div>${totalOnly ? "" : '<button class="mini-action" type="button" data-action="duplicate-cargo">复制</button>'}<button class="mini-action" type="button" data-action="remove-cargo">移除</button></div></div>
      ${route}
      ${totalOnly ? "" : `<div class="cargo-meta">
        <label>货物中文名 / 类别<input type="text" data-cargo-commodity list="freightCommodityOptions" autocomplete="off" value="${escape(cargo.commodity)}" placeholder="例如：钨、艾格瑞金属"></label>
        <label>总货量 SCU<input type="number" min="1" step="1" inputmode="numeric" data-cargo-scu value="${cargo.scu ?? ""}" placeholder="13"></label>
      </div>
      <details class="box-editor"${boxesOpen}><summary>箱型明细<span class="box-summary">${boxText || "未记录"}</span></summary>
        <div class="box-grid">${SIZES.map((size) => `<label><span>${size} SCU</span><input type="number" min="0" step="1" inputmode="numeric" data-box-size="${size}" value="${Number(cargo.boxes?.[size]) || 0}"></label>`).join("")}</div>
        <div data-box-check>${boxCheckHtml(cargo)}</div>
      </details>`}
    </article>`;
  }

  function contractRouteHtml(contract) {
    const kind = CONTRACT_KINDS[contract.kind];
    return `<div class="cargo-route contract-route${kind.shared.length === 1 ? " single" : ""}">
      ${kind.shared.includes("from") ? `<div class="cargo-location-block"><span>${kind.shared.length === 1 ? "共用取货地点" : "取货地点"}</span>${locationFieldHtml({ scope: "contract", contractId: contract.id, side: "from" }, sharedLocationId(contract, "from"))}</div>` : ""}
      ${kind.shared.length === 2 ? '<span class="route-arrow" aria-hidden="true">→</span>' : ""}
      ${kind.shared.includes("to") ? `<div class="cargo-location-block"><span>${kind.shared.length === 1 ? "共用送货地点" : "送货地点"}</span>${locationFieldHtml({ scope: "contract", contractId: contract.id, side: "to" }, sharedLocationId(contract, "to"))}</div>` : ""}
    </div>`;
  }

  function contractKindHtml(contract) {
    const kind = CONTRACT_KINDS[contract.kind];
    return `<fieldset class="contract-kind">
      <legend>任务路线</legend>
      <div class="kind-options">${Object.entries(CONTRACT_KINDS).map(([value, item]) => `<button class="kind-option${value === contract.kind ? " active" : ""}" type="button" data-action="set-contract-kind" data-kind="${value}" aria-pressed="${value === contract.kind}">${item.label}</button>`).join("")}</div>
      <p>${kind.hint}</p>
    </fieldset>`;
  }

  function addCargoLabel(contract) {
    if (contract.kind === "one-to-many") return "＋ 添加一个送达点";
    if (contract.kind === "many-to-one") return "＋ 添加一个取货点";
    return "＋ 添加一种货物";
  }

  function contractCardHtml(contract, index) {
    return `<article class="contract-card" data-contract-id="${escape(contract.id)}">
      <details data-contract-editor ${contract.collapsed ? "" : "open"}>
      <summary class="contract-disclosure"><strong data-contract-summary>${escape(contractLabel(contract, index))} · ${contractTotalText(contract)}</strong><span class="disclosure-label" aria-hidden="true"></span></summary>
      <div class="contract-editor-body">
      <header class="contract-card-head">
        <span class="contract-number">合同 ${String(index + 1).padStart(2, "0")}</span>
        <input class="contract-name" type="text" data-contract-name value="${escape(contract.name)}" placeholder="合同名称（可选）" aria-label="合同 ${index + 1} 名称">
        <button class="icon-button" type="button" data-action="remove-contract" aria-label="移除合同 ${index + 1}">×</button>
      </header>
      ${contractKindHtml(contract)}
      ${contract.kind === "many-to-one" ? `<label class="quantity-mode">货量录入
        <select data-quantity-mode><option value="total" ${contract.totalOnly ? "selected" : ""}>只知道合同总量</option><option value="per-stop" ${contract.totalOnly ? "" : "selected"}>知道每个取货点的货量</option></select>
      </label>` : ""}
      ${contractRouteHtml(contract)}
      ${usesContractTotal(contract) ? `<div class="cargo-meta contract-total-fields">
        <label>货物中文名 / 类别<input type="text" data-contract-commodity list="freightCommodityOptions" value="${escape(contract.commodity)}" placeholder="例如：铜"></label>
        <label>合同总量 SCU<input type="number" min="1" step="1" inputmode="numeric" data-contract-scu value="${contract.totalScu || ""}"></label>
      </div>` : ""}
      <div class="cargo-list">${contract.cargo.length ? contract.cargo.map((cargo, cargoIndex) => cargoCardHtml(contract, cargo, cargoIndex)).join("") : '<p class="cargo-empty">这份合同还没有货物。点击下方按钮添加一段。</p>'}</div>
      <div class="cargo-card-foot"><span>${contractTotalText(contract)}</span><button class="add-cargo" type="button" data-action="add-cargo">${addCargoLabel(contract)}</button><button class="mini-action" type="button" data-action="collapse-contract">收起合同</button></div>
      </div></details>
    </article>`;
  }

  function renderContracts() {
    $("#contractList").innerHTML = state.contracts.length
      ? state.contracts.map(contractCardHtml).join("")
      : '<div class="contract-empty"><strong>当前没有合同</strong><p>点击“添加合同”录入下一份货运任务。</p></div>';
  }

  function renderCurrent() {
    $("#currentLocationField").innerHTML = locationFieldHtml({ scope: "current" }, state.currentId);
  }

  function renderSetupSummary() {
    const location = locationById(state.currentId);
    const locationText = location ? locationLabel(location) : "未设置当前位置";
    const capacityText = Number(state.capacity) > 0 ? `${state.capacity} SCU` : "未设置载货量";
    $("#tripSetupSummary").textContent = `${locationText} · ${capacityText}`;
    const setup = $("#tripSetup");
    if (!setup.dataset.initialized) {
      setup.open = !(state.currentId && Number(state.capacity) > 0);
      setup.dataset.initialized = "true";
    }
  }

  function renderAll() {
    $("#freightVersion").textContent = `${DATA.positions_version} · ${PICK_LOCATIONS.length} 个地点 · ${COMMODITIES.length} 种货物`;
    $("#freightCapacity").value = state.capacity;
    const modeInput = $(`input[name="freightMode"][value="${state.mode}"]`);
    if (modeInput) modeInput.checked = true;
    renderCurrent();
    renderSetupSummary();
    renderContracts();
    renderRoute();
    const plannerInputs = $("#plannerInputs");
    if (!plannerInputs.dataset.initialized) {
      plannerInputs.open = !state.plan?.ok || state.planStale;
      plannerInputs.dataset.initialized = "true";
    }
    $("#freightDataNote").textContent = `坐标来自 Star Citizen Wiki 的公开地点位置接口（${DATA.positions_version}）；中文名优先使用 Citizens’ Hub 同名数据，并以本地 global.ini 的地点键校验。当前地点表 ${PICK_LOCATIONS.length} 个，其中 ${PICK_LOCATIONS.filter((location) => location.name_zh).length} 个有中文名。货物名称取自 global.ini 的 ${COMMODITIES.length} 条中文货物条目，输入框支持中文自动补全。距离单位：1 Mm = 1,000 km，1 Gm = 1,000 Mm。路线按星系内直线距离估算；跨星系时累加至跳点的距离，跳点之间的路程不计。`;
    $("#freightCommodityOptions").innerHTML = COMMODITIES
      .slice()
      .sort((a, b) => a.zh.localeCompare(b.zh, "zh-CN"))
      .map((commodity) => `<option value="${escape(commodity.zh)}">${escape(commodity.en)}</option>`)
      .join("");
  }

  function markStale() {
    const message = $("#plannerMessage");
    message.textContent = "";
    if (!hasCompleteCargo(state.contracts)) {
      state.plan = null;
      state.planStale = false;
      state.done = {};
      state.pickupBoxes = {};
      history = [];
      renderRoute();
      save();
      return;
    }
    if (state.plan && !state.planStale) {
      state.planStale = true;
      renderRoute();
    }
    if (state.planStale) message.textContent = "合同或行程条件已修改，请重新生成路线。";
    save();
  }

  function closeLocationResults(except) {
    $$(".freight-location").forEach((field) => {
      if (field === except) return;
      field.querySelector(".location-results").hidden = true;
      field.querySelector(".location-input").setAttribute("aria-expanded", "false");
    });
  }

  function openLocationResults(input, query) {
    const field = input.closest(".freight-location");
    const results = field.querySelector(".location-results");
    const matches = searchLocations(query);
    closeLocationResults(field);
    results.innerHTML = matches.length
      ? matches.map((location) => `<button class="location-option" type="button" role="option" data-pick-location="${escape(location.id)}"><strong>${escape(locationLabel(location))}</strong><em>${escape(locationSystem(location))}</em><small>${escape(location.type === "LandingZone" ? "城市 / 着陆区" : location.type === "Manmade" || location.type === "Manmade_VisibleOnInteraction" ? "空间站 / 设施" : location.type)}${location.qt ? "" : " · 非量子直航点"}</small></button>`).join("")
      : '<div class="location-empty">没有匹配的地点。可输入任务里的英文原名，例如 Everus Harbor。</div>';
    results.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  function closeField(input) {
    const field = input.closest(".freight-location");
    field.querySelector(".location-results").hidden = true;
    input.setAttribute("aria-expanded", "false");
  }

  function bindLocationPick(field, locationId) {
    const location = locationById(locationId);
    if (!location) return;
    const input = field.querySelector(".location-input");
    const hidden = field.querySelector("[data-location-id]");
    input.value = locationLabel(location);
    hidden.value = location.id;
    const scope = field.dataset.locationScope;
    if (scope === "current") {
      state.currentId = location.id;
      renderSetupSummary();
    } else if (scope === "contract") {
      const contract = findContract(field.dataset.contractId);
      if (contract) setSharedLocation(contract, field.dataset.side, location.id);
    } else {
      const cargo = findCargo(field.dataset.contractId, field.dataset.cargoId);
      if (cargo) cargo[field.dataset.side] = location.id;
    }
    closeField(input);
    markStale();
  }

  function updateBoxUi(card, cargo) {
    const summary = card.querySelector(".box-summary");
    const check = card.querySelector("[data-box-check]");
    const text = cargoBoxText(cargo);
    if (summary) summary.textContent = text || "未记录";
    if (check) check.innerHTML = boxCheckHtml(cargo);
  }

  function contractFooterTotal(card, contract) {
    const foot = card.querySelector(".cargo-card-foot > span");
    const summary = card.querySelector("[data-contract-summary]");
    const index = state.contracts.indexOf(contract);
    foot.textContent = contractTotalText(contract);
    summary.textContent = `${contractLabel(contract, index)} · ${contractTotalText(contract)}`;
  }

  function contractTotalText(contract) {
    if (usesContractTotal(contract)) return `${contract.cargo.length} 个取货点 · ${contract.totalScu} SCU`;
    const total = contract.cargo.reduce((sum, cargo) => sum + cargoScu(cargo), 0);
    return `${contract.cargo.length} 段货 · ${total} SCU`;
  }

  function renumberContractCards() {
    $$(".contract-card").forEach((card, index) => {
      const number = card.querySelector(".contract-number");
      if (number) number.textContent = `合同 ${String(index + 1).padStart(2, "0")}`;
      const nameInput = card.querySelector("[data-contract-name]");
      if (nameInput) nameInput.setAttribute("aria-label", `合同 ${index + 1} 名称`);
    });
  }

  function addContract() {
    state.contracts.push(newContract());
    renderContracts();
    markStale();
    const cards = $$(".contract-card");
    cards[cards.length - 1]?.querySelector(".location-input")?.focus();
  }

  function addCargo(contract) {
    const cargo = newCargo();
    for (const side of CONTRACT_KINDS[contract.kind].shared) {
      cargo[side] = sharedLocationId(contract, side);
    }
    contract.cargo.push(cargo);
    renderContracts();
    markStale();
  }

  function duplicateCargo(contract, cargo) {
    contract.cargo.push(newCargo({ ...cargo, id: uid(), boxes: { ...cargo.boxes } }));
    renderContracts();
    markStale();
  }

  function setContractKind(contract, kind) {
    if (!CONTRACT_KINDS[kind] || contract.kind === kind) return;
    contract.kind = kind;
    normalizeContractRoute(contract);
    renderContracts();
    markStale();
  }

  function removeCargo(contract, cargo) {
    contract.cargo = contract.cargo.filter((line) => line.id !== cargo.id);
    renderContracts();
    markStale();
  }

  function removeContract(contract) {
    state.contracts = state.contracts.filter((item) => item.id !== contract.id);
    renderContracts();
    markStale();
  }

  function validateAndBuildShipments() {
    const errors = [];
    if (!state.currentId) errors.push("请选择当前位置。");
    if (!Number.isInteger(state.capacity) || state.capacity <= 0) errors.push("请填写大于 0 的整数载货量。");
    const shipments = [];
    state.contracts.forEach((contract, contractIndex) => {
      const label = contractLabel(contract, contractIndex);
      if (usesContractTotal(contract)) {
        const destination = sharedLocationId(contract, "to");
        const pickups = [...new Set(contract.cargo.map((cargo) => cargo.from))];
        if (!locationById(destination)) errors.push(`${label} · 请选择共用送货地点。`);
        else if (!pickups.length || pickups.some((pickup) => !locationById(pickup))) {
          errors.push(`${label} · 请填写所有取货地点。`);
        } else if (pickups.includes(destination)) {
          errors.push(`${label} · 取货地点和送货地点须不同。`);
        } else if (!Number.isInteger(contract.totalScu) || contract.totalScu <= 0) {
          errors.push(`${label} · 请填写大于 0 的合同总量。`);
        } else {
          pickups.forEach((from, index) => shipments.push({
            id: `${contract.id}:pickup:${from}`,
            pickupGroup: contract.id,
            contractName: label,
            commodity: contract.commodity.trim() || "未命名货物",
            from,
            to: destination,
            scu: index === 0 ? contract.totalScu : 0,
          }));
        }
        return;
      }
      contract.cargo.forEach((cargo, cargoIndex) => {
        const cargoLabel = `货物 ${cargoIndex + 1}`;
        if (!cargo.from) errors.push(`${label} · ${cargoLabel}缺少取货地点。`);
        else if (!locationById(cargo.from)) errors.push(`${label} · ${cargoLabel}的取货地点已失效。`);
        if (!cargo.to) errors.push(`${label} · ${cargoLabel}缺少送货地点。`);
        else if (!locationById(cargo.to)) errors.push(`${label} · ${cargoLabel}的送货地点已失效。`);
        if (!(Number(cargo.scu) > 0)) errors.push(`${label} · ${cargoLabel}缺少总货量。`);
        const boxScu = cargoBoxScu(cargo);
        if (boxScu > 0 && boxScu !== Number(cargo.scu)) errors.push(`${label} · ${cargoLabel}箱型合计 ${boxScu} SCU，与总货量 ${cargo.scu || 0} SCU 不一致。`);
        if (cargo.from && cargo.to && Number(cargo.scu) > 0) {
          shipments.push({
            id: cargo.id,
            contractId: contract.id,
            contractIndex,
            contractName: label,
            cargoIndex,
            commodity: cargo.commodity.trim() || "未命名货物",
            scu: Number(cargo.scu),
            boxes: newBoxes(cargo.boxes),
            boxText: cargoBoxText(cargo),
            from: cargo.from,
            to: cargo.to,
          });
        }
      });
    });
    if (!shipments.length && !errors.length) errors.push("至少需要一段完整货物。");
    return { errors, shipments };
  }

  function planRoute(skipConfirm = false) {
    const { errors, shipments } = validateAndBuildShipments();
    const message = $("#plannerMessage");
    if (errors.length) {
      message.className = "planner-message error";
      message.textContent = `${errors[0]}${errors.length > 1 ? ` 另有 ${errors.length - 1} 项待修正。` : ""}`;
      return;
    }
    if (!skipConfirm && Object.keys(state.done).length && !confirm("重新规划会清空当前的打勾进度，继续吗？")) return;
    const result = CORE.plan({
      currentId: state.currentId,
      capacity: Number(state.capacity),
      mode: state.mode,
      shipments,
    });
    if (!result.ok) {
      message.className = "planner-message error";
      message.textContent = result.error;
      return;
    }
    state.plan = result;
    state.planStale = false;
    state.done = {};
    state.pickupBoxes = {};
    history = [];
    $("#tripSetup").open = false;
    state.contracts.forEach((contract) => { contract.collapsed = true; });
    renderContracts();
    message.className = "planner-message success";
    message.textContent = `已找到 ${result.steps.length} 个停靠点的路线。`;
    save();
    renderRoute();
    $("#plannerInputs").open = false;
    $("#routePanel").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function formatDistance(meters) {
    if (!Number.isFinite(meters)) return "不可达";
    const units = [
      { size: 1e9, label: "Gm" },
      { size: 1e6, label: "Mm" },
      { size: 1e3, label: "km" },
      { size: 1, label: "m" },
    ];
    const unit = units.find((item) => meters >= item.size) || units[units.length - 1];
    const value = (meters / unit.size).toLocaleString("zh-CN", { maximumFractionDigits: 2 });
    return `${value} ${unit.label}`;
  }

  function actionDescription(action) {
    const shipment = action.shipment;
    const stop = locationById(state.plan?.steps.find((step) => step.actions.some((item) => item.id === action.id))?.locationId);
    const other = action.kind === "load" ? locationById(shipment.to) : locationById(shipment.from);
    const relation = action.kind === "load" ? "送往" : "取自";
    const grouped = Boolean(shipment.pickupGroup);
    const boxText = shipment.boxText || `${shipment.scu} SCU`;
    return {
      title: `${action.kind === "load" ? "装货" : "卸货"} · ${shipment.contractName} · ${shipment.commodity}`,
      detail: grouped
        ? action.kind === "load" ? `本站货量未知 · 送往 ${locationLabel(other)}` : `${boxText} · 整单交付`
        : `${boxText} · ${relation} ${locationLabel(other)}`,
      stop,
    };
  }

  function routeProgress() {
    return CORE.updatePickupProgress(state.plan, state.done, state.pickupBoxes, state.currentId);
  }

  function groupDelivered(groupId) {
    return state.plan.actions.some((action) =>
      action.shipment.pickupGroup === groupId && action.kind === "unload" && state.done[action.id]
    );
  }

  function pickupFormHtml(action, group) {
    const boxes = state.pickupBoxes[action.id];
    const recorded = Boolean(state.done[action.id] && boxes);
    const total = recorded ? cargoBoxScu({ boxes }) : 0;
    const locked = groupDelivered(action.shipment.pickupGroup);
    return `<form class="pickup-form" data-pickup-form="${escape(action.id)}">
      <p>${escape(actionDescription(action).title)} · 已取 ${group.collected}/${group.total} SCU</p>
      <fieldset ${locked ? "disabled" : ""}><legend>本站箱数</legend>
        <div class="box-grid">${SIZES.map((size) => `<label><span>${size} SCU</span><input type="number" min="0" step="1" inputmode="numeric" name="${size}" value="${boxes?.[size] || ""}" placeholder="0"></label>`).join("")}</div>
        <div class="pickup-footer"><output>本站合计 ${total} SCU</output>
        <button class="mini-action" type="submit" value="save">${recorded ? "更新记录" : "记录取货"}</button>
        <button class="mini-action" type="submit" value="empty">本站无货</button>
        ${state.done[action.id] ? '<button class="mini-action" type="submit" value="undo" formnovalidate>撤销本站</button>' : ""}</div>
      </fieldset>
      <p class="planner-message error" role="status"></p>
    </form>`;
  }

  function renderRoute() {
    const panel = $("#routePanel");
    if (!state.plan?.ok) {
      panel.innerHTML = `<div class="route-empty"><span class="route-empty-mark" aria-hidden="true">⌁</span><h2 id="routeTitle">等待规划</h2><p>填写当前位置和至少一段完整货物后，生成停靠顺序与执行清单。</p></div>`;
      return;
    }
    if (state.planStale) {
      panel.innerHTML = '<div class="route-empty"><h2 id="routeTitle">路线待重新计算</h2><p>输入已修改。生成新路线后可继续使用装卸清单。</p></div>';
      return;
    }
    const plan = routeProgress();
    const allActions = plan.actions;
    const hasUnknownPickups = allActions.some((action) => action.shipment.pickupGroup);
    const doneCount = allActions.filter((action) => state.done[action.id]).length;
    const allDone = doneCount === allActions.length;
    const activeStep = plan.steps.findIndex((step) => step.actions.some((action) => !state.done[action.id]));
    const nextAction = allActions.find((action) => !state.done[action.id]);
    const progress = allActions.length ? Math.round((doneCount / allActions.length) * 100) : 0;
    panel.innerHTML = `<div class="route-head">
      <div class="route-head-top"><div><h2 id="routeTitle">${plan.mode === "all" ? "先取齐再送" : "边取边送"}路线</h2><p>${allDone ? "全部装卸已完成。" : nextAction ? `下一步：${escape(actionDescription(nextAction).title)}` : "等待执行。"}</p></div><button class="route-next" type="button" data-route-next ${allDone ? "disabled" : ""}>下一步</button></div>
      <div class="route-stats"><div><small>估算距离</small><strong title="${Math.round(plan.totalMeters / 1000).toLocaleString("zh-CN")} km">${escape(formatDistance(plan.totalMeters))}</strong></div><div><small>停靠点</small><strong>${plan.steps.length}</strong></div><div><small>合同货物</small><strong>${plan.totalScu} SCU</strong></div></div>
      <div class="route-progress"><div class="route-progress-track"><span style="width:${progress}%"></span></div><b>${doneCount}/${allActions.length} · ${progress}%</b></div>
      ${hasUnknownPickups ? '<p class="route-notice">各取货点的数量未知。从该合同首个取货点起，按合同总量预留舱位，集齐后整单交付。</p>' : ""}
      ${plan.skippedActions.length ? `<p class="route-notice" role="status">已取齐，跳过 ${plan.skippedActions.length} 项取货动作。${plan.skippedStops.length ? `已略过停靠：${escape(plan.skippedStops.map((id) => locationLabel(locationById(id))).join("、"))}。` : ""}同站有其他任务时仍会停靠。</p>` : ""}
      ${[...plan.groups.values()].filter((group) => !group.pending && group.collected < group.total).map((group) =>
        `<p class="route-stale" role="status">${escape(group.name)}还差 ${group.total - group.collected} SCU。请核对各取货站的箱数或游戏合同，核实前无法在清单上确认交付。</p>`).join("")}
      ${plan.crossSystem ? '<p class="route-notice">本路线跨星系。距离包含前往跳点的星系内航程，跳点之间的路程未计入。</p>' : ""}
    </div>
    <div class="route-steps">${plan.steps.map((step, stepIndex) => {
      const location = locationById(step.locationId);
      const stepDone = step.actions.every((action) => state.done[action.id]);
      const loadScu = step.load.reduce((sum, shipment) => sum + (shipment.pickupGroup ? 0 : shipment.scu), 0);
      const unloadScu = step.unload.reduce((sum, shipment) => sum + shipment.scu, 0);
      const summary = [
        unloadScu ? `卸 ${unloadScu} SCU` : "",
        loadScu ? `装 ${loadScu} SCU` : "",
        step.load.some((shipment) => shipment.pickupGroup) ? "取货量待现场确认" : "",
        hasUnknownPickups ? "" : `离站 ${step.departScu} SCU`,
      ].filter(Boolean).join(" · ");
      return `<details class="route-stop${stepDone ? " done" : ""}${stepIndex === activeStep ? " current" : ""}" ${stepIndex === activeStep ? "open" : ""}>
        <summary><span class="stop-index">${stepDone ? "✓" : stepIndex + 1}</span><span class="stop-main"><strong>${escape(locationLabel(location))}</strong><small>${escape(summary)} · ${escape(locationSystem(location))}</small></span><span class="stop-side">${step.distance ? escape(formatDistance(step.distance)) : "起点"}<b>${step.actions.filter((action) => state.done[action.id]).length}/${step.actions.length}</b></span></summary>
        <div class="stop-actions">${step.actions.map((action) => {
          const group = plan.groups.get(action.shipment.pickupGroup);
          if (group && action.kind === "load") return pickupFormHtml(action, group);
          const description = actionDescription(action);
          const checked = Boolean(state.done[action.id]);
          const blocked = group && group.collected < group.total && !checked;
          const amount = action.shipment.pickupGroup && action.kind === "load" ? "待确认" : `${action.shipment.scu} SCU`;
          return `<div class="stop-action${checked ? " done" : ""}"><input type="checkbox" id="freight-action-${escape(action.id)}" data-action-id="${escape(action.id)}" ${checked ? "checked" : ""} ${blocked ? "disabled" : ""}><label for="freight-action-${escape(action.id)}"><span class="action-kind${action.kind === "unload" ? " drop" : ""}">${action.kind === "load" ? "装" : "卸"}</span><strong>${escape(description.title)}</strong><small>${escape(description.detail)}${blocked ? ` · 还差 ${group.total - group.collected} SCU` : ""}</small></label><span class="action-scu">${amount}</span></div>`;
        }).join("")}</div>
      </details>`;
    }).join("")}</div>
    ${allDone ? '<div class="route-complete">全部合同货物已完成交付。可以重置进度，或修改条件开启下一趟。</div>' : ""}
    <footer class="route-footer"><small>进度自动保存在本机</small><button type="button" data-reset-progress ${doneCount ? "" : "disabled"}>清空打勾进度</button></footer>`;
  }

  function showToast(message, actionId) {
    const toast = $("#freightToast");
    toast.innerHTML = `<span>${escape(message)}</span><button type="button" data-undo-action="${escape(actionId)}">撤销</button>`;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 4800);
  }

  function loadExample() {
    if (Object.keys(state.done).length && !confirm("载入示例会替换当前输入和打勾进度，继续吗？")) return;
    const tressler = findByName("Port Tressler");
    const everus = findByName("Everus Harbor");
    const seraphim = findByName("Seraphim Station");
    if (!tressler || !everus || !seraphim) return;
    const contract = (name, from, to, commodity, scu, boxes) => newContract({
      name,
      cargo: [{ from: from.id, to: to.id, commodity, scu, boxes }],
    });
    state = {
      currentId: tressler.id,
      capacity: 640,
      mode: "interleaved",
      contracts: [
        contract("Covalex 循环 1", tressler, everus, "钨", 180, { 16: 11, 4: 1 }),
        contract("Covalex 循环 2", everus, seraphim, "艾格瑞金属", 96, { 16: 6 }),
        contract("Covalex 循环 3", seraphim, tressler, "砬兰石", 64, { 32: 2 }),
      ],
      plan: null,
      planStale: false,
      done: {},
      pickupBoxes: {},
    };
    history = [];
    renderAll();
    save();
    planRoute(true);
  }

  $("#addFreightContract").addEventListener("click", addContract);
  $("#loadFreightExample").addEventListener("click", loadExample);
  $("#planFreightRoute").addEventListener("click", () => planRoute());
  $("#confirmTripSetup").addEventListener("click", () => {
    const message = $("#tripSetupMessage");
    if (!locationById(state.currentId) || !Number.isInteger(state.capacity) || state.capacity <= 0) {
      message.textContent = "请选择当前位置，并填写大于 0 的整数载货量。";
      return;
    }
    message.textContent = "";
    const setup = $("#tripSetup");
    setup.open = false;
    setup.querySelector("summary").focus();
    save();
  });

  $("#freightCapacity").addEventListener("input", (event) => {
    state.capacity = Number(event.target.value);
    renderSetupSummary();
    markStale();
  });

  $$("input[name='freightMode']").forEach((input) => input.addEventListener("change", () => {
    state.mode = input.value;
    markStale();
  }));

  $("#contractList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const contractCard = button.closest(".contract-card");
    const cargoCard = button.closest(".cargo-card");
    const contract = findContract(contractCard?.dataset.contractId);
    if (!contract) return;
    const cargo = cargoCard ? findCargo(contract.id, cargoCard.dataset.cargoId) : null;
    if (button.dataset.action === "remove-contract") removeContract(contract);
    else if (button.dataset.action === "collapse-contract") {
      contract.collapsed = true;
      contractCard.querySelector("[data-contract-editor]").open = false;
      contractCard.querySelector("summary").focus();
      save();
    }
    else if (button.dataset.action === "add-cargo") addCargo(contract);
    else if (button.dataset.action === "set-contract-kind") setContractKind(contract, button.dataset.kind);
    else if (button.dataset.action === "remove-cargo" && cargo) removeCargo(contract, cargo);
    else if (button.dataset.action === "duplicate-cargo" && cargo) duplicateCargo(contract, cargo);
  });

  $("#contractList").addEventListener("toggle", (event) => {
    if (!event.target.matches("[data-contract-editor]")) return;
    const contract = findContract(event.target.closest(".contract-card").dataset.contractId);
    if (contract && contract.collapsed === event.target.open) {
      contract.collapsed = !event.target.open;
      save();
    }
  }, true);

  $("#contractList").addEventListener("input", (event) => {
    const contractCard = event.target.closest(".contract-card");
    const cargoCard = event.target.closest(".cargo-card");
    const contract = findContract(contractCard?.dataset.contractId);
    if (!contract) return;
    if (event.target.matches("[data-contract-name]")) {
      contract.name = event.target.value;
      contractFooterTotal(contractCard, contract);
      markStale();
      return;
    }
    if (event.target.matches("[data-contract-scu], [data-contract-commodity]")) {
      if (event.target.matches("[data-contract-scu]")) contract.totalScu = Number(event.target.value);
      else contract.commodity = canonicalCommodity(event.target.value);
      contractFooterTotal(contractCard, contract);
      markStale();
      return;
    }
    const cargo = cargoCard ? findCargo(contract.id, cargoCard.dataset.cargoId) : null;
    if (!cargo) return;
    if (event.target.matches("[data-cargo-commodity]")) {
      const canonical = canonicalCommodity(event.target.value);
      cargo.commodity = canonical;
      if (canonical !== event.target.value) event.target.value = canonical;
    }
    else if (event.target.matches("[data-cargo-scu]")) cargo.scu = event.target.value === "" ? null : Number(event.target.value);
    else if (event.target.matches("[data-box-size]")) {
      cargo.boxes[event.target.dataset.boxSize] = Math.max(0, Math.trunc(Number(event.target.value) || 0));
    }
    updateBoxUi(cargoCard, cargo);
    contractFooterTotal(contractCard, contract);
    markStale();
  });

  $("#contractList").addEventListener("change", (event) => {
    if (event.target.matches("[data-quantity-mode]")) {
      const contract = findContract(event.target.closest(".contract-card").dataset.contractId);
      contract.totalOnly = event.target.value === "total";
      renderContracts();
      markStale();
      $$(".contract-card")[state.contracts.indexOf(contract)]?.querySelector("[data-quantity-mode]")?.focus();
      return;
    }
    if (event.target.matches("[data-contract-commodity]")) {
      event.target.value = canonicalCommodity(event.target.value);
      return;
    }
    if (!event.target.matches("[data-cargo-commodity]")) return;
    const contractCard = event.target.closest(".contract-card");
    const cargoCard = event.target.closest(".cargo-card");
    const contract = findContract(contractCard?.dataset.contractId);
    const cargo = cargoCard ? findCargo(contract?.id, cargoCard.dataset.cargoId) : null;
    if (!cargo) return;
    const canonical = canonicalCommodity(event.target.value);
    cargo.commodity = canonical;
    event.target.value = canonical;
    markStale();
  });

  document.addEventListener("focusin", (event) => {
    if (!event.target.matches(".location-input")) return;
    const field = event.target.closest(".freight-location");
    const selectedId = field.querySelector("[data-location-id]").value;
    const selected = locationById(selectedId);
    const query = selected && event.target.value === locationLabel(selected) ? "" : event.target.value;
    openLocationResults(event.target, query);
  });

  document.addEventListener("input", (event) => {
    if (!event.target.matches(".location-input")) return;
    const field = event.target.closest(".freight-location");
    field.querySelector("[data-location-id]").value = "";
    if (field.dataset.locationScope === "current") {
      state.currentId = "";
      renderSetupSummary();
    }
    else if (field.dataset.locationScope === "contract") {
      const contract = findContract(field.dataset.contractId);
      if (contract) setSharedLocation(contract, field.dataset.side, "");
    }
    else {
      const cargo = findCargo(field.dataset.contractId, field.dataset.cargoId);
      if (cargo) cargo[field.dataset.side] = "";
    }
    markStale();
    openLocationResults(event.target, event.target.value);
  });

  document.addEventListener("keydown", (event) => {
    if (!event.target.matches(".location-input")) return;
    const field = event.target.closest(".freight-location");
    const results = field.querySelector(".location-results");
    if (event.key === "Escape") {
      results.hidden = true;
      event.target.setAttribute("aria-expanded", "false");
    } else if (event.key === "Enter" && !results.hidden) {
      const first = results.querySelector("[data-pick-location]");
      if (first) {
        event.preventDefault();
        bindLocationPick(field, first.dataset.pickLocation);
      }
    }
  });

  document.addEventListener("focusout", (event) => {
    if (!event.target.matches(".location-input")) return;
    const field = event.target.closest(".freight-location");
    setTimeout(() => {
      if (!field.contains(document.activeElement)) closeField(event.target);
    }, 0);
  });

  document.addEventListener("click", (event) => {
    const option = event.target.closest("[data-pick-location]");
    if (option) {
      const field = option.closest(".freight-location");
      bindLocationPick(field, option.dataset.pickLocation);
      return;
    }
    if (!event.target.closest(".freight-location")) closeLocationResults();
  });

  function readPickupBoxes(form) {
    return newBoxes(Object.fromEntries(new FormData(form)));
  }

  $("#routePanel").addEventListener("input", (event) => {
    const form = event.target.closest("[data-pickup-form]");
    if (!form) return;
    form.querySelector("output").textContent = `本站合计 ${cargoBoxScu({ boxes: readPickupBoxes(form) })} SCU`;
    form.querySelector(".planner-message").textContent = "";
  });

  $("#routePanel").addEventListener("submit", (event) => {
    const form = event.target.closest("[data-pickup-form]");
    if (!form) return;
    event.preventDefault();
    const actionId = form.dataset.pickupForm;
    const progress = routeProgress();
    const action = progress.actions.find((item) => item.id === actionId);
    if (!action || state.planStale || groupDelivered(action.shipment.pickupGroup)) return;
    const group = progress.groups.get(action.shipment.pickupGroup);
    const command = event.submitter?.value || "save";
    const message = form.querySelector(".planner-message");
    if (command === "undo") {
      delete state.done[actionId];
      delete state.pickupBoxes[actionId];
    } else {
      const boxes = readPickupBoxes(form);
      const total = cargoBoxScu({ boxes });
      const previous = state.done[actionId] ? cargoBoxScu({ boxes: state.pickupBoxes[actionId] }) : 0;
      if (command === "empty" && total > 0) {
        message.textContent = "请清空箱数后再标记本站无货。";
        return;
      }
      if (command === "save" && total === 0) {
        message.textContent = "请填写箱数。没有取到货时可点“本站无货”。";
        return;
      }
      if (total > group.total - group.collected + previous) {
        message.textContent = `本站最多还可登记 ${group.total - group.collected + previous} SCU，请核对箱数。`;
        return;
      }
      state.done[actionId] = true;
      state.pickupBoxes[actionId] = boxes;
    }
    save();
    renderRoute();
  });

  $("#routePanel").addEventListener("change", (event) => {
    const input = event.target.closest("[data-action-id]");
    if (!input) return;
    const actionId = input.dataset.actionId;
    if (input.checked) {
      state.done[actionId] = true;
      const action = state.plan?.actions.find((item) => item.id === actionId);
      history.push(actionId);
      showToast(action ? `${action.kind === "load" ? "装货" : "卸货"}已记录：${action.shipment.commodity}` : "已记录", actionId);
    } else {
      delete state.done[actionId];
    }
    save();
    renderRoute();
  });

  $("#routePanel").addEventListener("click", (event) => {
    if (event.target.closest("[data-route-next]")) {
      const next = routeProgress().actions.find((action) => !state.done[action.id]);
      if (!next) return;
      const selector = CSS.escape(next.id);
      const action = $(`[data-pickup-form="${selector}"], [data-action-id="${selector}"]`);
      if (!action) return;
      const details = action.closest(".route-stop");
      if (details) details.open = true;
      (action.closest(".stop-action") || action).scrollIntoView({ behavior: "smooth", block: "center" });
      const focusTarget = action.querySelector("input") || action;
      setTimeout(() => (focusTarget.disabled ? details?.querySelector("summary") : focusTarget)?.focus({ preventScroll: true }), 180);
      return;
    }
    if (event.target.closest("[data-reset-progress]")) {
      if (!Object.keys(state.done).length) return;
      if (!confirm("清空本趟的打勾和取货箱数记录？路线将恢复原来的停靠点。")) return;
      state.done = {};
      state.pickupBoxes = {};
      history = [];
      save();
      renderRoute();
    }
  });

  $("#freightToast").addEventListener("click", (event) => {
    const button = event.target.closest("[data-undo-action]");
    if (!button) return;
    delete state.done[button.dataset.undoAction];
    save();
    renderRoute();
    $("#freightToast").hidden = true;
  });

  renderAll();
})();
