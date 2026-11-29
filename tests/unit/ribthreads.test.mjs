import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RIB_TABLE, findRibSize, pickRibSize, ribParams, ribGeometry, checkHoleFits, ribProfileArea, ribCutArea,
  ribCenterRadius, ribInnerDiameter, entranceGeometry, entranceVolume, ribVolume, lensArea,
} from "../../src/core/ribthreads.js";
import { analyzeHole } from "../../src/core/hole.js";
import { ribThreadOffers } from "../../src/rules/r5-4-rib-threads.js";
import { suggest } from "../../src/app/actions.js";
import { ribRingRegions } from "../../src/recipes/ribthreads.js";
import { scanBody } from "../../src/rules/index.js";

const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
const size = (n) => ribParams(findRibSize(n));

test("the table matches the addon, including M3's rib diameter of 10", () => {
  const cols = (r) => [r.name, r.normative, r.core_diameter, r.core_bore, r.entrance_depth, r.outer_diameter, r.rib_engagement, r.rib_diameter];
  assert.deepEqual(RIB_TABLE.map(cols), [
    ["M3", 3, 2.39, 2.5, 0.6, 3.4, 0.2, 10],
    ["M4", 4, 3.14, 3.3, 0.8, 4.4, 0.3, 1.6],
    ["M5", 5, 4.02, 4.2, 1.0, 5.4, 0.4, 2.0],
    ["M6", 6, 4.77, 5.0, 1.2, 6.4, 0.5, 2.2],
    ["M8", 8, 6.47, 6.8, 1.4, 8.5, 0.5, 2.6],
    ["1/4-20", 6.35, 4.975, 5.1, 1.2, 7.15, 0.6, 2.2],
  ]);
  assert.equal(findRibSize("M3").rib_diameter, 10);
  assert.equal(findRibSize("m3x0.5").name, "M3");
  assert.equal(findRibSize("UNC 1/4-20").name, "1/4-20");
  assert.equal(findRibSize("M7"), null);
});

// numeric reference: area of the outer disc minus the rib circles, integrated in polar coordinates around the centre
function polarArea(p, rho = p.outerDiameter / 2, n = 360000) {
  const Rc = ribCenterRadius(p);
  const r = p.ribDiameter / 2;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const th = ((i + 0.5) / n) * 2 * Math.PI;
    const a = ((th % ((2 * Math.PI) / 3)) + (2 * Math.PI) / 3) % ((2 * Math.PI) / 3);
    const alpha = Math.min(a, (2 * Math.PI) / 3 - a); // angle to the nearest rib axis
    const s = Rc * Math.sin(alpha);
    const entry = s <= r ? Rc * Math.cos(alpha) - Math.sqrt(r * r - s * s) : Infinity;
    sum += 0.5 * Math.min(rho, entry) ** 2;
  }
  return (sum * 2 * Math.PI) / n;
}

test("rib circle centre radius and profile area match hand and numeric values", () => {
  close(ribCenterRadius(size("M3")), 6.3);
  close(ribCenterRadius(size("M4")), 2.5);
  close(ribCenterRadius(size("M8")), (8 - 1 + 2.6) / 2);
  for (const n of ["M3", "M4", "M5", "M6", "M8", "1/4-20"]) close(ribProfileArea(size(n)), polarArea(size(n)), 1e-4);
  // M3 by hand: pi 1.7^2 minus three lenses of the Ø10 rib circle with the Ø3.4 outer circle
  close(ribProfileArea(size("M3")), 7.5015074637, 1e-9);
  close(ribCutArea(size("M3"), 2.5), 7.5015074637 - Math.PI * 1.25 ** 2, 1e-9);
  close(lensArea(1, 1, 0), Math.PI);
  close(lensArea(1, 1, 2), 0);
  close(lensArea(1, 1, 1), (2 * Math.PI) / 3 - Math.sqrt(3) / 2);
});

test("geometry checks: ribs must reach the outer circle, rib diameter >= 2 x engagement, ribs must not overlap", () => {
  const m3 = size("M3");
  close(ribGeometry(m3).innerRadius, 1.3);
  assert.throws(() => ribGeometry({ ...m3, ribDiameter: 0.3 }), /at least twice/);
  assert.throws(() => ribGeometry({ ...m3, engagement: 0 }), /engagement/);
  assert.throws(() => ribGeometry({ ...m3, engagement: 5, ribDiameter: 12 }), /do not intersect/);
  // neighbouring lumps meet exactly at 60 deg half-width
  assert.throws(() => ribGeometry({ name: "x", normative: 2, engagement: 1, ribDiameter: 4, outerDiameter: 4, entranceDepth: 1 }), /overlap/);
  assert.throws(() => ribGeometry({ ...m3, outerDiameter: 2.9 }), /outer diameter/i);
});

test("a hole must not exceed normative - 2 x engagement; the message says so", () => {
  const m3 = size("M3");
  checkHoleFits(m3, 2.5);
  checkHoleFits(m3, 2.6);
  assert.throws(() => checkHoleFits(m3, 3.0), /too large for M3 ribs: Ø3 exceeds Ø2\.6/);
  assert.throws(() => checkHoleFits(m3, 3.2), /wider than the M3 thread/);
  checkHoleFits(size("M4"), 3.3);
});

test("size auto-pick: nearest tapping bore within range, else none", () => {
  const pick = (d) => (pickRibSize(d) || {}).name;
  assert.equal(pick(2.5), "M3");
  assert.equal(pick(3.3), "M4");
  assert.equal(pick(4.2), "M5");
  assert.equal(pick(5.0), "M6");
  assert.equal(pick(5.1), "1/4-20");
  assert.equal(pick(6.8), "M8");
  assert.equal(pick(3.0), undefined);
  assert.equal(pick(6.0), undefined);
  assert.equal(pick(10), undefined);
  assert.equal(pick(1.5), undefined);
});

test("entrance lead-in: cylinder of the entrance depth, then a 20 deg cone that ends inside the hole; clipped to short holes", () => {
  const g = entranceGeometry(size("M3"), 2.5, 10);
  close(g.depth, 0.6);
  close(g.coneLength, (1.1 * (1.7 - 1.25)) / Math.tan((20 * Math.PI) / 180));
  assert.equal(entranceGeometry(size("M3"), 2.5, 0.5).coneLength, 0);
  close(entranceGeometry(size("M3"), 2.5, 1.0).coneLength, 0.4);
});

test("entrance volume matches slice integration; total adds the rib cross-section", () => {
  for (const [n, d, len] of [["M3", 2.5, 10], ["M4", 3.3, 8]]) {
    const p = size(n);
    const g = entranceGeometry(p, d, len);
    const lumps = (rho) => Math.PI * rho * rho - polarArea(p, rho, 20000);
    let v = g.depth * lumps(p.outerDiameter / 2);
    const slices = 400;
    for (let i = 0; i < slices; i++) {
      const rho = p.outerDiameter / 2 - ((i + 0.5) / slices) * g.coneLength * Math.tan((20 * Math.PI) / 180);
      v += lumps(rho) * (g.coneLength / slices);
    }
    close(entranceVolume(p, d, len), v, 2e-4);
    close(ribVolume(p, d, len), ribCutArea(p, d) * len + entranceVolume(p, d, len));
  }
});

// Stub of the app: a 40-mm box with one round hole of the given diameter along `dir` (shapes as inspect.body returns them).
function stubHost({ diameter, dir, selection, coverage = 1, length = 10 }) {
  const r = diameter / 2;
  const cyl = { surface: "cylinder", internal: true, radius: r, name: "f2:cylinder", axis: { origin: [20, 20, 0], dir } };
  const at = (t) => [20 + dir[0] * t, 20 + dir[1] * t, dir[2] * t];
  const circ = (key, t, other) => ({ key, curve: "circle", length: 2 * Math.PI * r * coverage, midpoint: [at(t)[0] + r, at(t)[1], at(t)[2]], faces: [other, "f2:cylinder"] });
  const edges = [circ("f1:lo|f2:cylinder", 0, "f1:lo"), circ("f1:hi|f2:cylinder", length, "f1:hi")];
  const planes = [{ name: "f1:lo", surface: "plane", normal: dir.map((v) => -v) }, { name: "f1:hi", surface: "plane", normal: dir }];
  return {
    async run(command, args) {
      if (command === "selection.get") return { selection, components: [], hover: null };
      if (command === "parameters.list") return { parameters: [] };
      if (command === "inspect.body") {
        if (args.faces && (args.faces.surface === "cylinder" || (args.faces.names || [])[0] === "f2:cylinder")) return { faces: [cyl], edges };
        return { faces: planes.filter((p) => args.faces.names.includes(p.name)), edges: [] };
      }
      throw new Error(`unexpected ${command}`);
    },
  };
}
const wall = [{ type: "face", body: "f1", face: "f2:cylinder" }];

test("suggest offers a rib-threads tool item for a vertical Ø2.5 hole and keeps it out of scans", async () => {
  const host = stubHost({ diameter: 2.5, dir: [0, 0, 1], selection: wall });
  const r = await suggest(host);
  assert.equal(r.items.length, 1);
  const item = r.items[0];
  assert.equal(item.kind, "tool");
  assert.equal(item.title, "Rib threads M3");
  assert.equal(item.rule, "R5.4");
  assert.equal(item.url, "https://blog.rahix.de/design-for-3d-printing#rule-R5.4");
  assert.deepEqual(item.fixes.map((f) => [f.command, f.args]), [["fixRibThreads", { body: "f1", face: "f2:cylinder", size: "M3" }]]);
  assert.deepEqual(await scanBody({ host, body: "f1", profile: { up: [0, 0, 1], layer: 0.2, nozzle: 0.4 } }), []);
});

test("suggest: a horizontal hole gets its R2.2 fixes first, then the rib-threads tool", async () => {
  const r = await suggest(stubHost({ diameter: 2.5, dir: [0, 1, 0], selection: wall }));
  assert.deepEqual(r.items.map((i) => [i.kind, i.rule]), [["finding", "R2.2"], ["tool", "R5.4"]]);
  assert.deepEqual(r.items[0].fixes.map((f) => f.id), ["teardrop", "roof"]);
});

test("suggest: tilted holes are offered too; sizes that match nothing and ribbed (partial) holes are not", async () => {
  const tilted = await suggest(stubHost({ diameter: 3.3, dir: [0.6, 0, 0.8], selection: wall }));
  assert.deepEqual(tilted.items.map((i) => i.title), ["Rib threads M4"]);
  assert.deepEqual((await suggest(stubHost({ diameter: 3.0, dir: [0, 0, 1], selection: wall }))).items, []);
  assert.deepEqual((await suggest(stubHost({ diameter: 12, dir: [0, 0, 1], selection: wall }))).items, []);
  assert.deepEqual((await suggest(stubHost({ diameter: 2.5, dir: [0, 0, 1], selection: wall, coverage: 0.3 }))).items, []);
});

test("offers need a complete hole with an opening on a plane", () => {
  const face = { surface: "cylinder", internal: true, radius: 1.25, name: "f2:cylinder", axis: { origin: [0, 0, 0], dir: [0, 0, 1] } };
  const circle = (t, other) => ({ key: `${other}|f2:cylinder`, curve: "circle", length: 2 * Math.PI * 1.25, midpoint: [1.25, 0, t], faces: [other, "f2:cylinder"] });
  const blindBottom = analyzeHole(face, [circle(0, "b"), circle(5, "t")], { b: { name: "b", surface: "plane", normal: [0, 0, 1] }, t: { name: "t", surface: "plane", normal: [0, 0, 1] } }, [0, 0, 1]);
  assert.equal(ribThreadOffers({ body: "f1", holes: [blindBottom] }).length, 1);
  const closed = analyzeHole(face, [circle(0, "b"), circle(5, "t")], { b: { name: "b", surface: "plane", normal: [0, 0, 1] }, t: { name: "t", surface: "plane", normal: [0, 0, -1] } }, [0, 0, 1]);
  assert.equal(closed.openings.length, 0);
  assert.equal(ribThreadOffers({ body: "f1", holes: [closed] }).length, 0);
});

test("M6's tapping bore equals the ribs' inner circle, so the ring splits into three pieces that sum to the cut area", () => {
  const p = size("M6");
  close(ribInnerDiameter(p), findRibSize("M6").core_bore);
  const want = ribCutArea(p, 5);
  const piece = want / 3;
  const profiles = [
    { region: "e9", area: Math.PI * 6.25, centroid: [42, 15], holes: 0 },
    { region: "e10+e14#1", area: 2.86, centroid: [45.8, 15], holes: 0 },
    ...[[43.27, 17.2], [43.27, 12.8], [39.46, 15]].flatMap((c, i) => [
      { region: `face+e${i}`, area: piece, centroid: c, holes: 0 },
      { region: `e${i}`, area: piece, centroid: c, holes: 0 },
    ]),
  ];
  assert.deepEqual(ribRingRegions(profiles, want), ["e0", "e1", "e2"]);
  assert.deepEqual(ribRingRegions([{ region: "r", area: want, centroid: [0, 0], holes: 1 }, ...profiles], want), ["r"]);
  assert.equal(ribRingRegions(profiles.slice(0, 4), want), null);
});
