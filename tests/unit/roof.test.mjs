import { test } from "node:test";
import assert from "node:assert/strict";
import { roofGeometry, roofArea, roofPoints, roofVolume } from "../../src/core/roof.js";
import { tipArea } from "../../src/core/teardrop.js";
import { recommendedHoleFix, horizontalHoleFixes } from "../../src/core/fixes.js";

const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

// numeric area between the flanks, the roof and the circle's top arc (midpoint rule in the side coordinate)
function numericArea(r, overhang, clearance, n = 200000) {
  const g = roofGeometry(r, overhang, clearance);
  const slope = (g.apex - g.tangentUp) / g.tangentSide; // flank rises this much per unit of side shrink
  let sum = 0;
  const w = g.tangentSide / n;
  for (let i = 0; i < n; i++) {
    const s = (i + 0.5) * w;
    const flank = g.apex - slope * s;
    const circle = Math.sqrt(r * r - s * s);
    const top = Math.min(flank, g.height);
    if (top > circle) sum += (top - circle) * w;
  }
  return 2 * sum;
}

test("roof geometry for a D10 hole at 45 deg overhang, 0.2 clearance", () => {
  const g = roofGeometry(5, 45, 0.2);
  close(g.height, 5.2);
  close(g.apex, 5 * Math.SQRT2);
  close(g.tangentUp, 5 / Math.SQRT2);
  close(g.halfWidth, g.apex - 5.2); // 45 deg flanks: width shrinks 1:1 toward the apex
  close(roofArea(5, 45, 0.2), 1.8642, 1e-4);
  close(roofArea(4, 45, 0.2), 1.3112, 1e-4);
});

test("roof area matches numeric integration and approaches the teardrop tip as the roof rises", () => {
  for (const [r, o, c] of [[5, 45, 0.2], [3.5, 50, 0.4], [8, 40, 0]]) close(roofArea(r, o, c), numericArea(r, o, c), 1e-6);
  const nearApex = 5 * Math.SQRT2 - 1e-6;
  close(roofArea(5, 45, nearApex - 5), tipArea(5, 90), 1e-6);
  close(roofVolume(5, 20, 45, 0.2), 20 * roofArea(5, 45, 0.2));
});

test("roof points are symmetric about the up direction and on the flank lines", () => {
  const p = roofPoints([20, 10], 5, 45, 0.2, [0, 1]);
  close(p.c1[1], 15.2);
  close(p.c2[1], 15.2);
  close(p.c1[0] - 20, 20 - p.c2[0]);
  // c1 lies on the line t1 -> apex (apex at 10 + 5*sqrt2, x = 20)
  const apexY = 10 + 5 * Math.SQRT2;
  const t = (p.c1[1] - p.t1[1]) / (apexY - p.t1[1]);
  close(p.c1[0], p.t1[0] + t * (20 - p.t1[0]));
  const q = roofPoints([0, 0], 5, 45, 0.2, [1, 0]);
  close(q.c1[0], 5.2);
});

test("a roof above the apex or an extreme angle is refused", () => {
  assert.throws(() => roofGeometry(5, 45, 3), /above the flank apex/);
  assert.throws(() => roofGeometry(5, 85, 0.2), /overhang/);
  assert.throws(() => roofGeometry(5, 45, -1), /clearance/);
});

test("fix recommendation: teardrop below 6 mm, flat roof from 6 mm", () => {
  assert.equal(recommendedHoleFix(4), "teardrop");
  assert.equal(recommendedHoleFix(5.99), "teardrop");
  assert.equal(recommendedHoleFix(6), "roof");
  assert.equal(recommendedHoleFix(10), "roof");
  const small = horizontalHoleFixes("f1", "f2:cylinder", 4);
  assert.deepEqual(small.map((f) => [f.id, f.command, f.recommended]), [["teardrop", "fixTeardrop", true], ["roof", "fixRoofBridge", false]]);
  assert.deepEqual(small[1].args, { body: "f1", face: "f2:cylinder" });
  const big = horizontalHoleFixes("f1", "f2:cylinder", 10);
  assert.equal(big.filter((f) => f.recommended).length, 1);
  assert.equal(big.find((f) => f.recommended).id, "roof");
});
