// Editing applied fixes against the real PhysCAD over MCP (scratch tab only), through the same action code the plugin runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import { setup, scan, suggest, editFix, addZipTieChannel, addZipTieChannelsAtPoints, fixRibThreads, fixSeamTeardrop } from "../../src/app/actions.js";
import { channelGeometry, channelVolume, DEFAULT_ZIPTIE } from "../../src/core/ziptie.js";
import { findRibSize, ribParams, ribVolume } from "../../src/core/ribthreads.js";
import { seamVolume } from "../../src/core/seam.js";

const URL = process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp";

const closeTo = (actual, expected, relTol, what) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${what}: ${actual} vs ${expected} (tol ${relTol})`);
const volume = async (host, body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
const doc = (host) => host.run("document.get", {});
const pickFeature = (host, id) => host.run("selection.set", { items: [{ type: "feature", id }] });
const optionDefaults = (item) => Object.fromEntries(item.options.map((o) => [o.name, o.default]));

async function inScratch(name, fn) {
  const host = createMcpHost({ url: URL });
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch(name);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    await fn(host);
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((t) => !t.scratch), "no scratch tab left");
  }
}

async function assertSound(host, body, groupName, groups = 1) {
  assert.equal((await host.run("inspect.body", { body, summary: true })).valid, true);
  const d = await doc(host);
  assert.ok(d.timeline.every((t) => t.state === "ok"), JSON.stringify(d.timeline.map((t) => [t.id, t.state])));
  assert.equal((d.featureGroups || []).length, groups, JSON.stringify(d.featureGroups));
  if (groupName) assert.ok(d.featureGroups.some((g) => g.name === groupName), JSON.stringify(d.featureGroups));
  return d;
}

const sorted = (fs) => fs.map((f) => f.id).sort();
const editItem = async (host) => (await suggest(host)).items.find((i) => i.kind === "edit");

test("zip-tie channel: picking its sketch, cut or group offers the edit with current values; applying rebuilds the same group", async () => {
  await inScratch("ffd-edit-ziptie", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [40, 30, 15] })).createdBodies[0];
    const v0 = await volume(host, body);
    const baseline = sorted((await scan(host, { body })).findings);
    const made = await addZipTieChannel(host, { body, face: `${body}:+z`, bridge: 3, rotation: 30 });
    const v1 = await volume(host, body);
    for (const id of [made.sketch, made.cut, made.group]) {
      await pickFeature(host, id);
      const item = await editItem(host);
      assert.ok(item, `edit offered for ${id}`);
      assert.equal(item.title, `Edit: ${made.name}`);
      assert.deepEqual(optionDefaults(item), { width: 3.5, thickness: 1.5, bridge: 3, rotation: 30 });
      assert.equal(item.fixes[0].command, "editFix");
      assert.deepEqual(item.fixes[0].args, { group: made.group });
    }

    const edited = await editFix(host, { group: made.group, width: 4.5, thickness: 2, bridge: 4, rotation: 100 });
    assert.equal(edited.changed, true);
    assert.equal(edited.replaced, made.group);
    assert.equal(edited.name, "Zip-tie channel 4.5×2 (R4.1)");
    closeTo(v0 - (await volume(host, body)), channelVolume(channelGeometry({ width: 4.5, thickness: 2, bridge: 4 })), 1e-6, "removed volume");
    const d = await assertSound(host, body, edited.name);
    assert.deepEqual(d.timeline.map((t) => t.type), ["box", "sketch", "revolve"]);
    assert.deepEqual(edited.at.map((v) => Math.round(v * 1e6) / 1e6), made.at, "same centre");
    assert.equal((await host.run("sketch.get", { sketch: edited.sketch })).status.dof, 0);

    // the edit form of the result shows the new values, selection moved to the new group
    assert.deepEqual((await host.run("selection.get", {})).selection, [{ type: "feature", id: edited.group }]);
    assert.deepEqual(optionDefaults(await editItem(host)), { width: 4.5, thickness: 2, bridge: 4, rotation: 100 });
    assert.deepEqual(sorted((await scan(host, { body })).findings), baseline, "rescan unchanged");
    assert.ok(v1 > 0);
  });
});

test("zip-tie channel: sizes that follow the document parameters keep following them unless the edit sets them", async () => {
  await inScratch("ffd-edit-ziptie-bound", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [40, 30, 15] })).createdBodies[0];
    const made = await addZipTieChannel(host, { body, face: `${body}:+z` });
    const edited = await editFix(host, { group: made.group, rotation: 90 });
    assert.equal(edited.name, made.name);
    const sk = await host.run("sketch.get", { sketch: edited.sketch });
    assert.deepEqual(sk.constraints.filter((c) => c.expr).map((c) => c.expr).sort(), ["ffd_ziptie_thickness", "ffd_ziptie_width"]);
    const noop = await editFix(host, { feature: edited.cut, rotation: 90, width: 3.5 });
    assert.equal(noop.changed, false);
    assert.equal(noop.group, edited.group, "nothing to change: same group");
    const set = await editFix(host, { group: edited.group, width: 5 });
    assert.equal(set.name, "Zip-tie channel 5×1.5 (R4.1)");
    const sk2 = await host.run("sketch.get", { sketch: set.sketch });
    assert.deepEqual(sk2.constraints.filter((c) => c.expr).map((c) => c.expr), ["ffd_ziptie_thickness"]);
  });
});

test("zip-tie channel: a refused value changes nothing and says why", async () => {
  await inScratch("ffd-edit-ziptie-refuse", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [40, 30, 15] })).createdBodies[0];
    const made = await addZipTieChannel(host, { body, face: `${body}:+z` });
    const before = await doc(host);
    const v = await volume(host, body);
    await assert.rejects(editFix(host, { group: made.group, width: 100 }), /does not fit on the face/);
    await assert.rejects(editFix(host, { group: made.group, thickness: -1 }), /must be a number above 0/);
    await assert.rejects(editFix(host, { group: made.group, angle: 100 }), /has no option angle/);
    await assert.rejects(editFix(host, { group: "g9999", width: 4 }), /not one of Print Advisor/);
    assert.deepEqual(await doc(host), before, "document untouched");
    assert.equal(await volume(host, body), v);
  });
});

test("zip-tie channels at sketch points: every channel of the group is edited, in one group", async () => {
  await inScratch("ffd-edit-points", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [60, 30, 15] })).createdBodies[0];
    const sk = await host.run("sketch.create", { plane: { body, face: `${body}:+z` } });
    await host.run("sketch.addPoint", { sketch: sk.id, at: [15, 15] });
    await host.run("sketch.addPoint", { sketch: sk.id, at: [45, 15] });
    await host.run("sketch.finish", {});
    const v0 = await volume(host, body);
    const made = await addZipTieChannelsAtPoints(host, { sketch: sk.id, width: 3, rotation: 90 });
    assert.equal(made.name, "Zip-tie channels ×2 3×1.5 (R4.1)");
    await pickFeature(host, made.channels[1].sketch);
    const item = await editItem(host);
    assert.equal(item.title, `Edit: ${made.name}`);
    assert.deepEqual(optionDefaults(item), { width: 3, thickness: 1.5, bridge: 2.5, rotation: 90 });
    const edited = await editFix(host, { group: made.group, width: 4, bridge: 3.2 });
    assert.equal(edited.name, "Zip-tie channels ×2 4×1.5 (R4.1)");
    closeTo(v0 - (await volume(host, body)), 2 * channelVolume(channelGeometry({ width: 4, thickness: 1.5, bridge: 3.2 })), 1e-6, "removed volume");
    const d = await assertSound(host, body, edited.name, 1);
    assert.equal(d.timeline.filter((t) => t.type === "revolve").length, 2);
    assert.deepEqual(edited.channels.map((c) => c.at.map(Math.round)).sort(), [[15, 15, 15], [45, 15, 15]]);
    // refusal: the second channel would leave the face; nothing changes
    const before = await doc(host);
    await assert.rejects(editFix(host, { group: edited.group, width: 40 }), /does not fit/);
    assert.deepEqual(await doc(host), before);
  });
});

test("rib threads: size and rotation are edited, the name follows the size, the rest of the document stays", async () => {
  await inScratch("ffd-edit-ribs", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [30, 30, 10] })).createdBodies[0];
    const hole = await host.run("model.cylinder", { origin: [15, 15, -1], axis: [0, 0, 1], radius: 2.495, height: 12, operation: "cut" });
    const v0 = await volume(host, body);
    const baseline = sorted((await scan(host, { body })).findings);
    const made = await fixRibThreads(host, { body, face: `${hole.id}:cylinder`, size: "M6", rotation: 30 });
    assert.equal(made.name, "Rib threads M6 (R5.4)");
    await pickFeature(host, made.sketches[1]);
    const item = await editItem(host);
    assert.equal(item.title, "Edit: Rib threads M6 (R5.4)");
    assert.deepEqual(optionDefaults(item), { size: "M6", rotation: 30 });
    assert.deepEqual(item.options[0].choices.map((c) => c.value), ["M6", "1/4-20"]);

    const edited = await editFix(host, { group: made.group, size: "1/4-20", rotation: 70 });
    assert.equal(edited.name, "Rib threads 1/4-20 (R5.4)");
    const row = findRibSize("1/4-20");
    closeTo(v0 - (await volume(host, body)), ribVolume(ribParams(row), 2 * 2.495, 10), 5e-3, "removed volume");
    const d = await assertSound(host, body, edited.name);
    assert.ok(!d.featureGroups.some((g) => g.id === made.group));
    await pickFeature(host, edited.group);
    assert.deepEqual(optionDefaults(await editItem(host)), { size: "1/4-20", rotation: 70 });
    assert.deepEqual(sorted((await scan(host, { body })).findings), baseline, "rescan unchanged");

    const before = await doc(host);
    const v = await volume(host, body);
    await assert.rejects(editFix(host, { group: edited.group, size: "M3" }), /./);
    assert.deepEqual(await doc(host), before, "refused size: document untouched");
    assert.equal(await volume(host, body), v);

    // rotation only: same size, the rib dimensions that came from the table stay
    const turned = await editFix(host, { group: edited.group, rotation: 10 });
    assert.equal(turned.name, edited.name);
    closeTo(v0 - (await volume(host, body)), ribVolume(ribParams(row), 2 * 2.495, 10), 5e-3, "removed volume after turning");
  });
});

test("seam teardrop: angle, rotation and sides are edited from the sketch; a refused angle changes nothing", async () => {
  await inScratch("ffd-edit-seam", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [30, 30, 10] })).createdBodies[0];
    const hole = await host.run("model.cylinder", { origin: [15, 15, -1], axis: [0, 0, 1], radius: 2.5, height: 12, operation: "cut" });
    const v0 = await volume(host, body);
    const baseline = sorted((await scan(host, { body })).findings);
    const made = await fixSeamTeardrop(host, { body, face: `${hole.id}:cylinder`, angle: 100, rotation: 200, doubleSided: true });
    await pickFeature(host, made.extrude);
    const item = await editItem(host);
    assert.equal(item.title, "Edit: Seam teardrop Ø5 (R2.3)");
    assert.deepEqual(optionDefaults(item), { angle: 100, rotation: 200, doubleSided: true });

    const edited = await editFix(host, { group: made.group, angle: 130, rotation: 90, doubleSided: false });
    assert.equal(edited.name, made.name);
    closeTo(v0 - (await volume(host, body)), seamVolume(2.5, 10, 130, false), 1e-6, "removed volume");
    await assertSound(host, body, edited.name);
    await pickFeature(host, edited.group);
    assert.deepEqual(optionDefaults(await editItem(host)), { angle: 130, rotation: 90, doubleSided: false });
    assert.deepEqual(sorted((await scan(host, { body })).findings), baseline, "rescan unchanged");

    const before = await doc(host);
    await assert.rejects(editFix(host, { group: edited.group, angle: 170 }), /angle must be between/);
    assert.deepEqual(await doc(host), before);
    // a plain hole's face selection still gets no edit item
    await host.run("selection.set", { items: [{ type: "face", body, face: `${hole.id}:cylinder` }] });
    assert.equal((await suggest(host)).items.some((i) => i.kind === "edit"), false);
  });
});
