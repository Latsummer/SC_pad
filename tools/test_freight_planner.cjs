#!/usr/bin/env node
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createPlanner, boxCombinations, CARGO_SHIPS, packCargoBoxes } = require("../scminer-local/dist/freight-core.js");

const [railen] = CARGO_SHIPS;
assert.equal(railen.capacity, 640);
const deliveryA = packCargoBoxes(railen, [], { 8: 3 }, { deliveryKey: "A" });
assert.ok(deliveryA.every(box => box.zone === "left-outer"));
const deliveryB = packCargoBoxes(railen, deliveryA, { 8: 2 }, { deliveryKey: "B" });
assert.ok(deliveryB.every(box => box.zone !== "left-outer"));
assert.equal(packCargoBoxes(railen, deliveryA, { 8: 6 }, { zoneId: "left-outer" }), null);
assert.equal(packCargoBoxes(railen, deliveryB, { 8: 8 }, { zoneId: "left-outer" }).length, 8);
assert.equal(packCargoBoxes(railen, [], { 32: 20 }).length, 20);
assert.equal(packCargoBoxes(railen, [], { 8: 81 }), null);
const upperSupport = packCargoBoxes(railen, [], { 8: 8 }, { zoneId: "left-upper", deliveryKey: "A" });
const outerOverflow = packCargoBoxes(railen, upperSupport, { 8: 9 }, { deliveryKey: "A" });
assert.equal(outerOverflow.filter(box => box.zone === "left-outer").length, 8);
assert.deepEqual(outerOverflow.slice(-1).map(box => [box.zone, box.position[2]]), [["left-upper", 2]]);
const emptyShipOverflow = packCargoBoxes(railen, [], { 8: 9 }, { deliveryKey: "A" });
assert.deepEqual(emptyShipOverflow.map(box => box.zone), [...Array(8).fill("left-outer"), "left-upper"]);
const rightLower = packCargoBoxes(railen, [], { 8: 16 }, { zoneId: "right-lower", deliveryKey: "B" });
const lowerOverflow = packCargoBoxes(railen, rightLower, { 8: 1 }, { deliveryKey: "B" });
assert.deepEqual(lowerOverflow.map(box => [box.zone, box.position[2]]), [["right-upper", 0]]);
const { parse: parsePhotoContract } = require("../scminer-local/dist/freight-ocr.js");

assert.deepEqual(boxCombinations(13, [3, 1]), [{ 4: 3, 1: 1 }]);
assert.deepEqual(boxCombinations(80, [4, 2]), [{ 4: 4, 32: 2 }, { 16: 4, 8: 2 }]);
assert.deepEqual(boxCombinations(10, [2, 2]), [{ 1: 2, 4: 2 }]);
assert.deepEqual(boxCombinations(80, [5]), [{ 16: 5 }]);
assert.deepEqual(boxCombinations(10, [6, 4]), []);
assert.deepEqual(boxCombinations(13, [3.5]), []);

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

const photoCatalog = { ...data, commodities: commodityData.commodities };
const splitPhoto = parsePhotoContract(`
首 要 目 标
运送0/2 SCU 的加工食品Processed Food 至派罗 VI 的终陆镇 (Last
Landings)
收集来自 恩惠加油站 (Megumi Refueling) 的加工食品
运送0/7 SCU 的加工食品Processed Food 至派罗 I 上的锈迹镇
收集来自 恩惠加油站 (Megumi Refueling) 的加工食品`, photoCatalog);
assert.equal(splitPhoto.kind, "one-to-many");
assert.deepEqual(splitPhoto.cargo, [
  { from: id("Megumi Refueling"), to: id("Last Landings"), commodity: "加工食品", scu: 2 },
  { from: id("Megumi Refueling"), to: id("Rustville"), commodity: "加工食品", scu: 7 },
]);

const pickupPhoto = parsePhotoContract(`
首要目标
运送0/191 SCU 的钾Potassium 至派罗VI上空的废墟空间站
收集来自恩惠加油站 (Megumi Refueling) 的钾Potassium
收集来自轨道讣闻站 (Orbituary) 的钾Potassium
收集来自恩惠加油站 (Megumi Refueling) 的钾Potassium
收集来自 Location2Address 的钾Potassium`, photoCatalog);
assert.equal(pickupPhoto.kind, "many-to-one");
assert.equal(pickupPhoto.totalScu, 191);
assert.equal(pickupPhoto.commodity, "钾");
assert.deepEqual(pickupPhoto.cargo, [
  { from: id("Megumi Refueling"), to: id("Ruin Station") },
  { from: id("Orbituary"), to: id("Ruin Station") },
]);
assert.equal(parsePhotoContract("运送 012 SCU 的钾 至派罗", photoCatalog).cargo[0].scu, null);
assert.equal(parsePhotoContract("运送 0/2 SCU 的钾 至派罗", photoCatalog).cargo[0].to, "");
assert.equal(parsePhotoContract("箱子尺寸 8 SCU 或更小", photoCatalog), null);

const tressler = id("Port Tressler");
const everus = id("Everus Harbor");
const seraphim = id("Seraphim Station");
const checkmate = id("Checkmate");
const levski = id("Levski");
const starlight = id("Starlight Service Station");
const dudley = id("Dudley & Daughters");
const patchCity = id("Patch City");
const ruin = id("Ruin Station");

const cycle = [
  { id: "s1", from: tressler, to: everus, scu: 180 },
  { id: "s2", from: everus, to: seraphim, scu: 96 },
  { id: "s3", from: seraphim, to: tressler, scu: 64 },
];

const all = planner.plan({
  currentId: tressler, capacity: 640, mode: "all", allowRepeatStops: true, shipments: cycle,
});
assert.equal(all.ok, true);
assert.equal(all.steps.length, 5);
assert.deepEqual(all.steps[2].actions.map((action) => action.id), ["load:s3", "unload:s2"]);
assert.equal(all.steps.at(-1).departScu, 0);

const interleaved = planner.plan({
  currentId: tressler, capacity: 200, mode: "interleaved", allowRepeatStops: true, shipments: cycle,
});
assert.equal(interleaved.ok, true);
assert.equal(interleaved.steps.length, 4);
assert.ok(interleaved.totalMeters < all.totalMeters);
assert.deepEqual(interleaved.steps[1].actions.map((action) => action.id), ["unload:s1", "load:s2"]);

const tooSmall = planner.plan({
  currentId: tressler, capacity: 150, mode: "interleaved", allowRepeatStops: true, shipments: cycle,
});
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

const loopContracts = [
  { id: "c1a", pickupGroup: "c1", from: starlight, to: checkmate, scu: 176 },
  { id: "c1b", pickupGroup: "c1", from: dudley, to: checkmate, scu: 0 },
  { id: "c2a", pickupGroup: "c2", from: ruin, to: starlight, scu: 100 },
  { id: "c2b", pickupGroup: "c2", from: patchCity, to: starlight, scu: 0 },
  { id: "c3a", pickupGroup: "c3", from: checkmate, to: ruin, scu: 200 },
  { id: "c3b", pickupGroup: "c3", from: starlight, to: ruin, scu: 0 },
];
const loopRoute = planner.plan({
  currentId: checkmate,
  capacity: 376,
  mode: "interleaved",
  allowRepeatStops: true,
  shipments: loopContracts,
});
assert.equal(loopRoute.ok, true);
assert.ok(loopRoute.steps.filter((step) => step.locationId === checkmate).length >= 2);
assert.ok(loopRoute.steps.filter((step) => step.locationId === starlight).length >= 2);
assert.ok(Math.max(...loopRoute.steps.map((step) => step.departScu)) <= 376);
assert.equal(loopRoute.steps.at(-1).locationId, starlight);
assert.deepEqual(loopRoute.steps.at(-1).actions.map((action) => action.id), ["unload:c2a"]);
assert.equal(loopRoute.steps.at(-1).departScu, 0);
assert.equal(
  planner.plan({
    currentId: checkmate, capacity: 375, mode: "interleaved", allowRepeatStops: true, shipments: loopContracts,
  }).ok,
  false,
);

const unknownPickups = [
  { id: "pickup-a", from: tressler, to: seraphim, scu: 80, pickupGroup: "contract" },
  { id: "pickup-b", from: everus, to: seraphim, scu: 0, pickupGroup: "contract" },
];
const sharedDestinationShipments = [
  { id: "xa", pickupGroup: "x", from: tressler, to: ruin, scu: 80, onboard: true },
  { id: "xb", pickupGroup: "x", from: everus, to: ruin, scu: 0, onboard: true },
  { id: "yc", pickupGroup: "y", from: patchCity, to: ruin, scu: 80, onboard: true },
  { id: "yd", pickupGroup: "y", from: dudley, to: ruin, scu: 0 },
  { id: "other-at-d", from: dudley, to: starlight, scu: 40 },
];
const sharedDestinationRoute = planner.plan({
  currentId: patchCity,
  capacity: 200,
  mode: "interleaved",
  allowRepeatStops: true,
  shipments: [
    ...sharedDestinationShipments,
    { id: "onboard-other", from: checkmate, to: starlight, scu: 40, onboard: true },
  ],
});
assert.equal(sharedDestinationRoute.ok, true);
assert.equal(sharedDestinationRoute.partialStops, 0);
assert.equal(sharedDestinationRoute.steps[0].locationId, starlight);
assert.ok(sharedDestinationRoute.steps.findIndex(step => step.locationId === dudley) <
  sharedDestinationRoute.steps.findIndex(step => step.locationId === ruin));
assert.deepEqual(
  sharedDestinationRoute.steps.find(step => step.locationId === ruin).actions.map(action => action.id),
  ["unload:xa", "unload:yc"],
);
const forcedSplitVisit = planner.plan({
  currentId: patchCity,
  capacity: 160,
  mode: "interleaved",
  allowRepeatStops: true,
  shipments: sharedDestinationShipments,
});
assert.equal(forcedSplitVisit.ok, true);
assert.equal(forcedSplitVisit.partialStops, 1);
assert.deepEqual(
  forcedSplitVisit.steps.filter(step => step.locationId === ruin).map(step => step.actions.map(action => action.id)),
  [["unload:xa"], ["unload:yc"]],
);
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

const newLocalCargo = { id: "new-local", from: tressler, to: seraphim, scu: 16 };
for (const mode of ["all", "interleaved"]) {
  const resumed = planner.plan({
    currentId: tressler, capacity: 96, mode,
    shipments: [{ ...unknownPickups[0], onboard: true }, unknownPickups[1], newLocalCargo],
  });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.steps[0].locationId, tressler);
  assert.deepEqual(resumed.steps[0].actions.map(action => action.id), ["load:new-local"]);
  assert.ok(!resumed.actions.some(action => action.id === "load:pickup-a"));
  assert.equal(resumed.steps.at(-1).departScu, 0);
  const resumedProgress = planner.updatePickupProgress({
    ...resumed, recordedActions: threePickups.actions.filter(action => action.id === "load:pickup-a"),
  }, { "load:pickup-a": true }, boxes, tressler);
  assert.equal(resumedProgress.groups.get("contract").collected, 32);
  assert.equal(resumedProgress.groups.get("contract").pending, 1);
}
const deliverOnly = planner.plan({
  currentId: tressler, capacity: 16, mode: "all", shipments: [{ ...newLocalCargo, onboard: true }],
});
assert.equal(deliverOnly.ok, true);
assert.deepEqual(deliverOnly.actions.map(action => action.id), ["unload:new-local"]);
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
