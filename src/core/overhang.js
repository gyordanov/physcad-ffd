// Overhang classification for R3.1 (avoid support material): which faces lean below the print direction by more than
// the limit. Pure maths on inspect.body faces and edges plus normals the caller sampled; no host access.
import { vsub, vscale, vdot, vcross, vnorm, vlen, vperp, DEG } from "./vec.js";
import { tiltBelowDeg, isPlane, lineDirection } from "./edges.js";

export const OVERHANG_PARAMETER = "ffd_overhang";
export const DEFAULT_OVERHANG = 45;
/** Angles within this of the limit still count as within it (a 45 deg chamfer must not flip on rounding). */
export const OVERHANG_EPS_DEG = 0.01;
/** A downward face this close to flat is a ceiling (90 deg overhang). */
export const FLAT_DEG = 89.5;
/** A face thinner than this prints as a single perimeter line at most: the sliver a full-width chamfer leaves. */
export const MIN_FACE_WIDTH = 0.05;

const PERPENDICULAR_SIN = 0.0175;
const POINT_TOL = 1e-4;
const SAMPLE_LIMIT = 16;
const TWO_PI = 2 * Math.PI;

/** Overhang limit in degrees from a parameters.list result (default when missing or not in (0, 90)). */
export function overhangFromParameters(list) {
  const p = (list || []).find((x) => x.name === OVERHANG_PARAMETER);
  const v = p ? Number(p.value) : NaN;
  return v > 0 && v < 90 ? v : DEFAULT_OVERHANG;
}

/** parameters.set argument object that persists the limit. */
export function overhangParameterSet(deg = DEFAULT_OVERHANG) {
  if (!(Number(deg) > 0 && Number(deg) < 90)) throw new Error("overhang must be an angle above 0 and below 90 degrees");
  return { category: "Print", name: OVERHANG_PARAMETER, value: String(Number(deg)), unit: "deg", note: "Print Advisor: steepest overhang printed without support (degrees from vertical)" };
}

/** Feature id a face name starts with ("f15:side:e7" -> "f15"). */
export const faceFeature = (name) => (/^(f\d+)/.exec(String(name)) || [])[1];

/**
 * Rule id (from a trailing "(R2.2)" in the name) per feature id, for features that a fix of this plugin made: the
 * feature's own name or the name of the timeline group it sits in.
 */
export function featureOwners(doc) {
  const owners = new Map();
  const rule = (name) => (/\((R\d+\.\d+)\)\s*$/.exec(String(name || "")) || [])[1];
  for (const t of (doc && doc.timeline) || []) if (rule(t.name)) owners.set(t.id, rule(t.name));
  for (const g of (doc && doc.featureGroups) || []) {
    if (!rule(g.name)) continue;
    for (const f of g.features || []) owners.set(typeof f === "string" ? f : f.id, rule(g.name));
  }
  return owners;
}

const facesOf = (edges, name) => edges.filter((e) => e.faces && e.faces.includes(name));
const pointsOf = (edges) => edges.flatMap((e) => [e.midpoint, ...(e.endpoints || [])]).filter(Boolean);

/**
 * Faces to judge: everything except the bed, the walls of horizontal holes and counterbore faces (R2.2 / R3.5 own them),
 * rounded bottom edges (R2.1), faces made by this plugin's fixes, and a flat ceiling bordered by a counterbore fix.
 */
export function overhangCandidates({ faces, edges, bedFaces = [], owners = new Map(), skipFaces = [] }) {
  const skip = new Set([...bedFaces, ...skipFaces]);
  const ownerOf = (name) => owners.get(faceFeature(name));
  return faces.filter((f) => {
    if (skip.has(f.name) || ownerOf(f.name)) return false;
    if (!isPlane(f)) return true;
    const borders = facesOf(edges, f.name).flatMap((e) => e.faces).filter((n) => n !== f.name);
    return !borders.some((n) => ownerOf(n) === "R3.5");
  });
}

/** Faces whose normals come from the app (anything that is not a plane, cylinder or cone). */
export const needsSamples = (face) => !(isPlane(face) || (face.surface === "cylinder" && face.axis) || (face.surface === "cone" && face.coneAxis));

/** Points on a face to ask the app for normals at: its edges' midpoints and ends, the cone's first rim point. */
export function samplePoints(face, edges) {
  const own = facesOf(edges, face.name);
  const pts = face.surface === "cone" ? pointsOf(own).slice(0, 1) : pointsOf(own).slice(0, SAMPLE_LIMIT);
  return face.surface === "cone" || !face.centroid ? pts : [...pts, face.centroid];
}

function axisFrame(dir) {
  const a = vnorm(dir);
  const seed = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const e1 = vnorm(vperp(seed, a));
  return { a, e1, e2: vcross(a, e1) };
}

/**
 * Steepest overhang of a surface of revolution whose outward normal at angle t is cr * r(t) + ca * axis: exact over the
 * arcs and points known to bound the face (a full circle when an arc closes), the extremum inside an arc included.
 */
function revolvedAngle({ origin, dir, cr, ca, faceEdges, up }) {
  const { a, e1, e2 } = axisFrame(dir);
  const A = vdot(up, e1);
  const B = vdot(up, e2);
  const m = Math.hypot(A, B);
  const phi = Math.atan2(B, A);
  const tOf = (p) => Math.atan2(vdot(vsub(p, origin), e2), vdot(vsub(p, origin), e1));
  const g = (t) => -ca * vdot(a, up) - cr * (A * Math.cos(t) + B * Math.sin(t));
  const tStar = phi + (cr > 0 ? Math.PI : 0);
  const wrap = (x) => ((x % TWO_PI) + TWO_PI) % TWO_PI;
  let best = -Infinity;
  const see = (v) => {
    if (v > best) best = v;
  };
  for (const e of faceEdges) {
    if (e.curve === "circle" && e.midpoint) {
      const r = vlen(vperp(vsub(e.midpoint, origin), a));
      const span = r > 1e-9 ? e.length / r : TWO_PI;
      if (span >= TWO_PI - 1e-6) {
        see(-ca * vdot(a, up) + Math.abs(cr) * m);
        continue;
      }
      const t0 = tOf(e.midpoint);
      see(g(t0 - span / 2));
      see(g(t0 + span / 2));
      if (wrap(tStar - (t0 - span / 2)) <= span) see(g(tStar));
    } else {
      for (const p of [e.midpoint, ...(e.endpoints || [])]) if (p) see(g(tOf(p)));
    }
  }
  if (best === -Infinity) return { angle: Math.asin(Math.min(1, -ca * vdot(a, up) + Math.abs(cr) * m)) / DEG, exact: false };
  return { angle: Math.asin(Math.max(-1, Math.min(1, best))) / DEG, exact: true };
}

/**
 * How far below the horizontal a face's steepest part leans (0 wall, 45 chamfer, 90 ceiling):
 * planes exactly; cylinders and cones analytically over the arcs their edges give; any other surface from the sampled
 * normals [{point, normal}] (approximate). null when nothing is known.
 */
export function faceAngle(face, faceEdges, up, samples = []) {
  const u = vnorm(up);
  if (isPlane(face)) return { angle: tiltBelowDeg(face.normal, u), exact: true };
  if (face.surface === "cylinder" && face.axis) {
    return revolvedAngle({ origin: face.axis.origin, dir: face.axis.dir, cr: face.internal ? -1 : 1, ca: 0, faceEdges, up: u });
  }
  if (face.surface === "cone" && face.coneAxis && samples.length) {
    const a = vnorm(face.coneAxis.dir);
    const s = samples[0];
    const rad = vperp(vsub(s.point, face.coneAxis.origin), a);
    if (vlen(rad) > 1e-9) {
      const n = vnorm(s.normal);
      return revolvedAngle({ origin: face.coneAxis.origin, dir: a, cr: vdot(n, vscale(rad, 1 / vlen(rad))), ca: vdot(n, a), faceEdges, up: u });
    }
  }
  if (!samples.length) return null;
  return { angle: Math.max(...samples.map((s) => tiltBelowDeg(s.normal, u))), exact: false };
}

/** Faces among `candidates` that overhang more than `limit` degrees: [{face, angle, exact}], worst first. */
export function steepFaces({ candidates, edges, up, limit, samples = {} }) {
  const out = [];
  for (const face of candidates) {
    const own = facesOf(edges, face.name);
    const perimeter = own.reduce((s, e) => s + (e.length || 0), 0);
    if (perimeter > 0 && face.area != null && (2 * face.area) / perimeter < MIN_FACE_WIDTH) continue;
    const r = faceAngle(face, own, up, samples[face.name] || []);
    if (r && r.angle > limit + OVERHANG_EPS_DEG) out.push({ face: face.name, angle: r.angle, exact: r.exact });
  }
  return out.sort((a, b) => b.angle - a.angle);
}

const samePoint = (p, q) => vlen(vsub(p, q)) <= POINT_TOL;

/**
 * Flat ledges a 45 deg chamfer can bring within the limit: a rectangular downward face with exactly one concave straight
 * edge against a vertical wall that reaches below it at least as far as the ledge sticks out.
 * Returns [{face, edge, width, distance, wall}]; empty when a 45 deg face would itself exceed the limit.
 */
export function findLedges({ faces, edges, up, steep, limit }) {
  if (limit < 45 - OVERHANG_EPS_DEG) return [];
  const u = vnorm(up);
  const down = vscale(u, -1);
  const byName = new Map(faces.map((f) => [f.name, f]));
  const out = [];
  for (const s of steep) {
    const f = byName.get(s.face);
    if (!isPlane(f) || s.angle < FLAT_DEG) continue;
    const own = facesOf(edges, f.name);
    if (own.length !== 4 || own.some((e) => e.curve !== "line" || !e.endpoints || !e.faces || e.faces.length !== 2)) continue;
    const reach = (e) => {
      const wall = byName.get(e.faces.find((n) => n !== f.name));
      if (!isPlane(wall) || Math.abs(vdot(vnorm(wall.normal), u)) > PERPENDICULAR_SIN) return null;
      const pts = pointsOf(facesOf(edges, wall.name));
      const below = Math.max(...pts.map((p) => vdot(vsub(p, e.midpoint), down)));
      const above = Math.max(...pts.map((p) => vdot(vsub(p, e.midpoint), u)));
      return below > 0.01 && above <= 0.01 ? { wall: wall.name, drop: below } : null;
    };
    const concave = own.map((e) => ({ e, r: reach(e) })).filter((x) => x.r);
    if (concave.length !== 1) continue;
    const { e: c, r } = concave[0];
    const dir = lineDirection(c);
    const sides = own.filter((e) => e !== c && c.endpoints.some((p) => e.endpoints.some((q) => samePoint(p, q))));
    if (!dir || sides.length !== 2) continue;
    const width = sides[0].length;
    const square = sides.every((e) => Math.abs(vdot(lineDirection(e), dir)) <= PERPENDICULAR_SIN && Math.abs(e.length - width) <= 1e-3 * width);
    const opposite = own.find((e) => e !== c && !sides.includes(e));
    if (!square || Math.abs(opposite.length - c.length) > 1e-3 * c.length || r.drop < width) continue;
    out.push({ face: f.name, edge: c.key, width, distance: Math.floor(width * 1e4) / 1e4, wall: r.wall });
  }
  return out;
}
