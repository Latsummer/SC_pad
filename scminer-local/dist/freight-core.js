(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.FreightCore = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const MAX_TASK_NODES = 18;
  const MAX_STOPS = 16;
  const MAX_SHIPMENTS = 24;
  const BOX_SIZES = Object.freeze([1, 2, 4, 8, 16, 32]);
  const BOX_DIMENSIONS = { 1: [1, 1, 1], 2: [2, 1, 1], 4: [2, 2, 1], 8: [2, 2, 2], 16: [4, 2, 2], 32: [8, 2, 2] };
  const CARGO_SHIPS = Object.freeze([{
    id: "railen",
    name: "锐伦 (Railen)",
    zones: ["left", "right"].flatMap(side => [
      { id: `${side}-outer`, name: "外侧", dimensions: [8, 4, 2], overflow: { zoneId: `${side}-upper`, half: "top" } },
      { id: `${side}-upper`, name: "上层", dimensions: [8, 4, 4], splitHeight: 2 },
      { id: `${side}-lower`, name: "下层", dimensions: [8, 4, 4], overflow: { zoneId: `${side}-upper`, half: "bottom" } },
    ].map(zone => ({ ...zone, side, label: `${side === "left" ? "左" : "右"}${zone.name}` }))),
  }].map(ship => ({
    ...ship,
    capacity: ship.zones.reduce((sum, zone) => sum + zone.dimensions.reduce((volume, length) => volume * length, 1), 0),
  })));

  function packCargoBoxes(ship, occupied, counts, { deliveryKey, zoneId } = {}) {
    if (BOX_SIZES.some(size => !Number.isSafeInteger(Number(counts?.[size] || 0)) || Number(counts?.[size] || 0) < 0) ||
        BOX_SIZES.reduce((total, size) => total + size * Number(counts?.[size] || 0), 0) > ship.capacity) return null;
    const grids = ship.zones.map(zone => {
      const [length, width, height] = zone.dimensions;
      return { zone, length, width, height, cells: new Uint8Array(length * width * height), cargo: [] };
    });
    function cellsFor(grid, position, dimensions) {
      const [x, y, z] = position;
      const [length, width, height] = dimensions;
      if (x < 0 || y < 0 || z < 0 || x + length > grid.length || y + width > grid.width || z + height > grid.height) return [];
      const cells = [];
      for (let layer = z; layer < z + height; layer += 1) {
        for (let row = y; row < y + width; row += 1) {
          for (let column = x; column < x + length; column += 1) {
            cells.push((layer * grid.width + row) * grid.length + column);
          }
        }
      }
      return cells;
    }
    for (const box of occupied) {
      const grid = grids.find(item => item.zone.id === box.zone);
      if (!grid) return null;
      const cells = cellsFor(grid, box.position, box.dimensions);
      if (!cells.length || cells.some(cell => grid.cells[cell])) return null;
      cells.forEach(cell => { grid.cells[cell] = 1; });
      grid.cargo.push(box);
    }

    const placements = [];
    for (const size of [...BOX_SIZES].reverse()) {
      const dimensions = BOX_DIMENSIONS[size];
      const [length, width, height] = dimensions;
      const orientations = length === width ? [dimensions] : [dimensions, [width, length, height]];
      for (let remaining = Number(counts?.[size]) || 0; remaining > 0; remaining -= 1) {
        const ranked = candidates(size);
        let placement;
        for (const [grid, startHeight, endHeight] of ranked) {
          placement = findSpace(grid, orientations, startHeight, endHeight);
          if (!placement) continue;
          const box = { ...placement, size, zone: grid.zone.id, deliveryKey };
          cellsFor(grid, box.position, box.dimensions).forEach(cell => { grid.cells[cell] = 1; });
          grid.cargo.push(box);
          placements.push(box);
          break;
        }
        if (!placement) return null;
      }
    }
    return placements;

    function candidates(size) {
      const ranked = grids.filter(grid => (!zoneId || grid.zone.id === zoneId) &&
        (!grid.zone.boxSizes || grid.zone.boxSizes.includes(size))).sort((left, right) => score(left) - score(right));
      if (zoneId) return ranked.map(grid => [grid, 0, grid.height]);
      const preferred = ranked.filter(grid => !grid.zone.splitHeight);
      const upper = ranked.filter(grid => grid.zone.splitHeight);
      return [
        ...preferred.flatMap(grid => {
          const result = [[grid, 0, grid.height]];
          const overflow = grid.zone.overflow;
          const target = upper.find(item => item.zone.id === overflow?.zoneId);
          if (target && grid.cargo.some(box => box.deliveryKey === deliveryKey)) {
            const split = target.zone.splitHeight;
            result.push(overflow.half === "top" ? [target, split, target.height] : [target, 0, split]);
            result.push([target, 0, target.height]);
          }
          return result;
        }),
        ...upper.map(grid => [grid, 0, grid.height]),
      ];
    }

    function score(grid) {
      if (grid.cargo.length === 0) return 1;
      return grid.cargo.every(box => box.deliveryKey === deliveryKey) ? 0 : 2;
    }

    function findSpace(grid, orientations, startHeight, endHeight) {
      const floor = grid.width * grid.length;
      for (let z = startHeight; z < endHeight; z += 1) {
        for (let y = 0; y < grid.width; y += 1) {
          for (let x = 0; x < grid.length; x += 1) {
            for (const dimensions of orientations) {
              if (z + dimensions[2] > endHeight) continue;
              const position = [x, y, z];
              const cells = cellsFor(grid, position, dimensions);
              if (!cells.length || cells.some(cell => grid.cells[cell])) continue;
              const footprint = cells.slice(0, dimensions[0] * dimensions[1]);
              if (!z || footprint.every(cell => grid.cells[cell - floor])) return { position, dimensions };
            }
          }
        }
      }
      return null;
    }
  }

  function boxCombinations(total, counts) {
    if (!Number.isSafeInteger(total) || total <= 0 || !counts.length ||
        counts.length > BOX_SIZES.length || counts.some(count => !Number.isSafeInteger(count) || count <= 0)) return [];
    const groups = [...counts].sort((left, right) => right - left);
    const matches = [];
    const boxes = {};
    function assign(remaining, index, previousSize) {
      if (index === groups.length) {
        if (remaining === 0) matches.push({ ...boxes });
        return;
      }
      const count = groups[index];
      for (const size of BOX_SIZES) {
        if (boxes[size] || count > remaining / size || (count === groups[index - 1] && size < previousSize)) continue;
        boxes[size] = count;
        assign(remaining - count * size, index + 1, size);
        delete boxes[size];
      }
    }
    assign(total, 0, 0);
    return matches;
  }

  function createPlanner(data) {
    const locations = data.locations || [];
    const byId = new Map(locations.map((location) => [location.id, location]));
    const distanceCache = new Map();
    const systemGraph = buildSystemGraph(data.connections || [], byId);
    const systemPathCache = new Map();

    function buildSystemGraph(connections, locationById) {
      const graph = new Map();
      function add(fromSystem, toSystem, entryId, exitId) {
        if (!fromSystem || !toSystem || !locationById.has(entryId) || !locationById.has(exitId)) return;
        if (!graph.has(fromSystem)) graph.set(fromSystem, []);
        graph.get(fromSystem).push({ to: toSystem, entryId, exitId });
      }
      for (const connection of connections) {
        add(connection.from_system, connection.to_system, connection.from, connection.to);
        add(connection.to_system, connection.from_system, connection.to, connection.from);
      }
      return graph;
    }

    function euclidean(a, b) {
      return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    }

    function findSystemPaths(fromSystem, toSystem) {
      const key = `${fromSystem}>${toSystem}`;
      if (systemPathCache.has(key)) return systemPathCache.get(key);
      const paths = [];
      const seen = new Set();
      function walk(system, path) {
        if (paths.length >= 8) return;
        if (system === toSystem) {
          paths.push(path);
          return;
        }
        if (path.length > 4) return;
        for (const edge of systemGraph.get(system) || []) {
          if (seen.has(edge.to)) continue;
          seen.add(edge.to);
          walk(edge.to, path.concat(edge.to));
          seen.delete(edge.to);
        }
      }
      seen.add(fromSystem);
      walk(fromSystem, [fromSystem]);
      systemPathCache.set(key, paths);
      return paths;
    }

    function crossSystemDistance(a, b) {
      if (a.system === b.system) return { meters: euclidean(a, b), systems: [a.system], cross: false };
      let best = Infinity;
      let bestSystems = null;
      for (const systems of findSystemPaths(a.system, b.system)) {
        const transitions = [];
        let valid = true;
        for (let index = 0; index < systems.length - 1; index += 1) {
          const options = (systemGraph.get(systems[index]) || []).filter((edge) => edge.to === systems[index + 1]);
          if (!options.length) {
            valid = false;
            break;
          }
          transitions.push(options);
        }
        if (!valid) continue;
        let states = transitions[0].map((edge) => ({
          cost: euclidean(a, byId.get(edge.entryId)),
          exit: edge.exitId,
        }));
        for (let index = 1; index < transitions.length; index += 1) {
          const next = [];
          for (const state of states) {
            const exit = byId.get(state.exit);
            for (const edge of transitions[index]) {
              next.push({
                cost: state.cost + euclidean(exit, byId.get(edge.entryId)),
                exit: edge.exitId,
              });
            }
          }
          states = next;
        }
        for (const state of states) {
          const total = state.cost + euclidean(byId.get(state.exit), b);
          if (total < best) {
            best = total;
            bestSystems = systems;
          }
        }
      }
      return { meters: best, systems: bestSystems || [], cross: true };
    }

    function distanceInfo(aId, bId) {
      if (aId === bId) return { meters: 0, systems: [], cross: false };
      const key = aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
      if (distanceCache.has(key)) return distanceCache.get(key);
      const a = byId.get(aId);
      const b = byId.get(bId);
      if (!a || !b) return { meters: Infinity, systems: [], cross: false };
      const result = crossSystemDistance(a, b);
      distanceCache.set(key, result);
      return result;
    }

    function fail(message) {
      return { ok: false, error: message };
    }

    function plan(options) {
      const { currentId, capacity, mode, shipments } = options;
      const allowRepeatStops = options.allowRepeatStops === true;
      if (!byId.has(currentId)) return fail("请先选择当前位置。");
      if (!Number.isFinite(capacity) || capacity <= 0) return fail("载货量必须是大于 0 的 SCU 数字。");
      if (!shipments.length) return fail("至少需要一段完整货物。");
      if (shipments.length > MAX_SHIPMENTS) return fail(`初版最多支持 ${MAX_SHIPMENTS} 段货物。`);
      const totalScu = shipments.reduce((sum, shipment) => sum + shipment.scu, 0);
      if (mode === "all" && totalScu > capacity) {
        return fail(`先取齐再送需要一次装下 ${totalScu} SCU，超过当前载货量 ${capacity} SCU。`);
      }
      return mode === "all"
        ? solvePickupFirst({ currentId, capacity, shipments, allowRepeatStops })
        : solveInterleaved({ currentId, capacity, shipments, allowRepeatStops });
    }

    function shipmentAt(shipments, field, locationId) {
      return shipments.filter((shipment) => shipment[field] === locationId);
    }

    function actionsForStep(step, mode) {
      const actions = [];
      const ordered = mode === "all"
        ? [["load", step.load], ["unload", step.unload]]
        : [["unload", step.unload], ["load", step.load]];
      for (const [kind, shipments] of ordered) {
        for (const shipment of shipments) {
          if (kind === "unload" && shipment.pickupGroup && !shipment.scu) continue;
          actions.push({ id: `${kind}:${shipment.id}`, kind, shipment });
        }
      }
      return actions;
    }

    function finalizeSteps(steps, mode) {
      const merged = [];
      for (const step of steps) {
        const previous = merged[merged.length - 1];
        if (previous && previous.locationId === step.locationId) {
          previous.unload = previous.unload.concat(step.unload);
          previous.load = previous.load.concat(step.load);
          previous.departScu = step.departScu;
          previous.phase = previous.phase === step.phase ? previous.phase : "combined";
          continue;
        }
        merged.push({
          locationId: step.locationId,
          phase: step.phase || "combined",
          distance: step.distance,
          distanceInfo: step.distanceInfo,
          unload: step.unload.slice(),
          load: step.load.slice(),
          departScu: step.departScu,
        });
      }
      let totalMeters = 0;
      let crossSystem = false;
      for (const step of merged) {
        const info = step.distanceInfo || { cross: false, systems: [] };
        totalMeters += step.distance;
        if (info.cross) crossSystem = true;
        step.actions = actionsForStep(step, mode);
        delete step.distanceInfo;
      }
      return { merged, totalMeters, crossSystem };
    }

    function buildStep(previousId, node, departure, phase) {
      const info = distanceInfo(previousId, node.locId);
      return {
        locationId: node.locId,
        phase,
        distance: info.meters,
        distanceInfo: { cross: info.cross, systems: info.systems },
        unload: node.unload || [],
        load: node.load || [],
        departScu: departure,
      };
    }

    function solvePickupFirst({ currentId, capacity, shipments, allowRepeatStops }) {
      const pending = shipments.filter((shipment) => !shipment.onboard);
      const pickupLocations = [...new Set(pending.map((shipment) => shipment.from))];
      const dropoffLocations = [...new Set(shipments.map((shipment) => shipment.to))];
      const pickupCount = pickupLocations.length;
      const nodes = allowRepeatStops
        ? [
            ...pickupLocations.map((locId) => ({
              locId,
              kind: "pickup",
              load: shipmentAt(pending, "from", locId),
              unload: [],
            })),
            ...dropoffLocations.map((locId) => ({
              locId,
              kind: "dropoff",
              load: [],
              unload: shipmentAt(shipments, "to", locId),
            })),
          ]
        : [
            ...pickupLocations.map((locId) => ({
              locId,
              kind: dropoffLocations.includes(locId) ? "combined" : "pickup",
              load: shipmentAt(pending, "from", locId),
              unload: shipmentAt(shipments, "to", locId),
            })),
            ...dropoffLocations.filter((locId) => !pickupLocations.includes(locId)).map((locId) => ({
              locId,
              kind: "dropoff",
              load: [],
              unload: shipmentAt(shipments, "to", locId),
            })),
          ];
      const count = nodes.length;
      if (count > MAX_TASK_NODES) return fail(`停靠任务点过多（${count} 个），初版最多支持 ${MAX_TASK_NODES} 个。`);
      const distances = nodes.map(from => nodes.map(to => distanceInfo(from.locId, to.locId).meters));
      const size = 1 << count;
      const costs = new Float64Array(size * count);
      const parents = new Int32Array(size * count);
      costs.fill(Infinity);
      parents.fill(-2);
      for (let index = 0; index < (pickupCount || count); index += 1) {
        if (!allowRepeatStops && nodes[index].unload.length && pickupCount > 1) continue;
        const offset = (1 << index) * count + index;
        costs[offset] = distanceInfo(currentId, nodes[index].locId).meters;
        parents[offset] = -1;
      }
      const allPickups = (1 << pickupCount) - 1;
      for (let mask = 1; mask < size; mask += 1) {
        for (let last = 0; last < count; last += 1) {
          const offset = mask * count + last;
          const cost = costs[offset];
          if (!Number.isFinite(cost)) continue;
          for (let next = 0; next < count; next += 1) {
            if (mask & (1 << next)) continue;
            if (next >= pickupCount && (mask & allPickups) !== allPickups) continue;
            const pickupMaskAfterVisit = mask | (next < pickupCount ? 1 << next : 0);
            if (nodes[next].unload.length && (pickupMaskAfterVisit & allPickups) !== allPickups) continue;
            const nextMask = mask | (1 << next);
            const nextCost = cost + distances[last][next];
            const nextOffset = nextMask * count + next;
            if (nextCost < costs[nextOffset]) {
              costs[nextOffset] = nextCost;
              parents[nextOffset] = last;
            }
          }
        }
      }
      let last = -1;
      let best = Infinity;
      for (let index = 0; index < count; index += 1) {
        const cost = costs[(size - 1) * count + index];
        if (cost < best) {
          best = cost;
          last = index;
        }
      }
      if (!Number.isFinite(best) || last < 0) {
        return fail(allowRepeatStops
          ? "没有找到满足取送顺序的路线。"
          : "没有找到可行路线。默认不允许重复停靠；若取送顺序需要回访同一地点，请开启“允许重复停靠同一地点”后重试。");
      }
      const order = [];
      let mask = size - 1;
      while (last >= 0) {
        order.push(last);
        const previous = parents[mask * count + last];
        mask ^= 1 << last;
        last = previous;
      }
      order.reverse();
      const steps = [];
      let previousId = currentId;
      let onboard = shipments.reduce((sum, shipment) => sum + (shipment.onboard ? shipment.scu : 0), 0);
      for (const nodeIndex of order) {
        const node = nodes[nodeIndex];
        const loadScu = node.load.reduce((sum, shipment) => sum + shipment.scu, 0);
        const unloadScu = node.unload.reduce((sum, shipment) => sum + shipment.scu, 0);
        if (onboard + loadScu > capacity) {
          return fail(`在 ${byId.get(node.locId)?.name || node.locId} 装货后达到 ${onboard + loadScu} SCU，超过载货量。`);
        }
        onboard = onboard + loadScu - unloadScu;
        steps.push(buildStep(previousId, node, onboard, node.kind));
        previousId = node.locId;
      }
      const finalized = finalizeSteps(steps, "all");
      return {
        ok: true,
        mode: "all",
        steps: finalized.merged,
        actions: finalized.merged.flatMap((step) => step.actions),
        totalMeters: finalized.totalMeters,
        totalScu: shipments.reduce((sum, shipment) => sum + shipment.scu, 0),
        crossSystem: finalized.crossSystem,
      };
    }

    function solveInterleaved({ currentId, capacity, shipments, allowRepeatStops }) {
      if (shipments.length > MAX_SHIPMENTS) return fail(`初版最多支持 ${MAX_SHIPMENTS} 段货物。`);
      const stopIds = [...new Set(shipments.flatMap((shipment) => shipment.onboard ? [shipment.to] : [shipment.from, shipment.to]))];
      if (stopIds.length > MAX_STOPS) return fail(`停靠地点过多（${stopIds.length} 个），初版最多支持 ${MAX_STOPS} 个。`);
      const stops = stopIds.map((locId) => {
        let originMask = 0;
        let destinationMask = 0;
        shipments.forEach((shipment, index) => {
          if (!shipment.onboard && shipment.from === locId) originMask |= 1 << index;
          if (shipment.to === locId) destinationMask |= 1 << index;
        });
        return { locId, originMask, destinationMask };
      });
      const full = (1 << shipments.length) - 1;
      const distances = [...stopIds, currentId].map(from => stopIds.map(to => distanceInfo(from, to).meters));
      const groups = new Map();
      shipments.forEach((shipment, index) => {
        if (!shipment.pickupGroup) return;
        const group = groups.get(shipment.pickupGroup) || { mask: 0, scu: 0 };
        group.mask |= 1 << index;
        group.scu += shipment.scu;
        groups.set(shipment.pickupGroup, group);
      });
      const deliveryBatches = new Map();
      shipments.forEach((shipment, index) => {
        const key = JSON.stringify([shipment.to, shipment.pickupGroup || shipment.contractId || shipment.id]);
        deliveryBatches.set(key, (deliveryBatches.get(key) || 0) | (1 << index));
      });
      for (const stop of stops) {
        stop.deliveryBatches = [...deliveryBatches.values()].filter(mask => mask & stop.destinationMask);
      }
      function unloadable(mask, collected) {
        for (const group of groups.values()) {
          if ((collected & group.mask) !== group.mask) mask &= ~group.mask;
        }
        return mask;
      }
      const reservations = new Map([[0, 0]]);
      function reservedScu(mask) {
        const cached = reservations.get(mask);
        if (cached !== undefined) return cached;
        let ungrouped = mask;
        let total = 0;
        for (const group of groups.values()) {
          if (mask & group.mask) {
            total += group.scu;
            ungrouped &= ~group.mask;
          }
        }
        while (ungrouped) {
          const bit = ungrouped & -ungrouped;
          total += shipments[31 - Math.clz32(bit)].scu;
          ungrouped ^= bit;
        }
        reservations.set(mask, total);
        return total;
      }
      const startStop = stops.find((stop) => stop.locId === currentId);
      let loaded = shipments.reduce((mask, shipment, index) => shipment.onboard ? mask | (1 << index) : mask, 0);
      if (reservedScu(loaded) > capacity) return fail("船上货物及已开始合同的预留舱位超过载货量。");
      let delivered = 0;
      const startLoad = [];
      const startUnload = [];
      if (startStop && !loaded) {
        const initialUnloadMask = unloadable(startStop.destinationMask & loaded, loaded);
        const loadMask = startStop.originMask & ~(loaded | delivered);
        const sameStopUnloadMask = unloadable(loadMask & startStop.destinationMask, loaded | loadMask);
        loaded = (loaded & ~initialUnloadMask) | loadMask;
        delivered |= initialUnloadMask | sameStopUnloadMask;
        loaded &= ~sameStopUnloadMask;
        shipments.forEach((shipment, index) => {
          if (initialUnloadMask & (1 << index)) startUnload.push(shipment);
          if (loadMask & (1 << index)) startLoad.push(shipment);
          if (sameStopUnloadMask & (1 << index)) startUnload.push(shipment);
        });
      }
      const startScu = reservedScu(loaded);
      if (startScu > capacity) return fail(`当前位置一次装货需要 ${startScu} SCU，超过载货量 ${capacity} SCU。`);
      const memo = new Map();
      const finished = { cost: 0, partialStops: 0 };
      function search(loadedMask, deliveredMask, currentNode) {
        if (deliveredMask === full) return finished;
        const key = ((full + 1) * loadedMask + deliveredMask) * (stops.length + 1) + currentNode;
        if (memo.has(key)) return memo.get(key);
        let best = null;
        for (let index = 0; index < stops.length; index += 1) {
          const stop = stops[index];
          if (!allowRepeatStops) {
            const alreadyVisited = (stop.originMask & (loadedMask | deliveredMask)) ||
              (stop.destinationMask & deliveredMask);
            if (alreadyVisited) continue;
          }
          const unloadMask = unloadable(stop.destinationMask & loadedMask, loadedMask);
          const loadMask = stop.originMask & ~(loadedMask | deliveredMask);
          if (!unloadMask && !loadMask) continue;
          const sameStopUnloadMask = unloadable(loadMask & stop.destinationMask, loadedMask | loadMask);
          const nextLoaded = ((loadedMask & ~unloadMask) | loadMask) & ~sameStopUnloadMask;
          const nextDelivered = deliveredMask | unloadMask | sameStopUnloadMask;
          const nextScu = reservedScu(nextLoaded);
          if (nextScu > capacity) continue;
          const distance = distances[currentNode][index];
          if (!Number.isFinite(distance)) continue;
          const tail = search(
            nextLoaded,
            nextDelivered,
            index,
          );
          if (!tail) continue;
          const cost = distance + tail.cost;
          const partial = stop.deliveryBatches.some(mask => {
            const collected = loadedMask & mask;
            return collected && collected !== (mask & ~deliveredMask);
          });
          const partialStops = Number(partial) + tail.partialStops;
          if (!best || partialStops < best.partialStops || (partialStops === best.partialStops && cost < best.cost)) {
            best = { cost, partialStops, stop, unloadMask, loadMask, sameStopUnloadMask, nextScu, tail };
          }
        }
        memo.set(key, best);
        return best;
      }
      const result = search(loaded, delivered, stops.length);
      if (!result) {
        return fail(allowRepeatStops
          ? "在载货量和取送顺序约束下没有可行路线。请检查载货量，或把同一地点的取送任务拆成更小的合同。"
          : "没有找到可行路线。默认不允许重复停靠；若任务需要回访同一地点，请开启“允许重复停靠同一地点”后重试。");
      }
      const steps = [];
      let previousId = currentId;
      for (let choice = result; choice !== finished; choice = choice.tail) {
        const load = [];
        const unload = [];
        shipments.forEach((shipment, index) => {
          const bit = 1 << index;
          if (choice.unloadMask & bit) unload.push(shipment);
          if (choice.loadMask & bit) load.push(shipment);
          if (choice.sameStopUnloadMask & bit) unload.push(shipment);
        });
        steps.push(buildStep(previousId, { locId: choice.stop.locId, load, unload }, choice.nextScu, "combined"));
        previousId = choice.stop.locId;
      }
      if (startLoad.length || startUnload.length) {
        const startStep = {
          locationId: currentId,
          distance: 0,
          distanceInfo: { cross: false, systems: [] },
          unload: startUnload,
          load: startLoad,
          departScu: startScu,
          phase: "combined",
        };
        steps.unshift(startStep);
      }
      const finalized = finalizeSteps(steps, "interleaved");
      return {
        ok: true,
        mode: "interleaved",
        steps: finalized.merged,
        actions: finalized.merged.flatMap((step) => step.actions),
        totalMeters: finalized.totalMeters,
        totalScu: shipments.reduce((sum, shipment) => sum + shipment.scu, 0),
        crossSystem: finalized.crossSystem,
        partialStops: result.partialStops,
      };
    }

    function updatePickupProgress(plan, done, pickupBoxes, currentId) {
      const groups = new Map();
      for (const action of [...(plan.recordedActions || []), ...plan.actions]) {
        const groupId = action.shipment.pickupGroup;
        if (!groupId) continue;
        const group = groups.get(groupId) || { collected: 0, total: 0, pending: 0, name: action.shipment.contractName };
        if (action.kind === "unload") group.total = action.shipment.scu;
        else if (done[action.id] && pickupBoxes[action.id]) {
          for (const size of BOX_SIZES) group.collected += size * (pickupBoxes[action.id][size] || 0);
        } else group.pending += 1;
        groups.set(groupId, group);
      }
      const skipped = (action) => {
        const group = groups.get(action.shipment.pickupGroup);
        return group && action.kind === "load" && !done[action.id] && group.collected >= group.total;
      };
      const skippedActions = plan.actions.filter(skipped);
      const skippedStops = [];
      let previous = currentId;
      let totalMeters = 0;
      const steps = plan.steps.flatMap((step) => {
        const actions = step.actions.filter((action) => !skipped(action));
        if (!actions.length) {
          skippedStops.push(step.locationId);
          return [];
        }
        const info = skippedActions.length ? distanceInfo(previous, step.locationId) : null;
        previous = step.locationId;
        const distance = info?.meters ?? step.distance;
        totalMeters += distance;
        return [{ ...step, actions, distance, distanceInfo: info || step.distanceInfo }];
      });
      return {
        ...plan,
        steps,
        actions: steps.flatMap((step) => step.actions),
        totalMeters,
        groups,
        skippedActions,
        skippedStops,
      };
    }

    return {
      byId,
      distanceInfo,
      plan,
      updatePickupProgress,
    };
  }

  return { createPlanner, BOX_SIZES, boxCombinations, CARGO_SHIPS, packCargoBoxes };
});
