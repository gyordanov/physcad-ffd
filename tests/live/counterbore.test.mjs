// R3.5 counterbore bridges against the real PhysCAD over MCP (scratch tab only), through the plugin's action code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import { setup, fixCounterboreBridges } from "../../src/app/actions.js";
import { scanHoles as scan } from "./holes-only.mjs";
import { bridgeVolume } from "../../src/core/counterbore.js";

const URL = process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp";
const D_SMALL = 4;
const D_BORE = 8;
const BORE_DEPTH = 4;
// 30x30x20 box, D4 hole through along Z, D8 x 4 counterbore: material removed by the holes
const holesVolume = Math.PI * 4 * 20 + Math.PI * (16 - 4) * BORE_DEPTH;
const BOX = 30 * 30 * 20;

const volume = async (host, body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
const closeTo = (actual, expected, relTol, what) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${what}: ${actual} vs ${expected} (tol ${relTol})`);

async function withScratch(name, fn) {
  const host = createMcpHost({ url: URL });
  const before = await host.listTabs();
  const userTab = before.active;
  const snapshot = JSON.stringify(before.tabs.find((t) => t.id === userTab));
  try {
    await host.createScratch(name);
    await fn(host);
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((t) => !t.scratch), "no scratch tab left");
    assert.equal(JSON.stringify(after.tabs.find((t) => t.id === userTab)), snapshot, "user's tab untouched");
  }
}

async function counterboredBox(host, { atTop }) {
  const body = (await host.run("model.box", { origin: [0, 0, 0], size: [30, 30, 20] })).createdBodies[0];
  const through = await host.run("model.cylinder", { origin: [15, 15, -1], axis: [0, 0, 1], radius: D_SMALL / 2, height: 22, operation: "cut" });
  const bore = await host.run("model.cylinder", {
    origin: [15, 15, atTop ? 20 - BORE_DEPTH : -1],
    axis: [0, 0, 1],
    radius: D_BORE / 2,
    height: BORE_DEPTH + 1,
    operation: "cut",
  });
  return { body, through, bore };
}

test("counterbore opening at the bottom: one R3.5, analytic cut volume, follows ffd_layer, rescan clean", async () => {
  await withScratch("ffd-live-cbore", async (host) => {
    const { body, bore } = await counterboredBox(host, { atTop: false });
    closeTo(await volume(host, body), BOX - holesVolume, 1e-9, "box with counterbored hole");
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });

    const first = await scan(host, {});
    assert.equal(first.findings.length, 1, JSON.stringify(first.findings));
    const f = first.findings[0];
    assert.equal(f.rule, "R3.5");
    assert.equal(f.measures.diameter, D_SMALL);
    assert.equal(f.measures.counterboreDiameter, D_BORE);
    assert.deepEqual(f.fix, { id: "counterbore", title: "Bridge the ceiling", command: "fixCounterboreBridges", args: { body, face: `${bore.id}:cylinder` }, recommended: true });
    assert.deepEqual(f.fixes, [f.fix]);

    const v0 = await volume(host, body);
    const fix = await fixCounterboreBridges(host, f.fix.args);
    closeTo(v0 - (await volume(host, body)), bridgeVolume(D_SMALL, D_BORE, 0.2), 1e-4, "bridge cut volume (layer 0.2)");
    assert.equal(fix.name, "Counterbore bridges Ø4 (R3.5)");

    const doc = await host.run("document.get", {});
    const group = (doc.featureGroups || []).find((g) => g.id === fix.group);
    assert.ok(group, "timeline group exists");
    assert.deepEqual(group.features, [...fix.sketches, ...fix.extrudes]);
    assert.equal(group.name, "Counterbore bridges Ø4 (R3.5)");
    assert.ok(doc.timeline.every((t) => t.state === "ok"));
    assert.equal((await host.run("inspect.body", { body, summary: true })).valid, true);

    // the layer height is the document parameter: editing it rebuilds both cuts
    await host.run("parameters.set", { name: "ffd_layer", value: "0.3", unit: "mm", compact: true });
    closeTo(BOX - holesVolume - (await volume(host, body)), bridgeVolume(D_SMALL, D_BORE, 0.3), 1e-4, "bridge cut volume (layer 0.3)");
    assert.ok((await host.run("document.get", {})).timeline.every((t) => t.state === "ok"));

    // follows an upstream diameter edit of the counterbore
    await host.run("timeline.edit", { id: bore.id, patch: { radius: 5 } });
    const wider = Math.PI * 4 * 20 + Math.PI * (25 - 4) * BORE_DEPTH;
    closeTo(BOX - wider - (await volume(host, body)), bridgeVolume(D_SMALL, 10, 0.3), 1e-4, "bridge cut volume after widening the counterbore");

    const second = await scan(host, { body });
    assert.equal(second.findings.length, 0, JSON.stringify(second.findings));
  });
});

test("the same counterbore opening at the top face is not flagged", async () => {
  await withScratch("ffd-live-cbore-top", async (host) => {
    const { body } = await counterboredBox(host, { atTop: true });
    const { findings } = await scan(host, { body });
    assert.equal(findings.length, 0, JSON.stringify(findings));
  });
});

test("fix by the ceiling face creates ffd_layer when the document has no profile yet", async () => {
  await withScratch("ffd-live-cbore-ceiling", async (host) => {
    const { body } = await counterboredBox(host, { atTop: false });
    const { findings } = await scan(host, { body });
    assert.equal(findings.length, 1);
    const ceiling = findings[0].faces[1];
    assert.notEqual(ceiling, findings[0].faces[0]);
    assert.ok(!(await host.run("parameters.list", {})).parameters.some((p) => p.name === "ffd_layer"));
    const v0 = await volume(host, body);
    await fixCounterboreBridges(host, { body, face: ceiling });
    closeTo(v0 - (await volume(host, body)), bridgeVolume(D_SMALL, D_BORE, 0.2), 1e-4, "bridge cut volume");
    assert.ok((await host.run("parameters.list", {})).parameters.some((p) => p.name === "ffd_layer"));
    assert.equal((await scan(host, { body })).findings.length, 0);
  });
});
