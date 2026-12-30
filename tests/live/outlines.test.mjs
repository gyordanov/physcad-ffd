// Outline edges of a real scan over MCP (scratch tab only): every finding gets edges from what the scan itself read. Nothing is drawn.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import { setup, scan } from "../../src/app/actions.js";
import { recordBorders } from "../../src/app/outlines.js";
import { outlineSets } from "../../src/core/outlines.js";

test("each rule's findings are outlined by existing edges around their faces", async () => {
  const host = createMcpHost({ url: process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp" });
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch("ffd-outlines");
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    const body = (await host.run("model.box", { origin: [0, 0, 0], size: [60, 30, 24] })).createdBodies[0];
    const shelf = (await host.run("model.box", { origin: [0, -6, 15], size: [60, 6, 5] })).createdBodies[0];
    await host.run("model.boolean", { operation: "union", target: body, tools: [shelf] });
    const hole = await host.run("model.cylinder", { origin: [-1, 15, 12], axis: [1, 0, 0], radius: 3, height: 20, operation: "cut" });
    await host.run("model.cylinder", { origin: [48, 15, -1], axis: [0, 0, 1], radius: 2, height: 26, operation: "cut" });
    await host.run("model.cylinder", { origin: [48, 15, -1], axis: [0, 0, 1], radius: 4, height: 5, operation: "cut" });

    const recorded = recordBorders(host);
    const { findings } = await scan(recorded.host, { body });
    const sets = Object.fromEntries(outlineSets(findings, recorded.borders).map((s) => [s.rule, s.edges.map((e) => e.edge)]));
    const real = new Map((await host.run("inspect.body", { body })).edges.map((e) => [e.key, e]));
    for (const [rule, edges] of Object.entries(sets)) {
      assert.ok(edges.length, `${rule} has edges`);
      assert.ok(edges.every((e) => real.has(e)), `${rule}: ${edges.join(", ")}`);
    }
    assert.ok(sets["R2.2"].every((e) => real.get(e).faces.includes(`${hole.id}:cylinder`)));
    assert.equal(sets["R2.2"].length, 2, "both rims of the blind hole");
    const alone = recordBorders(host);
    const holesOnly = (await scan(alone.host, { body, rules: ["R2.2"] })).findings;
    assert.deepEqual(outlineSets(holesOnly, alone.borders).find((s) => s.rule === "R2.2").edges.map((e) => e.edge).sort(), [...sets["R2.2"]].sort(), "a scan of one rule reads enough by itself");
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((t) => !t.scratch), "no scratch tab left");
  }
});
