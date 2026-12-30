// R4.1 is a tool, not a defect: scans never report it; selecting a flat face that can hold a channel offers it.
import { fmt, vdot, vscale, vcross } from "../core/vec.js";
import { readSketchPoints } from "../core/sketch-points.js";
import { ruleInfo } from "../core/rules.js";
import { faceFeature, featureOwners } from "../core/overhang.js";
import { readDocument } from "../host/fix-groups.js";
import { zipTieOptions } from "../core/options.js";
import { DEFAULT_ZIPTIE, ON_FACE_TOL, BORDER_MARGIN, zipTieFromParameters, channelGeometry, channelFootprint, autoRunAngle, footprintSamples, faceFrame, sketchXDir } from "../core/ziptie.js";

export const ZIPTIE_RULE_ID = "R4.1";

/** Ids of the features a zip-tie channel made (by their group's data, else a name ending in "(R4.1)"); empty when the timeline cannot be read. */
export async function channelFeatureIds(host) {
  try {
    const owners = featureOwners(await readDocument(host));
    return new Set([...owners].filter(([, rule]) => rule === ZIPTIE_RULE_ID).map(([id]) => id));
  } catch {
    return new Set();
  }
}

/** True for a face a zip-tie channel made: the other rules leave it alone. */
export const isChannelFace = (ids, name) => ids.has(faceFeature(name));

/** Names of the flat floors of holes and counterbores: a plane whose normal points back into a hole. */
export const holeFloors = (holes) => new Set(holes.flatMap((h) => [h.ends.lo, h.ends.hi]).filter((e) => e.bottom && e.plane).map((e) => e.plane));

/**
 * One "tool" item per picked flat face that can hold a channel at its centre. Not offered on faces made by this
 * plugin's own fixes, nor on the floors of holes and counterbores. Reads the model through `host`.
 */
export async function zipTieOffers({ host, body, picked, holes, profile }) {
  const names = [...new Set(picked)];
  if (!names.length) return [];
  const list = await host.run("parameters.list", {});
  const geo = channelGeometry({ ...zipTieFromParameters(list.parameters ?? list), bridge: DEFAULT_ZIPTIE.bridge });
  const need = channelFootprint(geo);
  const owners = featureOwners(await readDocument(host));
  const floors = holeFloors(holes);
  const res = await host.run("inspect.body", { body, faces: { names }, edges: false });
  const info = ruleInfo(ZIPTIE_RULE_ID);
  const items = [];
  for (const face of res.faces || []) {
    if (face.surface !== "plane" || !face.normal || !face.xDir || !face.centroid) continue;
    if (owners.has(faceFeature(face.name)) || floors.has(face.name)) continue;
    if (!(face.area >= (need.length + 2 * BORDER_MARGIN) * (need.width + 2 * BORDER_MARGIN))) continue;
    // the offered rotation default must be the angle the command would pick, which is measured in the sketch's own frame
    const frame = faceFrame({ origin: vscale(face.normal, vdot(face.normal, face.centroid)), xDir: sketchXDir(face.normal), normal: face.normal });
    const run = autoRunAngle(frame.x, frame.y, profile.up);
    const points = footprintSamples(geo, frame.to2d(face.centroid), run).map(frame.to3d);
    const onFace = await host.run("inspect.surfaceNormals", { body, face: face.name, points });
    if (!(onFace.points || []).length || !onFace.points.every((p) => p.distance <= ON_FACE_TOL)) continue;
    const fix = { id: "ziptie", title: "Zip-tie channel", command: "addZipTieChannel", args: { body, face: face.name }, recommended: false };
    items.push({
      id: `${ZIPTIE_RULE_ID}:${body}:${face.name}`,
      kind: "tool",
      rule: ZIPTIE_RULE_ID,
      title: "Zip-tie channel",
      detail: `A ${fmt(geo.width)} x ${fmt(geo.thickness)} mm channel that passes under the surface so a zip tie can fasten cables here`,
      url: info.url,
      body,
      faces: [face.name],
      fixes: [fix],
      options: zipTieOptions({ width: geo.width, thickness: geo.thickness, run }),
    });
  }
  return items;
}

/**
 * The tool item for one picked sketch lying on a planar face: one channel at each of its points (or at the picked
 * points only, `picked` a Set of entity ids, null for the whole sketch). Null when there is nothing to offer.
 */
export async function zipTieSketchOffer({ host, sketch, picked, profile }) {
  const sk = await host.run("sketch.get", { sketch });
  const isPoint = (id) => (sk.entities || []).some((e) => e.id === id && e.kind === "point");
  const ids = picked ? [...picked].filter(isPoint) : null;
  if (picked && !ids.length) return null;
  let found;
  try {
    found = readSketchPoints(sk, ids);
  } catch {
    return null;
  }
  const res = await host.run("inspect.body", { body: found.body, faces: { names: [found.face] }, edges: false });
  const face = (res.faces || []).find((f) => f.name === found.face);
  if (!face || face.surface !== "plane") return null;
  const list = await host.run("parameters.list", {});
  const geo = channelGeometry({ ...zipTieFromParameters(list.parameters ?? list), bridge: DEFAULT_ZIPTIE.bridge });
  const run = autoRunAngle(found.frame.xDir, vcross(found.frame.normal, found.frame.xDir), profile.up);
  const n = found.points.length;
  const fix = {
    id: "zipTieSketch",
    title: `Zip-tie channels ×${n}`,
    command: "addZipTieChannelsAtPoints",
    args: { sketch, ...(ids ? { points: found.points.map((p) => p.id) } : {}) },
    recommended: false,
  };
  return {
    id: `${ZIPTIE_RULE_ID}:sketch:${sketch}`,
    kind: "tool",
    rule: ZIPTIE_RULE_ID,
    title: "Zip-tie channels at sketch points",
    detail: `${n} point${n === 1 ? "" : "s"} of ${sk.name || sketch}: a ${fmt(geo.width)} x ${fmt(geo.thickness)} mm channel at each, cut as one group on ${found.face}`,
    url: ruleInfo(ZIPTIE_RULE_ID).url,
    body: found.body,
    faces: [],
    fixes: [fix],
    options: zipTieOptions({ width: geo.width, thickness: geo.thickness, run }),
  };
}
