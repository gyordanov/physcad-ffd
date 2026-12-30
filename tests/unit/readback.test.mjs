import { test } from "node:test";
import assert from "node:assert/strict";
import { editKindOfName } from "../../src/core/fix-groups.js";
import { editableGroups, readChannelSketch, readRibSketches, readSeamSketch } from "../../src/core/readback.js";
import { ribEditOptions, seamOptions, zipTieOptions } from "../../src/core/options.js";

const line = (id, a, b, construction) => ({ kind: "line", id, a, b, ...(construction ? { construction: true } : {}) });
const plane = { type: "face", face: { body: "f1", face: "f1:+z" } };
const frame = { origin: [0, 0, 15], xDir: [1, 0, 0], normal: [0, 0, 1] };

const channel = {
  plane, frame,
  entities: [line("e13", [20, 15], [21, 15], true), line("e14", [20, 15], [20, 16], true), line("e16", [20, 15], [18.75, 15], true), line("e18", [18.75, 13.25], [18.75, 16.75]), line("e23", [17.25, 13.25], [18.75, 13.25])],
  constraints: [
    { id: "k26", type: "horizontal", line: "e13" }, { id: "k29", type: "angle", a: "e13", b: "e14", value: 90 },
    { id: "k31", type: "length", line: "e16", value: 1.25 }, { id: "k32", type: "midpoint", point: { e: "e16", p: "b" }, line: "e18" },
    { id: "k27", type: "length", line: "e13", value: 1 }, { id: "k28", type: "length", line: "e14", value: 1 },
    { id: "k37", type: "length", line: "e18", value: 4.5, expr: "ffd_ziptie_width" }, { id: "k38", type: "length", line: "e23", value: 2 },
  ],
};

test("group names decide what is editable; a picked member or the group itself resolves to the whole group", () => {
  assert.equal(editKindOfName("Zip-tie channel 3.5×1.5 (R4.1)"), "ziptie");
  assert.equal(editKindOfName("Zip-tie channels ×3 3.5×1.5 (R4.1)"), "zipTiePoints");
  assert.equal(editKindOfName("Rib threads 1/4-20 (R5.4)"), "ribthreads");
  assert.equal(editKindOfName("Seam teardrop Ø5 (R2.3)"), "seamTeardrop");
  for (const other of ["Teardrop Ø4 (R2.2)", "Counterbore bridges (R3.5)", "Group 1", "Zip-tie channel"]) assert.equal(editKindOfName(other), null, other);
  const doc = { featureGroups: [{ id: "g1", name: "Seam teardrop Ø5 (R2.3)", features: ["f2", "f3"] }, { id: "g2", name: "Teardrop Ø4 (R2.2)", features: ["f4"] }, { id: "g3", name: "Rib threads M3 (R5.4)", features: ["f5"] }] };
  assert.deepEqual(editableGroups(doc, ["f3", "g1", "f4"]).map((g) => g.id), ["g1"]);
  assert.deepEqual(editableGroups(doc, ["g3", "f2"]).map((g) => g.id), ["g1", "g3"]);
  assert.deepEqual(editableGroups(doc, []), []);
});

test("zip-tie channel: sizes, bridge diameter, run direction, centre and parameter binding come from the sketch", () => {
  const c = readChannelSketch(channel);
  assert.deepEqual([c.width, c.thickness, c.bridge, c.rotation, c.centre, c.at], [4.5, 2, 2.5, 0, [20, 15], [20, 15, 15]]);
  assert.deepEqual([c.widthBound, c.thicknessBound, c.body, c.face], [true, false, "f1", "f1:+z"]);
  assert.equal(readChannelSketch({ ...channel, constraints: channel.constraints.map((k) => (k.type === "angle" ? { ...k, value: 30 } : k)) }).rotation, 120);
  assert.throws(() => readChannelSketch({ ...channel, constraints: [] }), /Cannot read the channel's dimensions/);
  assert.throws(() => readChannelSketch({ ...channel, plane: { type: "XY" } }), /Cannot read the channel's face/);
});

const rim = { id: "e56", kind: "circle", c: [45, 15], r: 2.5, ref: { edge: { body: "f1", edge: "f1:+z|f13:cylinder" } } };

test("seam teardrop: corner angle, direction from the drawn apex (any quadrant) and sides", () => {
  const seam = (apex, second) => ({
    plane, frame,
    entities: [rim, line("e57", [43.75, 12.8], apex), line("e58", [42.6, 15.8], apex), line("e60", apex, [45, 15], true), ...(second ? [line("e73", [46, 17], [48, 16]), line("e74", [47, 14], [48, 16])] : [])],
    constraints: [{ type: "angle", a: "e57", b: "e58", value: 100 }, { type: "angle", a: "e63", b: "e60", value: 160 }, ...(second ? [{ type: "angle", a: "e73", b: "e74", value: 100 }] : [])],
  });
  const a = readSeamSketch(seam([41.933296, 13.883811], true));
  assert.deepEqual([a.face, a.diameter, a.angle, a.rotation, a.doubleSided], ["f13:cylinder", 5, 100, 200, true]);
  assert.deepEqual([readSeamSketch(seam([45, 17.5])).rotation, readSeamSketch(seam([47.5, 15])).rotation, readSeamSketch(seam([45, 12.5])).doubleSided], [90, 0, false]);
});

test("rib threads: size from the name (else the outer diameter), rotation and the rib sizes that differ from the table", () => {
  const sk = {
    plane, frame,
    entities: [{ ...rim, id: "e15" }, { id: "e16", kind: "circle", c: [45, 15], r: 1.7 }, { id: "e18", kind: "circle", c: [45, 15], r: 1.3, construction: true }, { id: "e20", kind: "circle", c: [50, 18], r: 5 }, line("e42", [45, 15], [46, 15], true)],
    constraints: [
      { type: "concentric", a: "e16", b: "e15" }, { type: "concentric", a: "e18", b: "e15" }, { type: "diameter", curve: "e16", value: 3.4 },
      { type: "diameter", curve: "e18", value: 2.6 }, { type: "diameter", curve: "e20", value: 10 }, { type: "horizontal", line: "e42" },
      { type: "angle", a: "e42", b: "e33", value: 150 },
    ],
  };
  const lead = { plane, frame, entities: [{ id: "e50", kind: "circle", c: [45, 15], r: 1.7, ref: { sketchEntity: { sketch: "f14", entity: "e16" } } }], constraints: [] };
  const r = readRibSketches([lead, sk], "Rib threads M3 (R5.4)");
  assert.deepEqual([r.face, r.diameter, r.size, r.rotation, r.engagement, r.ribDiameter], ["f13:cylinder", 5, "M3", 30, 0.2, 10]);
  assert.equal(readRibSketches([sk], "Group 4").size, "M3", "outer diameter 3.4 is M3");
  assert.throws(() => readRibSketches([lead], "Rib threads M3 (R5.4)"), /Cannot read the rib sketch/);
});

test("edit options carry the current values; the originals keep their defaults", () => {
  assert.deepEqual(seamOptions().map((o) => o.default), [120, 0, false]);
  assert.deepEqual(seamOptions({ angle: 90, rotation: 45, doubleSided: true }).map((o) => o.default), [90, 45, true]);
  assert.equal(zipTieOptions({ width: 1, thickness: 1, run: 0 })[2].default, 2.5);
  assert.equal(zipTieOptions({ width: 1, thickness: 1, run: 0, bridge: 4 })[2].default, 4);
  const o = ribEditOptions({ diameter: 2.5, size: "M6", rotation: 20 });
  assert.deepEqual(o[0].choices.map((c) => c.value), ["M3", "M6"], "the current size stays choosable although it no longer fits the hole");
  assert.deepEqual([o[0].default, o[1].default], ["M6", 20]);
});
