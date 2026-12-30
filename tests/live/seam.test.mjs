// Seam teardrop (R2.3) against the real PhysCAD over MCP (scratch tab only), through the same action code the plugin runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import { setup, scan, suggest, fixSeamTeardrop, fixRibThreads, fixChamferBottom } from "../../src/app/actions.js";
import { tipVolume } from "../../src/core/teardrop.js";
import { seamVolume, SEAM_ANGLE } from "../../src/core/seam.js";
import { apexDistance } from "../../src/core/teardrop.js";

const URL = process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp";

const closeTo = (actual, expected, relTol, what) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${what}: ${actual} vs ${expected} (tol ${relTol})`);
const volume = async (host, body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
const pick = (host, body, face) => host.run("selection.set", { items: [{ type: "face", body, face }] });
const timeline = async (host) => (await host.run("document.get", {})).timeline.map((t) => t.id);
const box = async (host, size) => (await host.run("model.box", { origin: [0, 0, 0], size })).createdBodies[0];
const hole = (host, origin, axis, radius, height) => host.run("model.cylinder", { origin, axis, radius, height, operation: "cut" });
const sorted = (list) => list.map((f) => ({ ...f, edges: [...(f.edges || [])].sort() }));
const seamItems = (items) => items.filter((i) => i.rule === "R2.3");

async function inScratch(name, fn) {
  const host = createMcpHost({ url: URL });
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch(name);
    await fn(host);
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((t) => !t.scratch), "no scratch tab left");
  }
}

async function assertSound(host, body, groupName) {
  assert.equal((await host.run("inspect.body", { body, summary: true })).valid, true);
  const doc = await host.run("document.get", {});
  assert.ok(doc.timeline.every((t) => t.state === "ok"), JSON.stringify(doc.timeline.map((t) => [t.id, t.state])));
  assert.ok((doc.featureGroups || []).some((g) => g.name === groupName), JSON.stringify(doc.featureGroups));
}

/** The apex edge of a seam cut: the one straight edge both of whose faces the cut made. Returns its midpoint. */
async function apexOf(host, body, extrude) {
  const res = await host.run("inspect.body", { body });
  const own = (n) => n.startsWith(`${extrude}:side`);
  const edges = res.edges.filter((e) => e.curve === "line" && e.faces.length === 2 && e.faces.every(own));
  return edges.map((e) => e.midpoint);
}

/** No face of the body (apart from those of the features `except`) is offered the seam teardrop. */
async function assertNeverOffered(host, body, except = []) {
  const faces = (await host.run("inspect.body", { body })).faces
    .filter((f) => f.surface !== "plane" || f.name.includes(":side:"))
    .filter((f) => !except.some((id) => f.name.startsWith(`${id}:`)));
  for (const f of faces) {
    await pick(host, body, f.name);
    assert.deepEqual(seamItems((await suggest(host)).items), [], `${f.name} offers the seam teardrop`);
  }
}

test("vertical Ø5 through hole: offered as a tool, cut to the analytic volume, edits rebuild it, rescan unchanged, never offered again", async () => {
  await inScratch("ffd-seam-through", async (host) => {
    const body = await box(host, [30, 30, 10]);
    const h = await hole(host, [15, 15, -1], [0, 0, 1], 2.5, 12);
    const face = `${h.id}:cylinder`;
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const before = (await scan(host, { body })).findings;
    assert.ok(before.length > 0 && before.every((f) => f.rule !== "R2.3"), "a tool is never a finding");

    await pick(host, body, face);
    const offered = (await suggest(host)).items;
    assert.deepEqual(offered.map((i) => [i.kind, i.rule, i.title]), [["tool", "R5.4", "Rib threads M6"], ["tool", "R2.3", "Seam teardrop"]]);
    assert.deepEqual(offered[1].fixes[0].args, { body, face });
    assert.equal(offered[1].fixes[0].command, "fixSeamTeardrop");

    const v0 = await volume(host, body);
    const fix = await fixSeamTeardrop(host, offered[1].fixes[0].args);
    assert.equal(fix.name, "Seam teardrop Ø5 (R2.3)");
    assert.equal(fix.angle, 120);
    closeTo(v0 - (await volume(host, body)), seamVolume(2.5, 10, SEAM_ANGLE), 1e-6, "removed volume");
    await assertSound(host, body, "Seam teardrop Ø5 (R2.3)");
    const group = (await host.run("document.get", {})).featureGroups.find((g) => g.id === fix.group);
    assert.deepEqual(group.features, [fix.sketch, fix.extrude]);
    const sk = await host.run("sketch.get", { sketch: fix.sketch });
    assert.equal(sk.status.dof, 0, "fully constrained");

    // the corner points along the sketch x axis, which is +X on a top face, at 2r/sqrt(3) from the axis
    const [apex] = await apexOf(host, body, fix.extrude);
    closeTo(apex[0], 15 + apexDistance(2.5, 120), 1e-6, "apex x");
    closeTo(apex[1], 15, 1e-6, "apex y");

    // the angle dimension is editable and rebuilds the cut
    await host.run("sketch.setDimension", { sketch: fix.sketch, id: fix.dimensions.angle, value: 90 });
    closeTo(v0 - (await volume(host, body)), tipVolume(2.5, 10, 90), 1e-6, "volume at 90 degrees");
    await host.run("sketch.setDimension", { sketch: fix.sketch, id: fix.dimensions.angle, value: 120 });
    // the hole is the projected circle: widening it upstream carries the corner along
    await host.run("timeline.edit", { id: h.id, patch: { radius: 3 } });
    closeTo(30 * 30 * 10 - (await volume(host, body)), Math.PI * 9 * 10 + tipVolume(3, 10, 120), 1e-5, "volume after widening the hole");
    await assertSound(host, body, "Seam teardrop Ø5 (R2.3)");
    await host.run("timeline.edit", { id: h.id, patch: { radius: 2.5 } });

    assert.deepEqual(sorted((await scan(host, { body })).findings), sorted(before), "a full rescan is unchanged");

    // not offered again, refused cleanly
    await assertNeverOffered(host, body);
    const ids = await timeline(host);
    await assert.rejects(fixSeamTeardrop(host, { body, face }), /not a full round hole/);
    await assert.rejects(fixRibThreads(host, { body, face }), /not a full round hole/);
    assert.deepEqual(await timeline(host), ids, "refusals left nothing");
  });
});

test("blind hole opening at the bed: cut to its bottom, the bed and ceiling findings do not change", async () => {
  await inScratch("ffd-seam-blind", async (host) => {
    const body = await box(host, [30, 30, 10]);
    const h = await hole(host, [15, 15, 0], [0, 0, 1], 2, 6);
    const other = await hole(host, [5, 5, 4], [0, 0, 1], 1.5, 7);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const before = (await scan(host, { body })).findings;
    await pick(host, body, `${h.id}:cylinder`);
    const offered = seamItems((await suggest(host)).items);
    assert.equal(offered.length, 1);
    const v0 = await volume(host, body);
    const fix = await fixSeamTeardrop(host, offered[0].fixes[0].args);
    closeTo(v0 - (await volume(host, body)), tipVolume(2, 6, 120), 1e-6, "blind removed volume");
    assert.equal(fix.name, "Seam teardrop Ø4 (R2.3)");
    await assertSound(host, body, "Seam teardrop Ø4 (R2.3)");
    assert.deepEqual(sorted((await scan(host, { body })).findings), sorted(before), "a full rescan is unchanged");
    await assertNeverOffered(host, body, [other.id]);
    // a hole that is blind from the top is offered too, and cuts down to its floor
    await pick(host, body, `${other.id}:cylinder`);
    const second = seamItems((await suggest(host)).items);
    assert.equal(second.length, 1, "the other hole is still offered");
  });
});

test("print direction -Z and +X: the hole parallel to it is offered and cut, the others are not", async () => {
  await inScratch("ffd-seam-directions", async (host) => {
    // up -Z: the box's bottom face (z = 0) is the top of the print, the hole along Z is vertical
    const body = await box(host, [30, 30, 10]);
    const h = await hole(host, [15, 15, -1], [0, 0, 1], 2, 12);
    const side = await hole(host, [5, -1, 5], [0, 1, 0], 2, 32);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "-Z" });
    const before = (await scan(host, { body })).findings;
    await pick(host, body, `${h.id}:cylinder`);
    const offered = seamItems((await suggest(host)).items);
    assert.equal(offered.length, 1);
    await pick(host, body, `${side.id}:cylinder`);
    assert.deepEqual(seamItems((await suggest(host)).items), [], "a horizontal hole is R2.2's");
    const v0 = await volume(host, body);
    await fixSeamTeardrop(host, offered[0].fixes[0].args);
    closeTo(v0 - (await volume(host, body)), tipVolume(2, 10, 120), 1e-6, "removed volume, up -Z");
    await assertSound(host, body, "Seam teardrop Ø4 (R2.3)");
    assert.deepEqual(sorted((await scan(host, { body })).findings), sorted(before), "rescan unchanged, up -Z");
  });
  await inScratch("ffd-seam-plusx", async (host) => {
    const body = await box(host, [10, 30, 30]);
    const h = await hole(host, [-1, 15, 15], [1, 0, 0], 2.5, 12);
    const side = await hole(host, [5, 5, -1], [0, 0, 1], 2, 32);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+X" });
    const before = (await scan(host, { body })).findings;
    await pick(host, body, `${h.id}:cylinder`);
    const offered = seamItems((await suggest(host)).items);
    assert.equal(offered.length, 1);
    await pick(host, body, `${side.id}:cylinder`);
    assert.deepEqual(seamItems((await suggest(host)).items), []);
    const ids = await timeline(host);
    await assert.rejects(fixSeamTeardrop(host, { body, face: `${side.id}:cylinder` }), /horizontal.*R2\.2/);
    assert.deepEqual(await timeline(host), ids, "the refusal left nothing");
    const v0 = await volume(host, body);
    await fixSeamTeardrop(host, offered[0].fixes[0].args);
    closeTo(v0 - (await volume(host, body)), tipVolume(2.5, 10, 120), 1e-6, "removed volume, up +X");
    await assertSound(host, body, "Seam teardrop Ø5 (R2.3)");
    assert.deepEqual(sorted((await scan(host, { body })).findings), sorted(before), "rescan unchanged, up +X");
  });
});

test("explicit angle, rotation and doubleSided; one dimension drives both corners", async () => {
  await inScratch("ffd-seam-options", async (host) => {
    const body = await box(host, [30, 30, 10]);
    const a = await hole(host, [7, 7, -1], [0, 0, 1], 2.5, 12);
    const b = await hole(host, [23, 7, -1], [0, 0, 1], 2.5, 12);
    const c = await hole(host, [7, 23, -1], [0, 0, 1], 2.5, 12);
    const d = await hole(host, [23, 23, -1], [0, 0, 1], 2.5, 12);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const step = async (id, args, expected, what) => {
      const v0 = await volume(host, body);
      const fix = await fixSeamTeardrop(host, { body, face: `${id}:cylinder`, ...args });
      closeTo(v0 - (await volume(host, body)), expected, 1e-6, what);
      assert.equal((await host.run("sketch.get", { sketch: fix.sketch })).status.dof, 0, `${what}: fully constrained`);
      return fix;
    };

    const rot = await step(a.id, { rotation: 90, angle: 100 }, tipVolume(2.5, 10, 100), "rotation 90, angle 100");
    const [apexA] = await apexOf(host, body, rot.extrude);
    closeTo(apexA[0], 7, 1e-6, "rotation 90: apex x");
    closeTo(apexA[1], 7 + apexDistance(2.5, 100), 1e-6, "rotation 90: apex y");
    assert.deepEqual(rot.dimensions.rotation, [null], "axis-aligned directions need no angle dimension");

    const free = await step(b.id, { rotation: 250 }, tipVolume(2.5, 10, 120), "rotation 250");
    const [apexB] = await apexOf(host, body, free.extrude);
    const dist = apexDistance(2.5, 120);
    closeTo(apexB[0], 23 + dist * Math.cos((250 * Math.PI) / 180), 1e-6, "rotation 250: apex x");
    closeTo(apexB[1], 7 + dist * Math.sin((250 * Math.PI) / 180), 1e-6, "rotation 250: apex y");
    assert.ok(free.dimensions.rotation[0], "a free direction has a rotation dimension");

    const both = await step(c.id, { doubleSided: true, rotation: 30 }, seamVolume(2.5, 10, 120, true), "double sided");
    assert.equal((await apexOf(host, body, both.extrude)).length, 2);
    const v1 = await volume(host, body);
    await host.run("sketch.setDimension", { sketch: both.sketch, id: both.dimensions.angle, value: 90 });
    closeTo(v1 - (await volume(host, body)), -(seamVolume(2.5, 10, 120, true) - seamVolume(2.5, 10, 90, true)), 1e-6, "both corners followed the angle dimension");
    await assertSound(host, body, "Seam teardrop Ø5 (R2.3)");

    // the rotation dimension turns the corner
    await host.run("sketch.setDimension", { sketch: free.sketch, id: free.dimensions.rotation[0], value: 60 });
    const [turned] = await apexOf(host, body, free.extrude);
    closeTo(turned[0], 23 + dist * Math.cos((300 * Math.PI) / 180), 1e-6, "rotation dimension: apex x");
    closeTo(turned[1], 7 + dist * Math.sin((300 * Math.PI) / 180), 1e-6, "rotation dimension: apex y");
    await step(d.id, { angle: 160, rotation: -45 }, tipVolume(2.5, 10, 160), "angle 160, negative rotation");
  });
});

test("refusals leave the timeline and the volume unchanged", async () => {
  await inScratch("ffd-seam-refusals", async (host) => {
    const body = await box(host, [30, 30, 10]);
    const plain = await hole(host, [15, 15, -1], [0, 0, 1], 2.5, 12);
    const thin = await hole(host, [2.7, 15, -1], [0, 0, 1], 2.5, 12);
    const flat = await hole(host, [25, -1, 5], [0, 1, 0], 2, 32);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const face = (h) => `${h.id}:cylinder`;
    const state = async () => [await timeline(host), await volume(host, body)];
    const before = await state();
    await assert.rejects(fixSeamTeardrop(host, { body, face: face(plain), angle: 10 }), /between 20 and 160/);
    await assert.rejects(fixSeamTeardrop(host, { body, face: face(plain), angle: 170 }), /between 20 and 160/);
    await assert.rejects(fixSeamTeardrop(host, { body, face: face(plain), rotation: "left" }), /rotation must be a number/);
    await assert.rejects(fixSeamTeardrop(host, { body, face: face(flat) }), /horizontal.*R2\.2/);
    await assert.rejects(fixSeamTeardrop(host, { body, face: "f99:cylinder" }), /not found/);
    await assert.rejects(fixSeamTeardrop(host, { body }), /needs `body` and `face`/);
    // the corner pointing -x leaves the 0.2 mm wall: the cut removes less than designed and is undone
    await assert.rejects(fixSeamTeardrop(host, { body, face: face(thin), rotation: 180 }), /did not cut as designed/);
    assert.deepEqual(await state(), before, "nothing was written");
    // the same hole is fine with the corner pointing into the material
    const ok = await fixSeamTeardrop(host, { body, face: face(thin), rotation: 0 });
    assert.equal(ok.name, "Seam teardrop Ø5 (R2.3)");
    await assertSound(host, body, "Seam teardrop Ø5 (R2.3)");
  });
});

test("with rib threads: both are offered on a plain vertical hole; each refuses the other's hole", async () => {
  await inScratch("ffd-seam-ribs", async (host) => {
    const body = await box(host, [30, 30, 10]);
    const a = await hole(host, [8, 15, -1], [0, 0, 1], 2.5, 12);
    const b = await hole(host, [22, 15, -1], [0, 0, 1], 2.5, 12);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const face = (h) => `${h.id}:cylinder`;

    // ribs first: the ribbed hole is no longer a full circle
    await pick(host, body, face(a));
    const both = (await suggest(host)).items;
    assert.deepEqual(both.map((i) => i.rule), ["R5.4", "R2.3"]);
    await fixRibThreads(host, both[0].fixes[0].args);
    const ids = await timeline(host);
    await assert.rejects(fixSeamTeardrop(host, { body, face: face(a) }), /not found/, "the ring cut removed the hole's own wall");
    const faces = (await host.run("inspect.body", { body })).faces.filter((f) => f.surface === "cylinder" && f.internal && !f.name.startsWith(`${b.id}:`));
    assert.ok(faces.length > 0, "the ribbed hole's wall is still there");
    for (const f of faces) {
      await assert.rejects(fixSeamTeardrop(host, { body, face: f.name }), /R5\.4 fix|not a full round hole/);
      await pick(host, body, f.name);
      assert.deepEqual(seamItems((await suggest(host)).items), [], `${f.name} is ribbed: no seam teardrop`);
    }
    assert.deepEqual(await timeline(host), ids, "the refusals left nothing");

    // seam teardrop first: rib threads are refused and not offered
    await pick(host, body, face(b));
    assert.deepEqual((await suggest(host)).items.map((i) => i.rule), ["R5.4", "R2.3"], "the other hole is untouched");
    await fixSeamTeardrop(host, { body, face: face(b) });
    await pick(host, body, face(b));
    assert.deepEqual((await suggest(host)).items, []);
    await assert.rejects(fixRibThreads(host, { body, face: face(b) }), /not a full round hole/);
    await assertSound(host, body, "Rib threads M6 (R5.4)");
    assert.equal((await host.run("document.get", {})).featureGroups.length, 2);
  });
});

test("counterbores: one opening toward the bed belongs to R3.5, one opening upward takes the corner; the hole under a ceiling does not", async () => {
  await inScratch("ffd-seam-counterbore", async (host) => {
    const body = await box(host, [40, 30, 10]);
    const small = await hole(host, [10, 15, -1], [0, 0, 1], 2, 12);
    const bed = await hole(host, [10, 15, 0], [0, 0, 1], 4, 4); // opens at the bed over the small hole
    const small2 = await hole(host, [30, 15, -1], [0, 0, 1], 2, 12);
    const top = await hole(host, [30, 15, 6], [0, 0, 1], 4, 5); // opens at the top over the small hole
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const face = (h) => `${h.id}:cylinder`;
    const before = (await scan(host, { body })).findings;
    assert.ok(before.some((f) => f.rule === "R3.5"), "the bed counterbore is a finding");
    const ids = await timeline(host);
    for (const h of [bed, small, small2]) {
      await pick(host, body, face(h));
      assert.deepEqual(seamItems((await suggest(host)).items), [], `${face(h)} is not offered`);
      await assert.rejects(fixSeamTeardrop(host, { body, face: face(h) }), /R3\.5 comes first|counterbore/);
    }
    assert.deepEqual(await timeline(host), ids, "the refusals left nothing");

    await pick(host, body, face(top));
    const offered = seamItems((await suggest(host)).items);
    assert.equal(offered.length, 1, "a counterbore opening upward takes the corner");
    const v0 = await volume(host, body);
    await fixSeamTeardrop(host, offered[0].fixes[0].args);
    closeTo(v0 - (await volume(host, body)), tipVolume(4, 4, 120), 1e-6, "removed volume down to the counterbore's ceiling");
    await assertSound(host, body, "Seam teardrop Ø8 (R2.3)");
    assert.deepEqual(sorted((await scan(host, { body })).findings), sorted(before), "the bed counterbore is still reported, nothing else changed");
  });
});

test("tool items carry options: seam angle/rotation/double-sided, rib size picker with the fitting sizes only; edited values reach the commands", async () => {
  await inScratch("ffd-opt-holes", async (host) => {
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const body = await box(host, [40, 30, 12]);
    const wide = await hole(host, [10, 15, -1], [0, 0, 1], 4, 14);
    const thread = await hole(host, [30, 15, -1], [0, 0, 1], 2.495, 14);

    await pick(host, body, `${wide.id}:cylinder`);
    const seam = seamItems((await suggest(host)).items)[0];
    assert.deepEqual(seam.options.map((o) => [o.name, o.kind, o.default]), [["angle", "angle", 120], ["rotation", "angle", 0], ["doubleSided", "toggle", false]]);
    const v0 = await volume(host, body);
    const made = await fixSeamTeardrop(host, { ...seam.fixes[0].args, angle: 90, rotation: 90, doubleSided: true });
    assert.ok((await volume(host, body)) < v0);
    assert.equal(made.doubleSided, true);
    await assertSound(host, body, made.name);
    await assert.rejects(fixSeamTeardrop(host, { body, face: `${thread.id}:cylinder`, angle: 10 }), /between 20 and 160/);

    await pick(host, body, `${thread.id}:cylinder`);
    const rib = (await suggest(host)).items.find((i) => i.rule === "R5.4");
    assert.deepEqual(rib.options.map((o) => o.name), ["size", "rotation"]);
    assert.deepEqual([rib.options[0].default, rib.options[0].choices.map((c) => c.value)], ["M6", ["M6", "1/4-20"]]);
    const before = await volume(host, body);
    await fixRibThreads(host, { ...rib.fixes[0].args, size: "1/4-20", rotation: 30 });
    assert.ok((await volume(host, body)) < before);
  });
});

test("whichever way the corner points, its edges on the bed are not bottom edges: findings stay, the bottom chamfer leaves it alone", async () => {
  await inScratch("ffd-seam-bed-edges", async (host) => {
    const body = await box(host, [100, 60, 12]);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const spots = [[20, 16, 90], [80, 16, 180], [20, 44, 0], [80, 44, 45], [50, 16, 90], [50, 44, 270]];
    const holes = [];
    for (const [x, y] of spots) holes.push(await hole(host, [x, y, -1], [0, 0, 1], 3, 14));
    const before = sorted((await scan(host, { body, rules: ["R2.1"] })).findings);
    const cuts = [];
    for (const [i, h] of holes.entries()) cuts.push(await fixSeamTeardrop(host, { body, face: `${h.id}:cylinder`, rotation: spots[i][2] }));
    assert.deepEqual(sorted((await scan(host, { body, rules: ["R2.1"] })).findings), before);
    const made = await fixChamferBottom(host, { body });
    assert.equal(made.edges.length, 4, JSON.stringify(made.edges));
    assert.equal(cuts.length, spots.length);
  });
});
