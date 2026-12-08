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
  const SIZES = window.FreightCore.BOX_SIZES;
  const SHIPS = window.FreightCore.CARGO_SHIPS;
  const shipById = id => SHIPS.find(ship => ship.id === id);
  const pickupChoices = new WeakMap();
  const SYSTEMS = { stanton: "斯坦顿", pyro: "派罗", nyx: "尼克斯" };
  const STORAGE_KEY = "xinghang-freight-planner-v1";
  const COMMODITIES = (DATA.commodities || []).slice().sort((a, b) => a.zh.localeCompare(b.zh, "zh-CN"));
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
  let routeComparison = null;
  const importDrafts = new Map();
  let photoImportRevision = 0;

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
      shipId: "",
      manualCapacity: 640,
      gridLoads: {},
      mode: "interleaved",
      allowRepeatStops: false,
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
      const canRestorePlan = hasCompleteCargo(contracts) || Object.keys(saved.done || {}).length > 0;
      const plan = canRestorePlan && saved.plan?.ok ? saved.plan : null;
      const ship = shipById(saved.shipId);
      const lastStop = plan && !plan.originId
        ? plan.steps.findLast(step => step.actions.some(action => saved.done?.[action.id]))
        : null;
      if (plan && !plan.originId) plan.originId = saved.currentId;
      return {
        currentId: lastStop?.locationId || (LOCATION_BY_ID.has(saved.currentId) ? saved.currentId : ""),
        capacity: ship?.capacity || (Number(saved.capacity) > 0 ? Number(saved.capacity) : 640),
        shipId: ship?.id || "",
        manualCapacity: Number(saved.manualCapacity) > 0 ? Number(saved.manualCapacity) : Number(saved.capacity) || 640,
        gridLoads: saved.gridLoads || {},
        mode: saved.mode === "all" ? "all" : "interleaved",
        allowRepeatStops: saved.allowRepeatStops === true,
        contracts,
        plan,
        planStale: canRestorePlan && (
          Boolean(saved.planStale) ||
          Boolean(saved.allowRepeatStops !== true && saved.plan?.steps?.some((step, index, steps) =>
            steps.slice(0, index).some((previous) => previous.locationId === step.locationId)
          ))
        ),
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

  function contractSummaryText(contract, index) {
    const commodities = [...new Set(
      (usesContractTotal(contract) ? [contract.commodity] : contract.cargo.map((cargo) => cargo.commodity))
        .map((name) => String(name || "").trim())
        .filter(Boolean),
    )];
    const commodityText = commodities.length > 2
      ? `${commodities.slice(0, 2).join("、")}等${commodities.length}种`
      : commodities.join("、") || "未填货物";
    return `${contractLabel(contract, index)} · ${CONTRACT_KINDS[contract.kind].label} · ${commodityText} · ${contractTotalText(contract)}`;
  }

  function findContract(id) {
    return importDrafts.get(id)?.contract || state.contracts.find((contract) => contract.id === id);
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
      <div class="location-control"><input class="location-input" type="text" value="${escape(locationLabel(location))}" placeholder="搜索中文或 English" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false"><button class="field-clear" type="button" aria-label="清空地点">×</button><svg class="freight-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 6 4.5 4 4.5-4"/></svg></div>
      <input type="hidden" data-location-id value="${escape(selectedId || "")}">
      <div class="location-results" role="listbox" hidden></div>
    </div>`;
  }

  function commodityFieldHtml(scope, id, value) {
    const inputId = escape(`freight-commodity-${scope}-${id}`);
    return `<div class="commodity-field">
      <label for="${inputId}">货物中文名 / 类别</label>
      <div class="location-control commodity-control">
        <input id="${inputId}" type="text" data-${scope}-commodity autocomplete="off" value="${escape(value)}" placeholder="搜索货物中文名" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${inputId}-options">
        <button class="field-clear" type="button" aria-label="清空货物">×</button>
        <button class="commodity-toggle" type="button" aria-label="货物列表" aria-expanded="false" aria-controls="${inputId}-options"><svg class="freight-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 6 4.5 4 4.5-4"/></svg></button>
      </div>
      <div id="${inputId}-options" class="location-results commodity-results" role="listbox" aria-label="货物建议" hidden></div>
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
        ${commodityFieldHtml("cargo", cargo.id, cargo.commodity)}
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
    const started = recordedActions().some(action => (action.shipment.pickupGroup || action.shipment.contractId) === contract.id);
    return `<article class="contract-card" data-contract-id="${escape(contract.id)}">
      <details data-contract-editor ${contract.collapsed ? "" : "open"}>
      <summary class="contract-disclosure"><strong data-contract-summary>${escape(contractSummaryText(contract, index))}</strong><span class="disclosure-label" aria-hidden="true"></span></summary>
      ${started ? '<p class="planner-message">已有装卸记录，合同已锁定</p>' : ""}
      <div class="contract-editor-body" ${started ? "inert" : ""}>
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
        ${commodityFieldHtml("contract", contract.id, contract.commodity)}
        <label>合同总量 SCU<input type="number" min="1" step="1" inputmode="numeric" data-contract-scu value="${contract.totalScu || ""}"></label>
      </div>` : ""}
      <div class="cargo-list">${contract.cargo.length ? contract.cargo.map((cargo, cargoIndex) => cargoCardHtml(contract, cargo, cargoIndex)).join("") : '<p class="cargo-empty">这份合同还没有货物。点击下方按钮添加一段。</p>'}</div>
      <div class="cargo-card-foot"><span>${contractTotalText(contract)}</span><button class="add-cargo" type="button" data-action="add-cargo">${addCargoLabel(contract)}</button><button class="mini-action" type="button" data-action="collapse-contract">收起合同</button></div>
      </div></details>
    </article>`;
  }

  function renderContracts() {
    const confirmed = state.contracts.length
      ? state.contracts.map(contractCardHtml).join("")
      : importDrafts.size ? "" : '<div class="contract-empty"><strong>当前没有合同</strong><p>点击“添加合同”录入下一份货运任务。</p></div>';
    const drafts = [...importDrafts.values()].map(({ contract }, index) =>
      contractCardHtml(contract, state.contracts.length + index)).join("");
    $("#contractList").innerHTML = confirmed + drafts;
    for (const { contract, source, text, preview } of importDrafts.values()) {
      const card = $(`[data-contract-id="${CSS.escape(contract.id)}"]`, $("#contractList"));
      card.insertAdjacentHTML("afterbegin", `<div class="ocr-draft-head"><strong>待确认</strong><small>${escape(source)}</small></div>`);
      card.insertAdjacentHTML("beforeend", `
        <details class="ocr-draft-text"><summary>${preview ? "原图与识别文字" : "查看输入原文"}</summary>
          ${preview ? `<img src="${escape(preview)}" alt="${escape(source)}" loading="lazy">` : ""}
          <pre>${escape(text || "未识别到文字")}</pre>
        </details>
        <div class="ocr-draft-actions">
          <p class="planner-message error" data-ocr-error role="status"></p>
          <button class="mini-action" type="button" data-action="confirm-import-contract">确认加入行程</button>
        </div>`);
    }
  }

  function renderCurrent() {
    $("#currentLocationField").innerHTML = locationFieldHtml({ scope: "current" }, state.currentId);
  }

  function renderSetupSummary() {
    const location = locationById(state.currentId);
    const locationText = location ? locationLabel(location) : "未设置当前位置";
    const capacityText = Number(state.capacity) > 0 ? `${state.capacity} SCU` : "未设置载货量";
    const ship = shipById(state.shipId);
    $("#tripSetupSummary").textContent = [locationText, ship?.name, capacityText].filter(Boolean).join(" · ");
    const setup = $("#tripSetup");
    if (!setup.dataset.initialized) {
      setup.open = !(state.currentId && Number(state.capacity) > 0);
      setup.dataset.initialized = "true";
    }
  }

  function renderAll() {
    $("#freightVersion").textContent = `${window.XINGHANG_CONFIG.gameVersion} · ${PICK_LOCATIONS.length} 个地点 · ${COMMODITIES.length} 种货物`;
    renderShipChoice();
    const modeInput = $(`input[name="freightMode"][value="${state.mode}"]`);
    if (modeInput) modeInput.checked = true;
    $("#allowRepeatStops").checked = state.allowRepeatStops;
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
  }

  function renderShipChoice() {
    $("#freightShip").value = state.shipId || "";
    $("#freightCapacity").value = state.capacity;
    $("#freightCapacity").readOnly = Boolean(shipById(state.shipId));
  }

  function markStale(contractId) {
    if (importDrafts.has(contractId)) return;
    clearRouteComparison();
    const message = $("#plannerMessage");
    message.textContent = "";
    if (!hasCompleteCargo(state.contracts) && !recordedActions().length) {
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
    renderOnboard();
    renderShipGrid();
    save();
  }

  function clearRouteComparison() {
    routeComparison = null;
    $("#routeComparison").hidden = true;
    $("#routeComparison").innerHTML = "";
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
    results.scrollTop = 0;
    input.setAttribute("aria-expanded", "true");
  }

  function closeField(input) {
    const field = input.closest(".freight-location");
    field.querySelector(".location-results").hidden = true;
    input.setAttribute("aria-expanded", "false");
  }

  function setCommodityResults(field, open) {
    $(".commodity-results", field).hidden = !open;
    const input = $("input", field);
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", String(open));
    $(".commodity-toggle", field).setAttribute("aria-expanded", String(open));
  }

  function closeCommodityResults(except) {
    $$('.commodity-field:has(.commodity-results:not([hidden]))').forEach((field) => {
      if (field !== except) setCommodityResults(field, false);
    });
  }

  function openCommodityResults(input, query = input.value) {
    const field = input.closest(".commodity-field");
    closeCommodityResults(field);
    closeLocationResults();
    const key = normalize(query);
    const matches = COMMODITIES.filter((commodity) => normalize(commodity.zh).includes(key) || normalize(commodity.en).includes(key));
    $(".commodity-results", field).innerHTML = matches.length
      ? matches.map((commodity, index) => `<div id="${escape(input.id)}-option-${index}" class="location-option" role="option" aria-selected="false" data-commodity-name="${escape(commodity.zh)}"><strong>${escape(commodity.zh)}</strong><small>${escape(commodity.en)}</small></div>`).join("")
      : '<div class="location-empty">没有匹配的货物，可以保留输入的名称。</div>';
    setCommodityResults(field, true);
  }

  function saveCommodity(input) {
    const contractCard = input.closest(".contract-card");
    const contract = findContract(contractCard?.dataset.contractId);
    const cargoCard = input.closest(".cargo-card");
    const item = cargoCard ? findCargo(contract?.id, cargoCard.dataset.cargoId) : contract;
    if (item) {
      item.commodity = canonicalCommodity(input.value);
      contractFooterTotal(contractCard, contract);
      markStale(contract.id);
    }
  }

  function pickCommodity(field, option) {
    const input = $("input", field);
    input.value = option.dataset.commodityName;
    saveCommodity(input);
    setCommodityResults(field, false);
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
    markStale(field.dataset.contractId);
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
    const index = $$(".contract-card", $("#contractList")).indexOf(card);
    foot.textContent = contractTotalText(contract);
    summary.textContent = contractSummaryText(contract, index);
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
    state.contracts.forEach((contract) => { contract.collapsed = true; });
    state.contracts.push(newContract());
    renderContracts();
    markStale();
    const summary = $$(".contract-card")[state.contracts.length - 1].querySelector("summary");
    summary.focus({ preventScroll: true });
    summary.scrollIntoView({ block: "start" });
  }

  function addCargo(contract) {
    const previous = contract.kind === "one-to-many" ? contract.cargo.at(-1) : null;
    const cargo = newCargo(previous ? {
      commodity: previous.commodity,
      scu: previous.scu,
      boxes: previous.boxes,
    } : {});
    for (const side of CONTRACT_KINDS[contract.kind].shared) {
      cargo[side] = sharedLocationId(contract, side);
    }
    contract.cargo.push(cargo);
    renderContracts();
    markStale(contract.id);
  }

  function duplicateCargo(contract, cargo) {
    contract.cargo.push(newCargo({ ...cargo, id: uid(), boxes: { ...cargo.boxes } }));
    renderContracts();
    markStale(contract.id);
  }

  function setContractKind(contract, kind) {
    if (!CONTRACT_KINDS[kind] || contract.kind === kind) return;
    contract.kind = kind;
    normalizeContractRoute(contract);
    renderContracts();
    markStale(contract.id);
  }

  function removeCargo(contract, cargo) {
    contract.cargo = contract.cargo.filter((line) => line.id !== cargo.id);
    renderContracts();
    markStale(contract.id);
  }

  function removeContract(contract) {
    const draft = importDrafts.get(contract.id);
    if (draft) {
      if (draft.preview) URL.revokeObjectURL(draft.preview);
      importDrafts.delete(contract.id);
      renderContracts();
      return;
    }
    state.contracts = state.contracts.filter((item) => item.id !== contract.id);
    renderContracts();
    markStale();
  }

  function validateAndBuildShipments(draft) {
    const errors = [];
    if (!draft && !state.currentId) errors.push("请选择当前位置。");
    if (!draft && (!Number.isInteger(state.capacity) || state.capacity <= 0)) errors.push("请填写大于 0 的整数载货量。");
    const shipments = [];
    (draft ? [draft] : state.contracts).forEach((contract, contractIndex) => {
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
    if (draft) return { errors, shipments };
    const recorded = recordedActions();
    const done = new Set(recorded.map(action => action.id));
    const deliveredGroups = new Set(recorded.filter(action => action.kind === "unload").map(action => action.shipment.pickupGroup).filter(Boolean));
    const groups = state.plan ? routeProgress().groups : new Map();
    const remaining = shipments.filter(shipment => !done.has(`unload:${shipment.id}`) && !deliveredGroups.has(shipment.pickupGroup));
    for (const shipment of remaining) {
      const group = groups.get(shipment.pickupGroup);
      shipment.onboard = done.has(`load:${shipment.id}`) || Boolean(group && group.collected >= group.total);
    }
    return { errors, shipments: remaining };
  }

  async function importPhotos(files) {
    const button = $("#importFreightPhotos");
    const status = $("#freightOcrStatus");
    if (button.disabled || !files.length) return;
    const revision = photoImportRevision;
    button.disabled = true;
    status.className = "planner-message freight-ocr-status loading";
    status.textContent = "正在准备识别…";
    let worker;
    const failures = [];
    const drafts = [];
    try {
      worker = await window.FreightOcr.createWorker();
      for (const [index, file] of files.entries()) {
        if (revision !== photoImportRevision) return;
        status.textContent = `正在识别第 ${index + 1} / ${files.length} 张照片…`;
        try {
          const { draft, text, preview } = await window.FreightOcr.recognize(worker, file, DATA);
          drafts.push({ contract: newContract(draft || {}), filename: file.name, preview, text });
        } catch (error) {
          failures.push(`${file.name}：${error.message || "识别失败"}`);
        }
      }
    } catch (error) {
      failures.push(error.message || "无法启动照片识别，请检查网络后重试。");
    } finally {
      button.disabled = false;
      if (worker) worker.terminate().catch(console.error);
    }
    if (revision !== photoImportRevision) return;
    for (const { contract, filename, preview, text } of drafts) {
      importDrafts.set(contract.id, { contract, source: filename, text, preview: URL.createObjectURL(preview) });
    }
    status.className = `planner-message freight-ocr-status ${failures.length ? "error" : "success"}`;
    status.textContent = [
      drafts.length ? `生成 ${drafts.length} 份草稿，请核对后加入行程。` : "",
      ...failures,
    ].filter(Boolean).join(" ");
    if (drafts.length) {
      renderContracts();
      const card = $(`[data-contract-id="${CSS.escape(drafts[0].contract.id)}"]`);
      card.scrollIntoView({ block: "start" });
    }
  }

  function importContractText(event) {
    event.preventDefault();
    const input = $("#freightContractText");
    const error = $("#freightTextError");
    const text = input.value.trim();
    const draft = window.FreightOcr.parse(text, DATA);
    if (!draft) {
      error.textContent = "没找到可解析的货运目标，请粘贴包含货量（例如 0/14 SCU）的完整目标。";
      return;
    }
    const contract = newContract(draft);
    importDrafts.set(contract.id, { contract, source: "合同文字", text });
    event.currentTarget.reset();
    error.textContent = "";
    event.currentTarget.hidden = true;
    $("#importFreightText").setAttribute("aria-expanded", "false");
    const status = $("#freightOcrStatus");
    if (!$("#importFreightPhotos").disabled) {
      status.className = "planner-message freight-ocr-status success";
      status.textContent = "已生成草稿，请核对后加入行程。";
    }
    renderContracts();
    const summary = $(`[data-contract-id="${CSS.escape(contract.id)}"] summary`, $("#contractList"));
    summary.focus({ preventScroll: true });
    summary.scrollIntoView({ block: "start" });
  }

  function confirmImportContract(contract, card) {
    const { errors, shipments } = validateAndBuildShipments(contract);
    const issue = errors[0] || (shipments.some(line => line.commodity === "未命名货物") ? "请核对并填写货物名称。" : "");
    if (issue) {
      $("[data-ocr-error]", card).textContent = issue;
      return;
    }
    const { preview } = importDrafts.get(contract.id);
    if (preview) URL.revokeObjectURL(preview);
    importDrafts.delete(contract.id);
    contract.collapsed = true;
    const [existing] = state.contracts;
    if (state.contracts.length === 1 && !state.plan && !existing.name && !existing.commodity &&
        !existing.totalScu && existing.kind === "one-to-one" && existing.cargo.length === 1 &&
        existing.cargo.every(line => !line.from && !line.to && !line.commodity && !line.scu && !cargoBoxScu(line))) {
      state.contracts = [];
    }
    state.contracts.push(contract);
    renderContracts();
    markStale();
    $("#freightOcrStatus").textContent = importDrafts.size
      ? `合同已加入行程，还有 ${importDrafts.size} 份草稿待确认。`
      : "合同已加入行程，可以重新计算路线。";
    $(`[data-contract-id="${CSS.escape(contract.id)}"] summary`, $("#contractList"))?.focus();
  }

  function recordedActions() {
    return [...(state.plan?.recordedActions || []), ...(state.plan?.actions || [])]
      .filter(action => state.done[action.id]);
  }

  function planRemaining(shipments, mode) {
    const options = { currentId: state.currentId, capacity: Number(state.capacity), allowRepeatStops: state.allowRepeatStops, mode, shipments };
    const result = shipments.length ? CORE.plan(options)
      : { ok: true, mode, steps: [], actions: [], totalMeters: 0, totalScu: 0 };
    return result.ok ? { ...result, originId: state.currentId, recordedActions: recordedActions() } : result;
  }

  function showValidationError(errors) {
    const message = $("#plannerMessage");
    message.className = "planner-message error";
    message.textContent = `${errors[0]}${errors.length > 1 ? ` 另有 ${errors.length - 1} 项待修正。` : ""}`;
  }

  async function calculateRoute(calculate) {
    const generate = $("#planFreightRoute");
    const compare = $("#compareFreightRoutes");
    if (generate.disabled) return;
    generate.disabled = compare.disabled = true;
    const message = $("#plannerMessage");
    message.className = "planner-message loading";
    message.textContent = "正在计算路线…";
    try {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      calculate();
    } catch (error) {
      console.error(error);
      showValidationError(["路线计算失败，请重试。"]);
    } finally {
      message.classList.remove("loading");
      generate.disabled = compare.disabled = false;
    }
  }

  function compareRoutes() {
    const { errors, shipments } = validateAndBuildShipments();
    if (errors.length) {
      showValidationError(errors);
      return;
    }
    routeComparison = {
      all: planRemaining(shipments, "all"),
      interleaved: planRemaining(shipments, "interleaved"),
    };
    const feasible = Object.values(routeComparison).filter((route) => route.ok);
    const shortest = feasible.length ? Math.min(...feasible.map((route) => route.totalMeters)) : null;
    const container = $("#routeComparison");
    container.innerHTML = `<p class="route-comparison-note">按当前合同、载货量和当前位置估算；选择后生成装卸清单。</p>${[
      ["all", "先取齐再送"], ["interleaved", "边取边送"],
    ].map(([mode, label]) => {
      const route = routeComparison[mode];
      const recommended = route.ok && route.totalMeters === shortest;
      const detail = route.ok
        ? `${escape(formatDistance(route.totalMeters))} · ${route.steps.length} 个停靠点${recommended ? ' · <span class="recommended">距离最短</span>' : ""}`
        : `无法规划：${escape(route.error)}`;
      return `<div class="route-comparison-option"><div><strong>${label}</strong><small>${detail}</small></div>${route.ok ? `<button class="secondary-button" type="button" data-use-route="${mode}">使用路线</button>` : ""}</div>`;
    }).join("")}`;
    container.hidden = false;
    $("#plannerMessage").textContent = "";
  }

  function applyRoute(result) {
    const message = $("#plannerMessage");
    state.mode = result.mode;
    $(`input[name="freightMode"][value="${result.mode}"]`).checked = true;
    clearRouteComparison();
    state.plan = result;
    state.planStale = false;
    history = [];
    $("#freightToast").hidden = true;
    $("#tripSetup").open = false;
    state.contracts.forEach((contract) => { contract.collapsed = true; });
    renderContracts();
    message.className = "planner-message success";
    message.textContent = `已找到 ${result.steps.length} 个停靠点的路线。`;
    save();
    renderRoute({ reveal: true });
    $("#plannerInputs").open = false;
    $("#routePanel").scrollIntoView({ behavior: "instant", block: "start" });
  }

  function planRoute() {
    const { errors, shipments } = validateAndBuildShipments();
    if (errors.length) {
      showValidationError(errors);
      return;
    }
    const result = planRemaining(shipments, state.mode);
    if (!result.ok) {
      const message = $("#plannerMessage");
      message.className = "planner-message error";
      message.textContent = result.error;
      return;
    }
    applyRoute(result);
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
    return CORE.updatePickupProgress(state.plan, state.done, state.pickupBoxes, state.plan.originId || state.currentId);
  }

  function groupDelivered(groupId) {
    return recordedActions().some((action) =>
      action.shipment.pickupGroup === groupId && action.kind === "unload"
    );
  }

  function onboardCargo() {
    const items = new Map();
    const recorded = recordedActions();
    const done = new Set(recorded.map(action => action.id));
    const deliveredGroups = new Set(recorded.filter(action => action.kind === "unload").map(action => action.shipment.pickupGroup));
    for (const action of recorded) {
      if (action.kind !== "load") continue;
      const shipment = action.shipment;
      if (shipment.pickupGroup ? deliveredGroups.has(shipment.pickupGroup) : done.has(`unload:${shipment.id}`)) continue;
      const id = shipment.pickupGroup || shipment.id;
      const scu = shipment.pickupGroup ? cargoBoxScu({ boxes: state.pickupBoxes[action.id] }) : shipment.scu;
      const item = items.get(id) || { shipment, scu: 0 };
      item.scu += scu;
      items.set(id, item);
    }
    return [...items.values()].filter(item => item.scu > 0);
  }

  function cargoGrid(ship) {
    const recorded = recordedActions();
    const unloaded = new Set(recorded.filter(action => action.kind === "unload").map(action =>
      action.shipment.pickupGroup || action.shipment.id));
    return recorded.filter(action => action.kind === "load").flatMap(action => {
      const { shipment } = action;
      if (unloaded.has(shipment.pickupGroup || shipment.id)) return [];
      const boxes = shipment.pickupGroup ? state.pickupBoxes[action.id] : shipment.boxes;
      const scu = shipment.pickupGroup ? cargoBoxScu({ boxes }) : shipment.scu;
      if (!scu) return [];
      const saved = state.gridLoads?.[action.id];
      return [{ action, scu, placements: saved?.shipId === ship.id ? saved.placements : null }];
    });
  }

  function suggestGridLoad(action, boxes, zoneId) {
    const ship = shipById(state.shipId);
    if (!ship || !cargoBoxScu({ boxes })) return null;
    const otherCargo = cargoGrid(ship).filter(item => item.action.id !== action.id);
    if (!zoneId && otherCargo.some(item => !item.placements)) return null;
    return window.FreightCore.packCargoBoxes(ship, otherCargo.flatMap(item => item.placements || []), boxes, {
      deliveryKey: cargoDeliveryKey(action.shipment), zoneId,
    });
  }

  function gridPlacementText(ship, placements) {
    return ship.zones.flatMap(zone => {
      const boxes = placements.filter(box => box.zone === zone.id);
      if (!boxes.length) return [];
      const counts = Object.fromEntries(SIZES.map(size => [size, boxes.filter(box => box.size === size).length]));
      return [`${zone.label} ${cargoBoxText({ boxes: counts })}`];
    }).join("；");
  }

  function gridLoadText(action, boxes, zoneId) {
    if (!cargoBoxScu({ boxes })) return "填写箱型后可计算摆位。";
    const placements = suggestGridLoad(action, boxes, zoneId);
    if (!placements) return "暂算不出摆位。请检查剩余空间，或选定区域并核对实际空位。";
    const ship = shipById(state.shipId);
    const untracked = zoneId && cargoGrid(ship).some(item => item.action.id !== action.id && !item.placements);
    return `建议装入 ${gridPlacementText(ship, placements)}${untracked ? " · 请核对未定位货物占用的空间" : ""}`;
  }

  function gridLoadHtml(action, boxes) {
    const ship = shipById(state.shipId);
    if (!ship) return "";
    const saved = state.gridLoads?.[action.id];
    const canUpdate = state.done[action.id] && !action.shipment.pickupGroup && !state.done[`unload:${action.shipment.id}`] && cargoBoxScu({ boxes });
    if (state.done[`unload:${action.shipment.id}`] && !action.shipment.pickupGroup) return "";
    return `<div class="grid-advice" data-grid-load="${escape(action.id)}">
      <p data-grid-suggestion aria-live="polite">${escape(state.done[action.id] && saved?.shipId === ship.id && saved.placements
        ? `已装入 ${gridPlacementText(ship, saved.placements)}` : gridLoadText(action, boxes))}</p>
      <select data-grid-zone aria-label="装货区域"><option value="">自动选区</option>${ship.zones.map(zone =>
        `<option value="${escape(zone.id)}" ${saved?.shipId === ship.id && saved.zoneId === zone.id ? "selected" : ""}>${escape(zone.label)}</option>`).join("")}</select>
      ${canUpdate ? '<button class="mini-action" type="button" data-save-grid-location>更新摆位</button>' : ""}
    </div>`;
  }

  function gridUnloadHtml(action) {
    const ship = shipById(state.shipId);
    if (!ship) return "";
    const key = action.shipment.pickupGroup || action.shipment.id;
    const loads = recordedActions().filter(item => item.kind === "load" &&
      (item.shipment.pickupGroup || item.shipment.id) === key &&
      (!item.shipment.pickupGroup || cargoBoxScu({ boxes: state.pickupBoxes[item.id] })));
    if (!loads.length) return "";
    const placements = loads.flatMap(item => {
      const saved = state.gridLoads?.[item.id];
      return saved?.shipId === ship.id ? saved.placements || [] : [];
    });
    const missing = loads.some(item => state.gridLoads?.[item.id]?.shipId !== ship.id || !state.gridLoads[item.id].placements);
    const blocked = !state.done[action.id] && cargoGrid(ship).some(item =>
      (item.action.shipment.pickupGroup || item.action.shipment.id) !== key && item.placements?.some(upper =>
        placements.some(lower => upper.zone === lower.zone &&
          upper.position[2] >= lower.position[2] + lower.dimensions[2] &&
          [0, 1].every(axis => upper.position[axis] < lower.position[axis] + lower.dimensions[axis] &&
            lower.position[axis] < upper.position[axis] + upper.dimensions[axis]))));
    const instructions = [
      placements.length ? `从 ${gridPlacementText(ship, placements)} 卸货` : "",
      missing ? "有货物未登记位置" : "",
      blocked ? "上方有其他批次的货箱，卸货前需移开" : "",
    ].filter(Boolean).join(" · ");
    return `<small class="grid-advice">${escape(instructions)}</small>`;
  }

  function renderShipGrid() {
    const container = $("#freightShipGrid");
    const ship = shipById(state.shipId);
    container.hidden = !ship;
    if (!ship) return;
    const cargo = cargoGrid(ship);
    const placements = cargo.flatMap(item => item.placements || []);
    const missingScu = cargo.reduce((sum, item) => sum + (item.placements ? 0 : item.scu), 0);
    container.innerHTML = `<strong>${escape(ship.name)} · 货物网格</strong>
      <div class="ship-zones">${ship.zones.map(zone => {
        const loaded = placements.filter(box => box.zone === zone.id);
        const used = loaded.reduce((sum, box) => sum + box.size, 0);
        const capacity = zone.dimensions.reduce((volume, length) => volume * length, 1);
        return `<div><b>${escape(zone.label)}</b><small>${used} / ${capacity} SCU</small></div>`;
      }).join("")}</div>
      ${missingScu ? `<small>${missingScu} SCU 未登记位置，网格空位仅供参考。</small>` : ""}`;
  }

  function recordGridLoad(action, boxes, editor) {
    if (!shipById(state.shipId)) return;
    const zoneId = editor?.querySelector("[data-grid-zone]")?.value;
    state.gridLoads ||= {};
    state.gridLoads[action.id] = { shipId: state.shipId, zoneId, placements: suggestGridLoad(action, boxes, zoneId) };
  }

  function cargoDeliveryKey(shipment) {
    return JSON.stringify([shipment.to, shipment.pickupGroup || shipment.contractId || shipment.id]);
  }

  function readyDeliveryStops(plan) {
    const stops = new Map();
    if (!plan || state.planStale) return stops;
    const pending = new Set(plan.actions
      .filter(action => action.kind === "load" && !state.done[action.id])
      .map(action => cargoDeliveryKey(action.shipment)));
    for (const step of plan.steps) {
      for (const action of step.actions) {
        if (action.kind !== "unload" || state.done[action.id]) continue;
        const key = cargoDeliveryKey(action.shipment);
        const group = plan.groups.get(action.shipment.pickupGroup);
        if (pending.has(key) || (group && group.collected < group.total)) continue;
        stops.set(key, stops.has(key) && stops.get(key) !== step ? null : step);
      }
    }
    return stops;
  }

  function cargoPlacementHtml(shipment, onboard, deliveryStops) {
    const commodity = normalize(canonicalCommodity(shipment.commodity));
    if (!commodity || shipment.commodity === "未命名货物" || !shipment.to) return "";
    const together = new Set();
    const separate = new Set();
    const key = cargoDeliveryKey(shipment);
    const deliveryStop = deliveryStops.get(key);
    for (const { shipment: loaded } of onboard) {
      if (loaded === shipment || !loaded.to || normalize(canonicalCommodity(loaded.commodity)) !== commodity) continue;
      const loadedKey = cargoDeliveryKey(loaded);
      if ((shipment.pickupGroup && loadedKey === key) || (deliveryStop && deliveryStops.get(loadedKey) === deliveryStop)) {
        together.add(loaded.contractName);
      } else {
        separate.add(`${loaded.contractName}（${locationLabel(locationById(loaded.to))}）`);
      }
    }
    return [
      separate.size ? `<small class="cargo-placement separate">需要区分 · 与 ${escape([...separate].join("、"))} 分开放</small>` : "",
      together.size ? `<small class="cargo-placement">无需区分 · 可与 ${escape([...together].join("、"))} 放一起</small>` : "",
    ].join("");
  }

  function renderOnboard(onboard = onboardCargo(), deliveryStops = readyDeliveryStops(state.plan?.ok && !state.planStale ? routeProgress() : null)) {
    const total = onboard.reduce((sum, item) => sum + item.scu, 0);
    $("#freightOnboard").innerHTML = `<p>当前位置 · ${escape(locationLabel(locationById(state.currentId)) || "未设置")}</p>
      <p>船上货物 · <strong>${total} / ${state.capacity} SCU</strong></p>
      ${onboard.length ? `<ul>${onboard.map(({ shipment, scu }) =>
        `<li>${escape(shipment.contractName)} · ${escape(shipment.commodity)} · ${scu} SCU · ${escape(locationLabel(locationById(shipment.to)))}${cargoPlacementHtml(shipment, onboard, deliveryStops)}</li>`).join("")}</ul>` : ""}`;
  }

  function recordStop(actionId) {
    const step = state.plan.steps.find(item => item.actions.some(action => action.id === actionId));
    if (!step) return;
    state.currentId = step.locationId;
    renderCurrent();
    renderSetupSummary();
  }

  function pickupFormHtml(action, group, placement) {
    const boxes = state.pickupBoxes[action.id];
    const recorded = Boolean(state.done[action.id] && boxes);
    const total = recorded ? cargoBoxScu({ boxes }) : 0;
    const locked = groupDelivered(action.shipment.pickupGroup);
    return `<form class="pickup-form" data-pickup-form="${escape(action.id)}">
      <fieldset ${locked ? "disabled" : ""}>
        <div class="pickup-heading">
          <p>${escape(actionDescription(action).title)} <small>已取 ${group.collected}/${group.total} SCU</small></p>
          <select class="pickup-method" aria-label="录入方式" data-pickup-method><option value="total">推算箱型</option><option value="manual" ${recorded ? "selected" : ""}>手动填箱数</option></select>
        </div>
        ${placement}
        <fieldset data-total-entry ${recorded ? "hidden disabled" : ""}>
          <div class="pickup-criteria">
            <label>本站 SCU<input data-pickup-total type="number" inputmode="numeric" min="1" step="1" max="${group.total - group.collected + total}" placeholder="总量"></label>
            ${SIZES.map((size, index) => `<div class="pickup-group" ${index ? "hidden" : ""}><label>${"ABCDEF"[index]} 组箱数<input data-pickup-count type="number" inputmode="numeric" min="1" step="1" ${index ? "disabled" : ""}></label>${index ? `<button class="mini-action pickup-remove" type="button" data-remove-pickup-group aria-label="移除 ${"ABCDEF"[index]} 组">×</button>` : ""}</div>`).join("")}
            <button class="mini-action" type="button" data-add-pickup-group>＋ 加一组</button>
          </div>
          <p class="pickup-hint">同样大小的箱子算一组</p>
          <div data-combinations aria-live="polite"></div>
        </fieldset>
        <fieldset data-manual-entry ${recorded ? "" : "hidden disabled"}><legend>本站箱数</legend><div class="box-grid">${SIZES.map((size) => `<label><span>${size} SCU</span><input type="number" min="0" step="1" inputmode="numeric" name="${size}" value="${boxes?.[size] || ""}" placeholder="0"></label>`).join("")}</div></fieldset>
        ${gridLoadHtml(action, boxes)}
        <div class="pickup-footer"><output>${total ? `${total} SCU` : ""}</output>
        <button class="mini-action" type="submit" value="empty">本站无货</button>
        <button class="mini-action pickup-save" type="submit" value="save">${recorded ? "更新记录" : "记录取货"}</button>
        ${state.done[action.id] ? '<button class="mini-action" type="submit" value="undo" formnovalidate>撤销本站</button>' : ""}</div>
      </fieldset>
      <p class="planner-message error" data-pickup-message role="status"></p>
    </form>`;
  }

  function renderRoute({ reveal = false } = {}) {
    const onboard = onboardCargo();
    const plan = state.plan?.ok && !state.planStale ? routeProgress() : null;
    const deliveryStops = readyDeliveryStops(plan);
    renderOnboard(onboard, deliveryStops);
    renderShipGrid();
    const panel = $("#routePanel");
    const previousProgress = $(".route-progress-track span", panel)?.style.getPropertyValue("--progress");
    panel.classList.toggle("route-enter", reveal);
    if (!state.plan?.ok) {
      panel.innerHTML = '<div class="route-empty"><h2 id="routeTitle">等待规划</h2><p>填写当前位置和至少一段货物，即可生成装卸清单。</p></div>';
      return;
    }
    if (state.planStale) {
      panel.innerHTML = '<div class="route-empty"><h2 id="routeTitle">路线待重新计算</h2><p>新路线将从当前位置出发，保留已装卸记录。</p></div>';
      return;
    }
    const allActions = plan.actions;
    const hasUnknownPickups = allActions.some((action) => action.shipment.pickupGroup);
    const previousCount = state.plan.recordedActions?.length || 0;
    const doneCount = previousCount + allActions.filter((action) => state.done[action.id]).length;
    const actionCount = previousCount + allActions.length;
    const allDone = doneCount === actionCount;
    const activeStep = plan.steps.findIndex((step) => step.actions.some((action) => !state.done[action.id]));
    const nextAction = allActions.find((action) => !state.done[action.id]);
    const progress = actionCount ? Math.round((doneCount / actionCount) * 100) : 0;
    const fraction = progress / 100;
    const progressChanged = !reveal && previousProgress && Number(previousProgress) !== fraction;
    panel.innerHTML = `<div class="route-head">
      <div class="route-head-top"><div><h2 id="routeTitle">${plan.mode === "all" ? "先取齐再送" : "边取边送"}路线</h2><p>${allDone ? "全部装卸已完成。" : nextAction ? `下一步：${escape(actionDescription(nextAction).title)}` : "等待执行。"}</p></div><button class="route-next" type="button" data-route-next ${allDone ? "disabled" : ""}>下一步</button></div>
      <div class="route-stats"><div><small>估算距离</small><strong title="${Math.round(plan.totalMeters / 1000).toLocaleString("zh-CN")} km">${escape(formatDistance(plan.totalMeters))}</strong></div><div><small>停靠点</small><strong>${plan.steps.length}</strong></div><div><small>合同货物</small><strong>${plan.totalScu} SCU</strong></div></div>
      <div class="route-progress"><div class="route-progress-track"><span style="--progress:${fraction};--previous-progress:${Number(previousProgress) || 0}" ${progressChanged ? "data-progress-changed" : ""}></span></div><b>${doneCount}/${actionCount} · ${progress}%</b></div>
      ${hasUnknownPickups ? '<p class="route-notice">分站货量待确认，按合同总量预留舱位。取齐后整单交付。</p>' : ""}
      ${plan.partialStops ? '<p class="route-notice">这条路线仍有停靠点会在同站合同取齐前到达。请按合同分放，只交付已取齐的合同。</p>' : ""}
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
          const placement = action.kind === "load" && !state.done[action.id]
            ? cargoPlacementHtml(action.shipment, onboard, deliveryStops) : "";
          if (group && action.kind === "load") return pickupFormHtml(action, group, placement);
          const description = actionDescription(action);
          const checked = Boolean(state.done[action.id]);
          const blocked = action.kind === "unload" && !checked &&
            (group ? group.collected < group.total : !state.done[`load:${action.shipment.id}`]);
          const lockedLoad = action.kind === "load" && state.done[`unload:${action.shipment.id}`];
          const amount = action.shipment.pickupGroup && action.kind === "load" ? "待确认" : `${action.shipment.scu} SCU`;
          const grid = action.kind === "load" ? gridLoadHtml(action, action.shipment.boxes) : gridUnloadHtml(action);
          return `<div class="stop-action${checked ? " done" : ""}"><input type="checkbox" id="freight-action-${escape(action.id)}" data-action-id="${escape(action.id)}" ${checked ? "checked" : ""} ${blocked || lockedLoad ? "disabled" : ""}><label for="freight-action-${escape(action.id)}"><span class="action-kind${action.kind === "unload" ? " drop" : ""}">${action.kind === "load" ? "装" : "卸"}</span><strong>${escape(description.title)}</strong><small>${escape(description.detail)}${blocked ? group ? ` · 还差 ${group.total - group.collected} SCU` : " · 待装货" : ""}</small>${placement}</label><span class="action-scu">${amount}</span>${grid}</div>`;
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
      allowRepeatStops: false,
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
    clearRouteComparison();
    renderAll();
    save();
    planRoute();
  }

  $("#addFreightContract").addEventListener("click", addContract);
  $("#importFreightPhotos").addEventListener("click", () => $("#freightPhotos").click());
  $("#importFreightText").addEventListener("click", (event) => {
    const form = $("#freightTextForm");
    form.hidden = !form.hidden;
    event.currentTarget.setAttribute("aria-expanded", String(!form.hidden));
    if (!form.hidden) $("#freightContractText").focus();
  });
  $("#freightTextForm").addEventListener("submit", importContractText);
  $("#freightContractText").addEventListener("input", () => {
    $("#freightTextError").textContent = "";
  });
  $("#freightPhotos").addEventListener("change", (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    importPhotos(files);
  });
  $("#resetFreight").addEventListener("click", () => {
    if (!confirm("确认清空全部货运信息？当前位置、载货量设置、合同、路线及装卸记录都会重置。")) return;
    state = defaultState();
    photoImportRevision += 1;
    for (const { preview } of importDrafts.values()) {
      if (preview) URL.revokeObjectURL(preview);
    }
    importDrafts.clear();
    $("#freightTextForm").reset();
    $("#freightTextForm").hidden = true;
    $("#importFreightText").setAttribute("aria-expanded", "false");
    $("#freightTextError").textContent = "";
    $("#freightOcrStatus").textContent = "";
    $("#freightOcrStatus").className = "planner-message freight-ocr-status";
    history = [];
    clearTimeout(toastTimer);
    $("#freightToast").hidden = true;
    $("#plannerInputs").open = true;
    $("#tripSetup").open = true;
    $("#tripSetupMessage").textContent = "";
    markStale();
    renderAll();
  });
  $("#loadFreightExample").addEventListener("click", loadExample);
  $("#compareFreightRoutes").addEventListener("click", () => calculateRoute(compareRoutes));
  $("#planFreightRoute").addEventListener("click", () => calculateRoute(planRoute));
  $("#routeComparison").addEventListener("click", (event) => {
    const mode = event.target.closest("[data-use-route]")?.dataset.useRoute;
    const result = routeComparison?.[mode];
    if (result?.ok) applyRoute(result);
  });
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

  for (const ship of SHIPS) $("#freightShip").add(new Option(`${ship.name} · ${ship.capacity} SCU`, ship.id));
  $("#freightShip").addEventListener("change", (event) => {
    const ship = shipById(event.target.value);
    const previousCapacity = state.capacity;
    state.shipId = ship?.id || "";
    state.capacity = ship?.capacity || state.manualCapacity || 640;
    renderShipChoice();
    renderSetupSummary();
    if (state.capacity !== previousCapacity) markStale();
    else {
      renderRoute();
      save();
    }
  });
  $("#freightCapacity").addEventListener("input", (event) => {
    state.capacity = Number(event.target.value);
    state.manualCapacity = state.capacity;
    renderSetupSummary();
    markStale();
  });

  $$("input[name='freightMode']").forEach((input) => input.addEventListener("change", () => {
    state.mode = input.value;
    markStale();
  }));
  $("#allowRepeatStops").addEventListener("change", (event) => {
    state.allowRepeatStops = event.target.checked;
    markStale();
  });

  $("#contractList").addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const contractCard = button.closest(".contract-card");
    const cargoCard = button.closest(".cargo-card");
    const contract = findContract(contractCard?.dataset.contractId);
    if (!contract) return;
    const cargo = cargoCard ? findCargo(contract.id, cargoCard.dataset.cargoId) : null;
    if (button.dataset.action === "confirm-import-contract" && importDrafts.has(contract.id)) confirmImportContract(contract, contractCard);
    else if (button.dataset.action === "remove-contract") removeContract(contract);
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
    if (event.target.matches(".commodity-field input")) {
      saveCommodity(event.target);
      if (!event.isComposing) openCommodityResults(event.target);
      return;
    }
    const contractCard = event.target.closest(".contract-card");
    const cargoCard = event.target.closest(".cargo-card");
    const contract = findContract(contractCard?.dataset.contractId);
    if (!contract) return;
    if (event.target.matches("[data-contract-name]")) {
      contract.name = event.target.value;
      contractFooterTotal(contractCard, contract);
      markStale(contract.id);
      return;
    }
    if (event.target.matches("[data-contract-scu]")) {
      contract.totalScu = Number(event.target.value);
      contractFooterTotal(contractCard, contract);
      markStale(contract.id);
      return;
    }
    const cargo = cargoCard ? findCargo(contract.id, cargoCard.dataset.cargoId) : null;
    if (!cargo) return;
    if (event.target.matches("[data-cargo-scu]")) cargo.scu = event.target.value === "" ? null : Number(event.target.value);
    else if (event.target.matches("[data-box-size]")) {
      cargo.boxes[event.target.dataset.boxSize] = Math.max(0, Math.trunc(Number(event.target.value) || 0));
    }
    updateBoxUi(cargoCard, cargo);
    contractFooterTotal(contractCard, contract);
    markStale(contract.id);
  });

  $("#contractList").addEventListener("change", (event) => {
    if (event.target.matches("[data-quantity-mode]")) {
      const contract = findContract(event.target.closest(".contract-card").dataset.contractId);
      contract.totalOnly = event.target.value === "total";
      renderContracts();
      markStale(contract.id);
      $(`[data-contract-id="${CSS.escape(contract.id)}"] [data-quantity-mode]`)?.focus();
      return;
    }
    if (event.target.matches(".commodity-field input")) {
      event.target.value = canonicalCommodity(event.target.value);
    }
  });

  $("#contractList").addEventListener("compositionend", (event) => {
    if (event.target.matches(".commodity-field input")) {
      saveCommodity(event.target);
      openCommodityResults(event.target);
    }
  });

  $("#contractList").addEventListener("keydown", (event) => {
    const input = event.target;
    const field = input.closest(".commodity-field");
    if (!field || event.isComposing || event.keyCode === 229) return;
    const results = $(".commodity-results", field);
    if (event.key === "Escape" && !results.hidden) {
      event.preventDefault();
      setCommodityResults(field, false);
    } else if (input.matches("input") && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      if (results.hidden) openCommodityResults(input);
      const options = $$("[data-commodity-name]", results);
      if (!options.length) return;
      const current = options.findIndex((option) => option.getAttribute("aria-selected") === "true");
      const next = event.key === "ArrowDown"
        ? Math.min(current + 1, options.length - 1)
        : current < 0 ? options.length - 1 : Math.max(current - 1, 0);
      options[current]?.setAttribute("aria-selected", "false");
      options[next].setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", options[next].id);
      options[next].scrollIntoView({ block: "nearest" });
    } else if (input.matches("input") && event.key === "Enter" && !results.hidden) {
      event.preventDefault();
      const option = $('[aria-selected="true"]', results);
      if (option) pickCommodity(field, option);
      else {
        input.value = canonicalCommodity(input.value);
        setCommodityResults(field, false);
      }
    }
  });

  $("#contractList").addEventListener("mousedown", (event) => {
    if (event.target.closest("[data-commodity-name]")) event.preventDefault();
  });

  $("#contractList").addEventListener("focusout", (event) => {
    if (!event.target.matches(".commodity-field input")) return;
    const field = event.target.closest(".commodity-field");
    setTimeout(() => {
      if (!field.contains(document.activeElement)) setCommodityResults(field, false);
    }, 0);
  });

  document.addEventListener("focusin", (event) => {
    const commodityField = event.target.closest(".commodity-field");
    closeCommodityResults(commodityField);
    if (commodityField && event.target.matches("input")) openCommodityResults(event.target);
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
    markStale(field.dataset.contractId);
    openLocationResults(event.target, event.target.value);
  });

  document.addEventListener("keydown", (event) => {
    if (!event.target.matches(".location-input") || event.isComposing || event.keyCode === 229) return;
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

  document.addEventListener("compositionend", (event) => {
    if (event.target.matches(".location-input") && document.activeElement === event.target) {
      openLocationResults(event.target, event.target.value);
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
    const clear = event.target.closest(".field-clear");
    if (clear) {
      const input = $("input", clear.closest(".location-control"));
      input.value = "";
      input.focus({ preventScroll: true });
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    const commodityField = event.target.closest(".commodity-field");
    if (commodityField) {
      const input = $("input", commodityField);
      const results = $(".commodity-results", commodityField);
      const choice = event.target.closest("[data-commodity-name]");
      if (choice) pickCommodity(commodityField, choice);
      else if (event.target.closest(".commodity-toggle")) {
        if (results.hidden) openCommodityResults(input, "");
        else setCommodityResults(commodityField, false);
      } else if (event.target === input && results.hidden) openCommodityResults(input);
    } else closeCommodityResults();
    const option = event.target.closest("[data-pick-location]");
    if (option) {
      const field = option.closest(".freight-location");
      bindLocationPick(field, option.dataset.pickLocation);
      return;
    }
    if (!event.target.closest(".freight-location")) closeLocationResults();
  });

  function readPickupBoxes(form) {
    if (form.querySelector('[data-pickup-method]').value === 'total') {
      const choices = pickupChoices.get(form);
      const selected = form.querySelector('[name="combination"]:checked');
      return newBoxes(selected && choices ? choices[Number(selected.value)] : {});
    }
    return newBoxes(Object.fromEntries(new FormData(form)));
  }

  function renderBoxChoices(form) {
    const container = form.querySelector('[data-combinations]');
    const input = form.querySelector('[data-pickup-total]');
    const groups = $$('[data-pickup-count]:enabled', form);
    pickupChoices.delete(form);
    container.replaceChildren();
    if (!input.value || !input.validity.valid || groups.some(group => !group.validity.valid)) return;
    const counts = groups.filter(group => group.value).map(group => group.valueAsNumber);
    if (!counts.length) return;
    const choices = window.FreightCore.boxCombinations(input.valueAsNumber, counts);
    pickupChoices.set(form, choices);
    if (!choices.length) {
      container.innerHTML = '<p class="planner-message error">没有匹配的箱型，请核对总 SCU 和各组箱数。</p>';
      return;
    }
    container.innerHTML = `<fieldset class="pickup-options"><legend>${choices.length === 1 ? "推算结果" : "选择实际箱型组合"}</legend>${choices.map((boxes, index) =>
      `<label><input type="radio" name="combination" value="${index}" ${choices.length === 1 ? "checked" : ""}><span>${cargoBoxText({ boxes })}</span></label>`).join('')}</fieldset>`;
  }

  function updatePickupSubtotal(form) {
    const boxes = readPickupBoxes(form);
    const total = cargoBoxScu({ boxes });
    form.querySelector('output').textContent = total ? `${total} SCU` : '';
    form.querySelector('[data-pickup-message]').textContent = '';
    const suggestion = form.querySelector("[data-grid-suggestion]");
    const action = state.plan?.actions.find(item => item.id === form.dataset.pickupForm);
    if (suggestion && action) suggestion.textContent = gridLoadText(action, boxes, form.querySelector("[data-grid-zone]").value);
  }

  $("#routePanel").addEventListener("input", (event) => {
    const form = event.target.closest("[data-pickup-form]");
    if (!form) return;
    if (event.target.matches('[data-pickup-total], [data-pickup-count]')) renderBoxChoices(form);
    updatePickupSubtotal(form);
    const input = form.querySelector('[data-pickup-total]');
    if (event.target === input && !input.validity.valid) {
      form.querySelector('[data-pickup-message]').textContent = `请输入 1 至 ${input.max} 之间的整数 SCU。`;
    }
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
    const message = form.querySelector('[data-pickup-message]');
    if (command === "undo") {
      delete state.done[actionId];
      delete state.pickupBoxes[actionId];
      if (state.gridLoads) delete state.gridLoads[actionId];
    } else {
      const boxes = readPickupBoxes(form);
      const total = cargoBoxScu({ boxes });
      const previous = state.done[actionId] ? cargoBoxScu({ boxes: state.pickupBoxes[actionId] }) : 0;
      const byTotal = form.querySelector('[data-pickup-method]').value === 'total';
      if (command === "empty" && (total > 0 || (byTotal && form.querySelector('[data-pickup-total]').value))) {
        message.textContent = "请清空本站录入后再标记无货。";
        return;
      }
      if (command === "save" && total === 0) {
        message.textContent = byTotal ? "请输入本站总量和各组箱数，再确认箱型组合。" : "请填写箱数。没有取到货时可点“本站无货”。";
        return;
      }
      if (total > group.total - group.collected + previous) {
        message.textContent = `本站最多还可登记 ${group.total - group.collected + previous} SCU，请核对箱数。`;
        return;
      }
      recordGridLoad(action, boxes, form);
      state.done[actionId] = true;
      state.pickupBoxes[actionId] = boxes;
      recordStop(actionId);
    }
    refreshProgress();
  });

  $("#routePanel").addEventListener("change", (event) => {
    const form = event.target.closest('[data-pickup-form]');
    if (event.target.matches("[data-grid-zone]")) {
      if (form) updatePickupSubtotal(form);
      else {
        const editor = event.target.closest("[data-grid-load]");
        const action = state.plan?.actions.find(item => item.id === editor.dataset.gridLoad);
        if (action) editor.querySelector("[data-grid-suggestion]").textContent = gridLoadText(action, action.shipment.boxes, event.target.value);
      }
      return;
    }
    if (form && event.target.matches('[data-pickup-method]')) {
      const manual = form.querySelector('[data-pickup-method]').value === 'manual';
      const totalEntry = form.querySelector('[data-total-entry]');
      const manualEntry = form.querySelector('[data-manual-entry]');
      totalEntry.hidden = totalEntry.disabled = manual;
      manualEntry.hidden = manualEntry.disabled = !manual;
      updatePickupSubtotal(form);
      return;
    }
    const input = event.target.closest("[data-action-id]");
    if (!input) return;
    const actionId = input.dataset.actionId;
    if (input.checked) {
      const action = state.plan?.actions.find((item) => item.id === actionId);
      if (action?.kind === "load") recordGridLoad(action, action.shipment.boxes, input.closest(".stop-action"));
      state.done[actionId] = true;
      recordStop(actionId);
      history.push(actionId);
      showToast(action ? `${action.kind === "load" ? "装货" : "卸货"}已记录：${action.shipment.commodity}` : "已记录", actionId);
    } else {
      delete state.done[actionId];
      if (state.gridLoads) delete state.gridLoads[actionId];
    }
    refreshProgress();
  });

  function refreshProgress() {
    clearRouteComparison();
    renderContracts();
    save();
    renderRoute();
  }

  $("#routePanel").addEventListener("click", (event) => {
    const saveGrid = event.target.closest("[data-save-grid-location]");
    if (saveGrid) {
      const editor = saveGrid.closest("[data-grid-load]");
      const action = state.plan?.actions.find(item => item.id === editor.dataset.gridLoad);
      if (!action || !state.done[action.id] || state.done[`unload:${action.shipment.id}`]) return;
      const zoneId = editor.querySelector("[data-grid-zone]").value;
      const placements = suggestGridLoad(action, action.shipment.boxes, zoneId);
      if (!placements) {
        editor.querySelector("[data-grid-suggestion]").textContent = gridLoadText(action, action.shipment.boxes, zoneId);
        return;
      }
      state.gridLoads ||= {};
      state.gridLoads[action.id] = { shipId: state.shipId, zoneId, placements };
      refreshProgress();
      return;
    }
    const removeGroup = event.target.closest('[data-remove-pickup-group]');
    if (removeGroup) {
      const form = removeGroup.closest('form');
      const group = removeGroup.closest('.pickup-group').querySelector('[data-pickup-count]');
      const inputs = $$('[data-pickup-count]:enabled', form);
      for (let index = inputs.indexOf(group); index < inputs.length - 1; index++) {
        inputs[index].value = inputs[index + 1].value;
      }
      const last = inputs.at(-1);
      last.value = '';
      last.closest('.pickup-group').hidden = last.disabled = true;
      const addGroup = form.querySelector('[data-add-pickup-group]');
      addGroup.hidden = false;
      renderBoxChoices(form);
      updatePickupSubtotal(form);
      (group.disabled ? addGroup : group).focus({ preventScroll: true });
      return;
    }
    const addGroup = event.target.closest('[data-add-pickup-group]');
    if (addGroup) {
      const form = addGroup.closest('form');
      const group = form.querySelector('[data-pickup-count][disabled]');
      if (!group) return;
      group.closest('.pickup-group').hidden = group.disabled = false;
      addGroup.hidden = !form.querySelector('[data-pickup-count][disabled]');
      group.focus({ preventScroll: true });
      return;
    }
    if (event.target.closest("[data-route-next]")) {
      const next = routeProgress().actions.find((action) => !state.done[action.id]);
      if (!next) return;
      const selector = CSS.escape(next.id);
      const action = $(`[data-pickup-form="${selector}"], [data-action-id="${selector}"]`);
      if (!action) return;
      const details = action.closest(".route-stop");
      if (details) details.open = true;
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      (action.closest(".stop-action") || action).scrollIntoView({ behavior: reduceMotion ? "instant" : "smooth", block: "center" });
      const focusTarget = action.querySelector("input:enabled, select:enabled") || action;
      setTimeout(() => (focusTarget.disabled ? details?.querySelector("summary") : focusTarget)?.focus({ preventScroll: true }), reduceMotion ? 0 : 180);
      return;
    }
    if (event.target.closest("[data-reset-progress]")) {
      if (!Object.keys(state.done).length) return;
      if (!confirm("清空本趟的打勾和取货箱数记录？如果已按进度重算过路线，需要重新生成。")) return;
      state.done = {};
      state.pickupBoxes = {};
      state.gridLoads = {};
      history = [];
      if (state.plan.recordedActions?.length) {
        state.plan = null;
        state.planStale = false;
        $("#plannerInputs").open = true;
      }
      refreshProgress();
    }
  });

  $("#freightToast").addEventListener("click", (event) => {
    const button = event.target.closest("[data-undo-action]");
    if (!button) return;
    const action = state.plan?.actions.find(item => item.id === button.dataset.undoAction);
    if (action?.kind === "load" && state.done[`unload:${action.shipment.id}`]) return;
    delete state.done[button.dataset.undoAction];
    if (state.gridLoads) delete state.gridLoads[button.dataset.undoAction];
    refreshProgress();
    $("#freightToast").hidden = true;
  });

  const viewport = window.visualViewport;
  if (viewport) {
    const updateKeyboardVisibility = () => {
      const obscuredHeight = document.documentElement.clientHeight - viewport.height * viewport.scale;
      document.body.toggleAttribute("data-keyboard-open", obscuredHeight > 120);
    };
    viewport.addEventListener("resize", updateKeyboardVisibility);
    updateKeyboardVisibility();
  }

  renderAll();
})();
