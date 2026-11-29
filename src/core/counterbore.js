// R3.5 maths and classification: a counterbore that opens toward the bed, with a smaller coaxial hole above its ceiling.
import { vdot, vsub, vscale, vlen } from "./vec.js";
import { classifyHole } from "./classify.js";

const COAXIAL_DIST = 1e-3;
const PARALLEL = 0.9999;

const outwardOfOpening = (hole, end) => (end === hole.ends.hi ? hole.axis : vscale(hole.axis, -1));

function coaxial(a, b) {
  if (Math.abs(vdot(a.axis, b.axis)) < PARALLEL) return false;
  const d = vsub(b.centerLo, a.centerLo);
  const along = vscale(a.axis, vdot(d, a.axis));
  return vlen(vsub(d, along)) < COAXIAL_DIST;
}

/**
 * holes: analyzeHole results. Returns one entry per counterbore that opens toward -up and has a smaller
 * coaxial hole ending on its ceiling: {counterbore, small, ceiling, ceilingEnd, smallEnd}.
 */
export function findCounterbores(holes, up) {
  const out = [];
  for (const cb of holes) {
    if (!cb.complete || !cb.blind || classifyHole(cb.axis, up).kind !== "vertical") continue;
    const open = cb.openings[0];
    if (vdot(outwardOfOpening(cb, open), up) >= 0) continue;
    const ceilingEnd = open === cb.ends.lo ? cb.ends.hi : cb.ends.lo;
    if (!ceilingEnd.bottom || !ceilingEnd.plane) continue;
    const small = holes
      .filter((h) => h !== cb && h.complete && h.radius < cb.radius && coaxial(cb, h))
      .map((h) => ({ h, end: [h.ends.lo, h.ends.hi].find((e) => e.plane === ceilingEnd.plane && e.opening) }))
      .find((x) => x.end);
    if (!small) continue;
    out.push({ counterbore: cb, small: small.h, ceiling: ceilingEnd.plane, ceilingEnd, smallEnd: small.end });
  }
  return out;
}

/** Area of the disc of radius R clipped to the strip |x| <= w. */
export function stripArea(R, w) {
  if (!(w < R)) throw new Error("the small hole must be narrower than the counterbore");
  return 2 * (w * Math.sqrt(R * R - w * w) + R * R * Math.asin(w / R));
}

/**
 * Material removed by both bridge cuts: the strip (disc clipped to the small hole's width, minus the hole)
 * one layer high, then the square circumscribing the hole, one more layer high.
 */
export function bridgeVolume(d, D, layer) {
  const hole = (Math.PI * d * d) / 4;
  return layer * (stripArea(D / 2, d / 2) - hole) + layer * (d * d - hole);
}
