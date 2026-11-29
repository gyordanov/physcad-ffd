// Sketch and cut steps shared by the horizontal-hole recipes (teardrop, flat roof).
import { vcross, vdot, vsub } from "../core/vec.js";
import { teardropPoints } from "../core/teardrop.js";

const AXIS_ALIGNED_TOL = 1e-3;

export function sketchBasis(frame) {
  const x = frame.xDir;
  return { origin: frame.origin, x, y: vcross(frame.normal, x) };
}

export function inPlaneUp(basis, up) {
  const u = [vdot(up, basis.x), vdot(up, basis.y)];
  const l = Math.hypot(u[0], u[1]);
  if (!(l > 1e-6)) throw new Error("The print direction is square to the hole's entry face; this hole is not horizontal");
  return [u[0] / l, u[1] / l];
}

/** "vertical" / "horizontal" when the in-plane up is axis-aligned, else null (it cannot be pinned by a plain constraint). */
export function pinKind(up2) {
  if (Math.abs(up2[0]) < AXIS_ALIGNED_TOL) return "vertical";
  if (Math.abs(up2[1]) < AXIS_ALIGNED_TOL) return "horizontal";
  return null;
}

/** Opens a sketch on the hole's entry plane and projects the hole edge (linked); `state` tracks it for rollbackSketch. */
export async function openHoleSketch(host, state, body, entry, up) {
  const created = await host.run("sketch.create", { plane: { body, face: entry.plane } });
  const sketchId = created.id;
  state.sketchId = sketchId;
  state.active = true;
  const basis = sketchBasis(created.frame);
  const up2 = inPlaneUp(basis, up);
  const projected = await host.run("sketch.project", { sketch: sketchId, edges: [{ body, edge: entry.edge }] });
  const circleId = projected.ids[0];
  const sk = await host.run("sketch.get", { sketch: sketchId });
  const circle = sk.entities.find((e) => e.id === circleId);
  if (!circle || circle.kind !== "circle") throw new Error("Projecting the hole edge did not give a circle");
  return { sketchId, up2, circle, circleId };
}

/** Two flanks tangent to the circle meeting at an apex with the given included angle, pinned to the in-plane up. */
export async function addFlanks(host, sketchId, circle, circleId, thetaDeg, up2) {
  const pts = teardropPoints(circle.c, circle.r, thetaDeg, up2);
  const l1 = (await host.run("sketch.addLine", { sketch: sketchId, a: pts.t1, b: pts.apex })).ids[0];
  const l2 = (await host.run("sketch.addLine", { sketch: sketchId, a: pts.t2, b: pts.apex })).ids[0];
  const apex1 = { e: l1, p: "b" };
  const constraints = [
    { type: "coincident", points: [apex1, { e: l2, p: "b" }] },
    { type: "tangent", a: l1, b: circleId },
    { type: "tangent", a: l2, b: circleId },
    { type: "pointOnCurve", point: { e: l1, p: "a" }, curve: circleId },
    { type: "pointOnCurve", point: { e: l2, p: "a" }, curve: circleId },
    { type: "angle", a: l1, b: l2, value: thetaDeg },
  ];
  const pin = pinKind(up2);
  if (pin) constraints.push({ type: pin, points: [apex1, { e: circleId, p: "c" }] });
  await host.run("sketch.addConstraints", { sketch: sketchId, constraints });
  return { l1, l2 };
}

/** Cuts the chosen region along the hole: up to its far plane when it has one, else the hole's length. */
export async function cutAlongHole(host, { body, sketchId, region, regions = [region], far, length, what }) {
  const cut = { sketch: sketchId, regions, operation: "cut" };
  if (far.plane) Object.assign(cut, { extent: "to", to: { type: "face", face: { body, face: far.plane } } });
  else Object.assign(cut, { distance: -length });
  const extrude = await host.run("model.extrude", cut);
  if (extrude.state && extrude.state !== "ok") throw new Error(`The ${what} cut failed (${extrude.state})`);
  return extrude;
}

export async function rollbackSketch(host, state) {
  if (!state) return;
  try {
    if (state.active) await host.run("sketch.cancel", {});
    else if (state.sketchId) await host.run("timeline.delete", { id: state.sketchId });
  } catch {
    /* the original error is the useful one */
  }
}

/** Deletes finished features, newest first. */
export async function rollbackFinished(host, ids) {
  for (const id of [...ids].reverse()) {
    try {
      await host.run("timeline.delete", { id });
    } catch {
      /* the original error is the useful one */
    }
  }
}
