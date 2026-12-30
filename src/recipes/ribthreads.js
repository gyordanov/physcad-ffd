// Rib threads (R5.4): around an existing round hole cut the ring between the hole and the outer circle except three
// ribs, then a lead-in at the entrance. All sketches are drawn before any cut, while the hole's rim edge still exists.
import { DEG, vdot, vscale, fmt } from "../core/vec.js";
import {
  RIB_COUNT, RIB_TAPER_DEG, findRibSize, pickRibSize, ribParams, ribGeometry, checkHoleFits, ribCutArea, entranceGeometry,
} from "../core/ribthreads.js";
import { loadHole } from "../rules/holes.js";
import { groupFix } from "../host/fix-groups.js";
import { cutAlongHole, rollbackSketch, rollbackFinished } from "./hole-sketch.js";

export const RIBTHREADS_RECIPE_ID = "ribthreads";
const RIB_REGION_TOL = 0.01;

/** The opening to cut from: the one facing the print direction most, else the first on a plane. */
function chooseEntry(hole, up) {
  const outward = (end) => (end === hole.ends.hi ? hole.axis : vscale(hole.axis, -1));
  const open = hole.openings.filter((e) => e.plane).sort((a, b) => vdot(outward(b), up) - vdot(outward(a), up));
  return open[0] || null;
}

function resolveSize(size, diameter) {
  if (size != null) {
    const found = findRibSize(size);
    if (!found) throw new Error(`Unknown thread size "${size}" (use M3, M4, M5, M6, M8 or 1/4-20)`);
    return found;
  }
  const picked = pickRibSize(diameter);
  if (!picked) throw new Error(`No rib thread size matches a hole of Ø${fmt(diameter)}: pass \`size\` (M3, M4, M5, M6, M8 or 1/4-20)`);
  return picked;
}

const closestRegion = (profiles, want, holes) =>
  profiles
    .filter((p) => p.holes === holes && Math.abs(p.area - want) <= RIB_REGION_TOL * want)
    .sort((a, b) => Math.abs(a.area - want) - Math.abs(b.area - want))[0];

/**
 * The regions that make up the ring to cut: one profile with the hole as its hole, or, when the ribs touch the hole
 * (hole as wide as the ribs' inner circle) and split the ring, its RIB_COUNT equal pieces.
 */
export function ribRingRegions(profiles, want) {
  const single = closestRegion(profiles, want, 1);
  if (single) return [single.region];
  const pieces = new Map();
  for (const p of profiles.filter((q) => q.holes === 0 && Math.abs(q.area - want / RIB_COUNT) <= RIB_REGION_TOL * want / RIB_COUNT)) {
    const key = p.centroid.map((v) => v.toFixed(3)).join(",");
    if (pieces.has(key) && p.region.startsWith("face+")) continue;
    pieces.set(key, p);
  }
  return pieces.size === RIB_COUNT ? [...pieces.values()].map((p) => p.region) : null;
}

export async function applyRibThreads({ host, body, face, size, rotation = 0, engagement, ribDiameter, profile, groupName }) {
  const hole = await loadHole(host, body, face, profile.up);
  if (!hole.complete) throw new Error(`Face ${face} is not a full round hole (a hole that already has ribs, a teardrop or a roof is not one)`);
  const entry = chooseEntry(hole, profile.up);
  if (!entry) throw new Error(`Hole ${face} does not open onto a plane square to its axis`);
  const row = resolveSize(size, hole.diameter);
  const p = ribParams(row, { engagement, ribDiameter });
  const geo = ribGeometry(p);
  checkHoleFits(p, hole.diameter);
  if (!Number.isFinite(rotation)) throw new Error("rotation must be a number of degrees");
  // three-fold symmetry: only rotation modulo 120 matters
  const rot = ((rotation % 120) + 120) % 120;
  const far = entry === hole.ends.lo ? hole.ends.hi : hole.ends.lo;
  const lead = entranceGeometry(p, hole.diameter, hole.length);

  const state = { sketchId: null, active: false };
  const ids = [];
  try {
    const created = await host.run("sketch.create", { plane: { body, face: entry.plane } });
    state.sketchId = created.id;
    state.active = true;
    const sketchId = created.id;
    const projected = await host.run("sketch.project", { sketch: sketchId, edges: [{ body, edge: entry.edge }] });
    const holeId = projected.ids[0];
    const first = await host.run("sketch.get", { sketch: sketchId });
    const rim = first.entities.find((e) => e.id === holeId);
    if (!rim || rim.kind !== "circle") throw new Error("Projecting the hole edge did not give a circle");
    const [cx, cy] = rim.c;
    const at = (deg, radius) => [cx + radius * Math.cos(deg * DEG), cy + radius * Math.sin(deg * DEG)];
    const add = async (tool, args) => (await host.run(tool, { sketch: sketchId, ...args })).ids;

    const outerId = (await add("sketch.addCircle", { center: [cx, cy], radius: geo.outerRadius }))[0];
    const innerId = (await add("sketch.addCircle", { center: [cx, cy], radius: geo.innerRadius }))[0];
    await host.run("sketch.toggleConstruction", { sketch: sketchId, ids: [innerId] });
    const angles = Array.from({ length: RIB_COUNT }, (_, i) => rot + (i * 360) / RIB_COUNT);
    const ribIds = [];
    for (const a of angles) ribIds.push((await add("sketch.addCircle", { center: at(a, geo.centerRadius), radius: geo.ribRadius }))[0]);

    const first1 = [
      { type: "concentric", a: outerId, b: holeId },
      { type: "concentric", a: innerId, b: holeId },
      { type: "diameter", curve: outerId, value: p.outerDiameter },
      { type: "diameter", curve: innerId, value: 2 * geo.innerRadius },
      { type: "diameter", curve: ribIds[0], value: p.ribDiameter },
      ...ribIds.slice(1).map((r) => ({ type: "equal", a: ribIds[0], b: r })),
      ...ribIds.map((r) => ({ type: "tangent", a: r, b: innerId })),
    ];
    const dims1 = (await host.run("sketch.addConstraints", { sketch: sketchId, constraints: first1 })).ids;

    // construction spokes pin the ribs 120 deg apart; the horizontal reference line carries the rotation
    const spokes = [];
    for (const a of angles) spokes.push((await add("sketch.addLine", { a: [cx, cy], b: at(a, geo.centerRadius) }))[0]);
    const ref = (await add("sketch.addLine", { a: [cx, cy], b: [cx + 1, cy] }))[0];
    await host.run("sketch.toggleConstruction", { sketch: sketchId, ids: [...spokes, ref] });
    const centre = { e: holeId, p: "c" };
    const second = [
      ...spokes.flatMap((l, i) => [
        { type: "coincident", points: [{ e: l, p: "a" }, centre] },
        { type: "coincident", points: [{ e: l, p: "b" }, { e: ribIds[i], p: "c" }] },
      ]),
      { type: "coincident", points: [{ e: ref, p: "a" }, centre] },
      { type: "horizontal", line: ref },
      { type: "length", line: ref, value: 1 },
      { type: "angle", a: ref, b: spokes[0], value: rot },
      { type: "angle", a: spokes[0], b: spokes[1], value: 360 / RIB_COUNT },
      { type: "angle", a: spokes[1], b: spokes[2], value: 360 / RIB_COUNT },
    ];
    const dims2 = (await host.run("sketch.addConstraints", { sketch: sketchId, constraints: second })).ids;
    const dimensions = {
      outerDiameter: dims1[2],
      ribInnerDiameter: dims1[3],
      ribDiameter: dims1[4],
      rotation: dims2[spokes.length * 2 + 3],
    };

    const solved = await host.run("sketch.get", { sketch: sketchId });
    if (solved.status && solved.status.dof !== 0) throw new Error(`The rib sketch is not fully constrained (dof ${solved.status.dof})`);
    const ringRegions = ribRingRegions(solved.profiles || [], ribCutArea(p, hole.diameter));
    if (!ringRegions) throw new Error("The rib sketch produced no region of the expected size");
    await host.run("sketch.finish", {});
    state.active = false;
    ids.push(sketchId);

    // lead-in sketch: the outer circle is projected from the rib sketch, so it follows that dimension
    let leadSketch = null;
    let leadRegion = null;
    if (lead.depth > 0) {
      const made = await host.run("sketch.create", { plane: { body, face: entry.plane } });
      state.sketchId = made.id;
      state.active = true;
      await host.run("sketch.project", { sketch: made.id, sketchEntities: [{ sketch: sketchId, entity: outerId }] });
      const lsk = await host.run("sketch.get", { sketch: made.id });
      leadRegion = closestRegion(lsk.profiles || [], Math.PI * geo.outerRadius ** 2, 0);
      if (!leadRegion) throw new Error("The lead-in sketch produced no disc");
      await host.run("sketch.finish", {});
      state.active = false;
      leadSketch = made.id;
      ids.push(leadSketch);
    }

    const ribCut = await cutAlongHole(host, { body, sketchId, regions: ringRegions, far, length: hole.length, what: "rib" });
    ids.push(ribCut.id);

    const extrudes = [ribCut.id];
    let leadIn = { done: false, reason: lead.depth > 0 ? null : "the hole is shorter than the entrance" };
    if (leadSketch) {
      const leadIds = [];
      try {
        const cyl = await host.run("model.extrude", { sketch: leadSketch, regions: [leadRegion.region], operation: "cut", distance: -lead.depth });
        leadIds.push(cyl.id);
        if (cyl.state && cyl.state !== "ok") throw new Error(`state ${cyl.state}`);
        if (lead.coneLength > 0) {
          const cone = await host.run("model.extrude", {
            sketch: leadSketch, regions: [leadRegion.region], operation: "cut",
            start: "offset", startOffset: -lead.depth, distance: -lead.coneLength, taper: RIB_TAPER_DEG,
          });
          leadIds.push(cone.id);
          if (cone.state && cone.state !== "ok") throw new Error(`state ${cone.state}`);
        }
        ids.push(...leadIds);
        extrudes.push(...leadIds);
        leadIn = { done: true, depth: lead.depth, coneLength: lead.coneLength, taperDeg: lead.taperDeg };
      } catch (err) {
        await rollbackFinished(host, [leadSketch, ...leadIds]);
        ids.splice(ids.indexOf(leadSketch), 1);
        leadIn = { done: false, reason: String((err && err.message) || err) };
      }
    }

    const name = groupName ?? `Rib threads ${row.name} (R5.4)`;
    const group = await groupFix(host, { ids, name, kind: "ribthreads", rule: "R5.4" });
    return {
      group, name, size: row.name, face, body, sketches: ids.filter((id) => id === sketchId || id === leadSketch),
      extrudes, dimensions, rotation: rot, leadIn,
    };
  } catch (err) {
    if (state.active) await rollbackSketch(host, state);
    await rollbackFinished(host, ids);
    throw err;
  }
}
