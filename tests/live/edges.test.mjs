// R2.1 edge treatment against the real PhysCAD over MCP (scratch tab only), through the plugin's action code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import { setup, scan, suggest, show, fixFilletVertical, fixChamferBottom, fixTeardrop, fixRoofBridge, fixCounterboreBridges, fixRibThreads } from "../../src/app/actions.js";

const URL = process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp";
const closeTo = (actual, expected, relTol, what) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${what}: ${actual} vs ${expected} (tol ${relTol})`);
const volume = async (host, body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
const timelineIds = async (host) => (await host.run("document.get", {})).timeline.map((t) => t.id);
const edgeFindings = (res) => res.findings.filter((f) => f.rule === "R2.1");
const byKind = (res, kind) => edgeFindings(res).find((f) => f.id.endsWith(`:${kind}`));
// corners of a (1 - pi/4) r^2 section removed per vertical edge
const filletVolume = (r, length, n = 4) => n * (1 - Math.PI / 4) * r * r * length;

async function inScratch(name, fn) {
  const host = createMcpHost({ url: URL });
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch(name);
    await fn(host);
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((t) => !t.scratch), "no scratch tab left");
  }
}

const newBox = async (host, size = [60, 30, 30]) => (await host.run("model.box", { origin: [0, 0, 0], size })).createdBodies[0];

async function assertSound(host, body) {
  assert.equal((await host.run("inspect.body", { body, summary: true })).valid, true);
  const doc = await host.run("document.get", {});
  assert.ok(doc.timeline.every((t) => t.state === "ok"), JSON.stringify(doc.timeline.map((t) => [t.id, t.state])));
  return doc;
}

test("plain box: both findings; fillet fix rounds 4 edges, then the chamfer loop (with arcs) is done; rescan clean", async () => {
  await inScratch("ffd-edges-box", async (host) => {
    const body = await newBox(host);
    const setupRes = await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    assert.deepEqual(setupRes.sizes, { fillet: 2, chamfer: 0.6 });
    const params = (await host.run("parameters.list", {})).parameters;
    for (const [name, value] of [["ffd_fillet", "2"], ["ffd_chamfer", "0.6"]]) {
      const p = params.find((x) => x.name === name);
      assert.ok(p && p.category === "Print" && Number(p.value) === Number(value), `${name}: ${JSON.stringify(p)}`);
    }

    const first = await scan(host, {});
    assert.deepEqual(first.findings.map((f) => f.id), [`R2.1:${body}:vertical`, `R2.1:${body}:bottom`]);
    const [vertical, bottom] = first.findings;
    assert.equal(vertical.title, "Round vertical edges");
    assert.equal(vertical.edges.length, 4);
    assert.match(vertical.detail, /4 sharp vertical edges/);
    assert.equal(vertical.fix.command, "fixFilletVertical");
    assert.equal(bottom.title, "Chamfer bottom edges");
    assert.equal(bottom.edges.length, 4);
    assert.ok(bottom.edges.every((k) => k.includes("-z")), `bottom edges: ${bottom.edges}`);
    assert.equal(bottom.fix.command, "fixChamferBottom");

    // show highlights every edge of the finding
    assert.deepEqual(await show(host, { body, faces: [], edges: vertical.edges }), { selected: 4 });
    assert.equal((await host.run("selection.get", {})).selection.filter((s) => s.type === "edge").length, 4);
    await host.run("selection.set", { items: [] });

    const v0 = await volume(host, body);
    const ids0 = await timelineIds(host);
    const fillet = await fixFilletVertical(host, vertical.fix.args);
    assert.equal(fillet.name, "Fillet vertical edges (R2.1)");
    assert.equal(fillet.edges.length, 4);
    assert.equal(fillet.parameter, "ffd_fillet");
    closeTo(v0 - (await volume(host, body)), filletVolume(2, 30), 1e-4, "four vertical fillets R2");
    const doc = await assertSound(host, body);
    const feature = doc.timeline.find((t) => t.id === fillet.feature);
    assert.equal(feature.name, "Fillet vertical edges (R2.1)");
    assert.equal((await timelineIds(host)).length, ids0.length + 1, "exactly one feature added");

    const afterFillet = await scan(host, { body });
    assert.equal(byKind(afterFillet, "vertical"), undefined, "rescan: vertical edges are done");
    const bottom2 = byKind(afterFillet, "bottom");
    assert.equal(bottom2.edges.length, 8, "the loop now has four lines and four arcs");

    const v1 = await volume(host, body);
    const chamfer = await fixChamferBottom(host, bottom2.fix.args);
    assert.equal(chamfer.name, "Chamfer bottom edges (R2.1)");
    assert.equal(chamfer.edges.length, 8);
    assert.equal(chamfer.parameter, "ffd_chamfer");
    assert.ok(v1 - (await volume(host, body)) > 0.5 * 0.5 * 0.6 * 0.6 * 2 * 100, "the chamfer removed material");
    await assertSound(host, body);
    assert.deepEqual(edgeFindings(await scan(host, { body })), [], "rescan is clean for both kinds");

    // both features follow their document parameters
    await host.run("parameters.set", { name: "ffd_fillet", value: "3", unit: "mm", compact: true });
    assert.ok((await volume(host, body)) < v1, "a bigger radius removes more");
    await assertSound(host, body);
  });
});

test("print direction -Z: the +z face is the bed, the chamfer lands there", async () => {
  await inScratch("ffd-edges-flip", async (host) => {
    const body = await newBox(host);
    await setup(host, { up: "-Z" });
    const res = await scan(host, {});
    const bottom = byKind(res, "bottom");
    assert.equal(bottom.edges.length, 4);
    assert.ok(bottom.edges.every((k) => k.includes("+z")), `bottom edges: ${bottom.edges}`);
    assert.equal(byKind(res, "vertical").edges.length, 4);
    await fixChamferBottom(host, { body });
    await assertSound(host, body);
    assert.equal(byKind(await scan(host, { body }), "bottom"), undefined);
    const faces = (await host.run("inspect.body", { body })).faces;
    assert.ok(faces.some((f) => f.name.includes(":chamfer:") && f.name.includes("+z")), "chamfer faces sit on the +z side");
    assert.ok(!faces.some((f) => f.name.includes(":chamfer:") && f.name.includes("-z")));
  });
});

test("print direction +X: vertical edges run along X and the -x face is the bed", async () => {
  await inScratch("ffd-edges-x", async (host) => {
    const body = await newBox(host);
    await setup(host, { up: "+X" });
    const res = await scan(host, {});
    const vertical = byKind(res, "vertical");
    assert.equal(vertical.edges.length, 4);
    assert.ok(vertical.edges.every((k) => !k.includes("x")), `edges along X sit between y and z faces: ${vertical.edges}`);
    assert.ok(byKind(res, "bottom").edges.every((k) => k.includes("-x")));
    await fixFilletVertical(host, { body });
    await fixChamferBottom(host, { body });
    await assertSound(host, body);
    assert.deepEqual(edgeFindings(await scan(host, { body })), []);
  });
});

test("multi-feature body after the hole fixes: only the outside edges are reported, and the edge fixes apply", async () => {
  await inScratch("ffd-edges-multi", async (host) => {
    const body = await newBox(host, [60, 30, 30]);
    const cut = (origin, axis, radius, height) => host.run("model.cylinder", { origin, axis, radius, height, operation: "cut" });
    const teardropHole = await cut([10, -1, 15], [0, 1, 0], 2, 32);
    const roofHole = await cut([28, -1, 15], [0, 1, 0], 5, 32);
    const ribHole = await cut([42, 15, -1], [0, 0, 1], 2.5, 32);
    const smallHole = await cut([52, 15, -1], [0, 0, 1], 2, 32);
    const bore = await cut([52, 15, -1], [0, 0, 1], 4, 5);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });

    const outside = (k) => k.split("|").every((n) => n.startsWith(`${body}:`));
    const before = await scan(host, {});
    assert.deepEqual(before.findings.map((f) => f.rule).sort(), ["R2.1", "R2.1", "R2.2", "R2.2", "R3.5"]);
    assert.equal(byKind(before, "vertical").edges.length, 4);
    assert.equal(byKind(before, "bottom").edges.length, 4, "hole rims and the counterbore rim are not bottom edges");

    await fixTeardrop(host, { body, face: `${teardropHole.id}:cylinder` });
    await fixRoofBridge(host, { body, face: `${roofHole.id}:cylinder` });
    await fixCounterboreBridges(host, { body, face: `${bore.id}:cylinder` });
    await fixRibThreads(host, { body, face: `${ribHole.id}:cylinder` });
    await assertSound(host, body);

    const after = await scan(host, { body });
    assert.deepEqual(after.findings.map((f) => f.id), [`R2.1:${body}:vertical`, `R2.1:${body}:bottom`], JSON.stringify(after.findings.map((f) => f.id)));
    const vertical = byKind(after, "vertical");
    const bottom = byKind(after, "bottom");
    assert.equal(vertical.edges.length, 4);
    assert.equal(bottom.edges.length, 4);
    assert.ok([...vertical.edges, ...bottom.edges].every(outside), `teardrop/roof/rib/bridge geometry reported: ${[...vertical.edges, ...bottom.edges]}`);
    assert.ok(smallHole.id);

    const v0 = await volume(host, body);
    await fixFilletVertical(host, { body, edges: vertical.edges });
    closeTo(v0 - (await volume(host, body)), filletVolume(2, 30), 1e-4, "four vertical fillets on the multi-feature body");
    await fixChamferBottom(host, { body });
    await assertSound(host, body);
    assert.deepEqual((await scan(host, { body })).findings, [], "everything is clean");
  });
});

test("sizes too large for the edges refuse cleanly and leave the timeline as it was", async () => {
  await inScratch("ffd-edges-large", async (host) => {
    const body = await newBox(host);
    await setup(host, { up: "+Z" });
    const ids = await timelineIds(host);
    const v0 = await volume(host, body);
    await assert.rejects(fixFilletVertical(host, { body, radius: 40 }), /does not fit.*Nothing was changed/s);
    await assert.rejects(fixChamferBottom(host, { body, size: 40 }), /does not fit.*Nothing was changed/s);
    assert.deepEqual(await timelineIds(host), ids, "no feature left behind");
    assert.equal(await volume(host, body), v0);

    // the document parameter being too large behaves the same
    await host.run("parameters.set", { name: "ffd_fillet", value: "40", unit: "mm", compact: true });
    await assert.rejects(fixFilletVertical(host, { body }), /does not fit/);
    assert.deepEqual(await timelineIds(host), ids);

    // edges that are not R2.1 edges are refused by name
    await host.run("parameters.set", { name: "ffd_fillet", value: "2", unit: "mm", compact: true });
    await assert.rejects(fixFilletVertical(host, { body, edges: ["f1:-y|f1:-z"] }), /f1:-y\|f1:-z is not a sharp vertical outside edge/);
    await assert.rejects(fixChamferBottom(host, { body, edges: ["f1:-x|f1:-y"] }), /is not a sharp edge of the face on the bed/);
    assert.deepEqual(await timelineIds(host), ids);
    assert.equal(await volume(host, body), v0);
  });
});

test("suggest: a picked vertical edge and a picked bottom edge each get their own items", async () => {
  await inScratch("ffd-edges-suggest", async (host) => {
    const body = await newBox(host);
    await setup(host, { up: "+Z" });
    const res = await scan(host, {});
    const vertical = byKind(res, "vertical");
    const bottom = byKind(res, "bottom");
    const pick = (key) => host.run("selection.set", { items: [{ type: "edge", body, edge: key }] });

    await pick(vertical.edges[0]);
    const v = (await suggest(host)).items;
    assert.equal(v.length, 1);
    assert.equal(v[0].rule, "R2.1");
    assert.equal(v[0].id, vertical.id);
    assert.deepEqual(v[0].fixes.map((f) => f.title), ["Fillet this edge", "Fillet all 4 like it on this body"]);
    assert.deepEqual(v[0].fixes[0].args, { body, edges: [vertical.edges[0]] });
    assert.deepEqual(v[0].edges, vertical.edges);

    await pick(bottom.edges[0]);
    const b = (await suggest(host)).items;
    assert.deepEqual(b.map((i) => i.id), [bottom.id]);
    assert.deepEqual(b[0].fixes.map((f) => f.title), ["Chamfer this edge", "Chamfer all 4 like it on this body"]);

    // a top edge and a face of the body offer nothing new
    await pick("f1:+y|f1:+z");
    assert.deepEqual((await suggest(host)).items, []);
    // (the face is big and flat, so it also gets the zip-tie channel tool, which is no edge or hole item)
    await host.run("selection.set", { items: [{ type: "face", body, face: "f1:-y" }] });
    const faceItems = (await suggest(host)).items;
    assert.deepEqual(faceItems.filter((i) => i.kind !== "tool"), []);
    assert.deepEqual(faceItems.map((i) => i.rule), ["R4.1"]);

    // "this edge" fixes exactly that edge
    await pick(vertical.edges[0]);
    const one = await fixFilletVertical(host, (await suggest(host)).items[0].fixes[0].args);
    assert.deepEqual(one.edges, [vertical.edges[0]]);
    closeTo(await volume(host, body), 60 * 30 * 30 - filletVolume(2, 30, 1), 1e-6, "one filleted edge");
    const rest = byKind(await scan(host, { body }), "vertical");
    assert.equal(rest.edges.length, 3);

    await pick(rest.edges[0]);
    const again = (await suggest(host)).items[0];
    assert.deepEqual(again.fixes.map((f) => f.title), ["Fillet this edge", "Fillet all 3 like it on this body"]);
    await fixFilletVertical(host, again.fixes[1].args);
    assert.equal(byKind(await scan(host, { body }), "vertical"), undefined);
    await assertSound(host, body);

    // a chamfer on one bottom edge
    const bottomNow = byKind(await scan(host, { body }), "bottom");
    await pick(bottomNow.edges.find((k) => !k.includes("fillet")));
    const item = (await suggest(host)).items[0];
    await fixChamferBottom(host, item.fixes[0].args);
    await assertSound(host, body);
  });
});

test("a filleted bottom edge is reported with advice and no fix", async () => {
  await inScratch("ffd-edges-roundbottom", async (host) => {
    const body = await newBox(host);
    await setup(host, { up: "+Z" });
    await host.run("model.fillet", { edges: [{ body, edge: "f1:-y|f1:-z" }], radius: 2, ends: "square" });
    const res = await scan(host, { body });
    const rounded = edgeFindings(res).find((f) => f.id.endsWith(":bottom-fillet"));
    assert.ok(rounded, JSON.stringify(res.findings.map((f) => f.id)));
    assert.equal(rounded.edges.length, 1);
    assert.deepEqual(rounded.fixes, []);
    assert.equal(rounded.fix, undefined);
    assert.match(rounded.detail, /chamfer/);
    assert.equal(byKind(res, "bottom").edges.length, 3, "the three other bottom edges still want a chamfer");
    assert.ok(!byKind(res, "bottom").edges.includes(rounded.edges[0]));
  });
});
