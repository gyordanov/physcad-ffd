// Rib threads against the real PhysCAD over MCP (scratch tab only), through the same action code the plugin runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import { setup, suggest, fixRibThreads, fixTeardrop, fixRoofBridge, fixCounterboreBridges } from "../../src/app/actions.js";
import { scanHoles as scan } from "./holes-only.mjs";
import { RIB_TABLE, findRibSize, ribParams, ribVolume } from "../../src/core/ribthreads.js";

const URL = process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp";

const closeTo = (actual, expected, relTol, what) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${what}: ${actual} vs ${expected} (tol ${relTol})`);
const volume = async (host, body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
const pick = (host, body, face) => host.run("selection.set", { items: [{ type: "face", body, face }] });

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
  return doc;
}

/** No face left on the body is offered rib threads again, and a rescan reports nothing. */
async function assertNotReoffered(host, body) {
  const faces = (await host.run("inspect.body", { body })).faces.filter((f) => f.surface !== "plane" || f.name.includes(":side:"));
  for (const f of faces) {
    await pick(host, body, f.name);
    const items = (await suggest(host)).items;
    assert.ok(!items.some((i) => i.kind === "tool"), `${f.name} re-offered: ${JSON.stringify(items.map((i) => i.id))}`);
  }
  assert.deepEqual((await scan(host, { body })).findings, []);
}

test("vertical Ø2.5 through hole: offered, fixed to the analytic volume, not offered again", async () => {
  await inScratch("ffd-rib-through", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [30, 30, 10] })).createdBodies[0];
    const hole = await host.run("model.cylinder", { origin: [15, 15, -1], axis: [0, 0, 1], radius: 1.25, height: 12, operation: "cut" });
    const face = `${hole.id}:cylinder`;
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    assert.deepEqual((await scan(host, {})).findings, [], "a tool is no finding");

    await pick(host, body, face);
    const offered = (await suggest(host)).items;
    assert.deepEqual(offered.map((i) => [i.kind, i.title]), [["tool", "Rib threads M3"], ["tool", "Seam teardrop"]]);

    const v0 = await volume(host, body);
    const fix = await fixRibThreads(host, offered[0].fixes[0].args);
    closeTo(v0 - (await volume(host, body)), ribVolume(ribParams(findRibSize("M3")), 2.5, 10), 1e-4, "removed volume");
    assert.equal(fix.name, "Rib threads M3 (R5.4)");
    assert.equal(fix.leadIn.done, true);
    const doc = await assertSound(host, body, "Rib threads M3 (R5.4)");
    const group = doc.featureGroups.find((g) => g.id === fix.group);
    assert.deepEqual(group.features, [...fix.sketches, ...fix.extrudes].sort((a, b) => group.features.indexOf(a) - group.features.indexOf(b)));
    assert.equal(group.features.length, 5);

    await assertNotReoffered(host, body);

    // the outer diameter is a driving dimension of the sketch: widening it rebuilds the cuts
    await host.run("sketch.setDimension", { sketch: fix.sketches[0], id: fix.dimensions.outerDiameter, value: 3.6 });
    closeTo(v0 - (await volume(host, body)), ribVolume({ ...ribParams(findRibSize("M3")), outerDiameter: 3.6 }, 2.5, 10), 1e-4, "volume after editing the outer diameter");
    await assertSound(host, body, "Rib threads M3 (R5.4)");
  });
});

test("M4 ribs in a Ø3.3 blind hole", async () => {
  await inScratch("ffd-rib-blind", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [30, 30, 10] })).createdBodies[0];
    const hole = await host.run("model.cylinder", { origin: [15, 15, 2], axis: [0, 0, 1], radius: 1.65, height: 9, operation: "cut" });
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    await pick(host, body, `${hole.id}:cylinder`);
    const offered = (await suggest(host)).items;
    assert.deepEqual(offered.map((i) => i.title), ["Rib threads M4", "Seam teardrop"]);
    const v0 = await volume(host, body);
    const fix = await fixRibThreads(host, { body, face: `${hole.id}:cylinder` });
    assert.equal(fix.size, "M4");
    closeTo(v0 - (await volume(host, body)), ribVolume(ribParams(findRibSize("M4")), 3.3, 8), 1e-4, "removed volume");
    await assertSound(host, body, "Rib threads M4 (R5.4)");
    await assertNotReoffered(host, body);
  });
});

test("a Ø3.0 hole is refused for M3 ribs and needs a size without one", async () => {
  await inScratch("ffd-rib-refuse", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [30, 30, 10] })).createdBodies[0];
    const hole = await host.run("model.cylinder", { origin: [15, 15, -1], axis: [0, 0, 1], radius: 1.5, height: 12, operation: "cut" });
    const face = `${hole.id}:cylinder`;
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const timeline = async () => (await host.run("document.get", {})).timeline.length;
    const before = [await timeline(), await volume(host, body)];
    await assert.rejects(fixRibThreads(host, { body, face, size: "M3" }), /Hole too large for M3 ribs: Ø3 exceeds Ø2\.6/);
    await assert.rejects(fixRibThreads(host, { body, face }), /pass `size`/);
    assert.deepEqual([await timeline(), await volume(host, body)], before, "nothing was written");
    await pick(host, body, face);
    assert.deepEqual((await suggest(host)).items.map((i) => [i.kind, i.title]), [["tool", "Seam teardrop"]], "no thread size matches: only the seam teardrop");
  });
});

test("a horizontal Ø2.5 hole is offered rib threads after its R2.2 fixes, and the cut applies", async () => {
  await inScratch("ffd-rib-horizontal", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [30, 20, 20] })).createdBodies[0];
    const hole = await host.run("model.cylinder", { origin: [15, -1, 10], axis: [0, 1, 0], radius: 1.25, height: 22, operation: "cut" });
    const face = `${hole.id}:cylinder`;
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    await pick(host, body, face);
    const offered = (await suggest(host)).items;
    assert.deepEqual(offered.map((i) => [i.kind, i.rule]), [["finding", "R2.2"], ["tool", "R5.4"]]);
    const v0 = await volume(host, body);
    await fixRibThreads(host, offered[1].fixes[0].args);
    closeTo(v0 - (await volume(host, body)), ribVolume(ribParams(findRibSize("M3")), 2.5, 20), 1e-4, "removed volume");
    await assertSound(host, body, "Rib threads M3 (R5.4)");
    await assertNotReoffered(host, body);
  });
});

// every table size at its tapping bore: M6's bore equals the ribs' inner circle, so the ribs touch the hole
for (const row of RIB_TABLE) {
  const bore = row.core_bore;
  for (const kind of ["through", "blind"]) {
    test(`${row.name} ribs in a vertical Ø${bore} ${kind} hole`, async () => {
      await inScratch(`ffd-rib-${row.name}-${kind}`, async (host) => {
        const body = (await host.run("model.box", { origin: [0, 0, 0], size: [30, 30, 10] })).createdBodies[0];
        const through = kind === "through";
        const hole = await host.run("model.cylinder", {
          origin: [15, 15, through ? -1 : 2], axis: [0, 0, 1], radius: bore / 2, height: through ? 12 : 9, operation: "cut",
        });
        await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
        const v0 = await volume(host, body);
        const fix = await fixRibThreads(host, { body, face: `${hole.id}:cylinder`, size: row.name });
        closeTo(v0 - (await volume(host, body)), ribVolume(ribParams(row), bore, through ? 10 : 8), 1e-4, "removed volume");
        await assertSound(host, body, `Rib threads ${row.name} (R5.4)`);
        assert.equal(fix.size, row.name);
      });
    });
  }
  test(`${row.name} ribs in a horizontal Ø${bore} through hole`, async () => {
    await inScratch(`ffd-rib-${row.name}-horizontal`, async (host) => {
      const body = (await host.run("model.box", { origin: [0, 0, 0], size: [30, 20, 20] })).createdBodies[0];
      const hole = await host.run("model.cylinder", { origin: [15, -1, 10], axis: [0, 1, 0], radius: bore / 2, height: 22, operation: "cut" });
      await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
      const v0 = await volume(host, body);
      await fixRibThreads(host, { body, face: `${hole.id}:cylinder`, size: row.name });
      closeTo(v0 - (await volume(host, body)), ribVolume(ribParams(row), bore, 20), 1e-4, "removed volume");
      await assertSound(host, body, `Rib threads ${row.name} (R5.4)`);
    });
  });
}

/** A 60x30x30 body with holes along Y and Z, as a real part would carry them. */
async function multiHoleBody(host) {
  const body = (await host.run("model.box", { origin: [0, 0, 0], size: [60, 30, 30] })).createdBodies[0];
  const cut = (origin, axis, radius, height) => host.run("model.cylinder", { origin, axis, radius, height, operation: "cut" });
  const a = await cut([10, -1, 15], [0, 1, 0], 2, 32);
  const b = await cut([28, -1, 15], [0, 1, 0], 5, 32);
  const m = await cut([42, 15, -1], [0, 0, 1], 2.5, 32);
  const c = await cut([52, 15, -1], [0, 0, 1], 2, 32);
  const bore = await cut([52, 15, 0], [0, 0, 1], 4, 4);
  return { body, a: `${a.id}:cylinder`, b: `${b.id}:cylinder`, m: `${m.id}:cylinder`, c: `${bore.id}:cylinder` };
}

test("M6 ribs in the Ø5 hole of a body with several other holes", async () => {
  await inScratch("ffd-rib-multi", async (host) => {
    const { body, m } = await multiHoleBody(host);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const v0 = await volume(host, body);
    const fix = await fixRibThreads(host, { body, face: m, size: "M6" });
    closeTo(v0 - (await volume(host, body)), ribVolume(ribParams(findRibSize("M6")), 5, 30), 1e-4, "removed volume");
    await assertSound(host, body, "Rib threads M6 (R5.4)");
    assert.equal(fix.leadIn.done, true);
  });
});

test("M6 ribs in the Ø5 hole after the teardrop, roof and counterbore fixes of the other holes", async () => {
  await inScratch("ffd-rib-multi-fixed", async (host) => {
    const { body, a, b, c, m } = await multiHoleBody(host);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    await fixTeardrop(host, { body, face: a });
    await fixRoofBridge(host, { body, face: b });
    await fixCounterboreBridges(host, { body, face: c });
    const v0 = await volume(host, body);
    await fixRibThreads(host, { body, face: m, size: "M6" });
    closeTo(v0 - (await volume(host, body)), ribVolume(ribParams(findRibSize("M6")), 5, 30), 1e-4, "removed volume");
    await assertSound(host, body, "Rib threads M6 (R5.4)");
  });
});
