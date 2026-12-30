// Zip-tie channel (R4.1): one sketch on the face (the channel's mouth rectangle beside a construction axis) and one
// 180 degree revolve cut around that axis, which sweeps the rectangle under the surface and back out of the same face.
import { DEG, vdot, vsub, vscale, fmt } from "../core/vec.js";
import {
  DEFAULT_ZIPTIE, ZIPTIE_WIDTH_PARAMETER, ZIPTIE_THICKNESS_PARAMETER, zipTieFromParameters, zipTieParameterSets, channelGeometry,
  channelVolume, channelName, channelsName, autoRunAngle, axisAngleFor, footprintSamples, checkFootprint, checkDepth, printWarnings, faceFrame,
} from "../core/ziptie.js";
import { readSketchPoints } from "../core/sketch-points.js";
import { groupFix } from "../host/fix-groups.js";
import { rollbackSketch, rollbackFinished } from "./hole-sketch.js";

export const ZIPTIE_RECIPE_ID = "ziptie";
const MOUTH_AREA_TOL = 0.01;
const VOLUME_TOL = 1e-3;
const FACE_LIMIT = 5000;

const isPoint3 = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);

/** Room below the face along its inward normal: the nearest opposite plane lying under every sample, else the bounding box. */
export async function depthBelow({ host, body, faces, bbox, frame, samples3 }) {
  const n = frame.normal;
  const here = vdot(frame.to3d([0, 0]), n);
  const below = faces
    .filter((f) => f.surface === "plane" && f.normal && vdot(f.normal, n) < -0.9999 && f.centroid)
    .map((f) => ({ name: f.name, depth: here - vdot(f.centroid, n) }))
    .filter((f) => f.depth > 1e-6)
    .sort((a, b) => a.depth - b.depth);
  for (const cand of below) {
    const pts = samples3.map((p) => vsub(p, vscale(n, cand.depth)));
    const res = await host.run("inspect.surfaceNormals", { body, face: cand.name, points: pts });
    if ((res.points || []).length === pts.length && res.points.every((p) => p.distance <= 1e-3)) return cand.depth;
  }
  if (bbox) {
    const corners = [0, 1].flatMap((i) => [0, 1].flatMap((j) => [0, 1].map((k) => [[bbox.min[0], bbox.max[0]][i], [bbox.min[1], bbox.max[1]][j], [bbox.min[2], bbox.max[2]][k]])));
    return here - Math.min(...corners.map((c) => vdot(c, n)));
  }
  return Infinity;
}

async function loadSizes(host) {
  const res = await host.run("parameters.list", {});
  const list = res.parameters ?? res;
  return { list, sizes: zipTieFromParameters(list) };
}

/** Creates the width and thickness parameters from the defaults when the document lacks them. */
async function ensureParameters(host, list, sizes) {
  const have = new Set(list.map((p) => p.name));
  for (const set of zipTieParameterSets(sizes)) if (!have.has(set.name)) await host.run("parameters.set", { ...set, compact: true });
}

const near = (profiles, area) =>
  profiles
    .filter((p) => p.holes === 0 && Math.abs(p.area - area) <= MOUTH_AREA_TOL * area)
    .sort((a, b) => Math.abs(a.area - area) - Math.abs(b.area - area) || Number(a.region.startsWith("face+")) - Number(b.region.startsWith("face+")))[0];

/** Reads what every channel of one call shares: the sizes, the face and the body's volume before any cut. */
async function prepare({ host, body, face, width, thickness, bridge, rotation, profile }) {
  if (rotation != null && !Number.isFinite(rotation)) throw new Error("`rotation` must be a number of degrees");
  const { list, sizes } = await loadSizes(host);
  const geo = channelGeometry({ width: width ?? sizes.width, thickness: thickness ?? sizes.thickness, bridge: bridge ?? DEFAULT_ZIPTIE.bridge });
  const whole = await host.run("inspect.body", { body, maxFaces: FACE_LIMIT, edges: false });
  const faces = whole.faces || [];
  const plane = faces.find((f) => f.name === face);
  if (!plane) throw new Error(`Face ${face} not found on body ${body}`);
  if (plane.surface !== "plane" || !plane.normal || !plane.xDir || !plane.centroid) throw new Error(`Face ${face} is not planar: select a flat face`);
  return {
    host, body, face, plane, faces, geo, list, sizes, rotation, profile, bbox: whole.massProps && whole.massProps.bbox, volume: whole.massProps.volume,
    bindWidth: width == null, bindThickness: thickness == null,
  };
}

/** Draws and cuts one channel centred on the world point `at` (or the picked point, else the face centre); pushes its feature ids to `ids`. */
async function cutChannel(env, { at, picked }, ids) {
  const { host, body, face, plane, faces, geo, list, sizes, rotation, profile, bindWidth, bindThickness } = env;
  if (at != null && !isPoint3(at)) throw new Error("`at` must be a point [x, y, z] on the face");
  const state = { sketchId: null, active: false };
  try {
    // the sketch frame decides what `rotation` is measured from, so the fit checks wait for it; a refusal cancels the sketch
    const created = await host.run("sketch.create", { plane: { body, face } });
    state.sketchId = created.id;
    state.active = true;
    const sketchId = created.id;
    const frame = faceFrame({ origin: created.frame.origin, xDir: created.frame.xDir, normal: plane.normal });
    const want = at ?? picked ?? plane.centroid;
    const onPlane = vsub(want, vscale(frame.normal, vdot(vsub(want, plane.centroid), frame.normal)));
    if (at && Math.abs(vdot(vsub(at, plane.centroid), frame.normal)) > 0.05) throw new Error(`\`at\` is not on face ${face} (it is ${fmt(Math.abs(vdot(vsub(at, plane.centroid), frame.normal)))} mm off its plane)`);
    const centre = frame.to2d(onPlane);
    const run = rotation ?? autoRunAngle(frame.x, frame.y, profile.up);

    const samples = footprintSamples(geo, centre, run).map(frame.to3d);
    const onFace = await host.run("inspect.surfaceNormals", { body, face, points: samples });
    checkFootprint((onFace.points || []).map((p) => p.distance), geo);
    const available = await depthBelow({ host, body, faces, bbox: env.bbox, frame, samples3: samples });
    checkDepth(available, geo);
    if (bindWidth || bindThickness) await ensureParameters(host, list, sizes);

    const add = async (tool, args) => (await host.run(tool, { sketch: sketchId, ...args })).ids[0];

    const axisDeg = axisAngleFor(run);
    const d = [Math.cos(axisDeg * DEG), Math.sin(axisDeg * DEG)];
    const n = [-d[1], d[0]];
    const P = (a, b) => [centre[0] + d[0] * a + n[0] * b, centre[1] + d[1] * a + n[1] * b];
    const rin = geo.innerRadius;
    const line = (a, b, construction) => add("sketch.addLine", { a, b, ...(construction ? { construction: true } : {}) });
    const H = await line(centre, [centre[0] + 1, centre[1]], true);
    const A = await line(centre, P(1, 0), true);
    const B = await line(centre, P(0, rin), true);
    const corners = [P(-geo.width / 2, rin), P(geo.width / 2, rin), P(geo.width / 2, rin + geo.thickness), P(-geo.width / 2, rin + geo.thickness)];
    const S1 = await line(corners[0], corners[1]);
    const E2 = await line(corners[1], corners[2]);
    const S2 = await line(corners[2], corners[3]);
    const E1 = await line(corners[3], corners[0]);
    const c0 = { e: H, p: "a" };
    const origin = { e: "origin", p: "c" };
    const joint = (a, b) => ({ type: "coincident", points: [{ e: a, p: "b" }, { e: b, p: "a" }] });
    // dimensions are not signed: the centre stays on the side of the origin it was drawn on
    // H, A and B share the centre; H pins the sketch x direction, A is the revolve axis, B sets the bridge radius and
    // centres the mouth rectangle on the axis. The rectangle's far edge sits `thickness` beyond the bridge.
    const constraints = [
      { type: "coincident", points: [{ e: A, p: "a" }, c0] },
      { type: "coincident", points: [{ e: B, p: "a" }, c0] },
      { type: "horizontal", line: H },
      { type: "length", line: H, value: 1 },
      { type: "length", line: A, value: 1 },
      { type: "angle", a: H, b: A, value: axisDeg },
      { type: "perpendicular", a: B, b: A },
      { type: "length", line: B, value: rin },
      { type: "midpoint", point: { e: B, p: "b" }, line: S1 },
      { type: "perpendicular", a: S1, b: B },
      joint(S1, E2), joint(E2, S2), joint(S2, E1), joint(E1, S1),
      { type: "perpendicular", a: E1, b: S1 },
      { type: "perpendicular", a: S2, b: E1 },
      { type: "perpendicular", a: S2, b: E2 },
      { type: "length", line: S1, value: geo.width },
      { type: "length", line: E1, value: geo.thickness },
      { type: "distance", a: c0, b: origin, dir: "horizontal", value: Math.abs(centre[0]) },
      { type: "distance", a: c0, b: origin, dir: "vertical", value: Math.abs(centre[1]) },
    ];
    const made = (await host.run("sketch.addConstraints", { sketch: sketchId, constraints })).ids;
    const dimensions = { axisAngle: made[5], bridgeRadius: made[7], width: made[17], thickness: made[18], x: made[19], y: made[20] };
    if (bindWidth) await host.run("sketch.dimensionExpression", { sketch: sketchId, id: dimensions.width, expr: ZIPTIE_WIDTH_PARAMETER });
    if (bindThickness) await host.run("sketch.dimensionExpression", { sketch: sketchId, id: dimensions.thickness, expr: ZIPTIE_THICKNESS_PARAMETER });

    const solved = await host.run("sketch.get", { sketch: sketchId });
    if (solved.status && solved.status.dof !== 0) throw new Error(`The channel sketch is not fully constrained (dof ${solved.status.dof})`);
    const mouth = near(solved.profiles || [], geo.width * geo.thickness);
    if (!mouth) throw new Error("The channel sketch produced no mouth region of the expected size");
    await host.run("sketch.finish", {});
    state.active = false;
    ids.push(sketchId);

    const cut = await host.run("model.revolve", { sketch: sketchId, regions: [mouth.region], operation: "cut", targets: [body], axis: { type: "sketchLine", sketch: sketchId, entity: A }, angle: -180 });
    ids.push(cut.id);
    if (cut.state && cut.state !== "ok") throw new Error(`The channel cut failed (${cut.state})`);
    const after = await host.run("inspect.body", { body, summary: true });
    const removed = env.volume - after.massProps.volume;
    const expected = channelVolume(geo);
    if (!after.valid || Math.abs(removed - expected) > VOLUME_TOL * expected) {
      throw new Error(`The channel did not cut as designed (removed ${fmt(removed)} mm³ of ${fmt(expected)}): it meets another cavity or leaves the body`);
    }
    env.volume = after.massProps.volume;
    const axis3 = frame.to3d([d[0], d[1]]).map((v, i) => v - frame.origin[i]);
    return {
      sketch: sketchId, cut: cut.id, rotation: run, at: frame.to3d(centre), dimensions,
      warnings: printWarnings({ axis3, normal: frame.normal, up: profile.up }),
    };
  } catch (err) {
    if (state.active) await rollbackSketch(host, state);
    throw err;
  }
}

const boundNames = (env) => ({ width: env.bindWidth ? ZIPTIE_WIDTH_PARAMETER : null, thickness: env.bindThickness ? ZIPTIE_THICKNESS_PARAMETER : null });

export async function applyZipTie({ host, body, face, at, width, thickness, bridge, rotation, profile, picked, groupName }) {
  if (at != null && !isPoint3(at)) throw new Error("`at` must be a point [x, y, z] on the face");
  const env = await prepare({ host, body, face, width, thickness, bridge, rotation, profile });
  const ids = [];
  try {
    const one = await cutChannel(env, { at, picked }, ids);
    const name = groupName ?? channelName(env.geo);
    const group = await groupFix(host, { ids, name, kind: "ziptie", rule: "R4.1" });
    return {
      group, name, body, face, sketch: one.sketch, cut: one.cut, width: env.geo.width, thickness: env.geo.thickness, bridge: env.geo.bridge,
      rotation: one.rotation, at: one.at, volume: channelVolume(env.geo), dimensions: one.dimensions, bound: boundNames(env), warnings: one.warnings,
    };
  } catch (err) {
    await rollbackFinished(host, ids);
    throw err;
  }
}

/** One channel at each world point of `ats` (or of `ats(env)`, once the face is known) on a planar face, in one group; any refusal leaves the timeline as it was. */
export async function applyZipTieChannelsAt({ host, body, face, ats, width, thickness, bridge, rotation, profile, groupName, label = (i) => `Channel ${i + 1}` }) {
  const env = await prepare({ host, body, face, width, thickness, bridge, rotation, profile });
  const ids = [];
  const channels = [];
  try {
    for (const [i, at] of (typeof ats === "function" ? ats(env) : ats).entries()) {
      try {
        channels.push(await cutChannel(env, { at }, ids));
      } catch (err) {
        throw new Error(`${label(i)}: ${err.message}`);
      }
    }
    const name = groupName ?? channelsName(env.geo, channels.length);
    const group = await groupFix(host, { ids, name, kind: "zipTiePoints", rule: "R4.1" });
    return { group, name, env, channels, ids };
  } catch (err) {
    await rollbackFinished(host, ids);
    throw err;
  }
}

/** One channel per point of a sketch lying on a planar face, all in one feature group; any refusal leaves the timeline as it was. */
export async function applyZipTiePoints({ host, sketch, points, width, thickness, bridge, rotation, profile }) {
  if (!sketch) throw new Error("addZipTieChannelsAtPoints needs `sketch` (the id of a sketch with points)");
  const found = readSketchPoints(await host.run("sketch.get", { sketch }), points);
  const at = (env) => {
    const frame = faceFrame({ origin: found.frame.origin, xDir: found.frame.xDir, normal: env.plane.normal });
    return found.points.map((p) => frame.to3d(p.p));
  };
  const made = await applyZipTieChannelsAt({
    host, body: found.body, face: found.face, ats: at, width, thickness, bridge, rotation, profile,
    label: (i) => `Point ${found.points[i].id} at (${fmt(found.points[i].p[0])}, ${fmt(found.points[i].p[1])})`,
  });
  const { env, channels } = made;
  return {
    group: made.group, name: made.name, body: found.body, face: found.face, source: sketch, count: channels.length, width: env.geo.width,
    thickness: env.geo.thickness, bridge: env.geo.bridge, volume: channelVolume(env.geo) * channels.length, bound: boundNames(env),
    channels: channels.map((c, i) => ({ point: found.points[i].id, ...c })), warnings: [...new Set(channels.flatMap((c) => c.warnings))],
  };
}
