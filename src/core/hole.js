// Interprets an internal cylindrical face (plus its edges and neighbouring planes) as a hole.
import { vadd, vscale, vsub, vdot, vnorm } from "./vec.js";

const FULL_CIRCLE_MIN_COVERAGE = 0.97;
const SQUARE_TOL = 0.999;

const edgeTouches = (e, face) => e.faces.includes(face);

/**
 * face: inspect.body cylinder face; edges: inspect.body edges; planes: {name: plane face}.
 * Returns null when the face is not an internal cylinder with measurable ends.
 */
export function analyzeHole(face, edges, planes, up) {
  if (face.surface !== "cylinder" || !face.internal || !face.axis) return null;
  const dir = vnorm(face.axis.dir);
  const origin = face.axis.origin;
  const r = face.radius;
  const own = edges.filter((e) => edgeTouches(e, face.name));
  const circles = own.filter((e) => e.curve === "circle");
  if (circles.length < 1) return null;

  const along = (p) => vdot(vsub(p, origin), dir);
  const ends = circles.map((e) => {
    const t = along(e.midpoint);
    const mid = vadd(origin, vscale(dir, t));
    const neighbour = e.faces.find((n) => n !== face.name);
    return { edge: e.key, t, center: mid, coverage: e.length / (2 * Math.PI * r), neighbour };
  });
  ends.sort((a, b) => a.t - b.t);
  const lo = ends[0];
  const hi = ends[ends.length - 1];
  if (hi.t - lo.t < 1e-6) return null;

  for (const end of ends) {
    const plane = planes[end.neighbour];
    const outward = end === hi ? dir : vscale(dir, -1);
    end.plane = plane && plane.surface === "plane" ? plane.name : null;
    // an entry face's normal points away from the hole; a blind bottom's points back into it
    end.opening = !!plane && plane.normal && vdot(plane.normal, outward) > SQUARE_TOL;
    end.bottom = !!plane && plane.normal && vdot(plane.normal, outward) < -SQUARE_TOL;
  }

  const coverage = Math.min(...ends.map((e) => e.coverage));
  const abovePlane = (p) => vdot(vsub(p, vadd(origin, vscale(dir, along(p)))), up) > 0;
  const flanks = own.filter(
    (e) => e.curve === "line" && e.faces.length === 2 && e.faces[0] !== e.faces[1] && e.length > 1e-6 && abovePlane(e.midpoint)
  );

  const openings = ends.filter((e) => e.opening);
  return {
    name: face.name,
    radius: r,
    diameter: 2 * r,
    axis: dir,
    centerLo: lo.center,
    centerHi: hi.center,
    length: hi.t - lo.t,
    ends: { lo, hi },
    openings,
    through: openings.length === 2,
    blind: openings.length === 1,
    coverage,
    hasTeardrop: coverage < FULL_CIRCLE_MIN_COVERAGE && flanks.length >= 2,
    complete: coverage >= FULL_CIRCLE_MIN_COVERAGE,
  };
}
