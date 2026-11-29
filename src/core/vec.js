// Plain-array 3D vector maths (mm / degrees). Host-free.

export const DEG = Math.PI / 180;

export const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vscale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vcross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const vlen = (a) => Math.sqrt(vdot(a, a));

export function vnorm(a) {
  const l = vlen(a);
  if (!(l > 0)) throw new Error("Cannot normalise a zero-length vector");
  return vscale(a, 1 / l);
}

/** Angle between two directions in degrees, 0..180. */
export function vangleDeg(a, b) {
  const c = vdot(a, b) / (vlen(a) * vlen(b));
  return Math.acos(Math.max(-1, Math.min(1, c))) / DEG;
}

/** Component of v perpendicular to unit direction n. */
export const vperp = (v, n) => vsub(v, vscale(n, vdot(v, n)));

/** Number rounded to 2 decimals, as text, for labels. */
export const fmt = (n) => String(Math.round(n * 100) / 100);
