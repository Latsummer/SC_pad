(function (root) {
  "use strict";

  const STORAGE_KEY = "scminer.sc-hub.addresses.v1";
  const DEFAULT_PORT = "21919";
  const MAX_RECENT = 4;

  function normalizeAddress(value) {
    let raw = String(value == null ? "" : value).trim();
    if (!raw) return { ok: false, error: "请输入控制台地址。" };
    if (/\s/.test(raw)) return { ok: false, error: "地址中不能包含空格。" };

    const explicitScheme = /^([a-z][a-z0-9+.-]*):/i.exec(raw);
    const hostPort = /^[^/?#]+:\d+(?:[/?#]|$)/.test(raw);
    if (explicitScheme && !/^https?$/i.test(explicitScheme[1]) && !hostPort) {
      return { ok: false, error: "只支持 http:// 或 https:// 开头的地址。" };
    }
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = "http://" + raw;

    let url;
    try {
      url = new URL(raw);
    } catch {
      return { ok: false, error: "地址格式不正确，请检查主机名和端口。" };
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { ok: false, error: "只支持 http:// 或 https:// 开头的地址。" };
    }
    if (!url.hostname) return { ok: false, error: "地址中缺少主机名。" };
    if (url.username || url.password) {
      return { ok: false, error: "请不要在地址中包含用户名或密码。" };
    }

    const authority = raw.replace(/^https?:\/\//i, "");
    const hasPort = /:\d+(?:[/?#]|$)/.test(authority);
    if (url.protocol === "http:" && !url.port && !hasPort) url.port = DEFAULT_PORT;

    return { ok: true, address: url.origin + "/", host: url.host };
  }

  function createHistoryStore(storage) {
    function read() {
      if (!storage) return [];
      try {
        const parsed = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
        if (!Array.isArray(parsed)) return [];
        const addresses = [];
        for (const item of parsed) {
          const normalized = normalizeAddress(item);
          if (normalized.ok && !addresses.includes(normalized.address)) addresses.push(normalized.address);
        }
        return addresses.slice(0, MAX_RECENT);
      } catch {
        return [];
      }
    }

    function write(addresses) {
      if (!storage) return false;
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(addresses));
        return true;
      } catch {
        return false;
      }
    }

    return {
      load: read,
      add(value) {
        const normalized = normalizeAddress(value);
        if (!normalized.ok) return normalized;
        const history = [normalized.address, ...read().filter((item) => item !== normalized.address)].slice(0, MAX_RECENT);
        return { ...normalized, history, persisted: write(history) };
      },
      clear() {
        if (!storage) return false;
        try {
          storage.removeItem(STORAGE_KEY);
          return true;
        } catch {
          return false;
        }
      },
    };
  }

  const api = { STORAGE_KEY, MAX_RECENT, DEFAULT_PORT, normalizeAddress, createHistoryStore };
  root.SCMINER_HUB_ENTRY = api;
  if (typeof document === "undefined") return;

  function initialize() {
    const form = document.querySelector("#hubForm");
    const input = document.querySelector("#hubAddress");
    const error = document.querySelector("#hubAddressError");
    const box = input.closest(".hub-address-box");
    const go = document.querySelector("#hubGo");
    const recentSection = document.querySelector("#hubRecentSection");
    const recentList = document.querySelector("#hubRecent");
    const clearButton = document.querySelector("#hubClear");
    const notice = document.querySelector("#hubNotice");
    if (!form || !input || !error || !box || !go || !recentSection || !recentList || !clearButton || !notice) return;

    let storage = null;
    try { storage = window.localStorage; } catch {}
    const store = createHistoryStore(storage);
    let history = store.load();

    function displayAddress(address) {
      return address.replace(/\/$/, "");
    }

    function setError(message) {
      error.textContent = message || "";
      error.hidden = !message;
      box.classList.toggle("is-invalid", Boolean(message));
      input.setAttribute("aria-invalid", String(Boolean(message)));
    }

    function renderRecent() {
      recentSection.hidden = history.length === 0;
      recentList.replaceChildren();
      history.forEach((address, index) => {
        let host = address;
        try { host = new URL(address).host; } catch {}
        const item = document.createElement("button");
        item.type = "button";
        item.className = "hub-recent-item";
        item.setAttribute("aria-label", "进入 " + host);
        const label = document.createElement("span");
        label.className = "host";
        label.textContent = host;
        const hint = document.createElement("small");
        hint.textContent = index === 0 ? "最近使用" : "直接进入";
        item.append(label, hint);
        item.addEventListener("click", () => enter(address));
        recentList.append(item);
      });
      if (history.length && document.activeElement !== input) input.value = displayAddress(history[0]);
    }

    function enter(value) {
      const result = store.add(value);
      if (!result.ok) {
        notice.textContent = "";
        setError(result.error);
        input.focus();
        return false;
      }
      history = result.history;
      input.value = displayAddress(result.address);
      setError("");
      renderRecent();
      notice.textContent = result.persisted ? "正在进入 " + result.host + "…" : "浏览器未允许保存地址，正在进入 " + result.host + "…";
      go.disabled = true;
      window.location.assign(result.address);
      return true;
    }

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      enter(input.value);
    });
    input.addEventListener("input", () => {
      if (!error.hidden) setError("");
      notice.textContent = "";
    });
    clearButton.addEventListener("click", () => {
      store.clear();
      history = [];
      input.value = "";
      setError("");
      notice.textContent = "已清除本机保存的地址。";
      renderRecent();
    });

    renderRecent();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initialize, { once: true });
  else initialize();
})(typeof window !== "undefined" ? window : globalThis);
