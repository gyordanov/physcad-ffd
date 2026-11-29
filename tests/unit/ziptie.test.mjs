import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ZIPTIE, zipTieFromParameters, zipTieParameterSets, channelGeometry, channelVolume, channelName, axisAngleFor, autoRunAngle,
  footprintSamples, checkFootprint, checkDepth, printWarnings, faceFrame, BORDER_MARGIN, FLOOR_MARGIN,
} from "../../src/core/ziptie.js";
import { zipTieOffers, holeFloors, channelFeatureIds } from "../../src/rules/r4-1-zip-tie.js";
import { applyZipTie } from "../../src/recipes/ziptie.js";
import { normalizeSelection } from "../../src/core/select.js";

const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const geo = (o = {}) => channelGeometry({ ...DEFAULT_ZIPTIE, ...o });

test("defaults are the article's drawing: 3.5 wide, 1.5 thick, 5.5 across over a 2.5 bridge", () => {
  const g = geo();
  close(g.innerRadius, 1.25);
  close(g.outerRadius, 2.75);
  close(g.length, 5.5);
  close(g.depth, 2.75);
  assert.equal(channelName(g), "Zip-tie channel 3.5×1.5 (R4.1)");
  assert.equal(channelName(geo({ width: 4, thickness: 2 })), "Zip-tie channel 4×2 (R4.1)");
});

test("removed volume is half a hollow cylinder of the width", () => {
  close(channelVolume(geo()), (Math.PI / 2) * (2.75 ** 2 - 1.25 ** 2) * 3.5);
  close(channelVolume(geo({ width: 7 })), 2 * channelVolume(geo()));
});

test("sizes that are not above 0 are refused with the size named", () => {
  assert.throws(() => geo({ width: 0 }), /width must be a number above 0/);
  assert.throws(() => geo({ thickness: -1 }), /thickness must be a number above 0/);
  assert.throws(() => geo({ bridge: NaN }), /bridge diameter must be a number above 0/);
  assert.throws(() => geo({ width: "3" }), /width/);
});

test("parameters: article values when missing or invalid, document values otherwise; setup sets are in category Print", () => {
  assert.deepEqual(zipTieFromParameters([]), { width: 3.5, thickness: 1.5 });
  assert.deepEqual(zipTieFromParameters([{ name: "ffd_ziptie_width", value: "5" }, { name: "ffd_ziptie_thickness", value: "-1" }]), { width: 5, thickness: 1.5 });
  const sets = zipTieParameterSets();
  assert.deepEqual(sets.map((s) => [s.name, s.value, s.unit, s.category]), [["ffd_ziptie_width", "3.5", "mm", "Print"], ["ffd_ziptie_thickness", "1.5", "mm", "Print"]]);
});

test("run direction: a side face keeps the axis horizontal, a face square to the print direction runs along x; the axis stays in [0, 180)", () => {
  // sketch of a -y side face: x = +X, y = +Z, up = +Z -> the tie runs vertically
  assert.equal(autoRunAngle([1, 0, 0], [0, 0, 1], [0, 0, 1]), 90);
  assert.equal(autoRunAngle([1, 0, 0], [0, 1, 0], [0, 0, 1]), 0);
  close(autoRunAngle([1, 0, 0], [0, 1, 0], [0, 1, 0]), 90);
  assert.equal(axisAngleFor(0), 90);
  assert.equal(axisAngleFor(90), 0);
  assert.equal(axisAngleFor(200), 110);
  assert.equal(axisAngleFor(-30), 60);
});

test("footprint samples span the channel plus the border along the run and across it", () => {
  const g = geo();
  const pts = footprintSamples(g, [10, 20], 0);
  assert.equal(pts.length, 15);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  close(Math.min(...xs), 10 - (2.75 + BORDER_MARGIN));
  close(Math.max(...xs), 10 + 2.75 + BORDER_MARGIN);
  close(Math.min(...ys), 20 - (1.75 + BORDER_MARGIN));
  close(Math.max(...ys), 20 + 1.75 + BORDER_MARGIN);
  const turned = footprintSamples(g, [0, 0], 90);
  close(Math.max(...turned.map((p) => p[1])), 2.75 + BORDER_MARGIN);
});

test("fit check: every sample must be on the face", () => {
  const g = geo();
  checkFootprint(new Array(15).fill(0), g);
  assert.throws(() => checkFootprint([...new Array(14).fill(0), 0.4], g), /does not fit on the face: it needs 5\.5 x 3\.5 mm and 1 mm of face around it/);
  assert.throws(() => checkFootprint([NaN], g), /does not fit/);
});

test("depth check: the channel's depth plus the floor must fit below the face", () => {
  const g = geo();
  checkDepth(2.75 + FLOOR_MARGIN, g);
  checkDepth(10, g);
  assert.throws(() => checkDepth(3.5, g), /too thin below the face: 3\.5 mm, the channel needs 2\.75 mm plus 1 mm of floor/);
});

test("warnings: an axis tilted out of the layer plane, and a channel opening toward the bed", () => {
  const up = [0, 0, 1];
  assert.deepEqual(printWarnings({ axis3: [1, 0, 0], normal: [0, -1, 0], up }), []);
  assert.match(printWarnings({ axis3: [0, 0, 1], normal: [0, -1, 0], up })[0], /axis tilts 90°/);
  assert.match(printWarnings({ axis3: [1, 0, 0], normal: [0, 0, -1], up })[0], /toward the bed/);
});

test("face frame maps world points to the sketch plane and back", () => {
  const f = faceFrame({ origin: [0, -15, 0], xDir: [1, 0, 0], normal: [0, -1, 0] });
  assert.deepEqual(f.y.map((v) => v + 0), [0, 0, 1]); // normal x xDir
  assert.deepEqual(f.to2d([4, -15, 7]), [4, 7]);
  assert.deepEqual(f.to3d([4, 7]), [4, -15, 7]);
});

test("selection entries keep the picked point when they carry one", () => {
  assert.deepEqual(normalizeSelection([{ type: "face", body: "f1", face: "f1:+z", point: [1, 2, 3] }]), [{ type: "face", body: "f1", face: "f1:+z", point: [1, 2, 3] }]);
  assert.deepEqual(normalizeSelection([{ type: "face", body: "f1", face: "f1:+z" }]), [{ type: "face", body: "f1", face: "f1:+z" }]);
});

// Stub of the app: a box top face of the given size at z = 15 with a body of the given thickness under it.
function boxHost({ w = 40, d = 30, thickness = 15, timeline = [], groups = [], faceNames = ["f1:+z"], parameters = [] } = {}) {
  const log = [];
  const top = { name: "f1:+z", surface: "plane", normal: [0, 0, 1], xDir: [1, 0, 0], centroid: [w / 2, d / 2, thickness], area: w * d };
  const bottom = { name: "f1:-z", surface: "plane", normal: [0, 0, -1], xDir: [1, 0, 0], centroid: [w / 2, d / 2, 0], area: w * d };
  const inside = (p) => p[0] >= 0 && p[0] <= w && p[1] >= 0 && p[1] <= d;
  return {
    log,
    async run(command, args) {
      log.push(command);
      if (command === "parameters.list") return { parameters };
      if (command === "document.get") return { timeline, featureGroups: groups };
      if (command === "inspect.body") {
        const all = [top, bottom];
        return { faces: args.faces ? all.filter((f) => faceNames.includes(f.name) && args.faces.names.includes(f.name)) : all, edges: [], massProps: { volume: w * d * thickness, bbox: { min: [0, 0, 0], max: [w, d, thickness] } }, valid: true };
      }
      if (command === "inspect.surfaceNormals") {
        const base = args.face === "f1:-z" ? 0 : thickness;
        return { points: args.points.map((p) => ({ point: p, normal: [0, 0, 1], distance: inside(p) && Math.abs(p[2] - base) < 1e-9 ? 0 : 1 })) };
      }
      throw new Error(`unexpected ${command}`);
    },
  };
}
const profile = { up: [0, 0, 1], layer: 0.2, nozzle: 0.4 };

test("offers: a big flat face gets the tool item; a tiny one does not", async () => {
  const big = await zipTieOffers({ host: boxHost(), body: "f1", picked: ["f1:+z"], holes: [], profile });
  assert.deepEqual(big.map((i) => [i.kind, i.rule, i.title, i.faces]), [["tool", "R4.1", "Zip-tie channel", ["f1:+z"]]]);
  assert.deepEqual(big[0].fixes.map((f) => [f.command, f.args, f.recommended]), [["addZipTieChannel", { body: "f1", face: "f1:+z" }, false]]);
  assert.equal(big[0].url, "https://blog.rahix.de/design-for-3d-printing#rule-R4.1");
  assert.deepEqual(await zipTieOffers({ host: boxHost({ w: 6, d: 6 }), body: "f1", picked: ["f1:+z"], holes: [], profile }), []);
  // big enough by area but a strip too narrow for the channel's width plus border
  assert.deepEqual(await zipTieOffers({ host: boxHost({ w: 80, d: 4 }), body: "f1", picked: ["f1:+z"], holes: [], profile }), []);
});

test("offers: not on faces made by this plugin's fixes (alone or through a group) nor on a hole's floor", async () => {
  const own = boxHost({ timeline: [{ id: "f1", name: "Box 1" }], groups: [{ id: "g9", name: "Teardrop Ø3 (R2.2)", features: ["f1"] }] });
  assert.deepEqual(await zipTieOffers({ host: own, body: "f1", picked: ["f1:+z"], holes: [], profile }), []);
  const named = boxHost({ timeline: [{ id: "f1", name: "Chamfer underside (R3.1)" }] });
  assert.deepEqual(await zipTieOffers({ host: named, body: "f1", picked: ["f1:+z"], holes: [], profile }), []);
  const floor = { ends: { lo: { bottom: true, plane: "f1:+z" }, hi: { bottom: false, plane: "f9:+z" } } };
  assert.deepEqual([...holeFloors([floor])], ["f1:+z"]);
  assert.deepEqual(await zipTieOffers({ host: boxHost(), body: "f1", picked: ["f1:+z"], holes: [floor], profile }), []);
  assert.deepEqual(await zipTieOffers({ host: boxHost(), body: "f1", picked: [], holes: [], profile }), []);
});

test("channel features are the ones named with the R4.1 tag; an unreadable timeline gives none", async () => {
  const host = boxHost({ timeline: [{ id: "f2", name: "Sketch 1" }], groups: [{ id: "g3", name: "Zip-tie channel 3.5×1.5 (R4.1)", features: ["f2", "f3"] }, { id: "g4", name: "Teardrop Ø3 (R2.2)", features: ["f5"] }] });
  assert.deepEqual([...(await channelFeatureIds(host))].sort(), ["f2", "f3"]);
  assert.deepEqual([...(await channelFeatureIds({ run: async () => { throw new Error("no"); } }))], []);
});

test("the command refuses a channel that does not fit or a body that is too thin before it writes anything", async () => {
  const writes = (host) => host.log.filter((c) => /^(sketch|model|timeline|parameters\.set)/.test(c));
  const sketchHost = (inner, z = 15) => ({
    log: inner.log,
    async run(command, args) {
      if (command === "sketch.create") { inner.log.push(command); return { id: "f2", frame: { origin: [0, 0, z], xDir: [1, 0, 0], normal: [0, 0, 1] } }; }
      if (command === "sketch.cancel") { inner.log.push(command); return {}; }
      return inner.run(command, args);
    },
  });
  const run = (host, extra) => applyZipTie({ host, body: "f1", face: "f1:+z", profile, ...extra });
  let host = sketchHost(boxHost());
  await assert.rejects(run(host, { at: [1, 15, 15] }), /does not fit on the face/);
  assert.deepEqual(writes(host), ["sketch.create", "sketch.cancel"], "only the sketch was opened, then cancelled");
  host = sketchHost(boxHost({ thickness: 3 }), 3);
  await assert.rejects(run(host), /too thin below the face: 3 mm/);
  await assert.rejects(run(sketchHost(boxHost()), { width: 0 }), /width must be a number above 0/);
  await assert.rejects(run(sketchHost(boxHost()), { at: [1, 2] }), /`at` must be a point/);
  await assert.rejects(run(sketchHost(boxHost()), { rotation: "x" }), /`rotation` must be a number/);
  await assert.rejects(run(sketchHost(boxHost()), { at: [20, 15, 9] }), /not on face f1:\+z/);
  await assert.rejects(applyZipTie({ host: boxHost(), body: "f1", face: "f9:+z", profile }), /not found/);
});
