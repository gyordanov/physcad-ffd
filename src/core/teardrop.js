// Teardrop profile maths for a round hole of radius r whose axis is horizontal.
// Two flanks tangent to the circle meet at an apex; theta is the full angle at the apex.
import { DEG } from "./vec.js";

/** Distance from the circle centre to the apex: r / sin(theta/2). */
export function apexDistance(r, thetaDeg = 90) {
  return r / Math.sin((thetaDeg / 2) * DEG);
}

/** Angle between the "up" direction and each tangent point, seen from the centre: 90 - theta/2. */
export function tangentAngleDeg(thetaDeg = 90) {
  return 90 - thetaDeg / 2;
}

/**
 * Teardrop corner points in the sketch plane. `up` is the unit in-plane direction the apex points
 * along; the flank side is its 90 deg rotation. Returns {apex, t1, t2} as [u,v].
 */
export function teardropPoints(center, r, thetaDeg, up) {
  const side = [-up[1], up[0]];
  const alpha = tangentAngleDeg(thetaDeg) * DEG;
  const at = (k, s) => [
    center[0] + r * (k * up[0] + s * side[0]),
    center[1] + r * (k * up[1] + s * side[1]),
  ];
  const d = apexDistance(r, thetaDeg);
  return {
    apex: [center[0] + d * up[0], center[1] + d * up[1]],
    t1: at(Math.cos(alpha), Math.sin(alpha)),
    t2: at(Math.cos(alpha), -Math.sin(alpha)),
  };
}

/** Area between the flanks and the circle's top arc: r^2 (cot(theta/2) - (pi - theta)/2). */
export function tipArea(r, thetaDeg = 90) {
  const half = (thetaDeg / 2) * DEG;
  return r * r * (1 / Math.tan(half) - (Math.PI - thetaDeg * DEG) / 2);
}

export const tipVolume = (r, length, thetaDeg = 90) => tipArea(r, thetaDeg) * length;
