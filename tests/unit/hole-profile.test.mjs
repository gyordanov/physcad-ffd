import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeHole } from "../../src/core/hole.js";
import { makeProfile, parseUp, profileFromParameters, profileToParameterSets } from "../../src/core/profile.js";
import { RULES, ruleInfo } from "../../src/core/rules.js";

// Shapes copied from a live inspect.body of a 40x20x20 box with a D6 hole along Y (through).
const cyl = { surface: "cylinder", internal: true, radius: 3, name: "f2:cylinder", axis: { origin: [20, -1, 10], dir: [0, 1, 0] } };
const circ = (key, y, a, b) => ({ key, curve: "circle", length: 2 * Math.PI * 3, midpoint: [20, y, 7], faces: [a, b] });
const edges = [circ("f1:-y|f2:cylinder", 0, "f1:-y", "f2:cylinder"), circ("f1:+y|f2:cylinder", 20, "f1:+y", "f2:cylinder")];
const planes = {
  "f1:-y": { name: "f1:-y", surface: "plane", normal: [0, -1, 0] },
  "f1:+y": { name: "f1:+y", surface: "plane", normal: [0, 1, 0] },
};
const UP = [0, 0, 1];

test("through hole: both ends open, length and diameter", () => {
  const h = analyzeHole(cyl, edges, planes, UP);
  assert.equal(h.through, true);
  assert.equal(h.length, 20);
  assert.equal(h.diameter, 6);
  assert.equal(h.complete, true);
  assert.equal(h.hasTeardrop, false);
});

test("blind hole: the plane whose normal points back into the hole is a bottom", () => {
  const bottom = { ...planes["f1:+y"], normal: [0, -1, 0] };
  const h = analyzeHole(cyl, edges, { ...planes, "f1:+y": bottom }, UP);
  assert.equal(h.blind, true);
  assert.equal(h.ends.hi.bottom, true);
  assert.equal(h.ends.lo.opening, true);
});

test("a cylinder cut by flanks above the axis is recognised as already teardropped", () => {
  const arc = (e) => ({ ...e, length: e.length * 0.75 });
  const flank = (key, x) => ({ key, curve: "line", length: 20, midpoint: [x, 10, 12.8], faces: ["f2:cylinder", "f15:side:e7"] });
  const h = analyzeHole(cyl, [...edges.map(arc), flank("a", 17.2), flank("b", 22.8)], planes, UP);
  assert.equal(h.hasTeardrop, true);
  assert.equal(h.complete, false);
});

test("external cylinders are not holes", () => {
  assert.equal(analyzeHole({ ...cyl, internal: false }, edges, planes, UP), null);
});

test("profile defaults and up parsing", () => {
  assert.deepEqual(makeProfile(), { layer: 0.2, nozzle: 0.4, up: [0, 0, 1] });
  assert.deepEqual(parseUp("-x"), [-1, 0, 0]);
  assert.deepEqual(parseUp([0, 0, 2]), [0, 0, 1]);
  assert.throws(() => parseUp("w"));
  assert.throws(() => makeProfile({ layer: 0 }));
});

test("profile round-trips through document parameters", () => {
  const p = makeProfile({ layer: 0.15, nozzle: 0.6, up: "+Y" });
  const sets = profileToParameterSets(p);
  assert.deepEqual(sets.map((s) => s.name), ["ffd_layer", "ffd_nozzle", "ffd_up_x", "ffd_up_y", "ffd_up_z"]);
  assert.ok(sets.every((s) => s.category === "Print"));
  assert.deepEqual(profileFromParameters(sets), p);
  assert.deepEqual(profileFromParameters([]), makeProfile());
});

test("rule registry has R2.2 with an article anchor", () => {
  assert.equal(RULES["R2.2"].anchor, "#rule-R2.2");
  assert.match(ruleInfo("R2.2").url, /^https:\/\/blog\.rahix\.de\/design-for-3d-printing#rule-R2\.2$/);
  assert.throws(() => ruleInfo("R9.9"));
});
