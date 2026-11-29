// Flat-roof fix against the real PhysCAD over MCP (scratch tab only), through the plugin's action code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import { setup, fixRoofBridge, fixTeardrop } from "../../src/app/actions.js";
import { scanHoles as scan } from "./holes-only.mjs";
import { roofVolume } from "../../src/core/roof.js";
import { tipVolume } from "../../src/core/teardrop.js";

const URL = process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp";
const BOX = 40 * 20 * 20;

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

test("D10 through hole: roof fix (recommended) cuts the analytic volume, follows a radius edit, rescans clean", async () => {
  await withScratch("ffd-live-roof", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [40, 20, 20] })).createdBodies[0];
    const holeA = await host.run("model.cylinder", { origin: [10, -1, 10], axis: [0, 1, 0], radius: 5, height: 22, operation: "cut" });
    const holeB = await host.run("model.cylinder", { origin: [30, -1, 10], axis: [0, 1, 0], radius: 5, height: 22, operation: "cut" });
    const base = (r) => BOX - Math.PI * r * r * 20 - Math.PI * 25 * 20;
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });

    const first = await scan(host, {});
    assert.equal(first.findings.length, 2, JSON.stringify(first.findings));
    const fA = first.findings.find((f) => f.faces[0] === `${holeA.id}:cylinder`);
    assert.deepEqual(fA.fixes.map((f) => [f.id, f.command, f.recommended]), [["teardrop", "fixTeardrop", false], ["roof", "fixRoofBridge", true]]);
    assert.deepEqual(fA.fix, fA.fixes[1]);
    assert.equal(fA.measures.diameter, 10);

    const v0 = await volume(host, body);
    const fix = await fixRoofBridge(host, fA.fix.args);
    closeTo(v0 - (await volume(host, body)), roofVolume(5, 20, 45, 0.2), 1e-4, "roof removed volume");

    const doc = await host.run("document.get", {});
    const group = (doc.featureGroups || []).find((g) => g.id === fix.group);
    assert.ok(group, "timeline group exists");
    assert.deepEqual(group.features, [fix.sketch, fix.extrude]);
    assert.equal(group.name, "Roof bridge Ø10 (R2.2)");
    assert.ok(doc.timeline.every((t) => t.state === "ok"));

    // widen hole A upstream: the roof follows (flanks tangent, roof one clearance above the new top)
    await host.run("timeline.edit", { id: holeA.id, patch: { radius: 4 } });
    closeTo(await volume(host, body), base(4) - roofVolume(4, 20, 45, 0.2), 1e-4, "volume after radius edit");
    assert.ok((await host.run("document.get", {})).timeline.every((t) => t.state === "ok"));
    assert.equal((await host.run("inspect.body", { body, summary: true })).valid, true);

    // the other recommendation is also accepted: teardrop on hole B, then both count as clean
    await fixTeardrop(host, { body, face: `${holeB.id}:cylinder` });
    const second = await scan(host, { body });
    assert.equal(second.findings.filter((x) => x.rule === "R2.2").length, 0, JSON.stringify(second.findings));
  });
});

test("blind D10 hole: roof runs to the hole's bottom", async () => {
  await withScratch("ffd-live-roof-blind", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [40, 20, 20] })).createdBodies[0];
    await host.run("model.cylinder", { origin: [20, 20, 10], axis: [0, -1, 0], radius: 5, height: 12, operation: "cut" });
    const v0 = await volume(host, body);
    const { findings } = await scan(host, {});
    assert.equal(findings.length, 1);
    assert.equal(findings[0].measures.through, false);
    assert.equal(findings[0].measures.length, 12);
    await fixRoofBridge(host, findings[0].fix.args);
    closeTo(v0 - (await volume(host, body)), roofVolume(5, 12, 45, 0.2), 1e-4, "blind roof volume");
    assert.equal((await scan(host, {})).findings.length, 0);
  });
});

test("small D4 hole: teardrop is the recommended fix and the roof is offered", async () => {
  await withScratch("ffd-live-roof-small", async (host) => {
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [40, 20, 20] })).createdBodies[0];
    await host.run("model.cylinder", { origin: [20, -1, 10], axis: [0, 1, 0], radius: 2, height: 22, operation: "cut" });
    const { findings } = await scan(host, {});
    assert.equal(findings.length, 1);
    const f = findings[0];
    assert.equal(f.fix.id, "teardrop");
    assert.equal(f.fix.command, "fixTeardrop");
    assert.ok(f.fixes.some((x) => x.id === "roof" && !x.recommended));
    const v0 = await volume(host, body);
    await fixTeardrop(host, f.fix.args);
    closeTo(v0 - (await volume(host, body)), tipVolume(2, 20, 90), 1e-4, "teardrop volume");
  });
});
