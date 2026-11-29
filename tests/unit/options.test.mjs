import { test } from "node:test";
import assert from "node:assert/strict";
import { fittingRibSizes, ribOptions, seamOptions, zipTieOptions } from "../../src/core/options.js";
import { readSketchPoints } from "../../src/core/sketch-points.js";
import { sketchPicks } from "../../src/core/select.js";
import { sketchXDir, channelsName, channelGeometry, DEFAULT_ZIPTIE } from "../../src/core/ziptie.js";
import { applyZipTiePoints } from "../../src/recipes/ziptie.js";
import { zipTieSketchOffer } from "../../src/rules/r4-1-zip-tie.js";

const sketch = (over = {}) => ({
  id: "f2",
  name: "Sketch 1",
  plane: { type: "face", face: { body: "f1", face: "f1:+z" } },
  frame: { origin: [0, 0, 15], xDir: [1, 0, 0], normal: [0, 0, 1] },
  entities: [{ kind: "point", p: [10, 10], id: "e3" }, { kind: "point", p: [30, 20], construction: true, id: "e4" }, { kind: "circle", c: [20, 15], r: 2, id: "e5" }],
  ...over,
});
const profile = { up: [0, 0, 1], layer: 0.2, nozzle: 0.4 };

test("rib sizes: only the table sizes that fit the hole; the offered one is preselected, none means no picker", () => {
  assert.deepEqual(fittingRibSizes(2.5).map((r) => r.name), ["M3"]);
  assert.deepEqual(fittingRibSizes(4.99).map((r) => r.name), ["M6", "1/4-20"]);
  assert.deepEqual(fittingRibSizes(12), []);
  const two = ribOptions({ diameter: 4.99, offered: "1/4-20" });
  assert.deepEqual(two.map((o) => [o.name, o.default]), [["size", "1/4-20"], ["rotation", 0]]);
  assert.deepEqual(two[0].choices.map((c) => c.value), ["M6", "1/4-20"]);
  assert.deepEqual(ribOptions({ diameter: 12, offered: "M8" }).map((o) => o.name), ["rotation"]);
});

test("seam and zip-tie options: names are the command's args, defaults as documented", () => {
  assert.deepEqual(seamOptions().map((o) => [o.name, o.kind, o.default, o.min, o.max]), [["angle", "angle", 120, 20, 160], ["rotation", "angle", 0, -360, 360], ["doubleSided", "toggle", false, undefined, undefined]]);
  const zt = zipTieOptions({ width: 4, thickness: 2, run: 90.04 });
  assert.deepEqual(zt.map((o) => [o.name, o.default]), [["width", 4], ["thickness", 2], ["bridge", 2.5], ["rotation", 90]]);
});

test("sketch points: construction points count, circles do not, a subset is honoured, refusals say why", () => {
  const all = readSketchPoints(sketch());
  assert.deepEqual([all.body, all.face, all.points.map((p) => [p.id, p.construction])], ["f1", "f1:+z", [["e3", false], ["e4", true]]]);
  assert.deepEqual(readSketchPoints(sketch(), ["e4"]).points.map((p) => p.id), ["e4"]);
  assert.throws(() => readSketchPoints(sketch(), ["e5"]), /no point e5/);
  assert.throws(() => readSketchPoints(sketch({ entities: [{ kind: "circle", c: [0, 0], r: 1, id: "e3" }] })), /has no points/);
  assert.throws(() => readSketchPoints(sketch({ plane: { type: "plane", plane: "XY" } })), /not lie on a planar face of a body/);
});

test("selection picks: a profile or feature is the whole sketch, entities are just those", () => {
  const p = sketchPicks({ selection: [{ type: "entity", sketch: "f2", id: "e3" }, { type: "entity", sketch: "f2", id: "e4" }, { type: "feature", id: "f7" }, { type: "face", body: "f1", face: "f1:+z" }] });
  assert.deepEqual([...p.sketches].map(([k, v]) => [k, [...v]]), [["f2", ["e3", "e4"]]]);
  assert.deepEqual(p.features, ["f7"]);
  assert.equal(sketchPicks([{ type: "region", sketch: "f2", region: "e5" }, { type: "entity", sketch: "f2", id: "e3" }]).sketches.get("f2"), null);
  assert.equal(sketchPicks({ selection: [] }).sketches.size, 0);
});

test("sketch x direction follows the frames PhysCAD gives faces", () => {
  const near = (a, b) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-9), `${a} vs ${b}`);
  for (const [n, x] of [[[1, 0, 0], [0, 1, 0]], [[-1, 0, 0], [0, -1, 0]], [[0, 1, 0], [-1, 0, 0]], [[0, -1, 0], [1, 0, 0]], [[0, 0, 1], [1, 0, 0]], [[0, 0, -1], [1, 0, 0]]]) near(sketchXDir(n), x);
  near(sketchXDir([Math.SQRT1_2, 0, Math.SQRT1_2]), [0, 1, 0]);
});

test("group name of a batch", () => {
  assert.equal(channelsName(channelGeometry({ ...DEFAULT_ZIPTIE }), 3), "Zip-tie channels ×3 3.5×1.5 (R4.1)");
});

function appHost(sk, { facePlane = true } = {}) {
  const log = [];
  return {
    log,
    async run(command, args) {
      log.push(command);
      if (command === "sketch.get") return sk;
      if (command === "parameters.list") return { parameters: [] };
      if (command === "inspect.body") {
        const top = { name: "f1:+z", surface: facePlane ? "plane" : "cylinder", normal: [0, 0, 1], xDir: [1, 0, 0], centroid: [20, 15, 15], area: 1200 };
        return { faces: [top], massProps: { volume: 18000, bbox: { min: [0, 0, 0], max: [40, 30, 15] } }, valid: true };
      }
      if (command === "inspect.surfaceNormals") return { points: args.points.map((p) => ({ point: p, distance: 1 })) };
      if (command === "sketch.create") return { id: "f9", frame: { origin: [0, 0, 15], xDir: [1, 0, 0], normal: [0, 0, 1] } };
      if (command === "sketch.cancel") return {};
      throw new Error(`unexpected ${command}`);
    },
  };
}

test("the points command names the point that does not fit and leaves nothing behind", async () => {
  const host = appHost(sketch());
  await assert.rejects(applyZipTiePoints({ host, sketch: "f2", profile }), /^Error: Point e3 at \(10, 10\): The channel does not fit on the face/);
  assert.deepEqual(host.log.filter((c) => /^(sketch\.(create|cancel)|model|timeline)/.test(c)), ["sketch.create", "sketch.cancel"]);
  await assert.rejects(applyZipTiePoints({ host: appHost(sketch({ entities: [] })), sketch: "f2", profile }), /has no points/);
  await assert.rejects(applyZipTiePoints({ host: appHost(sketch()), profile }), /needs `sketch`/);
  await assert.rejects(applyZipTiePoints({ host: appHost(sketch({ plane: { type: "plane" } })), sketch: "f2", profile }), /not lie on a planar face/);
});

test("the sketch tool item: one fix, options of the zip-tie tools, none for a non-planar face, none for picked non-points", async () => {
  const item = await zipTieSketchOffer({ host: appHost(sketch()), sketch: "f2", picked: null, profile });
  assert.deepEqual([item.kind, item.rule, item.title, item.body, item.faces], ["tool", "R4.1", "Zip-tie channels at sketch points", "f1", []]);
  assert.deepEqual(item.fixes.map((f) => [f.command, f.args, f.title]), [["addZipTieChannelsAtPoints", { sketch: "f2" }, "Zip-tie channels ×2"]]);
  assert.deepEqual(item.options.map((o) => o.name), ["width", "thickness", "bridge", "rotation"]);
  const some = await zipTieSketchOffer({ host: appHost(sketch()), sketch: "f2", picked: new Set(["e4", "e5"]), profile });
  assert.deepEqual(some.fixes[0].args, { sketch: "f2", points: ["e4"] });
  assert.equal(await zipTieSketchOffer({ host: appHost(sketch()), sketch: "f2", picked: new Set(["e5"]), profile }), null);
  assert.equal(await zipTieSketchOffer({ host: appHost(sketch(), { facePlane: false }), sketch: "f2", picked: null, profile }), null);
});
