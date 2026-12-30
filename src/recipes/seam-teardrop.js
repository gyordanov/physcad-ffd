// Seam teardrop (R2.3): on a vertical hole's entry face, project the hole's circle (linked), add one corner (two
// tangent flanks meeting at the angle, or two opposite ones), cut it the hole's whole length, then group the features.
import { vdot, vscale, fmt } from "../core/vec.js";
import { teardropPoints, tipArea } from "../core/teardrop.js";
import { SEAM_ANGLE, SEAM_VOLUME_TOL, checkSeamAngle, rotationUp, cornerPin, normalizeRotation, seamVolume } from "../core/seam.js";
import { groupFix, readDocument } from "../host/fix-groups.js";
import { featureOwners } from "../core/overhang.js";
import { loadHole, analyzeAllHoles } from "../rules/holes.js";
import { seamHoleRefusal } from "../rules/r2-3-seam-teardrop.js";
import { timelineIds } from "./edges.js";
import { sketchBasis, cutAlongHole, rollbackSketch, rollbackFinished } from "./hole-sketch.js";

const TIP_REGION_TOL = 0.05;

/** The opening to sketch on: the one facing the print direction most, else the first on a plane. */
function seamEntry(hole, up) {
  const outward = (end) => (end === hole.ends.hi ? hole.axis : vscale(hole.axis, -1));
  return hole.openings.filter((e) => e.plane).sort((a, b) => vdot(outward(b), up) - vdot(outward(a), up))[0] || null;
}

/** One corner: two flanks tangent to the circle, meeting at an apex pinned in the direction `deg`; returns the ids of its angle dimension (and rotation one). */
async function addCorner(host, sketchId, circle, circleId, theta, deg) {
  const pts = teardropPoints(circle.c, circle.r, theta, rotationUp(deg));
  const add = async (tool, args) => (await host.run(tool, { sketch: sketchId, ...args })).ids[0];
  const l1 = await add("sketch.addLine", { a: pts.t1, b: pts.apex });
  const l2 = await add("sketch.addLine", { a: pts.t2, b: pts.apex });
  const apex = { e: l1, p: "b" };
  const centre = { e: circleId, p: "c" };
  const constraints = [
    { type: "coincident", points: [apex, { e: l2, p: "b" }] },
    { type: "tangent", a: l1, b: circleId },
    { type: "tangent", a: l2, b: circleId },
    { type: "pointOnCurve", point: { e: l1, p: "a" }, curve: circleId },
    { type: "pointOnCurve", point: { e: l2, p: "a" }, curve: circleId },
    { type: "angle", a: l1, b: l2, value: theta },
  ];
  const pin = cornerPin(deg);
  let rotationAt = -1;
  if (pin.kind !== "angle") {
    constraints.push({ type: pin.kind, points: [apex, centre] });
    return { angleId: (await host.run("sketch.addConstraints", { sketch: sketchId, constraints })).ids[5], rotationId: null };
  }
  // an arbitrary direction needs a reference: construction lines centre->apex and centre->(+x), joined by an angle
  const axis = await add("sketch.addLine", { a: pts.apex, b: circle.c, construction: true });
  const ref = await add("sketch.addLine", { a: circle.c, b: [circle.c[0] + 1, circle.c[1]], construction: true });
  constraints.push(
    { type: "coincident", points: [{ e: axis, p: "a" }, apex] },
    { type: "coincident", points: [{ e: axis, p: "b" }, centre] },
    { type: "coincident", points: [{ e: ref, p: "a" }, centre] },
    { type: "horizontal", line: ref },
    { type: "length", line: ref, value: 1 },
  );
  rotationAt = constraints.length;
  constraints.push({ type: "angle", a: ref, b: axis, value: pin.value });
  const ids = (await host.run("sketch.addConstraints", { sketch: sketchId, constraints })).ids;
  return { angleId: ids[5], rotationId: ids[rotationAt] };
}

/** Tip regions of the solved sketch: area near `want`, no holes, one per distinct centroid (duplicates carry a `face+` prefix). */
export function tipRegions(profiles, want) {
  const byCentroid = new Map();
  for (const p of profiles) {
    if (p.holes !== 0 || !(Math.abs(p.area - want) <= TIP_REGION_TOL * want)) continue;
    const key = p.centroid.map((v) => v.toFixed(3)).join(",");
    if (!byCentroid.has(key) || byCentroid.get(key).region.startsWith("face+")) byCentroid.set(key, p);
  }
  return [...byCentroid.values()];
}

export async function applySeamTeardrop({ host, body, face, angle = SEAM_ANGLE, rotation = 0, doubleSided = false, profile, groupName }) {
  checkSeamAngle(angle);
  if (!Number.isFinite(rotation)) throw new Error("rotation must be a number of degrees");
  const deg = normalizeRotation(rotation);
  const hole = await loadHole(host, body, face, profile.up);
  const owners = featureOwners(await readDocument(host));
  const refusal = seamHoleRefusal(hole, profile.up, owners, await analyzeAllHoles(host, body, profile.up));
  if (refusal) throw new Error(refusal);
  const entry = seamEntry(hole, profile.up);
  const far = entry === hole.ends.lo ? hole.ends.hi : hole.ends.lo;
  const before = (await host.run("inspect.body", { body, summary: true })).massProps.volume;
  const corners = doubleSided ? [deg, normalizeRotation(deg + 180)] : [deg];

  const known = await timelineIds(host);
  const state = { sketchId: null, active: false };
  const ids = [];
  try {
    const created = await host.run("sketch.create", { plane: { body, face: entry.plane } });
    const sketchId = created.id;
    state.sketchId = sketchId;
    state.active = true;
    const projected = await host.run("sketch.project", { sketch: sketchId, edges: [{ body, edge: entry.edge }] });
    const circleId = projected.ids[0];
    const circle = (await host.run("sketch.get", { sketch: sketchId })).entities.find((e) => e.id === circleId);
    if (!circle || circle.kind !== "circle") throw new Error("Projecting the hole edge did not give a circle");

    const made = [];
    for (const d of corners) made.push(await addCorner(host, sketchId, circle, circleId, angle, d));
    if (made.length > 1) {
      // one angle dimension drives both corners
      await host.run("sketch.dimensionExpression", { sketch: sketchId, id: made[1].angleId, expr: `d${String(made[0].angleId).replace(/^\D+/, "")}` });
    }
    const solved = await host.run("sketch.get", { sketch: sketchId });
    if (solved.status && solved.status.dof !== 0) throw new Error(`The seam teardrop sketch is not fully constrained (dof ${solved.status.dof})`);
    const tips = tipRegions(solved.profiles || [], tipArea(circle.r, angle));
    if (tips.length < corners.length) throw new Error("The seam teardrop sketch produced no corner region of the expected size");
    await host.run("sketch.finish", {});
    state.active = false;
    ids.push(sketchId);

    const extrude = await cutAlongHole(host, { body, sketchId, regions: tips.slice(0, corners.length).map((t) => t.region), far, length: hole.length, what: "seam teardrop" });
    ids.push(extrude.id);
    const after = await host.run("inspect.body", { body, summary: true });
    const removed = before - after.massProps.volume;
    const expected = seamVolume(circle.r, hole.length, angle, doubleSided);
    if (!after.valid || Math.abs(removed - expected) > SEAM_VOLUME_TOL * expected) {
      throw new Error(`The seam teardrop did not cut as designed (removed ${fmt(removed)} mm³ of ${fmt(expected)}): the corner meets another cavity or leaves the body`);
    }

    const name = groupName ?? `Seam teardrop Ø${fmt(hole.diameter)} (R2.3)`;
    const group = await groupFix(host, { ids, name, kind: "seamTeardrop", rule: "R2.3" });
    const basis = sketchBasis(created.frame);
    const dir = (d) => {
      const u = rotationUp(d);
      return basis.x.map((_, i) => basis.x[i] * u[0] + basis.y[i] * u[1]);
    };
    return {
      group, name, sketch: sketchId, extrude: extrude.id, face, body, angle, rotation: deg, doubleSided,
      corners: corners.map(dir), volume: expected,
      dimensions: { angle: made[0].angleId, rotation: made.map((m) => m.rotationId) },
    };
  } catch (err) {
    if (state.active) await rollbackSketch(host, state);
    // a failed cut stays in the timeline in an error state, so everything new goes, not just what was recorded
    const now = await timelineIds(host).catch(() => known);
    await rollbackFinished(host, [...now].filter((id) => !known.has(id)));
    throw err;
  }
}
