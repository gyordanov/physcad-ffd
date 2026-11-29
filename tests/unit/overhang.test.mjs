import { test } from "node:test";
import assert from "node:assert/strict";
import {
  faceAngle,
  steepFaces,
  overhangCandidates,
  featureOwners,
  findLedges,
  overhangFromParameters,
  overhangParameterSet,
  DEFAULT_OVERHANG,
} from "../../src/core/overhang.js";
import { analyseEdges } from "../../src/core/edges.js";
import { suggest, scan } from "../../src/app/actions.js";
import { loadOverhangModel, overhangFindings } from "../../src/rules/r3-1-overhang.js";

const S = Math.SQRT1_2;
const plane = (name, normal, centroid = [0, 0, 0], area = 100) => ({ surface: "plane", name, normal, centroid, area });
const ang = (face, up, edges = [], samples = []) => faceAngle(face, edges, up, samples).angle;
const close = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("planes: angle below the horizontal for +Z, -Z, +X and a non-axis print direction", () => {
  close(ang(plane("a", [0, 0, -1]), [0, 0, 1]), 90);
  close(ang(plane("a", [0, 0, 1]), [0, 0, 1]), -90, 1e-6);
  close(ang(plane("a", [0, 0, 1]), [0, 0, -1]), 90);
  close(ang(plane("a", [-1, 0, 0]), [1, 0, 0]), 90);
  close(ang(plane("a", [-S, 0, -S]), [0, 0, 1]), 45);
  close(ang(plane("a", [0, -1, 0]), [0, 0, 1]), 0);
  const up = [1, 1, 1];
  close(ang(plane("a", [-1, 0, 0]), up), Math.asin(1 / Math.sqrt(3)) / (Math.PI / 180));
  assert.ok(faceAngle(plane("a", [0, 0, -1]), [], up).exact);
});

// A cylinder along Y through the origin: normal at angle t in the XZ plane is (cos t, 0, sin t).
const cylY = (internal) => ({ surface: "cylinder", name: "c", internal, radius: 5, axis: { origin: [0, 0, 0], dir: [0, 1, 0] }, centroid: [0, 5, 0] });
const rim = (t0, t1, y = 0) => {
  const mid = (t0 + t1) / 2;
  return { curve: "circle", length: 5 * Math.abs(t1 - t0), midpoint: [5 * Math.cos(mid), y, 5 * Math.sin(mid)], faces: ["c", "x"] };
};
const full = (y) => ({ curve: "circle", length: 10 * Math.PI, midpoint: [-5, y, 0], faces: ["c", "x"] });
const rad = (d) => (d * Math.PI) / 180;

test("cylinders: a flat-lying one is 90 at its bottom, an upright one a wall, arcs give the steepest part they span", () => {
  close(ang(cylY(false), [0, 0, 1], [full(0), full(10)]), 90);
  close(ang(cylY(true), [0, 0, 1], [full(0), full(10)]), 90);
  close(ang({ ...cylY(false), axis: { origin: [0, 0, 0], dir: [0, 0, 1] } }, [0, 0, 1], [full(0)]), 0);
  close(ang(cylY(false), [0, 0, -1], [full(0)]), 90);
  close(ang(cylY(false), [1, 0, 0], [full(0)]), 90);
  // normals from horizontal down to 45 and to 60 below it
  close(ang(cylY(false), [0, 0, 1], [rim(0, -rad(45)), rim(0, -rad(45), 10)]), 45);
  close(ang(cylY(false), [0, 0, 1], [rim(0, -rad(60))]), 60);
  // the upper half faces up: nothing overhangs
  assert.ok(ang(cylY(false), [0, 0, 1], [rim(0, Math.PI)]) <= 1e-6);
  // a hole's wall is the same surface seen from inside: its upper half hangs over the hole
  close(ang(cylY(true), [0, 0, 1], [rim(0, Math.PI)]), 90);
  // the extremum lies inside an arc whose ends are both shallower
  close(ang(cylY(false), [0, 0, 1], [rim(-rad(120), -rad(60))]), 90);
  assert.ok(faceAngle(cylY(false), [full(0)], [0, 0, 1]).exact);
});

test("cones from one sampled normal; other surfaces approximately from samples", () => {
  const cone = { surface: "cone", name: "k", coneAxis: { origin: [0, 0, 6], dir: [0, 0, 1] }, centroid: [0, 0, 3], area: 300 };
  const rimE = { curve: "circle", length: 2 * Math.PI * 10, midpoint: [-10, 0, 6], faces: ["k", "x"] };
  const n45 = { point: [7, 0, 0], normal: [S, 0, -S] };
  close(ang(cone, [0, 0, 1], [rimE], [n45]), 45);
  // steeper cone: normal 30 below the horizontal
  close(ang(cone, [0, 0, 1], [rimE], [{ point: [7, 0, 0], normal: [Math.cos(rad(30)), 0, -Math.sin(rad(30))] }]), 30);
  // the same cone seen with the print direction along X: its side facing -x leans over
  close(ang(cone, [1, 0, 0], [rimE], [n45]), 45);
  close(ang(cone, [0, 0, -1], [rimE], [n45]), -45);
  const sphere = { surface: "sphere", name: "s", centroid: [0, 0, 0] };
  const r = faceAngle(sphere, [], [0, 0, 1], [{ point: [0, 0, -3], normal: [0, 0, -1] }, { point: [3, 0, 0], normal: [1, 0, 0] }]);
  assert.deepEqual([r.angle, r.exact], [90, false]);
  assert.equal(faceAngle(sphere, [], [0, 0, 1], []), null);
});

test("limit boundary: exactly the limit is fine, just over is reported, and the limit moves it", () => {
  const tilted = (deg) => plane(`t${deg}`, [-Math.cos(rad(deg)), 0, -Math.sin(rad(deg))]);
  const faces = [plane("at", [-S, 0, -S]), tilted(45.5), tilted(45.005), plane("wall", [-1, 0, 0])];
  const names = (limit) => steepFaces({ candidates: faces, edges: [], up: [0, 0, 1], limit }).map((s) => s.face);
  assert.deepEqual(names(45), ["t45.5"]);
  assert.deepEqual(names(44), ["t45.5", "t45.005", "at"]);
  assert.deepEqual(names(46), []);
  close(steepFaces({ candidates: faces, edges: [], up: [0, 0, 1], limit: 45 })[0].angle, 45.5);
});

test("a sliver thinner than a perimeter line is not an overhang", () => {
  const sliver = { ...plane("s", [0, 0, -1]), area: 0.0005 };
  const edges = [{ curve: "line", length: 60, faces: ["s", "w"] }, { curve: "line", length: 60, faces: ["s", "v"] }, { curve: "line", length: 1e-5, faces: ["s", "w"] }];
  assert.deepEqual(steepFaces({ candidates: [sliver], edges, up: [0, 0, 1], limit: 45 }), []);
  assert.equal(steepFaces({ candidates: [{ ...sliver, area: 480 }], edges, up: [0, 0, 1], limit: 45 }).length, 1);
});

// 60x30x30 box with a shelf (x 0..60, y -8..0, z 15..20) on the -y wall, in the shapes inspect.body returns.
function shelfBody() {
  const L = (key, a, b, faces) => ({ key, curve: "line", length: Math.hypot(...a.map((v, i) => v - b[i])), endpoints: [a, b], midpoint: a.map((v, i) => (v + b[i]) / 2), faces });
  const faces = [
    plane("f1:-z", [0, 0, -1], [30, 15, 0], 1800),
    plane("f1:+z", [0, 0, 1], [30, 15, 30], 1800),
    plane("f1:+y", [0, 1, 0], [30, 30, 15], 1800),
    plane("f1:-x", [-1, 0, 0], [0, 14.19, 15.1], 940),
    plane("f1:+x", [1, 0, 0], [60, 14.19, 15.1], 940),
    plane("w:lo", [0, -1, 0], [30, 0, 7.5], 900),
    plane("w:hi", [0, -1, 0], [30, 0, 25], 600),
    plane("f2:-z", [0, 0, -1], [30, -4, 15], 480),
    plane("f2:-y", [0, -1, 0], [30, -8, 17.5], 300),
    plane("f2:+z", [0, 0, 1], [30, -4, 20], 480),
  ];
  const edges = [
    L("c", [0, 0, 15], [60, 0, 15], ["w:lo", "f2:-z"]),
    L("tip-lo", [0, -8, 15], [60, -8, 15], ["f2:-y", "f2:-z"]),
    L("x0-lo", [0, -8, 15], [0, 0, 15], ["f1:-x", "f2:-z"]),
    L("x1-lo", [60, -8, 15], [60, 0, 15], ["f1:+x", "f2:-z"]),
    L("c-hi", [0, 0, 20], [60, 0, 20], ["w:hi", "f2:+z"]),
    L("tip-hi", [0, -8, 20], [60, -8, 20], ["f2:-y", "f2:+z"]),
    L("x0-hi", [0, -8, 20], [0, 0, 20], ["f1:-x", "f2:+z"]),
    L("x1-hi", [60, -8, 20], [60, 0, 20], ["f1:+x", "f2:+z"]),
    L("w-bed", [0, 0, 0], [60, 0, 0], ["w:lo", "f1:-z"]),
    L("w-lo-x0", [0, 0, 0], [0, 0, 15], ["f1:-x", "w:lo"]),
    L("w-lo-x1", [60, 0, 0], [60, 0, 15], ["f1:+x", "w:lo"]),
    L("w-hi-x0", [0, 0, 20], [0, 0, 30], ["f1:-x", "w:hi"]),
    L("w-hi-x1", [60, 0, 20], [60, 0, 30], ["f1:+x", "w:hi"]),
    L("top-w", [0, 0, 30], [60, 0, 30], ["w:hi", "f1:+z"]),
    L("bed-y", [0, 30, 0], [60, 30, 0], ["f1:+y", "f1:-z"]),
    L("top-y", [0, 30, 30], [60, 30, 30], ["f1:+y", "f1:+z"]),
    L("bed-x0", [0, 0, 0], [0, 30, 0], ["f1:-x", "f1:-z"]),
    L("bed-x1", [60, 0, 0], [60, 30, 0], ["f1:+x", "f1:-z"]),
    L("top-x0", [0, 0, 30], [0, 30, 30], ["f1:-x", "f1:+z"]),
    L("top-x1", [60, 0, 30], [60, 30, 30], ["f1:+x", "f1:+z"]),
    L("tip-x0", [0, -8, 15], [0, -8, 20], ["f1:-x", "f2:-y"]),
    L("tip-x1", [60, -8, 15], [60, -8, 20], ["f1:+x", "f2:-y"]),
  ];
  return { faces, edges };
}

function stubHost({ faces, edges }, { timeline = [], featureGroups = [], normals = () => ({ points: [] }) } = {}) {
  return {
    async run(command, args) {
      if (command === "inspect.body") return { faces, edges };
      if (command === "document.get") return { timeline, featureGroups };
      if (command === "inspect.surfaceNormals") return normals(args);
      throw new Error(`unexpected ${command}`);
    },
  };
}
const profile = (up) => ({ layer: 0.2, nozzle: 0.4, up });
const model = (up, limit, extra = {}, data = shelfBody(), opts) => loadOverhangModel({ host: stubHost(data, opts), body: "f1", profile: profile(up), limit, ...extra });

test("a shelf: one finding with the ledge underside, never the bed; print direction -Z flips it to the shelf top", async () => {
  const up = await model([0, 0, 1], 45);
  assert.deepEqual(up.steep.map((s) => [s.face, s.angle, s.exact]), [["f2:-z", 90, true]]);
  const [f] = overhangFindings({ body: "f1", model: up });
  assert.equal(f.id, "R3.1:f1:overhang");
  assert.equal(f.rule, "R3.1");
  assert.deepEqual(f.faces, ["f2:-z"]);
  assert.deepEqual(f.angles, { "f2:-z": 90 });
  assert.equal(f.fix.command, "fixChamferUnderside");
  assert.deepEqual(f.fixes.map((x) => x.id), ["chamfer-underside"]);
  assert.match(f.detail, /1 face leans more than 45° from vertical \(worst 90°\)/);
  assert.deepEqual(f.measures, { count: 1, worst: 90, limit: 45, exact: true });
  const down = await model([0, 0, -1], 45);
  assert.deepEqual(down.steep.map((s) => s.face), ["f2:+z"]);
  assert.deepEqual(down.bedFaces, ["f1:+z"]);
});

test("a plain box has no overhang; the limit decides about the ledge", async () => {
  const plain = shelfBody();
  const box = { faces: plain.faces.filter((f) => /^f1:/.test(f.name)), edges: plain.edges.filter((e) => e.faces.every((n) => /^f1:/.test(n))) };
  assert.deepEqual((await model([0, 0, 1], 45, {}, box)).steep, []);
  assert.deepEqual((await model([0, 0, 1], 89)).steep.map((s) => s.face), ["f2:-z"]);
});

test("the ledge fix: offered at 45 or more, with the chamfer width, not when the wall is too short or the limit is lower", async () => {
  const m = await model([0, 0, 1], 45);
  assert.deepEqual(m.ledges, [{ face: "f2:-z", edge: "c", width: 8, distance: 8, wall: "w:lo" }]);
  assert.equal((await model([0, 0, 1], 60)).ledges.length, 1, "a 45 degree face is within a limit of 60 too");
  assert.deepEqual((await model([0, 0, 1], 30)).ledges, [], "a 45 degree face would still be too steep");
  const short = shelfBody();
  // a wall that only reaches 5 mm below the ledge cannot take an 8 mm chamfer
  short.edges = short.edges.map((e) => (e.key.startsWith("w-lo-x") ? { ...e, endpoints: [[e.endpoints[0][0], 0, 10], e.endpoints[1]], midpoint: [e.midpoint[0], 0, 12.5] } : e.key === "w-bed" ? { ...e, endpoints: [[0, 0, 10], [60, 0, 10]], midpoint: [30, 0, 10] } : e));
  const noFix = await model([0, 0, 1], 45, {}, short);
  assert.deepEqual(noFix.ledges, []);
  const [f] = overhangFindings({ body: "f1", model: noFix });
  assert.deepEqual(f.fixes, []);
  assert.equal(f.fix, undefined);
  assert.match(f.detail, /no automatic fix/);
  const down = await model([0, 0, -1], 45);
  assert.deepEqual(down.ledges.map((l) => [l.face, l.wall, l.width]), [["f2:+z", "w:hi", 8]]);
});

test("exclusions: horizontal hole walls, counterbore faces, rounded bottom edges and faces made by fixes are left to their rules", async () => {
  const wall = { surface: "cylinder", name: "h:wall", internal: true, radius: 2, axis: { origin: [10, -1, 15], dir: [0, 1, 0] }, centroid: [10, 15, 15], area: 100 };
  const wallEdge = { key: "k", curve: "circle", length: 4 * Math.PI, midpoint: [8, 0, 15], faces: ["h:wall", "w:lo"] };
  const data = shelfBody();
  data.faces.push(wall);
  data.edges.push(wallEdge);
  const hole = { name: "h:wall", axis: [0, 1, 0], complete: true, hasTeardrop: false };
  assert.ok((await model([0, 0, 1], 45, {}, data)).steep.some((s) => s.face === "h:wall"), "unowned, a horizontal wall counts");
  assert.ok(!(await model([0, 0, 1], 45, { holes: [hole] }, data)).steep.some((s) => s.face === "h:wall"));
  // a hole the app still shows as a partial arch with no flanks is not R2.2's
  assert.ok((await model([0, 0, 1], 45, { holes: [{ ...hole, complete: false }] }, data)).steep.some((s) => s.face === "h:wall"));
  const bore = { rule: "R3.5", faces: ["f2:-z"] };
  assert.deepEqual((await model([0, 0, 1], 45, { holeFindings: [bore] })).steep, []);

  const fixed = { timeline: [{ id: "f9", name: "Chamfer bottom edges (R2.1)" }], featureGroups: [{ id: "g1", name: "Roof bridge Ø10 (R2.2)", features: ["f20", "f21"] }, { id: "g2", name: "Counterbore bridges Ø8 (R3.5)", features: ["f30"] }] };
  const owners = featureOwners(fixed);
  assert.deepEqual([...owners], [["f9", "R2.1"], ["f20", "R2.2"], ["f21", "R2.2"], ["f30", "R3.5"]]);
  const ceiling = plane("f3:+z", [0, 0, -1], [0, 0, 5]);
  const strip = plane("f30:side:e4", [0, 0, -1], [0, 0, 6]);
  const roof = plane("f21:side:e7", [0, 0, -1], [0, 0, 7]);
  const edges = [{ curve: "line", length: 5, faces: ["f3:+z", "f30:side:e4"] }];
  const names = (faces) => overhangCandidates({ faces, edges, owners }).map((f) => f.name);
  assert.deepEqual(names([ceiling, strip, roof, plane("f1:+y", [0, 1, 0])]), ["f1:+y"], "fix geometry and the ceiling it borders are owned");
  assert.deepEqual(names([ceiling]), []);
  assert.deepEqual(overhangCandidates({ faces: [ceiling], edges: [], owners }).map((f) => f.name), ["f3:+z"], "an unrelated ceiling stays a candidate");

  // a fillet running tangent into the bed face belongs to R2.1
  const round = { surface: "cylinder", name: "f3:fillet", internal: false, radius: 2, axis: { origin: [2, 0, 2], dir: [0, 1, 0] }, centroid: [0.6, 15, 0.6], area: 100 };
  const tangent = { key: "f1:-z|f3:fillet", curve: "line", length: 30, endpoints: [[2, 0, 0], [2, 30, 0]], midpoint: [2, 15, 0], faces: ["f1:-z", "f3:fillet"] };
  const withFillet = { faces: [...shelfBody().faces, round], edges: [...shelfBody().edges, tangent] };
  assert.deepEqual(analyseEdges({ ...withFillet, up: [0, 0, 1] }).bottomRounded.map((e) => e.key), ["f1:-z|f3:fillet"]);
  assert.ok(!(await model([0, 0, 1], 45, {}, withFillet)).steep.some((s) => s.face === "f3:fillet"));
});

test("curved faces without analytic normals are sampled and flagged approximate", async () => {
  const data = shelfBody();
  data.faces.push({ surface: "sphere", name: "s:ball", centroid: [10, 10, 10], area: 50 });
  data.edges.push({ key: "s", curve: "circle", length: 5, midpoint: [10, 10, 7], faces: ["s:ball", "f1:+y"] });
  const asked = [];
  const m = await model([0, 0, 1], 45, {}, data, { normals: (a) => (asked.push(a.face), { points: a.points.map((p) => ({ point: p, normal: [0, 0, -1] })) }) });
  assert.deepEqual(asked, ["s:ball"]);
  assert.deepEqual(m.steep.map((s) => [s.face, s.exact]).sort(), [["f2:-z", true], ["s:ball", false]]);
  const [f] = overhangFindings({ body: "f1", model: m });
  assert.deepEqual(f.approximate, ["s:ball"]);
  assert.equal(f.measures.exact, false);
  assert.match(f.detail, /estimated from sampled normals/);
});

test("the limit is the document parameter ffd_overhang, default 45", () => {
  assert.equal(DEFAULT_OVERHANG, 45);
  assert.equal(overhangFromParameters([]), 45);
  assert.equal(overhangFromParameters([{ name: "ffd_overhang", value: "30" }]), 30);
  assert.equal(overhangFromParameters([{ name: "ffd_overhang", value: "95" }]), 45);
  assert.deepEqual(overhangParameterSet(50), { category: "Print", name: "ffd_overhang", value: "50", unit: "deg", note: "Print Advisor: steepest overhang printed without support (degrees from vertical)" });
  assert.throws(() => overhangParameterSet(90), /above 0 and below 90/);
});

test("findLedges ignores faces that are not flat rectangles", () => {
  const data = shelfBody();
  const steep = [{ face: "f2:-z", angle: 90, exact: true }];
  assert.equal(findLedges({ ...data, up: [0, 0, 1], steep, limit: 45 }).length, 1);
  assert.deepEqual(findLedges({ ...data, up: [0, 0, 1], steep: [{ face: "f2:-z", angle: 60, exact: true }], limit: 45 }), [], "a slope is not a flat ledge");
  const cut = { faces: data.faces, edges: data.edges.filter((e) => e.key !== "x0-lo") };
  assert.deepEqual(findLedges({ ...cut, up: [0, 0, 1], steep, limit: 45 }), [], "three edges are not a rectangle");
});

function appHost(selection, params = []) {
  const inner = stubHost(shelfBody());
  return {
    async run(command, args) {
      if (command === "selection.get") return { selection };
      if (command === "parameters.list") return { parameters: params };
      return inner.run(command, args);
    },
  };
}

test("suggest: a picked overhang face returns the item with its angle, any other face nothing", async () => {
  const hit = await suggest(appHost([{ type: "face", body: "f1", face: "f2:-z" }]));
  assert.deepEqual(hit.items.map((i) => [i.id, i.rule, i.angle, i.fixes.map((f) => f.id)]), [["R3.1:f1:overhang", "R3.1", 90, ["chamfer-underside"]]]);
  assert.deepEqual(hit.items[0].angles, { "f2:-z": 90 });
  assert.deepEqual((await suggest(appHost([{ type: "face", body: "f1", face: "f1:+y" }]))).items, []);
  assert.deepEqual((await suggest(appHost([{ type: "face", body: "f1", face: "f2:-z" }], [{ name: "ffd_overhang", value: "89.9" }]))).items.length, 1);
  assert.deepEqual((await suggest(appHost([{ type: "face", body: "f1", face: "f2:-z" }], [{ name: "ffd_up_x", value: "0" }, { name: "ffd_up_y", value: "0" }, { name: "ffd_up_z", value: "-1" }]))).items, []);
});

test("scan: the rules filter takes R3.1 and the overhang comes after the other rules", async () => {
  const only = await scan(appHost([]), { body: "f1", rules: ["R3.1"] });
  assert.deepEqual(only.findings.map((f) => f.id), ["R3.1:f1:overhang"]);
  assert.equal(only.overhang, 45);
  const all = await scan(appHost([]), { body: "f1" });
  assert.equal(all.findings.at(-1).rule, "R3.1");
  assert.deepEqual((await scan(appHost([]), { body: "f1", rules: ["R2.1"] })).findings.map((f) => f.rule), ["R2.1", "R2.1"]);
  assert.deepEqual((await scan(appHost([], [{ name: "ffd_overhang", value: "30" }]), { body: "f1", rules: ["R3.1"] })).overhang, 30);
});
