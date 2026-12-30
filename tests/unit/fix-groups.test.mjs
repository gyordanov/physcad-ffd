import { test } from "node:test";
import assert from "node:assert/strict";
import { fixData, fixOfGroup, personalName } from "../../src/core/fix-groups.js";
import { editableGroups } from "../../src/core/readback.js";
import { featureOwners } from "../../src/core/overhang.js";
import { groupFix, readDocument } from "../../src/host/fix-groups.js";
import { createPluginHost } from "../../src/host/plugin-host.js";
import { suggest } from "../../src/app/actions.js";

test("a group is a fix by its data, else by its name", () => {
  assert.deepEqual(fixData("ziptie", "R4.1"), { v: 1, kind: "ziptie", rule: "R4.1" });
  assert.deepEqual(fixOfGroup({ name: "cable A", data: fixData("ziptie", "R4.1") }), { kind: "ziptie", rule: "R4.1" });
  for (const [name, kind, rule] of [
    ["Zip-tie channels ×3 3.5×1.5 (R4.1)", "zipTiePoints", "R4.1"], ["Rib threads M3 (R5.4)", "ribthreads", "R5.4"], ["Seam teardrop Ø5 (R2.3)", "seamTeardrop", "R2.3"],
    ["Teardrop Ø4 (R2.2)", "teardrop", "R2.2"], ["Roof bridge Ø10 (R2.2)", "roof", "R2.2"], ["Counterbore bridges Ø4 (R3.5)", "counterbore", "R3.5"],
  ]) assert.deepEqual(fixOfGroup({ name, data: null }), { kind, rule }, name);
  assert.equal(fixOfGroup({ name: "Group 1" }), null);
  assert.deepEqual(fixOfGroup({ name: "x", data: { v: 1, kind: "toString", rule: "R9.1" } }), { kind: null, rule: "R9.1" });
  assert.equal(fixOfGroup({ name: "x", data: { v: 1, kind: "ziptie" } }), null);
});

test("a renamed group with data stays editable and stays the owner of its features", () => {
  const doc = { timeline: [], featureGroups: [{ id: "g1", name: "cable A", features: ["f2", "f3"], data: fixData("ziptie", "R4.1") }, { id: "g2", name: "vent", features: ["f4"], data: fixData("roof", "R2.2") }, { id: "g3", name: "mine", features: ["f5"] }] };
  assert.deepEqual(editableGroups(doc, ["f3", "f4", "f5"]).map((g) => [g.id, g.kind]), [["g1", "ziptie"]]);
  assert.deepEqual([...featureOwners(doc)], [["f2", "R4.1"], ["f3", "R4.1"], ["f4", "R2.2"]]);
});

test("an edit keeps a person's name; the recipe's own name follows the sizes", () => {
  for (const [kind, name] of [["ziptie", "Zip-tie channel 3.5×1.5 (R4.1)"], ["zipTiePoints", "Zip-tie channels ×2 4×1.5 (R4.1)"], ["ribthreads", "Rib threads 1/4-20 (R5.4)"], ["seamTeardrop", "Seam teardrop Ø5.2 (R2.3)"]]) {
    assert.equal(personalName(kind, name), undefined, name);
  }
  for (const [kind, name] of [["ziptie", "cable A"], ["seamTeardrop", "Seam teardrop left (R2.3)"], ["ribthreads", "Rib threads left (R5.4)"]]) assert.equal(personalName(kind, name), name);
});

test("host adapters: the plugin stores and reads group data, a host without physcad.timeline groups by command", async () => {
  const calls = [];
  const groups = [{ id: "g1", name: "A", features: ["f1"] }, { id: "g2", name: "other", features: ["f2"] }];
  const commands = { run: async (id, args) => (calls.push([id, args]), id === "document.get" ? { featureGroups: groups } : { group: "g7" }) };
  const modern = createPluginHost({ commands, timeline: { group: async (ids, opts) => (calls.push([ids, opts]), "g9"), groups: async () => [{ id: "g1", data: fixData("roof", "R2.2") }] } });
  const fix = { ids: ["f1"], name: "A", kind: "roof", rule: "R2.2" };
  assert.equal(await groupFix(modern, fix), "g9");
  assert.deepEqual(calls.pop(), [["f1"], { name: "A", data: { v: 1, kind: "roof", rule: "R2.2" } }]);
  assert.deepEqual((await readDocument(modern)).featureGroups, [{ ...groups[0], data: { v: 1, kind: "roof", rule: "R2.2" } }, groups[1]]);
  const old = createPluginHost({ commands });
  assert.equal(await groupFix(old, fix), "g7");
  assert.deepEqual(calls.pop(), ["timeline.group", { ids: ["f1"], name: "A" }]);
  assert.deepEqual((await readDocument(old)).featureGroups, groups);
});

test("suggest with a group: a fix without options says so, an unreadable one says why, a foreign group is an error", async () => {
  const doc = { timeline: [], featureGroups: [{ id: "g1", name: "Teardrop Ø4 (R2.2)", features: ["f2"] }, { id: "g2", name: "Seam teardrop Ø5 (R2.3)", features: ["f3"] }, { id: "g3", name: "Group 3", features: ["f4"] }] };
  const host = { run: async (id) => (assert.equal(id, "document.get", "the selection is not looked at"), doc) };
  const [item] = (await suggest(host, { group: "g1" })).items;
  assert.deepEqual([item.kind, item.title, item.fixes, item.options], ["edit", "Edit: Teardrop Ø4 (R2.2)", [], []]);
  assert.match(item.detail, /no options/);
  assert.match((await suggest(host, { group: "g2" })).items[0].detail, /cannot be changed here: .*no sketch/);
  await assert.rejects(suggest(host, { group: "g3" }), /not one of Print Advisor's fixes/);
});
