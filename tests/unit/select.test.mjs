import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSelection, faceNamesOf, bodiesToAnalyse, matchFindings } from "../../src/core/select.js";
import { suggest } from "../../src/app/actions.js";
import { createSelectionFeed } from "../../src/app/selection-feed.js";

// Selection entries as selection.get returns them: faces {type,body,face}, edges {type,body,edge:"faceA|faceB"}.
const hole = { id: "R2.2:f1:f2:cylinder", rule: "R2.2", body: "f1", faces: ["f2:cylinder"], title: "t", detail: "d", fixes: [{ id: "teardrop" }, { id: "roof" }] };
const bore = { id: "R3.5:f1:f3:cylinder", rule: "R3.5", body: "f1", faces: ["f3:cylinder", "f3:+z"], title: "t", detail: "d", fixes: [{ id: "counterbore" }] };
const findings = [hole, bore];
const sel = (...e) => normalizeSelection({ selection: e });
const ids = (s) => matchFindings(findings, s).map((f) => f.id);

test("normalize: faces, edges and bodies; entries without a body are dropped", () => {
  assert.deepEqual(
    sel({ type: "face", body: "f1", face: "f1:-y" }, { type: "edge", body: "f1", edge: "f1:-y|f2:cylinder" }, { type: "body", body: "f1" }, { type: "face" }),
    [{ type: "face", body: "f1", face: "f1:-y" }, { type: "edge", body: "f1", edge: "f1:-y|f2:cylinder" }, { type: "body", body: "f1" }]
  );
  assert.deepEqual(normalizeSelection(undefined), []);
});

test("an edge key names both faces; a body entry names none", () => {
  assert.deepEqual(faceNamesOf({ type: "edge", body: "f1", edge: "f1:+z|f3:cylinder" }), ["f1:+z", "f3:cylinder"]);
  assert.deepEqual(bodiesToAnalyse(sel({ type: "body", body: "f1" })), []);
});

test("hole wall and its rim edge pick the hole finding", () => {
  assert.deepEqual(ids(sel({ type: "face", body: "f1", face: "f2:cylinder" })), [hole.id]);
  assert.deepEqual(ids(sel({ type: "edge", body: "f1", edge: "f1:-y|f2:cylinder" })), [hole.id]);
});

test("counterbore wall, ceiling and rim edges pick the R3.5 finding", () => {
  assert.deepEqual(ids(sel({ type: "face", body: "f1", face: "f3:cylinder" })), [bore.id]);
  assert.deepEqual(ids(sel({ type: "face", body: "f1", face: "f3:+z" })), [bore.id]);
  assert.deepEqual(ids(sel({ type: "edge", body: "f1", edge: "f1:-z|f3:cylinder" })), [bore.id]);
  assert.deepEqual(ids(sel({ type: "edge", body: "f1", edge: "f2:cylinder|f3:+z" })).sort(), [bore.id, hole.id].sort());
});

test("plain faces, box edges, other bodies and whole bodies pick nothing", () => {
  assert.deepEqual(ids(sel({ type: "face", body: "f1", face: "f1:-y" })), []);
  assert.deepEqual(ids(sel({ type: "edge", body: "f1", edge: "f1:-x|f1:-y" })), []);
  assert.deepEqual(ids(sel({ type: "face", body: "f9", face: "f2:cylinder" })), []);
  assert.deepEqual(ids(sel({ type: "body", body: "f1" })), []);
});

// Stub of the app for a 40x20x20 box with a D6 hole along Y (shapes as inspect.body returns them).
function stubHost(selection) {
  const cyl = { surface: "cylinder", internal: true, radius: 3, name: "f2:cylinder", axis: { origin: [20, -1, 10], dir: [0, 1, 0] } };
  const circ = (key, y, a, b) => ({ key, curve: "circle", length: 2 * Math.PI * 3, midpoint: [20, y, 7], faces: [a, b] });
  const edges = [circ("f1:-y|f2:cylinder", 0, "f1:-y", "f2:cylinder"), circ("f1:+y|f2:cylinder", 20, "f1:+y", "f2:cylinder")];
  const planes = [{ name: "f1:-y", surface: "plane", normal: [0, -1, 0] }, { name: "f1:+y", surface: "plane", normal: [0, 1, 0] }];
  const calls = [];
  return {
    calls,
    async run(command, args) {
      calls.push(command);
      if (command === "selection.get") return { selection, components: [], hover: null };
      if (command === "parameters.list") return { parameters: [] };
      if (command === "inspect.body") {
        if (args.faces && args.faces.surface === "cylinder") return { faces: [cyl], edges };
        if (args.faces && args.faces.names && args.faces.names[0] === "f2:cylinder") return { faces: [cyl], edges };
        return { faces: planes.filter((p) => args.faces.names.includes(p.name)), edges: [] };
      }
      throw new Error(`unexpected ${command}`);
    },
  };
}

test("suggest: hole wall and rim edge give the R2.2 item with both fixes; a box face gives none", async () => {
  for (const pick of [{ type: "face", body: "f1", face: "f2:cylinder" }, { type: "edge", body: "f1", edge: "f1:+y|f2:cylinder" }]) {
    const r = await suggest(stubHost([pick]));
    assert.deepEqual(r.items.map((i) => i.id), ["R2.2:f1:f2:cylinder"]);
    assert.deepEqual(r.items[0].fixes.map((f) => f.id), ["teardrop", "roof"]);
  }
  assert.deepEqual((await suggest(stubHost([{ type: "face", body: "f1", face: "f1:-y" }]))).items, []);
});

test("suggest: empty selection and a body selection analyse nothing and do not fail", async () => {
  for (const s of [[], [{ type: "body", body: "f1" }]]) {
    const host = stubHost(s);
    assert.deepEqual((await suggest(host)).items, []);
    assert.deepEqual(host.calls, ["selection.get"]);
  }
});

test("feed: records the event, sends the items, and reports a closed panel", async () => {
  const sent = [];
  const feed = createSelectionFeed({ host: stubHost([{ type: "face", body: "f1", face: "f2:cylinder" }]), send: async (m) => sent.push(m), now: () => 42 });
  await feed.onSelectionChanged();
  assert.deepEqual(feed.state(), { events: 1, at: 42, selection: [{ type: "face", body: "f1", face: "f2:cylinder" }], itemIds: ["R2.2:f1:f2:cylinder"], sent: true, error: null });
  assert.equal(sent[0].type, "suggest");
  const closed = createSelectionFeed({ host: stubHost([]), send: async () => { throw new Error("no panel"); } });
  await closed.onSelectionChanged();
  assert.equal(closed.state().sent, false);
  assert.match(closed.state().error, /no panel/);
});

test("feed: a closed panel only counts the event; opening computes the current selection", async () => {
  const host = stubHost([{ type: "face", body: "f1", face: "f2:cylinder" }]);
  const sent = [];
  let open = false;
  const feed = createSelectionFeed({ host, send: async (m) => open && (sent.push(m), true), isOpen: async () => open, now: () => 42 });
  await feed.onSelectionChanged();
  assert.deepEqual(host.calls, [], "nothing is read");
  assert.deepEqual(feed.state(), { events: 1, at: 42, selection: [], itemIds: [], sent: false, error: null });
  open = true;
  await feed.push();
  assert.deepEqual([feed.state().events, feed.state().itemIds, feed.state().sent], [1, ["R2.2:f1:f2:cylinder"], true]);
  assert.deepEqual(sent.map((m) => m.items.map((i) => i.id)), [["R2.2:f1:f2:cylinder"]]);
});

test("feed: a newer selection supersedes the one being computed, and a reloaded plugin's messages count as newer", async () => {
  const sent = [];
  const send = async (m) => (sent.push(m), true);
  const feed = createSelectionFeed({ host: stubHost([]), send, now: () => 100 });
  await Promise.all([feed.onSelectionChanged(), feed.onSelectionChanged()]);
  assert.deepEqual([sent.length, feed.state().events], [1, 2]);
  await createSelectionFeed({ host: stubHost([]), send, now: () => 5000 }).push();
  assert.ok(sent[1].seq > sent[0].seq);
});

test("feed: a panel that closes while the items are computed is not reported as reached", async () => {
  const feed = createSelectionFeed({ host: stubHost([]), send: async () => false });
  await feed.onSelectionChanged();
  assert.deepEqual([feed.state().sent, feed.state().error], [false, null]);
});
