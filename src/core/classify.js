// Hole orientation relative to the print direction.
import { vangleDeg } from "./vec.js";

export const ORIENTATION_TOLERANCE_DEG = 15;

/** Acute angle (0..90) between a hole's axis line and the print direction. */
export function axisToUpDeg(axis, up) {
  const a = vangleDeg(axis, up);
  return a > 90 ? 180 - a : a;
}

/** "vertical" within 15 deg of parallel, "horizontal" within 15 deg of perpendicular, else "angled". */
export function classifyHole(axis, up, tol = ORIENTATION_TOLERANCE_DEG) {
  const angle = axisToUpDeg(axis, up);
  const kind = angle <= tol ? "vertical" : angle >= 90 - tol ? "horizontal" : "angled";
  return { kind, angle };
}
