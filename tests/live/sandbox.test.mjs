// Runs the plugin's own commands through the app (plugins_run) in a scratch tab. Skips unless the plugin is
// loaded with "Offer its commands to the AI" on. Never calls the plugin's `open` command.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import { roofVolume } from "../../src/core/roof.js";
import { tipVolume } from "../../src/core/teardrop.js";
import { bridgeVolume } from "../../src/core/counterbore.js";
import { HOLE_RULES } from "./holes-only.mjs";
import { findRibSize, ribParams, ribVolume } from "../../src/core/ribthreads.js";
import { seamVolume } from "../../src/core/seam.js";
import { channelGeometry, channelVolume, DEFAULT_ZIPTIE } from "../../src/core/ziptie.js";

const URL = process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp";
const PLUGIN = "com.platformis.print-advisor";
const P = `plugin.${PLUGIN}.`;
const LEN = 30; // box depth along Y: the length of both horizontal holes

const closeTo = (actual, expected, relTol, what) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${what}: ${actual} vs ${expected} (tol ${relTol})`);

test("plugin commands in the sandbox: setup, scan, each fix, rescan", async (t) => {
  const host = createMcpHost({ url: URL });
  const listed = (await host.run("plugins.list", {})).plugins || [];
  const plugin = listed.find((p) => p.id === PLUGIN);
  if (!plugin || !plugin.ai) {
    t.skip(!plugin ? "Print Advisor is not loaded in the app" : "Print Advisor's commands are not offered to the AI");
    return;
  }

  const plug = async (name, args = {}) => {
    const answer = await host.run("plugins.run", { command: P + name, args });
    return answer && typeof answer === "object" && "result" in answer ? answer.result : answer;
  };
  const volume = async (body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-sandbox-test");
    // 60x30x24 box: D10 and D4 holes along Y, and a D4 hole along Z with a D8 x 4 counterbore opening at the bottom
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [60, LEN, 24] })).createdBodies[0];
    const big = await host.run("model.cylinder", { origin: [10, -1, 12], axis: [0, 1, 0], radius: 5, height: LEN + 2, operation: "cut" });
    const small = await host.run("model.cylinder", { origin: [30, -1, 12], axis: [0, 1, 0], radius: 2, height: LEN + 2, operation: "cut" });
    await host.run("model.cylinder", { origin: [48, 15, -1], axis: [0, 0, 1], radius: 2, height: 26, operation: "cut" });
    const bore = await host.run("model.cylinder", { origin: [48, 15, -1], axis: [0, 0, 1], radius: 4, height: 5, operation: "cut" });

    const setup = await plug("setup", { layer: 0.2, nozzle: 0.4, up: "+Z" });
    assert.deepEqual(setup.profile.up, [0, 0, 1]);

    const first = await plug("scan", { rules: HOLE_RULES });
    assert.equal(first.body, body);
    const byFace = Object.fromEntries(first.findings.map((f) => [f.faces[0], f]));
    assert.equal(first.findings.length, 3, JSON.stringify(first.findings));
    const roofFinding = byFace[`${big.id}:cylinder`];
    const teardropFinding = byFace[`${small.id}:cylinder`];
    const boreFinding = byFace[`${bore.id}:cylinder`];
    assert.equal(roofFinding.fix.command, "fixRoofBridge");
    assert.equal(teardropFinding.fix.command, "fixTeardrop");
    assert.equal(boreFinding.rule, "R3.5");
    assert.deepEqual(boreFinding.fix.command, "fixCounterboreBridges");

    let before = await volume(body);
    await plug(roofFinding.fix.command, roofFinding.fix.args);
    closeTo(before - (await volume(body)), roofVolume(5, LEN, 45, 0.2), 1e-4, "roof volume");

    before = await volume(body);
    await plug(teardropFinding.fix.command, teardropFinding.fix.args);
    closeTo(before - (await volume(body)), tipVolume(2, LEN, 90), 1e-4, "teardrop volume");

    before = await volume(body);
    await plug(boreFinding.fix.command, boreFinding.fix.args);
    closeTo(before - (await volume(body)), bridgeVolume(4, 8, 0.2), 1e-4, "counterbore bridge volume");

    const doc = await host.run("document.get", {});
    assert.deepEqual(
      (doc.featureGroups || []).map((g) => g.name).sort(),
      ["Counterbore bridges Ø4 (R3.5)", "Roof bridge Ø10 (R2.2)", "Teardrop Ø4 (R2.2)"]
    );
    assert.ok(doc.timeline.every((x) => x.state === "ok"), JSON.stringify(doc.timeline.map((x) => [x.id, x.state])));

    const second = await plug("scan", { body, rules: HOLE_RULES });
    assert.equal(second.findings.length, 0, JSON.stringify(second.findings));
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((x) => !x.scratch), "no scratch tab left");
  }
});

test("selection drives suggest and the selection event reaches the plugin", async (t) => {
  const host = createMcpHost({ url: URL });
  const plugin = ((await host.run("plugins.list", {})).plugins || []).find((p) => p.id === PLUGIN);
  if (!plugin || !plugin.ai || !(plugin.commands || []).some((c) => /selectionState$/.test(String(c.id || c)))) {
    t.skip("Print Advisor with suggest/selectionState is not loaded with AI commands on");
    return;
  }
  const plug = async (name, args = {}) => {
    const answer = await host.run("plugins.run", { command: P + name, args });
    return answer && typeof answer === "object" && "result" in answer ? answer.result : answer;
  };
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-selection-test");
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [60, LEN, 24] })).createdBodies[0];
    const big = await host.run("model.cylinder", { origin: [10, -1, 12], axis: [0, 1, 0], radius: 5, height: LEN + 2, operation: "cut" });
    await host.run("model.cylinder", { origin: [48, 15, -1], axis: [0, 0, 1], radius: 2, height: 26, operation: "cut" });
    const bore = await host.run("model.cylinder", { origin: [48, 15, -1], axis: [0, 0, 1], radius: 4, height: 5, operation: "cut" });
    await plug("setup", { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const findings = (await plug("scan", { rules: HOLE_RULES })).findings;
    const hole = findings.find((f) => f.rule === "R2.2");
    const cb = findings.find((f) => f.rule === "R3.5");
    const ceiling = cb.faces[1];
    const edges = (await host.run("inspect.body", { body })).edges;
    const rim = edges.find((e) => e.curve === "circle" && e.faces.includes(`${big.id}:cylinder`));
    const boreRim = edges.find((e) => e.curve === "circle" && e.faces.includes(`${bore.id}:cylinder`));
    assert.ok(rim && boreRim && cb.faces[0] === `${bore.id}:cylinder`);

    const pick = async (items) => {
      const before = (await plug("selectionState")).events;
      await host.run("selection.set", { items });
      let state;
      // nothing is sent while the panel is closed, so the wait for a delivery is short once the event was counted
      for (let i = 0; i < 30; i++) {
        state = await plug("selectionState");
        if (state.events > before && (state.sent || state.error || i >= 5)) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      return { state, suggested: await plug("suggest") };
    };
    const face = (name) => [{ type: "face", body, face: name }];
    // items are computed for an open panel only; whether the person has it open is not up to this test
    const assertState = (state, suggested, what) => {
      if (state.sent) assert.deepEqual(state.itemIds, suggested.items.map((i) => i.id), `${what}: event path computed the same items`);
      else assert.deepEqual([state.selection, state.itemIds], [[], []], `${what}: nothing computed for a closed panel`);
    };

    for (const [what, items, rule] of [
      ["hole wall", face(hole.faces[0]), "R2.2"],
      ["hole rim edge", [{ type: "edge", body, edge: rim.key }], "R2.2"],
      ["counterbore wall", face(cb.faces[0]), "R3.5"],
      ["counterbore ceiling", face(ceiling), "R3.5"],
      ["counterbore rim edge", [{ type: "edge", body, edge: boreRim.key }], "R3.5"],
    ]) {
      const { state, suggested } = await pick(items);
      assert.deepEqual(suggested.items.map((i) => i.rule), [rule], what);
      assertState(state, suggested, what);
      assert.equal(state.error, null, what);
    }
    const holePick = await pick(face(hole.faces[0]));
    assert.deepEqual(holePick.suggested.items[0].fixes.map((f) => f.id), ["teardrop", "roof"]);
    assert.equal(holePick.suggested.items[0].fixes.filter((f) => f.recommended).length, 1);

    const plain = await pick(face(`${body}:-y`));
    // a big flat face carries no rule item, only the zip-tie channel tool
    assert.deepEqual(plain.suggested.items.filter((i) => i.kind !== "tool"), []);
    assert.deepEqual(plain.suggested.items.map((i) => i.rule), ["R4.1"]);
    assertState(plain.state, plain.suggested, "plain face");
    assert.ok(plain.state.events > holePick.state.events, "the selection event fired again");
    const none = await pick([]);
    assert.deepEqual(none.suggested, { selection: [], items: [] });
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((x) => !x.scratch), "no scratch tab left");
  }
});

test("rib threads through the plugin's commands: offer, fix, refusal, blind and horizontal holes", async (t) => {
  const host = createMcpHost({ url: URL });
  const plugin = ((await host.run("plugins.list", {})).plugins || []).find((p) => p.id === PLUGIN);
  if (!plugin || !plugin.ai || !(plugin.commands || []).some((c) => /fixRibThreads$/.test(String(c.id || c)))) {
    t.skip("Print Advisor with fixRibThreads is not loaded with AI commands on");
    return;
  }
  const plug = async (name, args = {}) => {
    const answer = await host.run("plugins.run", { command: P + name, args });
    return answer && typeof answer === "object" && "result" in answer ? answer.result : answer;
  };
  const volume = async (body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-rib-sandbox");
    // 60x30x10 box: vertical D2.5 through hole, vertical D3.3 blind hole (8 deep), D3.0 through hole, horizontal D2.5 hole along Y
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [60, 30, 10] })).createdBodies[0];
    const through = await host.run("model.cylinder", { origin: [8, 15, -1], axis: [0, 0, 1], radius: 1.25, height: 12, operation: "cut" });
    const blind = await host.run("model.cylinder", { origin: [22, 15, 2], axis: [0, 0, 1], radius: 1.65, height: 9, operation: "cut" });
    const wide = await host.run("model.cylinder", { origin: [36, 15, -1], axis: [0, 0, 1], radius: 1.5, height: 12, operation: "cut" });
    const flat = await host.run("model.cylinder", { origin: [50, -1, 5], axis: [0, 1, 0], radius: 1.25, height: 32, operation: "cut" });
    await plug("setup", { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const wall = (h) => `${h.id}:cylinder`;
    const pick = (face) => host.run("selection.set", { items: [{ type: "face", body, face }] });

    // the tool is no finding: only the horizontal hole is reported
    const found = (await plug("scan", { body, rules: HOLE_RULES })).findings;
    assert.deepEqual(found.map((f) => f.rule), ["R2.2"]);
    assert.deepEqual(found[0].faces, [wall(flat)]);

    await pick(wall(through));
    const offer = (await plug("suggest")).items;
    assert.deepEqual(offer.map((i) => [i.kind, i.title]), [["tool", "Rib threads M3"], ["tool", "Seam teardrop"]]);
    let before = await volume(body);
    const done = await plug(offer[0].fixes[0].command, offer[0].fixes[0].args);
    assert.equal(done.name, "Rib threads M3 (R5.4)");
    closeTo(before - (await volume(body)), ribVolume(ribParams(findRibSize("M3")), 2.5, 10), 1e-4, "M3 through volume");

    before = await volume(body);
    await plug("fixRibThreads", { body, face: wall(blind) });
    closeTo(before - (await volume(body)), ribVolume(ribParams(findRibSize("M4")), 3.3, 8), 1e-4, "M4 blind volume");

    before = await volume(body);
    await assert.rejects(plug("fixRibThreads", { body, face: wall(wide), size: "M3" }), /too large for M3 ribs/);
    assert.equal(await volume(body), before, "the refused fix changed nothing");

    await pick(wall(flat));
    const horizontal = (await plug("suggest")).items;
    assert.deepEqual(horizontal.map((i) => [i.kind, i.rule]), [["finding", "R2.2"], ["tool", "R5.4"]]);
    before = await volume(body);
    await plug("fixRibThreads", horizontal[1].fixes[0].args);
    closeTo(before - (await volume(body)), ribVolume(ribParams(findRibSize("M3")), 2.5, 30), 1e-4, "M3 horizontal volume");

    const doc = await host.run("document.get", {});
    assert.deepEqual((doc.featureGroups || []).map((g) => g.name).sort(), ["Rib threads M3 (R5.4)", "Rib threads M3 (R5.4)", "Rib threads M4 (R5.4)"]);
    assert.ok(doc.timeline.every((x) => x.state === "ok"), JSON.stringify(doc.timeline.map((x) => [x.id, x.state])));
    assert.equal((await host.run("inspect.body", { body, summary: true })).valid, true);
    assert.deepEqual((await plug("scan", { body, rules: HOLE_RULES })).findings, [], "rescan is clean");
    // the wide hole (no thread size) and every wall the ribs left behind stay without the tool
    for (const f of (await host.run("inspect.body", { body })).faces.filter((x) => x.surface !== "plane")) {
      await pick(f.name);
      const tools = (await plug("suggest")).items.filter((i) => i.kind === "tool").map((i) => i.rule);
      // the plain wide hole is vertical, so it still gets the seam teardrop; ribbed walls get nothing
      assert.deepEqual(tools, f.name === wall(wide) ? ["R2.3"] : [], `${f.name}: a ribbed hole is not offered again`);
    }
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((x) => !x.scratch), "no scratch tab left");
  }
});

test("edge treatment through the plugin's commands: scan, suggest on an edge, both fixes, rescan, refusal", async (t) => {
  const host = createMcpHost({ url: URL });
  const plugin = ((await host.run("plugins.list", {})).plugins || []).find((p) => p.id === PLUGIN);
  if (!plugin || !plugin.ai || !(plugin.commands || []).some((c) => /fixFilletVertical$/.test(String(c.id || c)))) {
    t.skip("Print Advisor with fixFilletVertical is not loaded with AI commands on");
    return;
  }
  const plug = async (name, args = {}) => {
    const answer = await host.run("plugins.run", { command: P + name, args });
    return answer && typeof answer === "object" && "result" in answer ? answer.result : answer;
  };
  const volume = async (body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-edges-sandbox");
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [60, 30, 30] })).createdBodies[0];
    const setup = await plug("setup", { layer: 0.2, nozzle: 0.4, up: "+Z", fillet: 2, chamfer: 0.6 });
    assert.deepEqual(setup.sizes, { fillet: 2, chamfer: 0.6 });

    const first = await plug("scan", { body });
    assert.deepEqual(first.findings.map((f) => f.id), [`R2.1:${body}:vertical`, `R2.1:${body}:bottom`]);
    const [vertical, bottom] = first.findings;
    assert.equal(vertical.edges.length, 4);
    assert.equal(bottom.edges.length, 4);

    await host.run("selection.set", { items: [{ type: "edge", body, edge: vertical.edges[0] }] });
    const offered = (await plug("suggest")).items;
    assert.deepEqual(offered.map((i) => i.fixes.map((f) => f.title)), [["Fillet this edge", "Fillet all 4 like it on this body"]]);

    const before = await volume(body);
    await assert.rejects(plug("fixFilletVertical", { body, radius: 40 }), /does not fit/);
    assert.equal(await volume(body), before, "the refused fix changed nothing");

    const fillet = await plug(vertical.fix.command, vertical.fix.args);
    assert.equal(fillet.name, "Fillet vertical edges (R2.1)");
    closeTo(before - (await volume(body)), 4 * (1 - Math.PI / 4) * 4 * 30, 1e-4, "four vertical fillets");
    const mid = await plug("scan", { body });
    assert.deepEqual(mid.findings.map((f) => f.id), [`R2.1:${body}:bottom`]);
    assert.equal(mid.findings[0].edges.length, 8);

    const chamfer = await plug(mid.findings[0].fix.command, mid.findings[0].fix.args);
    assert.equal(chamfer.name, "Chamfer bottom edges (R2.1)");
    const doc = await host.run("document.get", {});
    assert.deepEqual(doc.timeline.filter((x) => x.type === "fillet" || x.type === "chamfer").map((x) => x.name), ["Fillet vertical edges (R2.1)", "Chamfer bottom edges (R2.1)"]);
    assert.ok(doc.timeline.every((x) => x.state === "ok"), JSON.stringify(doc.timeline.map((x) => [x.id, x.state])));
    assert.deepEqual((await plug("scan", { body })).findings, [], "rescan is clean");
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((x) => !x.scratch), "no scratch tab left");
  }
});

test("overhang through the plugin's commands: setup, scan, suggest on the ledge, the underside chamfer, rescan", async (t) => {
  const host = createMcpHost({ url: URL });
  const plugin = ((await host.run("plugins.list", {})).plugins || []).find((p) => p.id === PLUGIN);
  if (!plugin || !plugin.ai || !(plugin.commands || []).some((c) => /fixChamferUnderside$/.test(String(c.id || c)))) {
    t.skip("Print Advisor with fixChamferUnderside is not loaded with AI commands on");
    return;
  }
  const plug = async (name, args = {}) => {
    const answer = await host.run("plugins.run", { command: P + name, args });
    return answer && typeof answer === "object" && "result" in answer ? answer.result : answer;
  };
  const volume = async (body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-overhang-sandbox");
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [60, 30, 30] })).createdBodies[0];
    const shelf = (await host.run("model.box", { origin: [0, -8, 15], size: [60, 8, 5] })).createdBodies[0];
    await host.run("model.boolean", { operation: "union", target: body, tools: [shelf] });
    const setup = await plug("setup", { up: "+Z", overhang: 45 });
    assert.equal(setup.overhang, 45);

    const res = await plug("scan", { body, rules: ["R3.1"] });
    assert.equal(res.overhang, 45);
    assert.equal(res.findings.length, 1);
    const [f] = res.findings;
    assert.equal(f.id, `R3.1:${body}:overhang`);
    assert.equal(f.fixes.length, 1);
    assert.deepEqual(Object.values(f.angles), [90]);

    await host.run("selection.set", { items: [{ type: "face", body, face: f.faces[0] }] });
    const items = (await plug("suggest")).items.filter((i) => i.rule === "R3.1");
    assert.deepEqual(items.map((i) => [i.id, i.angle]), [[f.id, 90]]);

    const before = await volume(body);
    const made = await plug(f.fix.command, f.fix.args);
    assert.equal(made.name, "Chamfer underside (R3.1)");
    closeTo((await volume(body)) - before, 0.5 * 8 * 8 * 60, 1e-4, "wedge under the ledge");
    assert.deepEqual((await plug("scan", { body, rules: ["R3.1"] })).findings, [], "rescan is clean");
    const doc = await host.run("document.get", {});
    assert.ok(doc.timeline.every((x) => x.state === "ok"), JSON.stringify(doc.timeline.map((x) => [x.id, x.state])));
    await host.run("selection.set", { items: [] });
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((x) => !x.scratch), "no scratch tab left");
  }
});

test("zip-tie channel through the plugin's commands: offer, cut, parameter edit, refusal, rescan", async (t) => {
  const host = createMcpHost({ url: URL });
  const plugin = ((await host.run("plugins.list", {})).plugins || []).find((p) => p.id === PLUGIN);
  if (!plugin || !plugin.ai || !(plugin.commands || []).some((c) => /addZipTieChannel$/.test(String(c.id || c)))) {
    t.skip("Print Advisor with addZipTieChannel is not loaded with AI commands on");
    return;
  }
  const plug = async (name, args = {}) => {
    const answer = await host.run("plugins.run", { command: P + name, args });
    return answer && typeof answer === "object" && "result" in answer ? answer.result : answer;
  };
  const volume = async (body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
  const channel = (o = {}) => channelVolume(channelGeometry({ ...DEFAULT_ZIPTIE, ...o }));
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-ziptie-sandbox");
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [40, 30, 15] })).createdBodies[0];
    const setup = await plug("setup", { layer: 0.2, nozzle: 0.4, up: "+Z" });
    assert.deepEqual(setup.zipTie, { width: 3.5, thickness: 1.5 });
    const names = (await host.run("parameters.list", {})).parameters.map((p) => p.name);
    assert.ok(names.includes("ffd_ziptie_width") && names.includes("ffd_ziptie_thickness"), names.join());
    const before = (await plug("scan", { body })).findings;

    await host.run("selection.set", { items: [{ type: "face", body, face: `${body}:+z` }] });
    const offer = (await plug("suggest")).items;
    assert.deepEqual(offer.map((i) => [i.kind, i.rule, i.title]), [["tool", "R4.1", "Zip-tie channel"]]);

    const v0 = await volume(body);
    const done = await plug(offer[0].fixes[0].command, offer[0].fixes[0].args);
    assert.equal(done.name, "Zip-tie channel 3.5×1.5 (R4.1)");
    closeTo(v0 - (await volume(body)), channel(), 1e-6, "channel volume");
    await host.run("parameters.set", { name: "ffd_ziptie_width", value: "5", unit: "mm", compact: true });
    closeTo(v0 - (await volume(body)), channel({ width: 5 }), 1e-6, "volume after the width parameter changed");

    const timeline = (await host.run("document.get", {})).timeline.length;
    await assert.rejects(plug("addZipTieChannel", { body, face: `${body}:+z`, at: [1, 15, 15] }), /does not fit on the face/);
    assert.equal((await host.run("document.get", {})).timeline.length, timeline, "the refused channel left nothing");

    const doc = await host.run("document.get", {});
    assert.deepEqual((doc.featureGroups || []).map((g) => g.name), ["Zip-tie channel 3.5×1.5 (R4.1)"]);
    assert.ok(doc.timeline.every((x) => x.state === "ok"), JSON.stringify(doc.timeline.map((x) => [x.id, x.state])));
    assert.equal((await host.run("inspect.body", { body, summary: true })).valid, true);
    const sorted = (list) => list.map((f) => ({ ...f, edges: [...(f.edges || [])].sort() }));
    assert.deepEqual(sorted((await plug("scan", { body })).findings), sorted(before), "the channel adds no finding");
    await host.run("selection.set", { items: [] });
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((x) => !x.scratch), "no scratch tab left");
  }
});

test("seam teardrop through the plugin's commands: offer, cut, angle edit, refusal, rescan", async (t) => {
  const host = createMcpHost({ url: URL });
  const plugin = ((await host.run("plugins.list", {})).plugins || []).find((p) => p.id === PLUGIN);
  if (!plugin || !plugin.ai || !(plugin.commands || []).some((c) => /fixSeamTeardrop$/.test(String(c.id || c)))) {
    t.skip("Print Advisor with fixSeamTeardrop is not loaded with AI commands on");
    return;
  }
  const plug = async (name, args = {}) => {
    const answer = await host.run("plugins.run", { command: P + name, args });
    return answer && typeof answer === "object" && "result" in answer ? answer.result : answer;
  };
  const volume = async (body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-seam-sandbox");
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [30, 30, 10] })).createdBodies[0];
    const hole = await host.run("model.cylinder", { origin: [15, 15, -1], axis: [0, 0, 1], radius: 2.5, height: 12, operation: "cut" });
    const flat = await host.run("model.cylinder", { origin: [5, -1, 5], axis: [0, 1, 0], radius: 2, height: 32, operation: "cut" });
    await plug("setup", { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const before = (await plug("scan", { body })).findings;
    const sorted = (list) => list.map((f) => ({ ...f, edges: [...(f.edges || [])].sort() }));

    await host.run("selection.set", { items: [{ type: "face", body, face: `${flat.id}:cylinder` }] });
    assert.ok(!(await plug("suggest")).items.some((i) => i.rule === "R2.3"), "a horizontal hole is not offered");
    await host.run("selection.set", { items: [{ type: "face", body, face: `${hole.id}:cylinder` }] });
    const offer = (await plug("suggest")).items;
    assert.deepEqual(offer.map((i) => [i.kind, i.rule, i.title]), [["tool", "R5.4", "Rib threads M6"], ["tool", "R2.3", "Seam teardrop"]]);

    const v0 = await volume(body);
    const done = await plug(offer[1].fixes[0].command, offer[1].fixes[0].args);
    assert.equal(done.name, "Seam teardrop Ø5 (R2.3)");
    closeTo(v0 - (await volume(body)), seamVolume(2.5, 10, 120), 1e-6, "seam teardrop volume");
    await host.run("sketch.setDimension", { sketch: done.sketch, id: done.dimensions.angle, value: 90 });
    closeTo(v0 - (await volume(body)), tipVolume(2.5, 10, 90), 1e-6, "volume after the angle changed");
    await host.run("sketch.setDimension", { sketch: done.sketch, id: done.dimensions.angle, value: 120 });

    const timeline = (await host.run("document.get", {})).timeline.length;
    await assert.rejects(plug("fixSeamTeardrop", { body, face: `${hole.id}:cylinder` }), /not a full round hole/);
    await assert.rejects(plug("fixSeamTeardrop", { body, face: `${flat.id}:cylinder` }), /horizontal/);
    assert.equal((await host.run("document.get", {})).timeline.length, timeline, "the refusals left nothing");
    assert.deepEqual((await plug("suggest")).items, [], "not offered again");

    const doc = await host.run("document.get", {});
    assert.deepEqual((doc.featureGroups || []).map((g) => g.name), ["Seam teardrop Ø5 (R2.3)"]);
    assert.ok(doc.timeline.every((x) => x.state === "ok"), JSON.stringify(doc.timeline.map((x) => [x.id, x.state])));
    assert.deepEqual(sorted((await plug("scan", { body })).findings), sorted(before), "the seam teardrop adds no finding");
    await host.run("selection.set", { items: [] });
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((x) => !x.scratch), "no scratch tab left");
  }
});

test("tool options and zip-tie channels at sketch points through the plugin's commands", async (t) => {
  const host = createMcpHost({ url: URL });
  const plugin = ((await host.run("plugins.list", {})).plugins || []).find((p) => p.id === PLUGIN);
  if (!plugin || !plugin.ai || !(plugin.commands || []).some((c) => /addZipTieChannelsAtPoints$/.test(String(c.id || c)))) {
    t.skip("Print Advisor with addZipTieChannelsAtPoints is not loaded with AI commands on");
    return;
  }
  const plug = async (name, args = {}) => {
    const answer = await host.run("plugins.run", { command: P + name, args });
    return answer && typeof answer === "object" && "result" in answer ? answer.result : answer;
  };
  const volume = async (body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-options-sandbox");
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [60, 30, 15] })).createdBodies[0];
    const hole = await host.run("model.cylinder", { origin: [50, 15, -1], axis: [0, 0, 1], radius: 4, height: 17, operation: "cut" });
    await plug("setup", { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const sk = (await host.run("sketch.create", { plane: { body, face: `${body}:+z` } })).id;
    await host.run("sketch.addPoint", { sketch: sk, at: [10, 15] });
    await host.run("sketch.addPoint", { sketch: sk, at: [25, 15], construction: true });
    await host.run("sketch.finish", {});

    // options on a hole's tool items
    await host.run("selection.set", { items: [{ type: "face", body, face: `${hole.id}:cylinder` }] });
    const seam = (await plug("suggest")).items.find((i) => i.rule === "R2.3");
    assert.deepEqual(seam.options.map((o) => o.name), ["angle", "rotation", "doubleSided"]);
    const v0 = await volume(body);
    const made = await plug(seam.fixes[0].command, { ...seam.fixes[0].args, angle: 100, doubleSided: true });
    assert.equal(made.doubleSided, true);
    assert.ok((await volume(body)) < v0);
    await assert.rejects(plug("fixSeamTeardrop", { body, face: `${hole.id}:cylinder`, angle: 5 }), /not a full round hole|between 20 and 160/);

    // the sketch is offered for its feature and for its points, with the zip-tie fields
    await host.run("selection.set", { items: [{ type: "feature", id: sk }] });
    const offer = (await plug("suggest")).items;
    assert.deepEqual(offer.map((i) => [i.kind, i.rule, i.title]), [["tool", "R4.1", "Zip-tie channels at sketch points"]]);
    assert.deepEqual(offer[0].options.map((o) => o.name), ["width", "thickness", "bridge", "rotation"]);
    const point = (await host.run("sketch.get", { sketch: sk })).entities.find((e) => e.kind === "point").id;
    await host.run("selection.set", { items: [{ type: "entity", sketch: sk, id: point }] });
    assert.deepEqual((await plug("suggest")).items.map((i) => i.fixes[0].args), [{ sketch: sk, points: [point] }]);

    const v1 = await volume(body);
    const done = await plug(offer[0].fixes[0].command, { ...offer[0].fixes[0].args, width: 4 });
    assert.equal(done.name, "Zip-tie channels ×2 4×1.5 (R4.1)");
    closeTo(v1 - (await volume(body)), 2 * channelVolume(channelGeometry({ ...DEFAULT_ZIPTIE, width: 4 })), 1e-6, "two channels");
    const noPoints = (await host.run("sketch.create", { plane: { body, face: `${body}:+z` } })).id;
    await host.run("sketch.addCircle", { sketch: noPoints, center: [40, 15], radius: 1 });
    await host.run("sketch.finish", {});
    await assert.rejects(plug("addZipTieChannelsAtPoints", { sketch: noPoints }), /has no points/);
    await host.run("selection.set", { items: [] });
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((x) => !x.scratch), "no scratch tab left");
  }
});

test("editing an applied fix through the plugin's commands: edit item, apply, refusal leaves the timeline as it was", async (t) => {
  const host = createMcpHost({ url: URL });
  const plugin = ((await host.run("plugins.list", {})).plugins || []).find((p) => p.id === PLUGIN);
  if (!plugin || !plugin.ai || !(plugin.commands || []).some((c) => /editFix$/.test(String(c.id || c)))) {
    t.skip("Print Advisor with editFix is not loaded with AI commands on");
    return;
  }
  const plug = async (name, args = {}) => {
    const answer = await host.run("plugins.run", { command: P + name, args });
    return answer && typeof answer === "object" && "result" in answer ? answer.result : answer;
  };
  const volume = async (body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
  const groupNames = async () => ((await host.run("document.get", {})).featureGroups || []).map((g) => g.name);
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-edit-sandbox");
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [40, 30, 15] })).createdBodies[0];
    await plug("setup", { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const v0 = await volume(body);
    const made = await plug("addZipTieChannel", { body, face: `${body}:+z` });
    const v1 = await volume(body);

    await host.run("selection.set", { items: [{ type: "feature", id: made.cut }] });
    const item = (await plug("suggest")).items.find((i) => i.kind === "edit");
    assert.equal(item.title, `Edit: ${made.name}`);
    assert.deepEqual(item.options.map((o) => [o.name, o.default]), [["width", 3.5], ["thickness", 1.5], ["bridge", 2.5], ["rotation", 0]]);

    const edited = await plug(item.fixes[0].command, { ...item.fixes[0].args, width: 5, bridge: 3 });
    assert.equal(edited.name, "Zip-tie channel 5×1.5 (R4.1)");
    closeTo(v0 - (await volume(body)), channelVolume(channelGeometry({ ...DEFAULT_ZIPTIE, width: 5, bridge: 3 })), 1e-6, "edited channel");
    assert.deepEqual(await groupNames(), [edited.name]);

    const ids = async () => ((await host.run("document.get", {})).timeline || []).map((x) => `${x.id}:${x.state}`);
    const before = [await volume(body), await ids()];
    await assert.rejects(plug("editFix", { group: edited.group, width: 200 }), /does not fit/);
    assert.deepEqual([await volume(body), await ids()], before, "a refused edit leaves the timeline as it was");
    assert.deepEqual(await groupNames(), [edited.name]);
    assert.ok(v1 > 0);
    await host.run("selection.set", { items: [] });
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((x) => !x.scratch), "no scratch tab left");
  }
});

test("group data through the plugin's commands: stored on each fix, a renamed group stays editable by id and out of scans", async (t) => {
  const host = createMcpHost({ url: URL });
  const plugin = ((await host.run("plugins.list", {})).plugins || []).find((p) => p.id === PLUGIN);
  if (!plugin || !plugin.ai || !(plugin.commands || []).some((c) => /outlines$/.test(String(c.id || c)))) {
    t.skip("Print Advisor 0.2.0 is not loaded with AI commands on");
    return;
  }
  const plug = async (name, args = {}) => {
    const answer = await host.run("plugins.run", { command: P + name, args });
    return answer && typeof answer === "object" && "result" in answer ? answer.result : answer;
  };
  const volume = async (body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
  const groups = async () => (await host.run("document.get", {})).featureGroups || [];
  const findingIds = async (body) => (await plug("scan", { body })).findings.map((f) => f.id).sort();
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-group-data");
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [40, 30, 15] })).createdBodies[0];
    const flat = await host.run("model.cylinder", { origin: [6, -1, 7], axis: [0, 1, 0], radius: 2, height: 32, operation: "cut" });
    await plug("setup", { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const teardrop = await plug("fixTeardrop", { body, face: `${flat.id}:cylinder` });
    const baseline = await findingIds(body);
    const v0 = await volume(body);
    const made = await plug("addZipTieChannel", { body, face: `${body}:+z`, at: [25, 15, 15] });

    const stored = async (id) => {
      const file = JSON.parse((await host.run("document.getJson", {})).json);
      return file.featureGroups.find((g) => g.id === id).plugin.data;
    };
    assert.deepEqual(await stored(made.group), { v: 1, kind: "ziptie", rule: "R4.1" });
    assert.deepEqual(await stored(teardrop.group), { v: 1, kind: "teardrop", rule: "R2.2" });

    await host.run("timeline.renameGroup", { id: made.group, name: "cable A" });
    await host.run("selection.set", { items: [] });
    assert.deepEqual(await findingIds(body), baseline, "a renamed channel is still left alone by the scan");
    const [form] = (await plug("suggest", { group: made.group })).items;
    assert.equal(form.title, "Edit: cable A");
    assert.deepEqual(form.options.map((o) => [o.name, o.default]), [["width", 3.5], ["thickness", 1.5], ["bridge", 2.5], ["rotation", 0]]);

    const edited = await plug(form.fixes[0].command, { ...form.fixes[0].args, width: 5 });
    assert.equal(edited.name, "cable A", "the person's name is kept");
    closeTo(v0 - (await volume(body)), channelVolume(channelGeometry({ ...DEFAULT_ZIPTIE, width: 5 })), 1e-6, "edited channel");
    assert.deepEqual((await groups()).map((g) => g.name).sort(), ["Teardrop Ø4 (R2.2)", "cable A"]);
    assert.deepEqual(await stored(edited.group), { v: 1, kind: "ziptie", rule: "R4.1" });
    assert.equal((await plug("suggest", { group: edited.group })).items[0].options[0].default, 5, "the form follows the new group");
    await assert.rejects(plug("suggest", { group: made.group }), /not one of Print Advisor's fixes/);

    const [fixed] = (await plug("suggest", { group: teardrop.group })).items;
    assert.deepEqual([fixed.title, fixed.fixes], ["Edit: Teardrop Ø4 (R2.2)", []]);
    assert.match(fixed.detail, /no options/);

    // the app also keeps undo entries for the selection and the open sketch; the first one that changes the part takes the whole edit back
    const editedVolume = await volume(body);
    for (let i = 0; i < 5 && (await volume(body)) === editedVolume; i++) await host.run("edit.undo", {});
    assert.ok((await groups()).some((g) => g.id === made.group), "undo brings the old group back");
    closeTo(v0 - (await volume(body)), channelVolume(channelGeometry(DEFAULT_ZIPTIE)), 1e-6, "channel after undo");

    // control: without its group the same channel is no longer known as ours and does get reported
    await host.run("timeline.ungroup", { id: made.group });
    assert.notDeepEqual(await findingIds(body), baseline);
    await host.run("selection.set", { items: [] });
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((x) => !x.scratch), "no scratch tab left");
  }
});
