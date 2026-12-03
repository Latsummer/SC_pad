#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createPlanner } = require("../scminer-local/dist/freight-core.js");

const root = path.resolve(__dirname, "..");
const data = JSON.parse(fs.readFileSync(path.join(root, "scminer-local/data/freight-locations.json"), "utf8"));
const commodityData = JSON.parse(
  fs.readFileSync(path.join(root, "scminer-local/data/freight-commodities.json"), "utf8"),
);
const planner = createPlanner(data);
const id = (name) => {
  const location = data.locations.find((item) => item.name === name);
  assert.ok(location, `missing location: ${name}`);
  return location.id;
};

const tressler = id("Port Tressler");
const everus = id("Everus Harbor");
const seraphim = id("Seraphim Station");
const checkmate = id("Checkmate");
const levski = id("Levski");

const cycle = [
  { id: "s1", from: tressler, to: everus, scu: 180 },
  { id: "s2", from: everus, to: seraphim, scu: 96 },
  { id: "s3", from: seraphim, to: tressler, scu: 64 },
];

const all = planner.plan({ currentId: tressler, capacity: 640, mode: "all", shipments: cycle });
assert.equal(all.ok, true);
assert.equal(all.steps.length, 5);
assert.deepEqual(all.steps[2].actions.map((action) => action.id), ["load:s3", "unload:s2"]);
assert.equal(all.steps.at(-1).departScu, 0);

const interleaved = planner.plan({ currentId: tressler, capacity: 200, mode: "interleaved", shipments: cycle });
assert.equal(interleaved.ok, true);
assert.equal(interleaved.steps.length, 4);
assert.ok(interleaved.totalMeters < all.totalMeters);
assert.deepEqual(interleaved.steps[1].actions.map((action) => action.id), ["unload:s1", "load:s2"]);

const tooSmall = planner.plan({ currentId: tressler, capacity: 150, mode: "interleaved", shipments: cycle });
assert.equal(tooSmall.ok, false);
assert.match(tooSmall.error, /载货量/);

const oneToMany = planner.plan({
  currentId: tressler,
  capacity: 640,
  mode: "all",
  shipments: [
    { id: "a", from: tressler, to: everus, scu: 16 },
    { id: "b", from: tressler, to: seraphim, scu: 16 },
    { id: "c", from: tressler, to: checkmate, scu: 16 },
  ],
});
assert.equal(oneToMany.ok, true);
assert.equal(oneToMany.steps.filter((step) => step.load.length).length, 1);
assert.equal(oneToMany.steps.filter((step) => step.unload.length).length, 3);

const manyToOne = planner.plan({
  currentId: checkmate,
  capacity: 640,
  mode: "interleaved",
  shipments: [
    { id: "a", from: levski, to: tressler, scu: 16 },
    { id: "b", from: checkmate, to: tressler, scu: 16 },
    { id: "c", from: seraphim, to: tressler, scu: 16 },
  ],
});
assert.equal(manyToOne.ok, true);
assert.equal(manyToOne.steps.at(-1).unload.length, 3);
assert.equal(manyToOne.steps.at(-1).departScu, 0);
assert.equal(manyToOne.crossSystem, true);

const unknownPickups = [
  { id: "pickup-a", from: tressler, to: seraphim, scu: 80, pickupGroup: "contract" },
  { id: "pickup-b", from: everus, to: seraphim, scu: 0, pickupGroup: "contract" },
];
for (const mode of ["all", "interleaved"]) {
  const grouped = planner.plan({ currentId: everus, capacity: 80, mode, shipments: unknownPickups });
  assert.equal(grouped.ok, true);
  assert.equal(grouped.totalScu, 80);
  assert.deepEqual(grouped.actions.map((action) => action.kind), ["load", "load", "unload"]);
  assert.equal(grouped.actions.at(-1).shipment.scu, 80);
  assert.equal(grouped.steps.at(-1).locationId, seraphim);
  assert.equal(grouped.steps.at(-1).departScu, 0);
  assert.equal(planner.plan({ currentId: everus, capacity: 79, mode, shipments: unknownPickups }).ok, false);
}
const mixed = planner.plan({
  currentId: everus,
  capacity: 80,
  mode: "interleaved",
  shipments: [...unknownPickups, { id: "other", from: everus, to: levski, scu: 1 }],
});
assert.equal(mixed.ok, false);

const thirdPickup = { id: "pickup-c", from: checkmate, to: seraphim, scu: 0, pickupGroup: "contract" };
const threePickups = planner.plan({
  currentId: everus, capacity: 160, mode: "all", shipments: [...unknownPickups, thirdPickup],
});
const donePickups = { "load:pickup-a": true, "load:pickup-b": true };
const boxes = { "load:pickup-a": { 32: 1 }, "load:pickup-b": { 16: 3 } };
const adjusted = planner.updatePickupProgress(threePickups, donePickups, boxes, everus);
assert.equal(adjusted.groups.get("contract").collected, 80);
assert.deepEqual(adjusted.skippedStops, [checkmate]);
assert.equal(adjusted.actions.length, 3);
assert.ok(adjusted.totalMeters < threePickups.totalMeters);
const shortage = planner.updatePickupProgress(
  threePickups, { ...donePickups, "load:pickup-c": true },
  { ...boxes, "load:pickup-b": { 16: 2 }, "load:pickup-c": {} }, everus,
);
assert.equal(shortage.groups.get("contract").pending, 0);
assert.equal(shortage.groups.get("contract").collected, 64);
assert.deepEqual(shortage.skippedStops, []);
const sharedStopPlan = planner.plan({
  currentId: everus, capacity: 160, mode: "all",
  shipments: [...unknownPickups, thirdPickup, { id: "shared", from: checkmate, to: seraphim, scu: 4 }],
});
const sharedProgress = planner.updatePickupProgress(sharedStopPlan, donePickups, boxes, everus);
assert.deepEqual(sharedProgress.skippedStops, []);
assert.deepEqual(sharedProgress.steps.find((step) => step.locationId === checkmate).actions.map((action) => action.id), ["load:shared"]);

const cross = planner.plan({
  currentId: tressler,
  capacity: 640,
  mode: "interleaved",
  shipments: [
    { id: "x1", from: tressler, to: checkmate, scu: 100 },
    { id: "x2", from: checkmate, to: levski, scu: 100 },
  ],
});
assert.equal(cross.ok, true);
assert.equal(cross.crossSystem, true);
assert.ok(planner.distanceInfo(tressler, checkmate).systems.includes("pyro"));

const commodities = new Map(commodityData.commodities.map((item) => [item.zh, item]));
assert.ok(commodities.size >= 250);
assert.equal(commodities.get("钨").en, "Tungsten");
assert.equal(commodities.get("艾格瑞金属").en, "Agricium");
assert.equal(commodities.get("砬兰石").en, "Laranite");
assert.ok(commodityData.commodities.every((item) => /[\u4e00-\u9fff]/.test(item.zh)));
assert.ok(commodityData.commodities.every((item) => {
  const key = item.key.toLocaleLowerCase();
  return !key.endsWith("_desc") && !key.endsWith("_des") && !key.endsWith("desc");
}));

console.log("freight planner checks passed");
