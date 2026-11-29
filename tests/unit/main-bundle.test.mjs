import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

const root = resolve(import.meta.dirname, "../..");

test("build output is a single script with no module syntax that registers the commands", () => {
  execFileSync("node", ["scripts/build.mjs"], { cwd: root });
  const code = readFileSync(resolve(root, "main.js"), "utf8");
  assert.doesNotMatch(code, /^\s*(import|export)\s/m);
  assert.doesNotMatch(code, /\brequire\(/);
  new vm.Script(code);

  const commands = new Map();
  const toolbar = [];
  const events = [];
  const physcad = {
    commands: { register: (c) => commands.set(c.id, c), run: async () => ({}) },
    ui: { addToolbarButton: (b) => toolbar.push(b), openPanel() {}, sendToPanel() {} },
    events: { on: (n) => events.push(n) },
    tx: (s) => s,
  };
  vm.runInNewContext(code, { physcad });
  assert.deepEqual([...commands.keys()].sort(), ["addZipTieChannel", "addZipTieChannelsAtPoints", "editFix", "fixChamferBottom", "fixChamferUnderside", "fixCounterboreBridges", "fixFilletVertical", "fixRibThreads", "fixRoofBridge", "fixSeamTeardrop", "fixTeardrop", "open", "scan", "selectionState", "setup", "show", "suggest"]);
  for (const c of commands.values()) {
    assert.ok(c.title && c.description && typeof c.run === "function", c.id);
    if (c.params) assert.ok(JSON.stringify(c.params).length < 20 * 1024);
  }
  assert.deepEqual(toolbar.map((b) => b.command), ["open"]);
  assert.deepEqual(events, ["selectionChanged"]);
});

test("build is deterministic", () => {
  execFileSync("node", ["scripts/build.mjs"], { cwd: root });
  const a = readFileSync(resolve(root, "main.js"), "utf8");
  execFileSync("node", ["scripts/build.mjs"], { cwd: root });
  assert.equal(readFileSync(resolve(root, "main.js"), "utf8"), a);
});
