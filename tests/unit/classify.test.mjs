import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyHole, axisToUpDeg } from "../../src/core/classify.js";
import { DEG } from "../../src/core/vec.js";

const UP = [0, 0, 1];
// axis tilted `deg` away from the print direction (in the XZ plane)
const tilted = (deg) => [Math.sin(deg * DEG), 0, Math.cos(deg * DEG)];

test("0 deg to print direction is vertical", () => assert.equal(classifyHole(tilted(0), UP).kind, "vertical"));
test("14 deg is still vertical", () => assert.equal(classifyHole(tilted(14), UP).kind, "vertical"));
test("16 deg is angled", () => assert.equal(classifyHole(tilted(16), UP).kind, "angled"));
test("74 deg is angled, 76 deg horizontal", () => {
  assert.equal(classifyHole(tilted(74), UP).kind, "angled");
  assert.equal(classifyHole(tilted(76), UP).kind, "horizontal");
});
test("90 deg is horizontal", () => assert.equal(classifyHole(tilted(90), UP).kind, "horizontal"));
test("axis sign does not matter", () => {
  assert.equal(classifyHole([0, 0, -1], UP).kind, "vertical");
  near(axisToUpDeg([0, -1, 0], UP), 90);
});
test("other print directions", () => assert.equal(classifyHole([0, 1, 0], [0, 1, 0]).kind, "vertical"));

function near(a, b) {
  assert.ok(Math.abs(a - b) < 1e-9);
}
