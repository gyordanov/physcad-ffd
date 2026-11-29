// R3.1 overhang scan and the underside chamfer against the real PhysCAD over MCP (scratch tab only), through the plugin's action code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import {
  setup,
  scan,
  suggest,
  show,
  fixChamferUnderside,
  fixTeardrop,
  fixRoofBridge,
  fixCounterboreBridges,
  fixRibThreads,
  fixFilletVertical,
  fixChamferBottom,
} from "../../src/app/actions.js";

const URL = process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp";
const closeTo = (actual, expected, relTol, what) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${what}: ${actual} vs ${expected} (tol ${relTol})`);
const volume = async (host, body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
const timelineIds = async (host) => (await host.run("document.get", {})).timeline.map((t) => t.id);
const overhangOf = (res) => res.findings.filter((f) => f.rule === "R3.1");
const rules = ["R3.1"];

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

/** Box with a shelf on its -y wall: x 0..60, y -width..0, z from..from+5 (a flat 90 degree overhang). */
async function shelfBox(host, { from = 15, width = 8, side = "-y" } = {}) {
  const body = await newBox(host);
  const origin = side === "-y" ? [0, -width, from] : [0, 30, from];
  const shelf = (await host.run("model.box", { origin, size: [60, width, 5] })).createdBodies[0];
  await host.run("model.boolean", { operation: "union", target: body, tools: [shelf] });
  return body;
}

async function assertSound(host, body) {
  assert.equal((await host.run("inspect.body", { body, summary: true })).valid, true);
  const doc = await host.run("document.get", {});
  assert.ok(doc.timeline.every((t) => t.state === "ok"), JSON.stringify(doc.timeline.map((t) => [t.id, t.state])));
  return doc;
}

const tiltOf = async (host, body, face) => {
  const f = (await host.run("inspect.body", { body })).faces.find((x) => x.name === face);
  return Math.asin(-f.normal[2]) / (Math.PI / 180);
};

test("setup creates ffd_overhang (Print, degrees, 45); a plain box has no overhang", async () => {
  await inScratch("ffd-over-plain", async (host) => {
    const body = await newBox(host);
    const res = await setup(host, { up: "+Z" });
    assert.equal(res.overhang, 45);
    const p = (await host.run("parameters.list", {})).parameters.find((x) => x.name === "ffd_overhang");
    assert.ok(p && p.category === "Print" && p.unit === "deg" && Number(p.value) === 45, JSON.stringify(p));
    const all = await scan(host, {});
    assert.equal(all.overhang, 45);
    assert.deepEqual(overhangOf(all), []);
    assert.deepEqual(all.findings.map((f) => f.rule), ["R2.1", "R2.1"]);
    assert.deepEqual((await scan(host, { body, rules })).findings, []);
    await setup(host, { overhang: 50 });
    assert.equal((await scan(host, { body, rules })).overhang, 50);
    await assert.rejects(setup(host, { overhang: 95 }), /above 0 and below 90/);
  });
});

test("a side ledge: one R3.1 finding with the underside, 90 degrees, show and suggest; the bed is never reported", async () => {
  await inScratch("ffd-over-ledge", async (host) => {
    const body = await shelfBox(host);
    await setup(host, { up: "+Z" });
    const res = await scan(host, { body });
    assert.equal(res.findings.at(-1).rule, "R3.1", "the overhang comes after the other rules");
    const [f] = overhangOf(res);
    assert.equal(overhangOf(res).length, 1);
    assert.equal(f.id, `R3.1:${body}:overhang`);
    assert.equal(f.title, "Steep overhangs");
    assert.equal(f.faces.length, 1);
    const under = (await host.run("inspect.body", { body })).faces.filter((x) => x.surface === "plane" && x.normal[2] < -0.99 && x.centroid[2] > 1);
    assert.deepEqual(f.faces, under.map((x) => x.name));
    assert.deepEqual(f.angles, { [f.faces[0]]: 90 });
    assert.match(f.detail, /1 face leans more than 45° from vertical \(worst 90°\)/);
    assert.deepEqual(f.measures, { count: 1, worst: 90, limit: 45, exact: true });
    assert.equal(f.fix.command, "fixChamferUnderside");

    assert.deepEqual(await show(host, { body, faces: f.faces }), { selected: 1 });
    const picked = (await host.run("selection.get", {})).selection;
    assert.deepEqual(picked.map((s) => s.face), f.faces);

    // suggest: the overhang face gives the item with its angle, the bed and the wall give none
    const items = (await suggest(host)).items.filter((i) => i.rule === "R3.1");
    assert.deepEqual(items.map((i) => [i.id, i.angle]), [[f.id, 90]]);
    assert.deepEqual(items[0].fixes.map((x) => x.id), ["chamfer-underside"]);
    for (const other of ["f1:-z", "f1:+y"]) {
      await host.run("selection.set", { items: [{ type: "face", body, face: other }] });
      assert.deepEqual((await suggest(host)).items.filter((i) => i.rule === "R3.1"), [], other);
    }
    await host.run("selection.set", { items: [] });
  });
});

test("a 45 degree chamfered underside is fine; 60 degrees from vertical is reported with its angle; the limit decides", async () => {
  await inScratch("ffd-over-slope", async (host) => {
    const body = await newBox(host);
    await setup(host, { up: "+Z" });
    const chamfer = await host.run("model.chamfer", { edges: [{ body, edge: "f1:-y|f1:-z" }], distance: 5, chain: "single" });
    const face = `${chamfer.id}:chamfer:f1:-y|f1:-z`;
    closeTo(await tiltOf(host, body, face), 45, 1e-6, "chamfer angle");
    assert.deepEqual(overhangOf(await scan(host, { body })), [], "exactly 45 degrees is within the limit");

    // limit 30: the same 45 degree face is now over
    await host.run("parameters.set", { name: "ffd_overhang", value: "30", unit: "deg", compact: true });
    const strict = overhangOf(await scan(host, { body }));
    assert.deepEqual(strict.map((f) => f.faces), [[face]]);
    assert.equal(strict[0].fixes.length, 0, "a slope has no chamfer fix");
    assert.match(strict[0].detail, /no automatic fix/);
    await host.run("parameters.set", { name: "ffd_overhang", value: "45", unit: "deg", compact: true });
    assert.deepEqual(overhangOf(await scan(host, { body })), []);
  });
  await inScratch("ffd-over-60", async (host) => {
    const body = await newBox(host);
    await setup(host, { up: "+Z" });
    const chamfer = await host.run("model.chamfer", { edges: [{ body, edge: "f1:-y|f1:-z" }], distance: 4, distance2: 4 * Math.sqrt(3), chain: "single" });
    const face = `${chamfer.id}:chamfer:f1:-y|f1:-z`;
    closeTo(await tiltOf(host, body, face), 60, 1e-6, "slope angle");
    const [f] = overhangOf(await scan(host, { body }));
    assert.deepEqual(f.faces, [face]);
    closeTo(f.angles[face], 60, 1e-4, "reported angle");
    assert.deepEqual(f.fixes, []);
    assert.equal(f.fix, undefined);
    assert.match(f.detail, /worst 60°/);

    // the limit is the parameter: 65 hides it, 55 shows it, 45 shows it again
    for (const [limit, expected] of [[65, 0], [55, 1], [45, 1]]) {
      await host.run("parameters.set", { name: "ffd_overhang", value: String(limit), unit: "deg", compact: true });
      assert.equal(overhangOf(await scan(host, { body })).length, expected, `limit ${limit}`);
    }
    // print direction -Z: the slope now faces up and the box's top is the bed
    await setup(host, { up: "-Z" });
    assert.deepEqual(overhangOf(await scan(host, { body })), []);
    // selecting the slope face
    await setup(host, { up: "+Z" });
    await host.run("selection.set", { items: [{ type: "face", body, face }] });
    const item = (await suggest(host)).items.find((i) => i.rule === "R3.1");
    closeTo(item.angle, 60, 1e-4, "suggest angle");
    await host.run("selection.set", { items: [] });
  });
});

test("print direction -Z flips the ledge: its top is the overhang, the underside is fine", async () => {
  await inScratch("ffd-over-flip", async (host) => {
    const body = await shelfBox(host);
    await setup(host, { up: "-Z" });
    const [f] = overhangOf(await scan(host, { body }));
    const faces = (await host.run("inspect.body", { body })).faces;
    const top = faces.find((x) => x.surface === "plane" && x.normal[2] > 0.99 && Math.abs(x.centroid[2] - 20) < 0.01);
    assert.deepEqual(f.faces, [top.name]);
    // +X: the shelf's end faces (-x/+x) are walls of the print; the -x face (the bed) is large
    await setup(host, { up: "+X" });
    assert.deepEqual(overhangOf(await scan(host, { body })), []);
  });
});

test("the underside chamfer: one native chamfer, wedge volume, rescan clean, follows nothing but is editable, wall too short means no fix", async () => {
  await inScratch("ffd-over-fix", async (host) => {
    const body = await shelfBox(host);
    await setup(host, { up: "+Z" });
    const [f] = overhangOf(await scan(host, { body }));
    const v0 = await volume(host, body);
    const ids0 = await timelineIds(host);
    const made = await fixChamferUnderside(host, f.fix.args);
    assert.equal(made.name, "Chamfer underside (R3.1)");
    assert.equal(made.features.length, 1);
    closeTo((await volume(host, body)) - v0, 0.5 * 8 * 8 * 60, 1e-4, "wedge under the ledge");
    const doc = await assertSound(host, body);
    assert.equal((await timelineIds(host)).length, ids0.length + 1, "exactly one feature added");
    assert.equal(doc.timeline.find((t) => t.id === made.features[0]).name, "Chamfer underside (R3.1)");
    assert.deepEqual(overhangOf(await scan(host, { body })), [], "rescan is clean");
    await assert.rejects(fixChamferUnderside(host, { body }), /No flat ledge/);
  });
  await inScratch("ffd-over-short", async (host) => {
    // the wall below the shelf is 3 mm tall: a 8 mm chamfer cannot fit there
    const body = await shelfBox(host, { from: 3 });
    await setup(host, { up: "+Z" });
    const [f] = overhangOf(await scan(host, { body }));
    assert.deepEqual(f.fixes, []);
    assert.match(f.detail, /no automatic fix/);
    const ids = await timelineIds(host);
    const v0 = await volume(host, body);
    await assert.rejects(fixChamferUnderside(host, { body }), /No flat ledge/);
    await assert.rejects(fixChamferUnderside(host, { body, faces: f.faces }), /not a flat ledge/);
    assert.deepEqual(await timelineIds(host), ids);
    assert.equal(await volume(host, body), v0);
  });
});

test("a failed second chamfer takes the first one back: the timeline and volume are as before", async () => {
  await inScratch("ffd-over-rollback", async (host) => {
    const body = await shelfBox(host);
    const back = (await host.run("model.box", { origin: [0, 30, 10], size: [60, 5, 4] })).createdBodies[0];
    await host.run("model.boolean", { operation: "union", target: body, tools: [back] });
    await setup(host, { up: "+Z" });
    const [f] = overhangOf(await scan(host, { body }));
    assert.equal(f.faces.length, 2);
    assert.match(f.detail, /2 flat ledges/);
    const ids = await timelineIds(host);
    const v0 = await volume(host, body);
    let chamfers = 0;
    const flaky = { ...host, run: (c, a) => (c === "model.chamfer" && ++chamfers === 2 ? Promise.reject(new Error("boom")) : host.run(c, a)) };
    await assert.rejects(fixChamferUnderside(flaky, f.fix.args), /does not fit: boom\. Nothing was changed/);
    assert.equal(chamfers, 2);
    assert.deepEqual(await timelineIds(host), ids, "the first chamfer was removed again");
    closeTo(await volume(host, body), v0, 1e-9, "volume");
    const made = await fixChamferUnderside(host, f.fix.args);
    assert.equal(made.features.length, 2);
    await assertSound(host, body);
    assert.deepEqual(overhangOf(await scan(host, { body })), []);
  });
});

test("multi-feature body before and after every fix: holes, counterbore, ribs, bottom chamfer and fillets are not overhangs", async () => {
  await inScratch("ffd-over-multi", async (host) => {
    const body = await newBox(host, [60, 30, 30]);
    const cut = (origin, axis, radius, height) => host.run("model.cylinder", { origin, axis, radius, height, operation: "cut" });
    const teardropHole = await cut([10, -1, 15], [0, 1, 0], 2, 32);
    const roofHole = await cut([28, -1, 15], [0, 1, 0], 5, 32);
    const ribHole = await cut([42, 15, -1], [0, 0, 1], 2.5, 32);
    await cut([52, 15, -1], [0, 0, 1], 2, 32);
    const bore = await cut([52, 15, -1], [0, 0, 1], 4, 5);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });

    const clean = async (what) => {
      const res = await scan(host, { body });
      assert.deepEqual(overhangOf(res), [], `${what}: ${JSON.stringify(overhangOf(res))}`);
    };
    assert.deepEqual((await scan(host, { body })).findings.map((f) => f.rule).sort(), ["R2.1", "R2.1", "R2.2", "R2.2", "R3.5"]);
    await clean("before");
    await fixTeardrop(host, { body, face: `${teardropHole.id}:cylinder` });
    await clean("teardrop");
    await fixRoofBridge(host, { body, face: `${roofHole.id}:cylinder` });
    await clean("roof");
    await fixCounterboreBridges(host, { body, face: `${bore.id}:cylinder` });
    await clean("counterbore");
    await fixRibThreads(host, { body, face: `${ribHole.id}:cylinder` });
    await clean("rib threads");
    await fixFilletVertical(host, { body });
    await clean("fillets");
    await fixChamferBottom(host, { body });
    await clean("bottom chamfer");
    await assertSound(host, body);
    assert.deepEqual((await scan(host, { body })).findings, []);

    // a limit under 45 still leaves the plugin's own 45 degree chamfers and teardrop flanks alone
    await host.run("parameters.set", { name: "ffd_overhang", value: "30", unit: "deg", compact: true });
    await clean("limit 30");
    // the same body printed on its side: the new findings are the plain faces, never the fixes' geometry
    await setup(host, { up: "+X", overhang: 45 });
    const side = overhangOf(await scan(host, { body }));
    for (const f of side) assert.ok(f.faces.every((n) => !/^f(\d+):side:/.test(n)), JSON.stringify(f.faces));
  });
});
