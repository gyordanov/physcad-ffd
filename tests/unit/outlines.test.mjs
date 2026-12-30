import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { RULE_COLORS, outlineSets } from "../../src/core/outlines.js";
import { createOutlines, recordBorders } from "../../src/app/outlines.js";

const EDGES = [
  { key: "f1:+y|f2:cylinder", faces: ["f1:+y", "f2:cylinder"] },
  { key: "f1:-y|f2:cylinder", faces: ["f1:-y", "f2:cylinder"] },
  { key: "f2:cylinder|f2:cylinder", faces: ["f2:cylinder", "f2:cylinder"] },
  { key: "f1:+x|f1:+y", faces: ["f1:+x", "f1:+y"] },
];
const FINDINGS = [{ rule: "R2.2", body: "f1", faces: ["f2:cylinder"] }, { rule: "R2.1", body: "f1", faces: [], edges: ["f1:+x|f1:+y"] }];

/** A view that keeps the sets like the app does, a storage, and a panel that is open or not. */
function stubs({ open = true, stored = null } = {}) {
  const s = { marks: new Map(), store: stored, open, calls: 0 };
  s.view = {
    highlight: async (edges, { set, color }) => {
      s.calls++;
      if (edges.length) s.marks.set(set, { color, edges: edges.map((e) => e.edge) });
      else s.marks.delete(set);
    },
    clearHighlight: async () => (s.calls++, s.marks.clear()),
  };
  s.storage = { get: async () => s.store, set: async (_k, v) => void (s.store = v) };
  s.outlines = createOutlines({ view: s.view, storage: s.storage, panel: { isOpen: async () => s.open } });
  return s;
}

async function borders() {
  const rec = recordBorders({ run: async () => ({ edges: EDGES }) });
  await rec.host.run("inspect.body", { body: "f1" });
  return rec.borders;
}

test("sets: a face is outlined by its borders without its own seam, edges as given, one colour per rule", async () => {
  const sets = Object.fromEntries(outlineSets(FINDINGS, await borders()).map((s) => [s.rule, s]));
  assert.deepEqual(sets["R2.2"].edges.map((e) => e.edge), [EDGES[0].key, EDGES[1].key]);
  assert.deepEqual(sets["R2.1"].edges, [{ body: "f1", edge: "f1:+x|f1:+y" }]);
  assert.deepEqual(sets["R3.1"].edges, []);
  assert.equal(new Set(Object.values(RULE_COLORS)).size, Object.keys(RULE_COLORS).length);
});

test("panel.js shows the same colours", () => {
  const code = readFileSync(resolve(import.meta.dirname, "../../panel.js"), "utf8");
  assert.deepEqual(JSON.parse(/RULE_COLORS = (\{.*?\});/.exec(code)[1]), { ...RULE_COLORS });
});

test("drawn with the panel open, replaced by the next scan, gone when forgotten", async () => {
  const s = stubs();
  await s.outlines.show(FINDINGS, await borders());
  assert.deepEqual([...s.marks.keys()].sort(), ["R2.1", "R2.2"]);
  assert.equal(s.marks.get("R2.2").color, RULE_COLORS["R2.2"]);
  await s.outlines.show([FINDINGS[1]], await borders());
  assert.deepEqual([...s.marks.keys()], ["R2.1"]);
  await s.outlines.forget();
  assert.equal(s.marks.size, 0);
});

test("a closed panel draws nothing, and a clear during a draw wins", async () => {
  const s = stubs({ open: false });
  await s.outlines.show(FINDINGS, await borders());
  assert.equal(s.calls, 0);
  s.open = true;
  const drawing = s.outlines.show(FINDINGS, await borders());
  await new Promise((r) => setImmediate(r));
  await Promise.all([drawing, s.outlines.forget()]);
  assert.equal(s.marks.size, 0);
});

test("the switch is remembered and redraws the last scan; a host without highlight refuses it", async () => {
  const s = stubs({ stored: false });
  await s.outlines.show(FINDINGS, await borders());
  assert.equal(s.marks.size, 0);
  assert.equal(await s.outlines.toggle(), true);
  assert.deepEqual([s.marks.size, s.store], [2, true]);
  assert.equal(await s.outlines.toggle(false), false);
  assert.deepEqual([s.marks.size, s.store], [0, false]);
  const old = createOutlines({ view: undefined, storage: undefined, panel: { isOpen: async () => true } });
  await old.show(FINDINGS, await borders());
  await assert.rejects(old.toggle(), /cannot draw outlines/);
});
