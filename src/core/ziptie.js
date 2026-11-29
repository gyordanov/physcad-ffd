// R4.1 zip-tie channel: sizes, the pure maths of the channel and the fit checks. Host-free.
// The channel is half of a hollow cylinder lying along the face: its two rectangular mouths open onto the face, the
// tie runs in through one, under the bridge of material inside the inner radius and out through the other.
// Defaults are the article's drawing (3.5 wide, 1.5 thick, 5.5 across) and the values of Rahix's FusedFilamentDesign
// addon (LGPL-2.1-or-later): width 3.5, thickness 1.5, bridge diameter 2.5.
import { DEG, vdot, vcross, vsub, vscale, fmt } from "./vec.js";

export const ZIPTIE_WIDTH_PARAMETER = "ffd_ziptie_width";
export const ZIPTIE_THICKNESS_PARAMETER = "ffd_ziptie_thickness";
export const DEFAULT_ZIPTIE = Object.freeze({ width: 3.5, thickness: 1.5, bridge: 2.5 });
/** Material kept between the channel and the face border, and between the channel and the body's far side. */
export const BORDER_MARGIN = 1;
export const FLOOR_MARGIN = 1;
/** A sample point counts as on the face when its closest face point is this near. */
export const ON_FACE_TOL = 1e-3;
/** An axis tilted more than this from the layer plane leaves no perimeter bridging the channel. */
export const AXIS_TILT_WARN_DEG = 15;

/** Width and thickness (mm) from a parameters.list result; the article's values when missing or not above 0. */
export function zipTieFromParameters(list) {
  const byName = Object.fromEntries((list || []).map((p) => [p.name, p]));
  const num = (n, fallback) => (byName[n] && Number(byName[n].value) > 0 ? Number(byName[n].value) : fallback);
  return { width: num(ZIPTIE_WIDTH_PARAMETER, DEFAULT_ZIPTIE.width), thickness: num(ZIPTIE_THICKNESS_PARAMETER, DEFAULT_ZIPTIE.thickness) };
}

/** parameters.set argument objects for the two sizes. */
export function zipTieParameterSets(sizes = DEFAULT_ZIPTIE) {
  const base = { category: "Print", unit: "mm" };
  return [
    { ...base, name: ZIPTIE_WIDTH_PARAMETER, value: String(sizes.width), note: "Print Advisor: zip-tie channel width (along the channel's axis)" },
    { ...base, name: ZIPTIE_THICKNESS_PARAMETER, value: String(sizes.thickness), note: "Print Advisor: zip-tie channel thickness (radial, the tie's thickness plus play)" },
  ];
}

const aboveZero = (v, label) => {
  if (!(typeof v === "number" && Number.isFinite(v) && v > 0)) throw new Error(`Zip-tie ${label} must be a number above 0`);
  return v;
};

/** Derived sizes of a channel; throws on a size that is not above 0. */
export function channelGeometry({ width, thickness, bridge }) {
  aboveZero(width, "width");
  aboveZero(thickness, "thickness");
  aboveZero(bridge, "bridge diameter");
  const innerRadius = bridge / 2;
  const outerRadius = innerRadius + thickness;
  return { width, thickness, bridge, innerRadius, outerRadius, depth: outerRadius, length: 2 * outerRadius };
}

/** Material the channel removes: half a hollow cylinder of the given width. */
export const channelVolume = (g) => (Math.PI / 2) * (g.outerRadius ** 2 - g.innerRadius ** 2) * g.width;

/** Name of the timeline group, e.g. "Zip-tie channel 3.5×1.5 (R4.1)". */
export const channelName = (g) => `Zip-tie channel ${fmt(g.width)}×${fmt(g.thickness)} (R4.1)`;

/** Name of the group of a batch, e.g. "Zip-tie channels ×3 3.5×1.5 (R4.1)". */
export const channelsName = (g, count) => `Zip-tie channels ×${count} ${fmt(g.width)}×${fmt(g.thickness)} (R4.1)`;

/** Footprint of the channel on its face and how much room it needs: length along the run, width across it. */
export const channelFootprint = (g) => ({ length: g.length, width: g.width });

/**
 * Run direction (the way the tie travels across the face) in degrees from the sketch x axis. The channel's axis is
 * square to it, so a face that is not flat on the bed gets its axis horizontal (perimeters bridge across the channel);
 * a face square to the print direction has no preferred way: 0.
 */
export function autoRunAngle(xDir, yDir, up) {
  const ux = vdot(up, xDir);
  const uy = vdot(up, yDir);
  if (Math.hypot(ux, uy) < 1e-3) return 0;
  return Math.atan2(uy, ux) / DEG;
}

/** Channel axis angle for a run angle, in [0, 180): an axis has no direction and the channel is symmetric about its centre. */
export const axisAngleFor = (runDeg) => ((((runDeg - 90) % 180) + 180) % 180);

/** Sample points (2D) over the channel's footprint grown by `margin`: its outline and a grid inside. */
export function footprintSamples(g, centre, runDeg, margin = BORDER_MARGIN) {
  const hl = g.outerRadius + margin;
  const hw = g.width / 2 + margin;
  const run = [Math.cos(runDeg * DEG), Math.sin(runDeg * DEG)];
  const across = [-run[1], run[0]];
  const pts = [];
  for (const i of [-1, -0.5, 0, 0.5, 1]) for (const j of [-1, 0, 1]) pts.push([centre[0] + run[0] * hl * i + across[0] * hw * j, centre[1] + run[1] * hl * i + across[1] * hw * j]);
  return pts;
}

/** Throws when any sample is off the face (distances: closest face point of each sample). */
export function checkFootprint(distances, g, margin = BORDER_MARGIN) {
  if (distances.some((d) => !(d <= ON_FACE_TOL))) {
    throw new Error(
      `The channel does not fit on the face: it needs ${fmt(g.length)} x ${fmt(g.width)} mm and ${fmt(margin)} mm of face around it` +
        " (a smaller `width`, `thickness` or `bridge`, another `at` or `rotation`, or a bigger face)"
    );
  }
}

/** Throws when the body below the face is thinner than the channel's depth plus the floor left under it. */
export function checkDepth(available, g, floor = FLOOR_MARGIN) {
  if (!(available >= g.depth + floor - 1e-9)) {
    throw new Error(`The body is too thin below the face: ${fmt(available)} mm, the channel needs ${fmt(g.depth)} mm plus ${fmt(floor)} mm of floor`);
  }
}

/** Degrees the channel's axis tilts out of the layer plane for print direction `up` (axis3: a unit vector). */
export const axisTiltDeg = (axis3, up) => Math.asin(Math.min(1, Math.abs(vdot(axis3, up)))) / DEG;

/** Warnings about printing the channel as placed: axis not in the layer plane, mouths turned toward the bed. */
export function printWarnings({ axis3, normal, up }) {
  const warnings = [];
  const tilt = axisTiltDeg(axis3, up);
  if (tilt > AXIS_TILT_WARN_DEG) {
    warnings.push(`The channel's axis tilts ${fmt(tilt)}° out of the layer plane: no perimeter bridges across it, so the bridge prints weak (rule R4.1); turn it with \`rotation\``);
  }
  if (vdot(normal, up) < -0.7) warnings.push("The channel opens toward the bed: its roof prints as a bridge as wide as the channel");
  return warnings;
}

/** The x direction of a sketch drawn on a face with this outward normal: sketch y is world up on walls, x is +X on floors and ceilings. */
export function sketchXDir(normal) {
  const n = vscale(normal, 1 / Math.hypot(...normal));
  if (Math.abs(n[2]) > 1 - 1e-9) return [1, 0, 0];
  const up = [-n[2] * n[0], -n[2] * n[1], 1 - n[2] * n[2]];
  const y = vscale(up, 1 / Math.hypot(...up));
  const x = vcross(y, n);
  return x.map((v) => (Math.abs(v) < 1e-12 ? 0 : v));
}

/** The sketch frame of a face as {origin, x, y, normal, to2d, to3d}: `origin` is the world origin projected on the plane. */
export function faceFrame({ origin, xDir, normal }) {
  const n = vscale(normal, 1 / Math.hypot(...normal));
  const y = vcross(n, xDir);
  return {
    origin,
    x: xDir,
    y,
    normal: n,
    to2d: (p) => [vdot(vsub(p, origin), xDir), vdot(vsub(p, origin), y)],
    to3d: (q) => [origin[0] + xDir[0] * q[0] + y[0] * q[1], origin[1] + xDir[1] * q[0] + y[1] * q[1], origin[2] + xDir[2] * q[0] + y[2] * q[1]],
  };
}
