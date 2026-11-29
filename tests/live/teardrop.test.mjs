// Drives the real PhysCAD over MCP (scratch tab only) through the same action code the plugin runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import { setup, fixTeardrop } from "../../src/app/actions.js";
import { scanHoles as scan } from "./holes-only.mjs";
import { tipVolume } from "../../src/core/teardrop.js";

const URL = process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp";
const BOX = 40 * 20 * 20;
const HOLE_A_LEN = 20; // along Y through the 20 mm wall
const HOLE_B_R = 2.5;
const HOLE_B_LEN = 20; // along Z through 20 mm

const volume = async (host, body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
const closeTo = (actual, expected, relTol, what) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${what}: ${actual} vs ${expected} (tol ${relTol})`);

test("setup -> scan -> teardrop fix -> associativity -> rescan clean", async () => {
  const host = createMcpHost({ url: URL });
  const before = await host.listTabs();
  const userTab = before.active;
  const userSnapshot = JSON.stringify(before.tabs.find((t) => t.id === userTab));
  try {
    await host.createScratch("ffd-live-test");

    // 40x20x20 box: (a) D6 through hole along Y (horizontal), (b) D5 hole along Z (vertical)
    const box = await host.run("model.box", { origin: [0, 0, 0], size: [40, 20, 20] });
    const body = box.createdBodies[0];
    const holeA = await host.run("model.cylinder", { origin: [20, -1, 10], axis: [0, 1, 0], radius: 3, height: 22, operation: "cut" });
    await host.run("model.cylinder", { origin: [8, 10, -1], axis: [0, 0, 1], radius: HOLE_B_R, height: 22, operation: "cut" });
    const baseVolume = (r) => BOX - Math.PI * r * r * HOLE_A_LEN - Math.PI * HOLE_B_R ** 2 * HOLE_B_LEN;
    closeTo(await volume(host, body), baseVolume(3), 1e-6, "box with two holes");

    // setup persists the profile as document parameters
    const s = await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    assert.deepEqual(s.profile.up, [0, 0, 1]);
    const names = (await host.run("parameters.list", {})).parameters.map((p) => p.name);
    assert.ok(names.includes("ffd_layer") && names.includes("ffd_nozzle"), `parameters: ${names}`);

    // scan: exactly one R2.2, on hole (a)
    const first = await scan(host, {});
    assert.equal(first.body, body);
    assert.equal(first.findings.length, 1, JSON.stringify(first.findings));
    const f = first.findings[0];
    assert.equal(f.rule, "R2.2");
    assert.equal(f.measures.diameter, 6);
    assert.equal(f.measures.length, HOLE_A_LEN);
    assert.equal(f.measures.through, true);
    assert.deepEqual(f.faces, [`${holeA.id}:cylinder`]);
    // a Ø6 hole is no longer below the 6 mm teardrop threshold: the roof is recommended, the teardrop stays offered
    const teardrop = f.fixes.find((x) => x.id === "teardrop");
    assert.deepEqual([teardrop.command, teardrop.args], ["fixTeardrop", { body, face: `${holeA.id}:cylinder` }]);
    assert.equal(f.fix.id, "roof");

    // fix
    const v0 = await volume(host, body);
    const fix = await fixTeardrop(host, teardrop.args);
    const v1 = await volume(host, body);
    closeTo(v0 - v1, tipVolume(3, HOLE_A_LEN, 90), 0.02, "teardrop removed volume");
    closeTo(v1, baseVolume(3) - 9 * (1 - Math.PI / 4) * HOLE_A_LEN, 1e-6, "exact volume after teardrop");

    const insp = await host.run("inspect.body", { body, summary: true });
    assert.equal(insp.valid, true);
    const doc = await host.run("document.get", {});
    const group = (doc.featureGroups || []).find((g) => g.id === fix.group);
    assert.ok(group, "timeline group exists");
    assert.deepEqual(group.features, [fix.sketch, fix.extrude]);
    assert.equal(group.name, "Teardrop Ø6 (R2.2)");
    assert.ok(doc.timeline.every((t) => t.state === "ok"), JSON.stringify(doc.timeline.map((t) => [t.id, t.state])));

    // associativity: widen the hole upstream, the teardrop follows
    await host.run("timeline.edit", { id: holeA.id, patch: { radius: 4 } });
    const v2 = await volume(host, body);
    closeTo(v2, baseVolume(4) - 16 * (1 - Math.PI / 4) * HOLE_A_LEN, 1e-5, "volume after widening the hole");
    const doc2 = await host.run("document.get", {});
    assert.ok(doc2.timeline.every((t) => t.state === "ok"), "no feature in error after upstream edit");
    assert.equal((await host.run("inspect.body", { body, summary: true })).valid, true);

    // rescan: the hole with a teardrop is recognised, vertical hole never flagged
    const second = await scan(host, { body });
    assert.equal(second.findings.filter((x) => x.rule === "R2.2").length, 0, JSON.stringify(second.findings));
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((t) => !t.scratch), "no scratch tab left");
    assert.equal(JSON.stringify(after.tabs.find((t) => t.id === userTab)), userSnapshot, "user's tab untouched");
  }
});

test("write guard refuses when the scratch tab is not active", async () => {
  const host = createMcpHost({ url: URL });
  const before = await host.listTabs();
  try {
    await assert.rejects(() => host.run("model.box", { size: [1, 1, 1] }), /No scratch tab/);
    await host.createScratch("ffd-guard-test");
    await assert.rejects(() => host.run("document.save", {}), /forbidden/);
    await assert.rejects(() => host.run("tab.switch", { id: before.active }), /forbidden/);
  } finally {
    const after = await host.cleanup(before.active);
    assert.equal(after.active, before.active);
  }
});

test("blind hole: teardrop runs to the hole's bottom", async () => {
  const host = createMcpHost({ url: URL });
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-live-blind");
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [40, 20, 20] })).createdBodies[0];
    await host.run("model.cylinder", { origin: [20, 20, 10], axis: [0, -1, 0], radius: 2, height: 10, operation: "cut" });
    const v0 = await volume(host, body);
    const { findings } = await scan(host, {});
    assert.equal(findings.length, 1);
    assert.equal(findings[0].measures.through, false);
    assert.equal(findings[0].measures.length, 10);
    await fixTeardrop(host, findings[0].fixes.find((x) => x.id === "teardrop").args);
    closeTo(v0 - (await volume(host, body)), tipVolume(2, 10, 90), 0.02, "blind teardrop volume");
    assert.equal((await scan(host, {})).findings.length, 0);
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab);
  }
});
