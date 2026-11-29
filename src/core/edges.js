// Edge classification for R2.1 (fillets on vertical edges, chamfers on edges lying on the bed). Pure maths on
// inspect.body faces and edges; no host access.
import { vsub, vscale, vdot, vnorm, vlen, vperp, vangleDeg, DEG } from "./vec.js";
import { ORIENTATION_TOLERANCE_DEG } from "./classify.js";

/** Two faces meeting at less than this angle between their normals count as smooth, not sharp. */
export const SHARP_MIN_DEG = 15;
/** A bottom edge needs a chamfer while its neighbour face leans less than this below the horizontal (a wall is 0). */
export const WALL_TILT_MAX_DEG = 30;
/** A neighbour round face leaning at least this far below the horizontal is a fillet running tangent into the bed face. */
export const TANGENT_TILT_MIN_DEG = 75;

const BED_NORMAL_COS = 0.9998;
const HEIGHT_TOL = 0.01;
const SIDE_EPS = 1e-6;

export const isPlane = (f) => !!f && f.surface === "plane" && Array.isArray(f.normal) && Array.isArray(f.centroid);
const isOutsideCylinder = (f) => !!f && f.surface === "cylinder" && f.internal === false && !!f.axis && Array.isArray(f.axis.origin);

/** Outward unit normal of a plane, or of an outside cylinder at point p; null for any other surface. */
export function surfaceNormalAt(face, p) {
  if (isPlane(face)) return vnorm(face.normal);
  if (isOutsideCylinder(face)) {
    const radial = vperp(vsub(p, face.axis.origin), vnorm(face.axis.dir));
    const l = vlen(radial);
    return l > 1e-9 ? vscale(radial, 1 / l) : null;
  }
  return null;
}

/** Unit direction of a straight edge, null for any other curve. */
export function lineDirection(edge) {
  if (edge.curve !== "line" || !edge.endpoints) return null;
  const d = vsub(edge.endpoints[1], edge.endpoints[0]);
  return vlen(d) > 1e-9 ? vnorm(d) : null;
}

/** Acute angle (0..90) between a direction and the print direction. */
export function toUpDeg(dir, up) {
  const a = vangleDeg(dir, up);
  return a > 90 ? 180 - a : a;
}

/** How far a face's outward normal points below the horizontal (print direction up): wall 0, 45 deg chamfer 45, tangent fillet 90. */
export function tiltBelowDeg(normal, up) {
  return Math.asin(Math.max(-1, Math.min(1, -vdot(normal, vnorm(up))))) / DEG;
}

/** Convex (outside) edge between two planes: each face's centroid lies behind the other face's plane. */
export function planesMeetConvex(edge, a, b) {
  const m = edge.midpoint;
  return vdot(vsub(b.centroid, m), vnorm(a.normal)) < -SIDE_EPS && vdot(vsub(a.centroid, m), vnorm(b.normal)) < -SIDE_EPS;
}

/**
 * Sorts the body's edges for R2.1 against the print direction `up`:
 *  vertical: straight, within 15 deg of up, between two planes that meet sharply and convexly (outside corners);
 *  bottom: edges of the bed face(s) that still meet a steep neighbour (plane, or a plain outside cylinder: the arcs
 *    left by rounded vertical edges) and need a chamfer;
 *  bottomRounded: edges where an outside cylinder runs tangent into the bed face (a fillet at the bottom).
 * Faces that are not planes or outside cylinders (holes, cones, chamfers, ribs) never qualify, so hole rims stay out.
 */
export function analyseEdges({ edges, faces, up }) {
  const u = vnorm(up);
  const byName = new Map(faces.map((f) => [f.name, f]));
  const lowest = Math.min(...edges.flatMap((e) => [e.midpoint, ...(e.endpoints || [])]).map((p) => vdot(p, u)));
  const facing = faces.filter((f) => isPlane(f) && vdot(vnorm(f.normal), u) < -BED_NORMAL_COS);
  const height = (f) => vdot(f.centroid, u);
  const floor = facing.length ? Math.min(...facing.map(height)) : Infinity;
  // a downward face above the lowest point of the body (a roof, a pocket ceiling) is not on the bed
  const bed = floor <= lowest + HEIGHT_TOL ? facing.filter((f) => height(f) <= floor + HEIGHT_TOL) : [];
  const bedNames = new Set(bed.map((f) => f.name));

  // an outside cylinder touching a hole wall or a cone is hole geometry (ribs, lead-ins), not a rounded outer edge
  const plainRound = new Set(faces.filter(isOutsideCylinder).map((f) => f.name));
  for (const e of edges.filter((x) => x.faces && x.faces.length === 2)) {
    for (const [a, b] of [e.faces, [e.faces[1], e.faces[0]]]) {
      const other = byName.get(b);
      if (plainRound.has(a) && !isPlane(other) && !isOutsideCylinder(other)) plainRound.delete(a);
    }
  }

  const out = { vertical: [], bottom: [], bottomRounded: [], bedFaces: [...bedNames], floor: bed.length ? floor : null };
  for (const e of edges) {
    if (!e.faces || e.faces.length !== 2 || e.faces[0] === e.faces[1]) continue;
    const [fa, fb] = e.faces.map((n) => byName.get(n));
    if (!fa || !fb) continue;

    const dir = lineDirection(e);
    if (dir && isPlane(fa) && isPlane(fb) && toUpDeg(dir, u) <= ORIENTATION_TOLERANCE_DEG) {
      if (vangleDeg(fa.normal, fb.normal) >= SHARP_MIN_DEG && planesMeetConvex(e, fa, fb)) out.vertical.push(e);
      continue;
    }

    const onBed = e.faces.filter((n) => bedNames.has(n));
    if (onBed.length !== 1) continue;
    const bedFace = byName.get(onBed[0]);
    const other = onBed[0] === e.faces[0] ? fb : fa;
    const n = isPlane(other) || plainRound.has(other.name) ? surfaceNormalAt(other, e.midpoint) : null;
    if (!n) continue;
    const tilt = tiltBelowDeg(n, u);
    if (isPlane(other)) {
      if (tilt < WALL_TILT_MAX_DEG && planesMeetConvex(e, bedFace, other)) out.bottom.push(e);
    } else if (tilt >= TANGENT_TILT_MIN_DEG) out.bottomRounded.push(e);
    else if (tilt < WALL_TILT_MAX_DEG) out.bottom.push(e);
  }
  return out;
}

/** Edges of `set` that a selected edge key names. */
export const pickEdges = (set, keys) => set.filter((e) => keys.includes(e.key));

export const totalLength = (edges) => edges.reduce((s, e) => s + e.length, 0);
