import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeHole } from "../../src/core/hole.js";
import { findCounterbores, stripArea, bridgeVolume } from "../../src/core/counterbore.js";

const UP = [0, 0, 1];
const AX = { origin: [15, 15, -1], dir: [0, 0, 1] };
const circle = (key, z, r, a, b) => ({ key, curve: "circle", length: 2 * Math.PI * r, midpoint: [15 - r, 15, z], faces: [a, b] });
const plane = (name, nz) => ({ name, surface: "plane", normal: [0, 0, nz] });

// Shapes follow a live inspect.body of a 30x30x20 box with a D4 through hole along Z and a D8 x 4 counterbore.
function build({ counterboreAtTop }) {
  const s = { surface: "cylinder", internal: true, radius: 2, name: "f2:cylinder", axis: AX };
  const c = { surface: "cylinder", internal: true, radius: 4, name: "f3:cylinder", axis: AX };
  if (!counterboreAtTop) {
    const edges = [
      circle("f1:+z|f2:cylinder", 20, 2, "f1:+z", "f2:cylinder"),
      circle("f2:cylinder|f3:+z", 4, 2, "f2:cylinder", "f3:+z"),
      circle("f1:-z|f3:cylinder", 0, 4, "f1:-z", "f3:cylinder"),
      circle("f3:+z|f3:cylinder", 4, 4, "f3:+z", "f3:cylinder"),
    ];
    const planes = { "f1:+z": plane("f1:+z", 1), "f1:-z": plane("f1:-z", -1), "f3:+z": plane("f3:+z", -1) };
    return [analyzeHole(s, edges, planes, UP), analyzeHole(c, edges, planes, UP)];
  }
  const edges = [
    circle("f1:-z|f2:cylinder", 0, 2, "f1:-z", "f2:cylinder"),
    circle("f2:cylinder|f3:-z", 16, 2, "f2:cylinder", "f3:-z"),
    circle("f1:+z|f3:cylinder", 20, 4, "f1:+z", "f3:cylinder"),
    circle("f3:-z|f3:cylinder", 16, 4, "f3:-z", "f3:cylinder"),
  ];
  const planes = { "f1:+z": plane("f1:+z", 1), "f1:-z": plane("f1:-z", -1), "f3:-z": plane("f3:-z", 1) };
  return [analyzeHole(s, edges, planes, UP), analyzeHole(c, edges, planes, UP)];
}

test("a counterbore opening toward the bed with a coaxial small hole above it is found", () => {
  const found = findCounterbores(build({ counterboreAtTop: false }), UP);
  assert.equal(found.length, 1);
  assert.equal(found[0].counterbore.name, "f3:cylinder");
  assert.equal(found[0].small.name, "f2:cylinder");
  assert.equal(found[0].ceiling, "f3:+z");
  assert.equal(found[0].smallEnd.edge, "f2:cylinder|f3:+z");
  assert.equal(found[0].ceilingEnd.edge, "f3:+z|f3:cylinder");
});

test("the same counterbore opening toward +up is not flagged; neither is one printed with -Z up flipped", () => {
  assert.equal(findCounterbores(build({ counterboreAtTop: true }), UP).length, 0);
  // printing the other way up turns the top counterbore into the flagged one and the bottom one into the fine one
  assert.equal(findCounterbores(build({ counterboreAtTop: true }), [0, 0, -1]).length, 1);
  assert.equal(findCounterbores(build({ counterboreAtTop: false }), [0, 0, -1]).length, 0);
});

test("a horizontal counterbore, a lone hole and an offset small hole are not flagged", () => {
  const holes = build({ counterboreAtTop: false });
  assert.equal(findCounterbores(holes, [1, 0, 0]).length, 0);
  assert.equal(findCounterbores([holes[0]], UP).length, 0);
  const shifted = { ...holes[0], centerLo: [15.5, 15, 4] };
  assert.equal(findCounterbores([shifted, holes[1]], UP).length, 0);
});

test("a counterbore already bridged (partial circle) is clean", () => {
  const [s, c] = build({ counterboreAtTop: false });
  assert.equal(findCounterbores([s, { ...c, complete: false }], UP).length, 0);
});

test("strip area and bridge volume (D4 hole in a D8 counterbore)", () => {
  const A = stripArea(4, 2);
  assert.ok(Math.abs(A - 30.6115672797) < 1e-9);
  // live-app value for layer 0.2: strip alone removed 3.6090393 mm3
  assert.ok(Math.abs(0.2 * (A - Math.PI * 4) - 3.6090393342) < 1e-8);
  const total = bridgeVolume(4, 8, 0.2);
  assert.ok(Math.abs(total - (0.2 * (A - 4 * Math.PI) + 0.2 * (16 - 4 * Math.PI))) < 1e-12);
  assert.ok(Math.abs(bridgeVolume(4, 8, 0.3) / total - 1.5) < 1e-12);
  assert.throws(() => stripArea(2, 3));
});
