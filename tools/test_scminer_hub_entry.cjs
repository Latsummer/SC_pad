#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
require("../scminer-local/dist/sc-hub.js");
const { normalizeAddress, createHistoryStore, STORAGE_KEY, MAX_RECENT } = globalThis.SCMINER_HUB_ENTRY;

assert.deepEqual(normalizeAddress("192.168.1.20:21919"), { ok: true, address: "http://192.168.1.20:21919/", host: "192.168.1.20:21919" });
assert.equal(normalizeAddress("192.168.1.20").address, "http://192.168.1.20:21919/");
assert.equal(normalizeAddress("  mac-mini.local  ").address, "http://mac-mini.local:21919/");
assert.equal(normalizeAddress("mac-mini.local:3000/status").address, "http://mac-mini.local:3000/");
assert.equal(normalizeAddress("localhost:21919").address, "http://localhost:21919/");
assert.equal(normalizeAddress("http://192.168.1.20:80").address, "http://192.168.1.20/");
assert.equal(normalizeAddress("http://192.168.1.20:80").host, "192.168.1.20");
assert.equal(normalizeAddress("https://hub.example.test/path?x=1#top").address, "https://hub.example.test/");
assert.equal(normalizeAddress("https://hub.example.test:8443/path").address, "https://hub.example.test:8443/");
for (const invalid of ["", "   ", "javascript:alert(1)", "data:text/html,hi", "ftp://192.168.1.20", "http://", "192.168.1.20:99999", "bad host", "http://user:pass@192.168.1.20:21919"]) {
  assert.equal(normalizeAddress(invalid).ok, false, "should reject " + invalid);
}

const data = new Map();
const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
const store = createHistoryStore(storage);
assert.deepEqual(store.load(), []);
assert.equal(store.add("192.168.1.20").persisted, true);
assert.equal(store.add("192.168.1.21:22000").persisted, true);
let latest = store.add("192.168.1.20:21919");
assert.deepEqual(latest.history, ["http://192.168.1.20:21919/", "http://192.168.1.21:22000/"]);
assert.deepEqual(store.load(), latest.history);
assert.equal(store.add("javascript:alert(1)").ok, false);
assert.equal(JSON.parse(data.get(STORAGE_KEY)).length, 2);
for (let i = 0; i < 6; i++) store.add("192.168.1." + (30 + i) + ":21919");
assert.equal(store.load().length, MAX_RECENT);
assert.equal(store.load()[0], "http://192.168.1.35:21919/");
assert.equal(store.clear(), true);
assert.deepEqual(store.load(), []);
const blocked = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); }, removeItem() { throw new Error("denied"); } };
const memoryOnly = createHistoryStore(blocked);
assert.deepEqual(memoryOnly.load(), []);
assert.equal(memoryOnly.add("192.168.1.20").persisted, false);
assert.equal(memoryOnly.clear(), false);
console.log("sc-hub entry normalization and history checks passed");
