// R2.3 seam teardrop: the pure rules for a vertical hole's seam corner (angle, direction, volume, eligibility).
import { DEG } from "./vec.js";
import { classifyHole } from "./classify.js";
import { tipVolume } from "./teardrop.js";

/** The corner angle the article gives for a vertical hole's teardrop. */
export const SEAM_ANGLE = 120;
export const SEAM_ANGLE_MIN = 20;
export const SEAM_ANGLE_MAX = 160;
/** A removed volume off the analytic one by more than this means the cut met something else. */
export const SEAM_VOLUME_TOL = 0.02;

const AXIS_TOL_DEG = 1e-6;

export function checkSeamAngle(angle) {
  if (!(Number.isFinite(angle) && angle >= SEAM_ANGLE_MIN && angle <= SEAM_ANGLE_MAX)) {
    throw new Error(`angle must be between ${SEAM_ANGLE_MIN} and ${SEAM_ANGLE_MAX} degrees`);
  }
}

export const normalizeRotation = (deg) => ((deg % 360) + 360) % 360;

/** Unit in-sketch direction at `deg` from the sketch x axis, exact on the axes. */
export function rotationUp(deg) {
  const d = normalizeRotation(deg);
  const snap = (v) => (Math.abs(v) < 1e-12 ? 0 : v);
  return [snap(Math.cos(d * DEG)), snap(Math.sin(d * DEG))];
}

/**
 * How a corner direction is pinned in a sketch: "horizontal" / "vertical" on the sketch axes, else an angle against
 * the horizontal reference line (unsigned, so folded into 0..180; the drawn side decides the rest).
 */
export function cornerPin(deg) {
  const d = normalizeRotation(deg);
  const onAxis = (a) => Math.abs(((d - a + 180) % 360) - 180) < AXIS_TOL_DEG;
  if (onAxis(0) || onAxis(180)) return { kind: "horizontal" };
  if (onAxis(90) || onAxis(270)) return { kind: "vertical" };
  return { kind: "angle", value: d > 180 ? 360 - d : d };
}

/** Material the cut removes: one tip along the hole, two when double sided (the tips lie on opposite sides). */
export const seamVolume = (r, length, angle, doubleSided = false) => tipVolume(r, length, angle) * (doubleSided ? 2 : 1);

/**
 * Why a hole cannot take a seam teardrop, or null. `owner` is the rule id of the plugin fix that made the hole's face;
 * `counterbore` is true for an R3.5 counterbore; `floor` is true when a plane the hole opens onto is the floor of another hole (a counterbore ceiling).
 */
export function seamRefusal(hole, up, { owner = null, floor = false, counterbore = false } = {}) {
  if (owner) return `Hole ${hole.name} was made by this plugin's ${owner} fix`;
  if (!hole.complete) return `Hole ${hole.name} is not a full round hole (a hole that already has a seam teardrop, ribs, a teardrop or a roof is not one)`;
  const orient = classifyHole(hole.axis, up);
  if (orient.kind !== "vertical") {
    return `Hole ${hole.name} is ${orient.kind} (${orient.angle.toFixed(1)}° to the print direction), not vertical${orient.kind === "horizontal" ? ": rule R2.2 covers horizontal holes" : ""}`;
  }
  if (!hole.openings.some((e) => e.plane)) return `Hole ${hole.name} does not open onto a plane square to its axis`;
  if (counterbore) return `Hole ${hole.name} is a counterbore opening toward the bed: rule R3.5 comes first (a seam teardrop would hide its finding)`;
  if (floor) return `Hole ${hole.name} ends on the floor of a counterbore or another hole`;
  return null;
}
