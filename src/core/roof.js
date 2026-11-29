// Flat-roof profile maths for a round hole of radius r whose axis is horizontal.
// Two flanks tangent to the circle (included angle 2 x overhang) are cut off by a roof line
// perpendicular to the print direction at r + clearance above the axis.
import { DEG } from "./vec.js";
import { apexDistance } from "./teardrop.js";

export const DEFAULT_OVERHANG_DEG = 45;
export const DEFAULT_ROOF_CLEARANCE = 0.2;

/** Roof height above the axis, flank tangent point and roof half width; throws when the roof would sit above the apex. */
export function roofGeometry(r, overhangDeg = DEFAULT_OVERHANG_DEG, clearance = DEFAULT_ROOF_CLEARANCE) {
  if (!(r > 0)) throw new Error("radius must be above 0");
  if (!(overhangDeg > 10 && overhangDeg < 80)) throw new Error("overhang must be between 10 and 80 degrees");
  if (!(clearance >= 0)) throw new Error("clearance must be 0 or more");
  const half = overhangDeg * DEG;
  const alpha = Math.PI / 2 - half; // angle from "up" to the tangent point, seen from the centre
  const apex = apexDistance(r, 2 * overhangDeg);
  const height = r + clearance;
  if (!(height < apex)) throw new Error(`Roof (${height.toFixed(2)} mm above the axis) would sit above the flank apex (${apex.toFixed(2)} mm); lower the clearance or raise the overhang angle`);
  const tangentUp = r * Math.cos(alpha);
  const tangentSide = r * Math.sin(alpha);
  const halfWidth = tangentSide * ((apex - height) / (apex - tangentUp));
  return { height, apex, alpha, tangentUp, tangentSide, halfWidth };
}

/** Corner points {t1, t2, c1, c2} in the sketch plane; `up` is the unit in-plane direction of the roof's normal. */
export function roofPoints(center, r, overhangDeg, clearance, up) {
  const g = roofGeometry(r, overhangDeg, clearance);
  const side = [-up[1], up[0]];
  const at = (k, s) => [center[0] + k * up[0] + s * side[0], center[1] + k * up[1] + s * side[1]];
  return {
    t1: at(g.tangentUp, g.tangentSide),
    t2: at(g.tangentUp, -g.tangentSide),
    c1: at(g.height, g.halfWidth),
    c2: at(g.height, -g.halfWidth),
  };
}

/** Area between the flanks, the roof and the circle's top arc. */
export function roofArea(r, overhangDeg = DEFAULT_OVERHANG_DEG, clearance = DEFAULT_ROOF_CLEARANCE) {
  const g = roofGeometry(r, overhangDeg, clearance);
  const trapezoid = (g.tangentSide + g.halfWidth) * (g.height - g.tangentUp);
  const arcAngle = 2 * g.alpha;
  return trapezoid - (r * r * (arcAngle - Math.sin(arcAngle))) / 2;
}

export const roofVolume = (r, length, overhangDeg, clearance) => roofArea(r, overhangDeg, clearance) * length;
