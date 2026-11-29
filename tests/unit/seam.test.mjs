import { test } from "node:test";
import assert from "node:assert/strict";
import { apexDistance, teardropPoints, tipArea } from "../../src/core/teardrop.js";
import { SEAM_ANGLE, checkSeamAngle, rotationUp, cornerPin, seamVolume, seamRefusal } from "../../src/core/seam.js";
import { tipRegions } from "../../src/recipes/seam-teardrop.js";
import { ruleInfo } from "../../src/core/rules.js";

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test("the article's corner is 120 degrees", () => {
  assert.equal(SEAM_ANGLE, 120);
});

test("120 degree profile: apex 2r/sqrt(3) from the centre, tangent points 30 degrees off the apex axis, flanks 120 apart", () => {
  const r = 2.5;
  near(apexDistance(r, SEAM_ANGLE), (2 * r) / Math.sqrt(3));
  const { apex, t1, t2 } = teardropPoints([10, 20], r, SEAM_ANGLE, [1, 0]);
  near(apex[0], 10 + (2 * r) / Math.sqrt(3));
  near(apex[1], 20);
  near(t1[0], 10 + r * Math.cos(Math.PI / 6));
  near(t1[1], 20 + r * Math.sin(Math.PI / 6));
  near(t2[1], 20 - r * Math.sin(Math.PI / 6));
  const a = [t1[0] - apex[0], t1[1] - apex[1]];
  const b = [t2[0] - apex[0], t2[1] - apex[1]];
  near((Math.acos((a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b))) * 180) / Math.PI, 120, 1e-7);
});

test("tip area of the 120 degree corner is r^2 (1/sqrt(3) - pi/6); volume scales with length and with a second corner", () => {
  const r = 2.5;
  near(tipArea(r, 120), r * r * (1 / Math.sqrt(3) - Math.PI / 6));
  near(seamVolume(r, 10, 120), tipArea(r, 120) * 10);
  near(seamVolume(r, 10, 120, true), 2 * tipArea(r, 120) * 10);
});

test("rotation: exact directions on the axes, folded angles elsewhere", () => {
  assert.deepEqual(rotationUp(0), [1, 0]);
  assert.deepEqual(rotationUp(90), [0, 1]);
  assert.deepEqual(rotationUp(-90), [0, -1]);
  assert.deepEqual(rotationUp(180), [-1, 0]);
  assert.deepEqual([0, 180, 360, -180].map((d) => cornerPin(d).kind), ["horizontal", "horizontal", "horizontal", "horizontal"]);
  assert.deepEqual([90, 270, -90].map((d) => cornerPin(d).kind), ["vertical", "vertical", "vertical"]);
  assert.deepEqual(cornerPin(45), { kind: "angle", value: 45 });
  assert.deepEqual(cornerPin(250), { kind: "angle", value: 110 });
  assert.deepEqual(cornerPin(-30), { kind: "angle", value: 30 });
});

test("angle must be 20..160 degrees", () => {
  for (const ok of [20, 90, 120, 160]) checkSeamAngle(ok);
  for (const bad of [19.9, 161, NaN, undefined, "120"]) assert.throws(() => checkSeamAngle(bad), /between 20 and 160/);
});

const hole = (over = {}) => ({ name: "f2:cylinder", complete: true, axis: [0, 0, 1], openings: [{ plane: "f1:+z" }], ...over });
const UP = [0, 0, 1];

test("eligibility: a plain vertical hole passes; horizontal, angled, partial, owned and floor-ended holes are refused", () => {
  assert.equal(seamRefusal(hole(), UP), null);
  assert.equal(seamRefusal(hole({ axis: [0, 0, -1] }), UP), null);
  assert.equal(seamRefusal(hole({ axis: [0.2, 0, 0.98] }), UP), null, "within 15 degrees");
  assert.match(seamRefusal(hole({ axis: [1, 0, 0] }), UP), /horizontal.*R2\.2/);
  assert.match(seamRefusal(hole({ axis: [1, 0, 1] }), UP), /angled/);
  assert.match(seamRefusal(hole({ complete: false }), UP), /not a full round hole/);
  assert.match(seamRefusal(hole({ openings: [{ plane: null }] }), UP), /does not open onto a plane/);
  assert.match(seamRefusal(hole(), UP, { owner: "R5.4" }), /R5\.4 fix/);
  assert.match(seamRefusal(hole(), UP, { floor: true }), /counterbore/);
  assert.match(seamRefusal(hole(), UP, { counterbore: true }), /R3\.5 comes first/);
});

test("tip regions: the tip-sized profiles without holes, one per centroid", () => {
  const want = tipArea(2.5, 120);
  const profiles = [
    { region: "e1", area: Math.PI * 6.25, holes: 0, centroid: [0, 0] },
    { region: "e2+e3", area: want, holes: 0, centroid: [2, 0] },
    { region: "face+e2+e3#1", area: want, holes: 0, centroid: [2, 0] },
    { region: "e4", area: want, holes: 1, centroid: [5, 5] },
    { region: "e5+e6", area: want * 1.03, holes: 0, centroid: [-2, 0] },
  ];
  assert.deepEqual(tipRegions(profiles, want).map((p) => p.region).sort(), ["e2+e3", "e5+e6"]);
});

test("R2.3 is a tool rule with the article's wording", () => {
  const info = ruleInfo("R2.3");
  assert.equal(info.severity, "tool");
  assert.equal(info.advice, "Use a teardrop shape for vertical holes to avoid inaccuracy due to perimeter seams.");
  assert.match(info.url, /#rule-R2\.3$/);
});
