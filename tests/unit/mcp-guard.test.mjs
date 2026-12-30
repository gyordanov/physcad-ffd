import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost, GuardError } from "../../src/host/mcp-http.js";

const OWN = "plugin.com.platformis.print-advisor.";

// A stub app: records every tool call; tab_list answers with the given active tab.
function stubApp(initial) {
  const calls = [];
  const app = { calls, active: initial };
  const orig = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    const { params } = JSON.parse(init.body);
    calls.push(params.name);
    const value =
      params.name === "tab_list"
        ? { active: app.active, tabs: [{ id: "t1", scratch: false }, ...(calls.includes("document_new") ? [{ id: "t2", scratch: true }] : [])] }
        : params.name === "document_new"
          ? { tab: "t2", scratch: true }
          : { ok: true };
    return { text: async () => JSON.stringify({ result: { content: [{ type: "text", text: JSON.stringify(value) }] } }) };
  };
  app.restore = () => (globalThis.fetch = orig);
  return app;
}

test("plugins.list is read-only; other plugins.* commands stay forbidden", async () => {
  const app = stubApp("t1");
  try {
    const host = createMcpHost();
    await host.run("plugins.list", {});
    assert.deepEqual(app.calls, ["plugins_list"]);
    for (const c of ["plugins.devLoad", "plugins.reload", "plugins.unload"]) {
      await assert.rejects(() => host.run(c, {}), (e) => e instanceof GuardError && /forbidden/.test(e.message));
    }
    assert.deepEqual(app.calls, ["plugins_list"]);
  } finally {
    app.restore();
  }
});

test("plugins.run: own commands only, never open, and only with the scratch tab active", async () => {
  const app = stubApp("t1");
  try {
    const host = createMcpHost();
    await assert.rejects(() => host.run("plugins.run", { command: OWN + "scan" }), /No scratch tab/);
    await host.createScratch("guard");
    await assert.rejects(() => host.run("plugins.run", { command: OWN + "scan" }), /not scratch tab/);
    app.active = "t2";
    await host.run("plugins.run", { command: OWN + "scan", args: {} });
    assert.equal(app.calls.at(-1), "plugins_run");
    for (const command of [OWN + "open", OWN + "openScan", OWN + "outlines", "plugin.other.plugin.scan", "document.save", undefined]) {
      await assert.rejects(() => host.run("plugins.run", { command }), (e) => e instanceof GuardError && /limited to/.test(e.message));
    }
  } finally {
    app.restore();
  }
});
