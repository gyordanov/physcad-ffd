// Runs panel.js against a minimal page and a stub of physcad: which form shows, and when the panel asks for items itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

const CODE = readFileSync(resolve(import.meta.dirname, "../../panel.js"), "utf8");
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

function element(tag) {
  const el = { tag, children: [], dataset: {}, style: {}, listeners: {}, textContent: "" };
  el.append = (...c) => void el.children.push(...c);
  el.replaceChildren = (...c) => void (el.children = c);
  el.addEventListener = (n, fn) => void (el.listeners[n] = fn);
  el.setAttribute = (k, v) => void (el[k] = v);
  return el;
}
const textOf = (el) => [el.textContent, ...el.children.map(textOf)].join(" ");
const buttons = (el) => [...(el.tag === "button" ? [el] : []), ...el.children.flatMap(buttons)];

const editItem = (group, fixes = true) => ({
  id: `edit:${group}`, kind: "edit", rule: "R4.1", title: `Edit: fix ${group}`, detail: fixes ? "Change the options" : "This fix has no options to change here.",
  faces: [], options: [], fixes: fixes ? [{ id: "editFix", title: "Apply changes", command: "editFix", args: { group }, recommended: true }] : [],
});
const holeItem = { id: "R2.2:f1:f2", kind: "finding", rule: "R2.2", title: "Horizontal round hole", detail: "", body: "f1", faces: ["f2"], fixes: [] };

function openPanel({ group = null, noOptions = false, refusal = null, storage = null, view = { highlight() {} } } = {}) {
  const ids = new Map();
  const timers = new Map();
  const p = { calls: [], events: {}, timers, el: (id) => ids.get(id) || (ids.set(id, element("div")), ids.get(id)) };
  const answers = {
    suggest: ({ group: g }) => ({ selection: [], items: g ? [editItem(g, !noOptions)] : [] }),
    scan: () => ({ findings: [{ ...holeItem }], profile: { layer: 0.2, nozzle: 0.4, up: [0, 0, 1] } }),
    editFix: () => {
      if (refusal) throw new Error(refusal);
      return { changed: true, replaced: "g1", group: "g2" };
    },
    "selection.get": () => ({ selection: [] }),
    outlines: () => ({}),
  };
  const physcad = {
    panel: { id: "panel", group, onMessage: (fn) => (p.message = fn) },
    commands: { run: async (id, args) => (p.calls.push([id, { ...args }]), answers[id](args)) },
    events: { on: (n, fn) => (p.events[n] = fn) },
    storage: { get: async () => storage },
    ui: { toast: async () => true },
    view,
  };
  let nextTimer = 0;
  const context = {
    physcad, document: { getElementById: p.el, createElement: element },
    setTimeout: (fn) => (timers.set(++nextTimer, fn), nextTimer), clearTimeout: (id) => timers.delete(id),
  };
  vm.runInNewContext(CODE, context);
  p.selection = () => textOf(p.el("selection"));
  p.press = (title) => buttons(p.el("selection")).find((b) => b.textContent === title).listeners.click();
  p.asked = (id) => p.calls.filter((c) => c[0] === id).map((c) => c[1]);
  return p;
}

test("opened on a fix: its form shows with nothing selected, and a push for the selection does not replace it", async () => {
  const p = openPanel({ group: { id: "g1", name: "fix", features: ["f5", "f6"], data: null } });
  await settle();
  assert.deepEqual(p.asked("suggest"), [{ group: "g1" }]);
  assert.match(p.selection(), /Editing .*Edit: fix g1/);
  p.message({ type: "suggest", seq: 1, selection: [], items: [holeItem] });
  assert.match(p.selection(), /Edit: fix g1/);
});

test("the form stays for the fix's own features and an empty pick, and gives way to anything else", async () => {
  const p = openPanel({ group: { id: "g1", features: ["f5"] } });
  await settle();
  p.events.selectionChanged({ picks: [{ type: "feature", id: "g1" }] });
  p.events.selectionChanged({ picks: [{ type: "feature", id: "f5" }] });
  p.events.selectionChanged({ picks: [] });
  p.message({ type: "suggest", seq: 1, selection: [], items: [] });
  assert.match(p.selection(), /Edit: fix g1/);
  p.events.selectionChanged({ picks: [{ type: "face", body: "f1", face: "f2" }] });
  p.message({ type: "suggest", seq: 2, selection: [], items: [holeItem] });
  assert.match(p.selection(), /Selection .*Horizontal round hole/);
});

test("after Apply the form follows the new group, whatever the rebuild did to the selection", async () => {
  const p = openPanel({ group: { id: "g1", features: ["f5"] } });
  await settle();
  const applied = p.press("Apply changes");
  p.events.selectionChanged({ picks: [{ type: "feature", id: "g2" }] });
  await applied;
  await settle();
  p.events.selectionChanged({ picks: [{ type: "feature", id: "g2" }] });
  assert.deepEqual(p.asked("suggest").at(-1), { group: "g2" });
  assert.match(p.selection(), /Edit: fix g2/);
});

test("a refused fix keeps its message and the form as it is: no rescan, no new form", async () => {
  const p = openPanel({ group: { id: "g1", features: ["f5"] }, refusal: "The channel does not fit" });
  await settle();
  const before = p.calls.length;
  await p.press("Apply changes");
  await settle();
  assert.equal(p.el("status").textContent, "The channel does not fit");
  assert.deepEqual(p.calls.slice(before).map((c) => c[0]), ["editFix"]);
  assert.match(p.selection(), /Edit: fix g1/);
});

test("a fix without options says so and has no button", async () => {
  const p = openPanel({ group: { id: "g1", features: [] }, noOptions: true });
  await settle();
  assert.match(p.selection(), /no options/);
  assert.deepEqual(buttons(p.el("selection")), []);
});

test("without a push the panel asks for itself after a wait; a push in time makes that unnecessary; nothing polls", async () => {
  const p = openPanel();
  await settle();
  assert.deepEqual(p.asked("suggest"), [], "waits for the main script first");
  assert.equal(p.timers.size, 1);
  p.message({ type: "suggest", seq: 1, selection: [], items: [holeItem] });
  assert.equal(p.timers.size, 0);
  p.events.selectionChanged({ picks: [{ type: "body", body: "f1" }] });
  [...p.timers.values()][0]();
  await settle();
  assert.deepEqual(p.asked("suggest"), [{}]);
  assert.equal(p.timers.size, 0);
});

test("messages: scan and changed rescan; outlines switch shows the remembered state and is hidden without highlight", async () => {
  const p = openPanel({ storage: false });
  await settle();
  assert.equal(p.el("outlines").value, "off");
  assert.equal(p.asked("scan").length, 1);
  p.message({ type: "scan" });
  p.message({ type: "changed" });
  p.message({ type: "ping" });
  await settle();
  assert.equal(p.asked("scan").length, 3);
  assert.equal(p.el("findings").children[0].style.borderLeftColor, "#e0218a");
  p.message({ type: "outlines", on: true });
  assert.equal(p.el("outlines").value, "on");
  p.el("outlines").value = "off";
  p.el("outlines").listeners.change();
  assert.deepEqual(p.asked("outlines"), [{ on: false }]);
  const old = openPanel({ view: null });
  await settle();
  assert.equal(old.el("outlines-row").hidden, true);
});
