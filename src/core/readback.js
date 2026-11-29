// Reads an applied fix's options back from the document: its group name and the sketches inside it. Pure, host-free.
// Nothing is stored for this: the sketch dimensions and the hole circle are the record.
import { DEG } from "./vec.js";
import { faceFrame } from "./ziptie.js";
import { normalizeRotation } from "./seam.js";
import { RIB_TABLE, findRibSize } from "./ribthreads.js";

/** Edit kinds by group name: the names the recipes give their groups. */
const GROUP_KINDS = [
  { kind: "zipTiePoints", re: /^Zip-tie channels ×\d+ .*\(R4\.1\)$/ },
  { kind: "ziptie", re: /^Zip-tie channel \d.*\(R4\.1\)$/ },
  { kind: "ribthreads", re: /^Rib threads \S+ \(R5\.4\)$/ },
  { kind: "seamTeardrop", re: /^Seam teardrop .*\(R2\.3\)$/ },
];

export const editKindOfName = (name) => (GROUP_KINDS.find((k) => k.re.test(String(name || ""))) || {}).kind || null;

/** Editable fix groups (id, name, kind, features) that contain any of the picked feature ids, or are one of them; each once. */
export function editableGroups(doc, pickedIds) {
  const picked = new Set(pickedIds || []);
  const out = [];
  for (const g of (doc && doc.featureGroups) || []) {
    const features = (g.features || []).map((f) => (typeof f === "string" ? f : f.id));
    const kind = editKindOfName(g.name);
    if (kind && (picked.has(g.id) || features.some((f) => picked.has(f)))) out.push({ id: g.id, name: g.name, kind, features });
  }
  return out;
}

const roundTo = (v, places = 4) => Math.round(v * 10 ** places) / 10 ** places;
const unreadable = (what) => new Error(`Cannot read ${what} back from the document`);
const lineOf = (sk, id) => (sk.entities || []).find((e) => e.id === id && e.kind === "line");
const lengthOf = (sk, line) => (sk.constraints || []).find((c) => c.type === "length" && c.line === line);

/** True for the sketch whose circle is linked to a model edge (the hole's rim). */
const hasRim = (sk) => (sk.entities || []).some((e) => e.kind === "circle" && e.ref && e.ref.edge);

/** The channel dimensions of one zip-tie sketch: width, thickness, bridge, run direction, centre, and which sizes follow a parameter. */
export function readChannelSketch(sk) {
  const face = sk.plane && sk.plane.type === "face" && sk.plane.face;
  if (!face || !sk.frame) throw unreadable("the channel's face");
  const cons = sk.constraints || [];
  const mid = cons.find((c) => c.type === "midpoint");
  const angle = cons.find((c) => c.type === "angle");
  const horizontal = cons.find((c) => c.type === "horizontal");
  const base = horizontal && lineOf(sk, horizontal.line);
  if (!mid || !angle || !base) throw unreadable("the channel's dimensions");
  const widthC = lengthOf(sk, mid.line);
  const bridgeC = lengthOf(sk, mid.point.e);
  const thicknessC = cons.find((c) => c.type === "length" && c.line !== mid.line && c.line !== mid.point.e && (lineOf(sk, c.line) || {}).construction !== true);
  if (!widthC || !bridgeC || !thicknessC) throw unreadable("the channel's dimensions");
  const centre = base.a;
  const frame = faceFrame({ origin: sk.frame.origin, xDir: sk.frame.xDir, normal: sk.frame.normal });
  return {
    body: face.body, face: face.face, width: roundTo(widthC.value), thickness: roundTo(thicknessC.value), bridge: roundTo(2 * bridgeC.value),
    // the axis has no direction and the channel is symmetric, so the run is known modulo 180
    rotation: roundTo(normalizeRotation(angle.value + 90) % 180),
    centre, at: frame.to3d(centre).map((v) => roundTo(v, 6)), widthBound: Boolean(widthC.expr), thicknessBound: Boolean(thicknessC.expr),
  };
}

/** The hole an entry sketch's linked circle came from: its cylinder face (the edge's other side than the sketch plane) and diameter. */
function readRim(sk) {
  const rim = (sk.entities || []).find((e) => e.kind === "circle" && e.ref && e.ref.edge);
  const plane = sk.plane && sk.plane.type === "face" && sk.plane.face;
  if (!rim || !plane) throw unreadable("the hole");
  const key = String(rim.ref.edge.edge).split("|");
  const face = key.find((n) => n !== plane.face);
  if (!face) throw unreadable("the hole's face");
  return { rim, body: plane.body, face, diameter: roundTo(2 * rim.r, 6) };
}

/** Rib threads: size (group name, else the outer diameter), rotation, and the rib sizes that differ from the table. */
export function readRibSketches(sketches, groupName) {
  const sk = sketches.find(hasRim);
  if (!sk) throw unreadable("the rib sketch");
  const { rim, body, face, diameter } = readRim(sk);
  const cons = sk.constraints || [];
  const circle = (id) => (sk.entities || []).find((e) => e.id === id);
  const dims = cons.filter((c) => c.type === "diameter").map((c) => ({ value: c.value, entity: circle(c.curve) }));
  const concentric = new Set(cons.filter((c) => c.type === "concentric").flatMap((c) => [c.a, c.b]));
  const inner = dims.find((d) => d.entity && d.entity.construction);
  const outer = dims.find((d) => d.entity && !d.entity.construction && concentric.has(d.entity.id));
  const rib = dims.find((d) => d !== inner && d !== outer);
  const named = /^Rib threads (\S+) \(R5\.4\)$/.exec(String(groupName || ""));
  const row = (named && findRibSize(named[1])) || (outer && rowByOuterDiameter(outer.value));
  const horizontal = cons.find((c) => c.type === "horizontal");
  const spoke = horizontal && cons.find((c) => c.type === "angle" && c.a === horizontal.line);
  if (!row || !spoke || !inner || !rib) throw unreadable("the rib dimensions");
  return {
    body, face, diameter, size: row.name, rotation: roundTo(((spoke.value % 120) + 120) % 120),
    engagement: roundTo((row.normative - inner.value) / 2, 6), ribDiameter: roundTo(rib.value, 6),
  };
}

const rowByOuterDiameter = (d) => RIB_TABLE.find((r) => Math.abs(r.outer_diameter - d) < 1e-6) || null;

/** Seam teardrop: corner angle, direction of the first corner in sketch degrees (measured from the geometry), one or two sides. */
export function readSeamSketch(sk) {
  const { rim, body, face, diameter } = readRim(sk);
  const lines = new Map((sk.entities || []).filter((e) => e.kind === "line").map((e) => [e.id, e]));
  const corners = (sk.constraints || []).filter((c) => c.type === "angle" && lines.has(c.a) && lines.has(c.b) && !lines.get(c.a).construction && !lines.get(c.b).construction);
  if (!corners.length) throw unreadable("the corner");
  const apex = lines.get(corners[0].a).b;
  const rotation = normalizeRotation(Math.atan2(apex[1] - rim.c[1], apex[0] - rim.c[0]) / DEG);
  return { body, face, diameter, angle: roundTo(corners[0].value), rotation: roundTo(rotation, 3) % 360, doubleSided: corners.length > 1 };
}
