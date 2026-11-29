// R5.4 thread-forming ribs: the size table and the pure maths of the rib profile.
// The table values are those of Rahix's FusedFilamentDesign addon (LGPL-2.1-or-later), column for column.
import { DEG, fmt } from "./vec.js";

export const RIB_COUNT = 3;
export const RIB_TAPER_DEG = 20;
export const ENTRANCE_OVERSHOOT = 1.1;
// a hole counts as "this size" from its core drill up to the tapping bore plus this much
export const BORE_TOLERANCE = 0.25;

/** name, then the addon's columns in its order; mm. */
const sizeRow = (name, normative, core_diameter, core_bore, entrance_depth, outer_diameter, rib_engagement, rib_diameter) =>
  Object.freeze({ name, normative, core_diameter, core_bore, entrance_depth, outer_diameter, rib_engagement, rib_diameter });

export const RIB_TABLE = Object.freeze([
  sizeRow("M3", 3, 2.39, 2.5, 0.6, 3.4, 0.2, 10),
  sizeRow("M4", 4, 3.14, 3.3, 0.8, 4.4, 0.3, 1.6),
  sizeRow("M5", 5, 4.02, 4.2, 1.0, 5.4, 0.4, 2.0),
  sizeRow("M6", 6, 4.77, 5.0, 1.2, 6.4, 0.5, 2.2),
  sizeRow("M8", 8, 6.47, 6.8, 1.4, 8.5, 0.5, 2.6),
  sizeRow("1/4-20", 6.35, 4.975, 5.1, 1.2, 7.15, 0.6, 2.2),
]);

const ALIASES = { "M3X0.5": "M3", "M4X0.7": "M4", "M5X0.8": "M5", "M6X1.0": "M6", "M6X1": "M6", "M8X1.25": "M8", "1/4": "1/4-20", "UNC1/4": "1/4-20", "UNC1/4-20": "1/4-20" };

/** A table row by name ("M3", "m3x0.5", "UNC 1/4-20", "1/4"); null when unknown. */
export function findRibSize(text) {
  const key = String(text ?? "").toUpperCase().replace(/\s+/g, "");
  const name = ALIASES[key] || key;
  return RIB_TABLE.find((r) => r.name.toUpperCase() === name) || null;
}

/** The table row for a hole diameter, or null: the nearest tapping bore among the sizes whose range holds it. */
export function pickRibSize(diameter) {
  const fits = RIB_TABLE.filter((r) => diameter >= r.core_diameter - 1e-9 && diameter <= r.core_bore + BORE_TOLERANCE + 1e-9);
  fits.sort((a, b) => Math.abs(a.core_bore - diameter) - Math.abs(b.core_bore - diameter));
  return fits[0] || null;
}

/** Working parameters (camelCase) from a table entry, with optional overrides of engagement and rib diameter. */
export function ribParams(entry, { engagement, ribDiameter } = {}) {
  return {
    name: entry.name,
    normative: entry.normative,
    coreDiameter: entry.core_diameter,
    coreBore: entry.core_bore,
    entranceDepth: entry.entrance_depth,
    outerDiameter: entry.outer_diameter,
    engagement: engagement ?? entry.rib_engagement,
    ribDiameter: ribDiameter ?? entry.rib_diameter,
  };
}

/** Diameter of the circle the ribs reach inward to (the bolt's thread root zone). */
export const ribInnerDiameter = (p) => p.normative - 2 * p.engagement;

export const ribCenterRadius = (p) => (p.normative - 2 * p.engagement + p.ribDiameter) / 2;

/** Area shared by two circles of radii r1, r2 whose centres are d apart. */
export function lensArea(r1, r2, d) {
  if (d >= r1 + r2) return 0;
  if (d <= Math.abs(r1 - r2)) return Math.PI * Math.min(r1, r2) ** 2;
  const a = r1 * r1 * Math.acos((d * d + r1 * r1 - r2 * r2) / (2 * d * r1));
  const b = r2 * r2 * Math.acos((d * d + r2 * r2 - r1 * r1) / (2 * d * r2));
  const k = 0.5 * Math.sqrt((-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));
  return a + b - k;
}

/**
 * Checks the parameters as the addon does (ribs reach the outer circle, rib_diameter >= 2 x engagement, sizes positive,
 * outer >= normative) plus that the ribs do not overlap. Returns the derived geometry.
 */
export function ribGeometry(p) {
  const R = p.outerDiameter / 2;
  const r = p.ribDiameter / 2;
  if (!(p.engagement > 0)) throw new Error("Rib engagement must be above 0");
  if (!(p.ribDiameter >= 2 * p.engagement)) throw new Error("Rib diameter must be at least twice the engagement");
  if (!(p.entranceDepth > 0)) throw new Error("Entrance depth must be above 0");
  if (!(p.outerDiameter >= p.normative)) throw new Error("Outer diameter must not be below the thread's nominal diameter");
  const Rc = ribCenterRadius(p);
  if (!(Math.abs(R - r) < Rc && Rc < R + r)) throw new Error("The ribs do not intersect the outer diameter");
  const halfAngle = Math.acos((R * R + Rc * Rc - r * r) / (2 * R * Rc)) / DEG;
  if (!(halfAngle < 180 / RIB_COUNT)) throw new Error("The ribs overlap each other; use a smaller rib diameter");
  return { outerRadius: R, ribRadius: r, centerRadius: Rc, innerRadius: ribInnerDiameter(p) / 2, halfAngleDeg: halfAngle };
}

/** Throws a clear message when a hole of this diameter cannot take the ribs. */
export function checkHoleFits(p, holeDiameter) {
  if (holeDiameter > p.normative + 1e-9) throw new Error(`Hole Ø${fmt(holeDiameter)} is wider than the ${p.name} thread (Ø${fmt(p.normative)})`);
  const limit = ribInnerDiameter(p);
  if (holeDiameter > limit + 1e-9) {
    throw new Error(`Hole too large for ${p.name} ribs: Ø${fmt(holeDiameter)} exceeds Ø${fmt(limit)} (nominal Ø${fmt(p.normative)} - 2 x engagement ${fmt(p.engagement)})`);
  }
}

/** Area of the outer disc left after the three rib lumps: the sketch profile the addon cuts. */
export function ribProfileArea(p) {
  const g = ribGeometry(p);
  return Math.PI * g.outerRadius ** 2 - RIB_COUNT * lensArea(g.outerRadius, g.ribRadius, g.centerRadius);
}

/** Cross-section removed around an existing round hole (the profile minus the hole). */
export const ribCutArea = (p, holeDiameter) => ribProfileArea(p) - (Math.PI * holeDiameter * holeDiameter) / 4;

/** Entrance lead-in: a straight cylinder of the outer diameter, then a cone narrowing at 20 deg until it is inside the hole. */
export function entranceGeometry(p, holeDiameter, holeLength) {
  const rho0 = p.outerDiameter / 2;
  const depth = Math.min(p.entranceDepth, holeLength);
  const wanted = (ENTRANCE_OVERSHOOT * (rho0 - holeDiameter / 2)) / Math.tan(RIB_TAPER_DEG * DEG);
  const cone = Math.max(0, Math.min(wanted, holeLength - depth));
  return { depth, coneLength: cone > 1e-6 ? cone : 0, taperDeg: RIB_TAPER_DEG };
}

/** Rib material the lead-in removes: the lumps inside the cylinder, then inside the shrinking cone (Simpson over the radius). */
export function entranceVolume(p, holeDiameter, holeLength) {
  const g = ribGeometry(p);
  const e = entranceGeometry(p, holeDiameter, holeLength);
  const lumps = (rho) => RIB_COUNT * lensArea(rho, g.ribRadius, g.centerRadius);
  let volume = e.depth * lumps(g.outerRadius);
  if (e.coneLength > 0) {
    const t = Math.tan(RIB_TAPER_DEG * DEG);
    const end = Math.max(g.outerRadius - e.coneLength * t, 0);
    const n = 20000;
    const h = (g.outerRadius - end) / n;
    let sum = lumps(end) + lumps(g.outerRadius);
    for (let i = 1; i < n; i++) sum += lumps(end + i * h) * (i % 2 ? 4 : 2);
    volume += (sum * h) / 3 / t;
  }
  return volume;
}

/** Everything the fix removes from a hole: the rib cross-section along its length plus the lead-in. */
export const ribVolume = (p, holeDiameter, holeLength) => ribCutArea(p, holeDiameter) * holeLength + entranceVolume(p, holeDiameter, holeLength);
