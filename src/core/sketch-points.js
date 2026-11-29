// Reads the points of a sketch (a sketch.get result) that lies on a planar face. Host-free.
const isPair = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);

/**
 * {sketch, body, face, frame, points:[{id, p:[x,y], construction}]} for the points of the sketch, or only those in
 * `wanted` (ids). Throws a clear message when the sketch is not on a body's face or has no (such) points.
 */
export function readSketchPoints(sk, wanted) {
  const id = sk && sk.id;
  const face = sk && sk.plane && sk.plane.type === "face" && sk.plane.face;
  if (!face || !face.body || !face.face || !sk.frame) {
    throw new Error(`Sketch ${id} does not lie on a planar face of a body (it needs to be on a face, not on an origin plane)`);
  }
  const all = (sk.entities || []).filter((e) => e.kind === "point" && isPair(e.p));
  if (wanted && wanted.length) {
    const missing = wanted.filter((w) => !all.some((e) => e.id === w));
    if (missing.length) throw new Error(`Sketch ${id} has no point ${missing.join(", ")}`);
  }
  const points = all.filter((e) => !wanted || !wanted.length || wanted.includes(e.id)).map((e) => ({ id: e.id, p: e.p, construction: !!e.construction }));
  if (!points.length) throw new Error(`Sketch ${id} has no points: add sketch points where the channels go`);
  return { sketch: id, body: face.body, face: face.face, frame: sk.frame, points };
}
