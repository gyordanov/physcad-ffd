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
  assert.deepEqual([...commands.keys()].sort(), ["addZipTieChannel", "addZipTieChannelsAtPoints", "editFix", "fixChamferBottom", "fixChamferUnderside", "fixCounterboreBridges", "fixFilletVertical", "fixRibThreads", "fixRoofBridge", "fixSeamTeardrop", "fixTeardrop", "open", "openScan", "outlines", "scan", "selectionState", "setup", "show", "suggest"]);
  for (const c of commands.values()) {
    assert.ok(c.title && c.description && typeof c.run === "function", c.id);
    if (c.params) assert.ok(JSON.stringify(c.params).length < 20 * 1024);
  }
  assert.deepEqual(toolbar.map((b) => b.command), ["open"]);
  assert.deepEqual(events, ["selectionChanged", "panelOpened", "panelClosed", "documentOpened"]);
});

test("build is deterministic", () => {
  execFileSync("node", ["scripts/build.mjs"], { cwd: root });
  const a = readFileSync(resolve(root, "main.js"), "utf8");
  execFileSync("node", ["scripts/build.mjs"], { cwd: root });
  assert.equal(readFileSync(resolve(root, "main.js"), "utf8"), a);
});

/** Runs the bundle against a stub of the app; `extra` adds to physcad.ui / physcad itself. */
function runBundle({ ui = {}, ...extra } = {}) {
  execFileSync("node", ["scripts/build.mjs"], { cwd: root });
  const app = { commands: new Map(), toolbar: [], events: {}, sent: [], opened: 0, open: false };
  const physcad = {
    commands: { register: (c) => app.commands.set(c.id, c), run: async (id) => (id === "selection.get" ? { selection: [] } : {}) },
    ui: {
      addToolbarButton: (b) => app.toolbar.push(b),
      openPanel: async () => void app.opened++,
      sendToPanel: async (_id, m) => app.open && (app.sent.push(m.type), true),
      toast: async () => true,
      ...ui,
    },
    events: { on: (n, fn) => (app.events[n] = fn) },
    tx: (s) => s,
    ...extra,
  };
  vm.runInNewContext(readFileSync(resolve(root, "main.js"), "utf8"), { physcad });
  return app;
}

test("every registered command's description fits the host's 500 characters, and none asks the host to group", () => {
  const { commands } = runBundle();
  for (const c of commands.values()) {
    assert.ok(c.description.length <= 500, `${c.id}: ${c.description.length} characters`);
    assert.match(c.description, /[.}]$/, `${c.id} ends as a sentence`);
    assert.equal(c.group, undefined, c.id);
  }
});

test("toolbar menu: only where the host has one, tips only where it takes them", () => {
  const view = { highlight: async () => {}, clearHighlight: async () => {} };
  assert.deepEqual(Object.keys(runBundle({ view }).toolbar[0]), ["command", "tip"]);
  const plain = runBundle({ view, ui: { supportsToolbarItems: true } }).toolbar[0];
  assert.deepEqual(Array.from(plain.items, (i) => [i.command, i.label, i.tip]), [["open", "Open panel", undefined], ["openScan", "Scan", undefined], ["outlines", "Show/hide outlines", undefined]]);
  const full = runBundle({ view, ui: { supportsToolbarItems: true, supportsToolbarItemTips: true } });
  assert.ok(full.toolbar[0].items.every((i) => i.tip));
  assert.ok(full.toolbar[0].items.every((i) => full.commands.has(i.command)));
  assert.deepEqual(Array.from(runBundle({ ui: { supportsToolbarItems: true } }).toolbar[0].items, (i) => i.command), ["open", "openScan"], "no outlines without physcad.view.highlight");
});

test("panel events: opening sends the selection's result, a scan request reaches an open panel, other panels are ignored", async () => {
  const app = runBundle();
  await app.events.selectionChanged();
  assert.deepEqual(app.sent, [], "closed panel");
  app.open = true;
  await app.events.panelOpened({ panel: "other" });
  assert.deepEqual(app.sent, []);
  await app.events.panelOpened({ panel: "panel" });
  assert.deepEqual(app.sent, ["ping", "suggest"]);
  await app.commands.get("openScan").run();
  assert.deepEqual([app.sent.at(-1), app.opened], ["scan", 1]);
});
