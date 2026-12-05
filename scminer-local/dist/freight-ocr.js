(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.FreightOcr = factory();
})(globalThis, function () {
  "use strict";

  const ENGINE = "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js";
  const INTEGRITY = "sha384-r1ru3tcf6FhnCFR4B7pIFG+BhFF9LlFtz/P1y4pblWn3AGs9y3lBx5SKLNf4+rED";
  const HEIC_DECODER = "https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/iife/heic-to.js";
  const HEIC_INTEGRITY = "sha384-f0j56i/85T2+bZ9Y5sSaw7lvxHImEr3LuncAm2tNkfvJdhfcNBPj7ES//QWvXCYC";
  const LOCATION_TYPES = new Set(["Outpost", "LandingZone", "Manmade", "Manmade_VisibleOnInteraction"]);
  let enginePromise;
  let heicPromise;

  function key(value) {
    return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  }

  function catalog(entries) {
    const matches = new Map();
    for (const [label, value] of entries) {
      const alias = key(label || "");
      if (!alias) continue;
      matches.set(alias, matches.has(alias) && matches.get(alias) !== value ? null : value);
    }
    return [...matches].sort(([left], [right]) => right.length - left.length);
  }

  function match(text, entries, minimum = 2) {
    let normalized = key(text);
    const found = new Set();
    for (const [alias, value] of entries) {
      if (!value || alias.length < minimum || !normalized.includes(alias)) continue;
      found.add(value);
      if (minimum === 1) return value;
      normalized = normalized.replaceAll(alias, "|");
    }
    return found.size === 1 ? [...found][0] : "";
  }

  function parse(text, data) {
    const locations = catalog(data.locations.filter(location => !location.jump && LOCATION_TYPES.has(location.type)).flatMap(location =>
      [[location.name, location.id], [location.name_zh, location.id]]));
    const commodities = catalog((data.commodities || []).flatMap(item =>
      [[item.zh, item.zh], [item.en, item.zh]]));
    const compact = text.normalize("NFKC").replace(/\s+/g, "");
    const goals = compact.split(/首要目标|主要目标|primaryobjectives/i).at(-1);
    const deliveries = [...goals.matchAll(/(?:[\do]+[\/|]\d+|01\d+)(?:SC+U|5CU)/gi)];
    if (!deliveries.length) return null;
    const rows = deliveries.map((delivery, index) => {
      const quantity = delivery[0].replace(/(?:SC+U|5CU)$/i, "");
      const count = quantity.match(/[\/|](\d+)$/);
      const scu = count ? Number(count[1]) || null : null;
      const body = goals.slice(delivery.index + delivery[0].length, deliveries[index + 1]?.index);
      const [destination, ...sources] = body.split(/(?:收.{0,2}|取货)?来自|collectfrom|pickupfrom/gi);
      const separator = /至|(?<=\p{Script=Han})到|(?<=\))to/i.exec(destination);
      const cargoText = separator ? destination.slice(0, separator.index) : destination;
      const toText = separator ? destination.slice(separator.index + separator[0].length) : destination;
      const commodity = match(cargoText, commodities, 1) ||
        match(sources.map(source => source.split(/的|of/i).at(-1)).join(" "), commodities, 1);
      const to = match(toText, locations);
      const pickups = sources.filter(source => !/^location\d+address/i.test(source))
        .flatMap(source => {
          const parenthesized = [...source.matchAll(/\(([^)]{1,70})\)/g)]
            .map(([, alias]) => match(alias, locations)).filter(Boolean);
          return parenthesized.length ? parenthesized : [match(source.slice(0, 55), locations)];
        });
      return { scu, commodity, to, pickups };
    });
    if (rows.length === 1 && (rows[0].pickups.length > 1 || /多对一/.test(compact))) {
      const { scu, commodity, to, pickups } = rows[0];
      return {
        kind: "many-to-one", totalOnly: true, totalScu: scu, commodity,
        cargo: [...new Set(pickups.length ? pickups : [""])].map(from => ({ from, to })),
      };
    }
    const sources = new Set(rows.flatMap(row => row.pickups).filter(Boolean));
    const sharedSource = sources.size === 1 ? [...sources][0] : "";
    const commoditiesFound = new Set(rows.map(row => row.commodity).filter(Boolean));
    const sharedCommodity = commoditiesFound.size === 1 ? [...commoditiesFound][0] : "";
    return {
      kind: rows.length > 1 ? "one-to-many" : "one-to-one",
      cargo: rows.map(({ scu, commodity, to, pickups }) => ({
        scu, commodity: commodity || sharedCommodity, to,
        from: sharedSource || (rows.length === 1 ? pickups[0] : "") || "",
      })),
    };
  }

  function loadComponent(src, integrity, globalName, message) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const fail = () => {
        script.remove();
        reject(new Error(message));
      };
      script.src = src;
      script.integrity = integrity;
      script.crossOrigin = "anonymous";
      script.onload = () => globalThis[globalName] ? resolve(globalThis[globalName]) : fail();
      script.onerror = fail;
      document.head.append(script);
    });
  }

  async function createWorker() {
    if (!enginePromise) {
      enginePromise = loadComponent(ENGINE, INTEGRITY, "Tesseract", "无法加载识别组件，请检查网络后重试。").catch(error => {
        enginePromise = null;
        throw error;
      });
    }
    const engine = await enginePromise;
    const worker = await engine.createWorker(["chi_sim", "eng"]);
    try {
      await worker.setParameters({ tessedit_pageseg_mode: engine.PSM.SINGLE_BLOCK });
    } catch (error) {
      await worker.terminate();
      throw error;
    }
    return worker;
  }

  async function decodeHeic(file) {
    if (!/\.(heic|heif)$/i.test(file.name) && !/^image\/hei[cf](?:-sequence)?$/i.test(file.type)) {
      throw new Error("无法读取此照片，请检查文件是否完整。");
    }
    if (!heicPromise) {
      heicPromise = loadComponent(HEIC_DECODER, HEIC_INTEGRITY, "HeicTo", "无法加载 HEIC 解码组件，请检查网络后重试。").catch(error => {
        heicPromise = null;
        throw error;
      });
    }
    const convert = await heicPromise;
    try {
      return await convert({ blob: file, type: "image/jpeg", quality: 0.95 });
    } catch (error) {
      throw new Error("这张 HEIC 照片无法解码，请尝试重新选择或导出原图。", { cause: error });
    }
  }

  async function recognize(worker, file, data) {
    let preview = file;
    let url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
      } catch {
        preview = await decodeHeic(file);
        URL.revokeObjectURL(url);
        url = URL.createObjectURL(preview);
        image.src = url;
        await image.decode();
      }
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true });
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      let best;
      for (const [left, top, span, depth] of [[0.52, 0.29, 0.47, 0.56], [0, 0, 1, 1]]) {
        const scale = Math.min(1, 1800 / Math.max(width * span, height * depth));
        canvas.width = Math.max(1, Math.round(width * span * scale));
        canvas.height = Math.max(1, Math.round(height * depth * scale));
        context.drawImage(image, width * left, height * top, width * span, height * depth, 0, 0, canvas.width, canvas.height);
        if (left) {
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
          for (let offset = 0; offset < pixels.data.length; offset += 4) {
            const light = (Math.max(pixels.data[offset], pixels.data[offset + 1], pixels.data[offset + 2]) - 55) * 1.7;
            pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = light;
          }
          context.putImageData(pixels, 0, 0);
        }
        const { data: { text } } = await worker.recognize(canvas);
        const draft = parse(text, data);
        const score = draft?.cargo.reduce((sum, line) =>
          sum + Number(Boolean(line.from)) + Number(Boolean(line.to)) +
          Number(Boolean(line.scu || draft.totalScu)) + Number(Boolean(line.commodity || draft.commodity)), 0) || 0;
        if (!best || score > best.score) best = { text, draft, score };
        if (draft?.cargo.every(line => line.from && line.to && (line.scu || draft.totalScu) &&
            (line.commodity || draft.commodity))) break;
      }
      return { ...best, preview };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return { parse, createWorker, recognize };
});
