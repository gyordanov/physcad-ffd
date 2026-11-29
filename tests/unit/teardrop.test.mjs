import { test } from "node:test";
import assert from "node:assert/strict";
import { apexDistance, tangentAngleDeg, teardropPoints, tipArea, tipVolume } from "../../src/core/teardrop.js";
const vsub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const vdot = (a, b) => a[0] * b[0] + a[1] * b[1];
const vlen = (a) => Math.hypot(a[0], a[1]);

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("apex distance is r / sin(theta/2); 90 deg gives r / sin(45)", () => {
  near(apexDistance(3, 90), 3 / Math.sin(Math.PI / 4));
  near(apexDistance(3, 90), 3 * Math.SQRT2);
  near(apexDistance(2, 120), 2 / Math.sin(Math.PI / 3));
});

test("tangent points sit 90 - theta/2 either side of up", () => {
  near(tangentAngleDeg(90), 45);
  near(tangentAngleDeg(120), 30);
});

test("points: apex on up axis, flanks tangent to the circle, angle at apex is theta", () => {
  const c = [20, 10];
  const r = 3;
  const { apex, t1, t2 } = teardropPoints(c, r, 90, [0, 1]);
  near(apex[0], 20);
  near(apex[1], 10 + r * Math.SQRT2);
  for (const t of [t1, t2]) {
    near(vlen(vsub(t, c)), r);
    // tangent: radius is perpendicular to the flank direction
    near(vdot(vsub(t, c), vsub(apex, t)), 0, 1e-9);
  }
  const a = vsub(t1, apex);
  const b = vsub(t2, apex);
  const ang = (Math.acos(vdot(a, b) / (vlen(a) * vlen(b))) * 180) / Math.PI;
  near(ang, 90, 1e-9);
});

test("points follow a rotated up direction", () => {
  const { apex } = teardropPoints([0, 0], 1, 90, [1, 0]);
  near(apex[0], Math.SQRT2);
  near(apex[1], 0);
});

test("tip area for 90 deg is r^2 (1 - pi/4); volume scales with length", () => {
  near(tipArea(3, 90), 9 * (1 - Math.PI / 4));
  near(tipVolume(3, 20, 90), 9 * (1 - Math.PI / 4) * 20);
  near(tipArea(1, 120), 1 / Math.tan(Math.PI / 3) - (Math.PI / 3) / 2);
});
