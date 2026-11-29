// Zip-tie channels (R4.1) against the real PhysCAD over MCP (scratch tab only), through the same action code the plugin runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMcpHost } from "../../src/host/mcp-http.js";
import { setup, scan, suggest, addZipTieChannel, addZipTieChannelsAtPoints } from "../../src/app/actions.js";
import { channelGeometry, channelVolume, DEFAULT_ZIPTIE } from "../../src/core/ziptie.js";

const URL = process.env.PHYSCAD_MCP_URL || "http://127.0.0.1:47173/mcp";

const closeTo = (actual, expected, relTol, what) =>
  assert.ok(Math.abs(actual - expected) <= relTol * Math.abs(expected), `${what}: ${actual} vs ${expected} (tol ${relTol})`);
const volume = async (host, body) => (await host.run("inspect.body", { body, summary: true })).massProps.volume;
const pick = (host, body, face) => host.run("selection.set", { items: [{ type: "face", body, face }] });
const vol = (o = {}) => channelVolume(channelGeometry({ ...DEFAULT_ZIPTIE, ...o }));
const timelineIds = async (host) => (await host.run("document.get", {})).timeline.map((t) => t.id);
const newBox = async (host, size, origin = [0, 0, 0]) => (await host.run("model.box", { origin, size })).createdBodies[0];

async function inScratch(name, fn) {
  const host = createMcpHost({ url: URL });
  const userTab = (await host.listTabs()).active;
  try {
    await host.createScratch(name);
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z" });
    await fn(host);
  } finally {
    const after = await host.cleanup(userTab);
    assert.equal(after.active, userTab, "user's tab is active again");
    assert.ok(after.tabs.every((t) => !t.scratch), "no scratch tab left");
  }
}

async function assertSound(host, body, groupName) {
  assert.equal((await host.run("inspect.body", { body, summary: true })).valid, true);
  const doc = await host.run("document.get", {});
  assert.ok(doc.timeline.every((t) => t.state === "ok"), JSON.stringify(doc.timeline.map((t) => [t.id, t.state])));
  if (groupName) assert.ok((doc.featureGroups || []).some((g) => g.name === groupName), JSON.stringify(doc.featureGroups));
  return doc;
}

/** Edges of `face` that border a face of the channel (feature `cut`): the mouth outlines. */
async function mouthEdges(host, body, face, cut) {
  const res = await host.run("inspect.body", { body });
  return res.edges.filter((e) => e.faces.includes(face) && e.faces.some((n) => n.startsWith(`${cut}:`)));
}

test("top face of a box: removed volume is half a hollow cylinder, two mouths on the face, one sketch and one cut in a named group", async () => {
  await inScratch("ffd-zt-top", async (host) => {
    const body = await newBox(host, [40, 30, 15]);
    const v0 = await volume(host, body);
    const r = await addZipTieChannel(host, { body, face: `${body}:+z` });
    closeTo(v0 - (await volume(host, body)), vol(), 1e-6, "removed volume");
    assert.equal(r.name, "Zip-tie channel 3.5×1.5 (R4.1)");
    assert.deepEqual(r.at, [20, 15, 15]);
    assert.deepEqual(r.warnings, []);
    const doc = await assertSound(host, body, r.name);
    assert.deepEqual(doc.featureGroups.find((g) => g.id === r.group).features, [r.sketch, r.cut]);
    assert.deepEqual(doc.timeline.map((t) => t.type), ["box", "sketch", "revolve"]);
    const sk = await host.run("sketch.get", { sketch: r.sketch });
    assert.equal(sk.status.dof, 0, "fully constrained");

    // the face keeps its outline and gains two rectangular mouths: 4 edges each, 3.5 and 1.5 mm long
    const edges = await mouthEdges(host, body, `${body}:+z`, r.cut);
    assert.equal(edges.length, 8, JSON.stringify(edges.map((e) => [e.key, e.length])));
    const lengths = edges.map((e) => Math.round(e.length * 100) / 100).sort();
    assert.deepEqual(lengths, [1.5, 1.5, 1.5, 1.5, 3.5, 3.5, 3.5, 3.5]);
    // the mouths lie 1.25 .. 2.75 mm either side of the centre along x (rotation 0 = along the sketch x axis)
    const xs = edges.filter((e) => Math.abs(e.length - 3.5) < 0.01).map((e) => Math.round(Math.abs(e.midpoint[0] - 20) * 1e4) / 1e4).sort();
    assert.deepEqual(xs, [1.25, 1.25, 2.75, 2.75]);
    const bottom = (await host.run("inspect.body", { body })).faces.find((f) => f.name === `${body}:-z`);
    closeTo(bottom.area, 1200, 1e-9, "bottom face untouched");
  });
});

test("side face: the tie runs along the print direction, so the channel's axis lies in the layer plane", async () => {
  await inScratch("ffd-zt-side", async (host) => {
    const body = await newBox(host, [40, 30, 15]);
    const v0 = await volume(host, body);
    const r = await addZipTieChannel(host, { body, face: `${body}:-y` });
    closeTo(v0 - (await volume(host, body)), vol(), 1e-6, "removed volume");
    assert.equal(r.rotation, 90);
    assert.deepEqual(r.warnings, []);
    assert.deepEqual(r.at.map((v) => Math.round(v * 1e6) / 1e6), [20, 0, 7.5]);
    // mouths above and below the centre
    const edges = (await mouthEdges(host, body, `${body}:-y`, r.cut)).filter((e) => Math.abs(e.length - 3.5) < 0.01);
    const dz = edges.map((e) => Math.round(Math.abs(e.midpoint[2] - 7.5) * 100) / 100).sort();
    assert.deepEqual(dz, [1.25, 1.25, 2.75, 2.75]);
    await assertSound(host, body, r.name);

    // an axis forced along the print direction is allowed but warned about
    const forced = await addZipTieChannel(host, { body, face: `${body}:-y`, at: [8, 0, 7.5], rotation: 0 });
    assert.equal(forced.warnings.length, 1);
    assert.match(forced.warnings[0], /axis tilts 90°/);
  });
});

test("rotation and explicit sizes: a 4 x 2 channel with a 3 mm bridge turned 30 degrees at a given point", async () => {
  await inScratch("ffd-zt-rot", async (host) => {
    const body = await newBox(host, [60, 40, 20], [-30, -20, 0]);
    const v0 = await volume(host, body);
    const r = await addZipTieChannel(host, { body, face: `${body}:+z`, at: [-10, 5, 20], rotation: 30, width: 4, thickness: 2, bridge: 3 });
    closeTo(v0 - (await volume(host, body)), vol({ width: 4, thickness: 2, bridge: 3 }), 1e-6, "removed volume");
    assert.equal(r.name, "Zip-tie channel 4×2 (R4.1)");
    assert.deepEqual(r.bound, { width: null, thickness: null });
    const edges = (await mouthEdges(host, body, `${body}:+z`, r.cut)).filter((e) => Math.abs(e.length - 4) < 0.01);
    // the outer long edges sit 3.5 mm from the centre along the 30 degree direction
    const far = edges.map((e) => Math.hypot(e.midpoint[0] + 10, e.midpoint[1] - 5)).sort();
    closeTo(far[3], 3.5, 1e-3, "outer mouth edge");
    const dir = edges.find((e) => Math.hypot(e.midpoint[0] + 10, e.midpoint[1] - 5) > 3.4).midpoint;
    closeTo((((Math.atan2(dir[1] - 5, dir[0] + 10) * 180) / Math.PI) % 180 + 180) % 180, 30, 1e-3, "run direction");
    await assertSound(host, body, r.name);
    // the document parameters still got created (unused by this channel)
    assert.ok((await host.run("parameters.list", {})).parameters.some((p) => p.name === "ffd_ziptie_width"));
  });
});

test("editing the document parameters or a sketch dimension rebuilds the channel", async () => {
  await inScratch("ffd-zt-edit", async (host) => {
    const body = await newBox(host, [40, 30, 15]);
    const base = await volume(host, body);
    const r = await addZipTieChannel(host, { body, face: `${body}:+z` });
    assert.deepEqual(r.bound, { width: "ffd_ziptie_width", thickness: "ffd_ziptie_thickness" });
    closeTo(base - (await volume(host, body)), vol(), 1e-6, "default");
    await host.run("parameters.set", { name: "ffd_ziptie_width", value: "5", unit: "mm", compact: true });
    closeTo(base - (await volume(host, body)), vol({ width: 5 }), 1e-6, "width 5");
    await host.run("parameters.set", { name: "ffd_ziptie_thickness", value: "2", unit: "mm", compact: true });
    closeTo(base - (await volume(host, body)), vol({ width: 5, thickness: 2 }), 1e-6, "thickness 2");
    await host.run("sketch.setDimension", { sketch: r.sketch, id: r.dimensions.bridgeRadius, value: 1.5 });
    closeTo(base - (await volume(host, body)), vol({ width: 5, thickness: 2, bridge: 3 }), 1e-6, "bridge 3");
    await assertSound(host, body, r.name);
    // a new channel in the same document starts from the edited parameters
    const second = await addZipTieChannel(host, { body, face: `${body}:+z`, at: [8, 15, 15], rotation: 90 });
    assert.equal(second.name, "Zip-tie channel 5×2 (R4.1)");
  });
});

test("a body that is too thin, a face that is too small and bad arguments are refused with the timeline unchanged", async () => {
  await inScratch("ffd-zt-refuse", async (host) => {
    const thin = await newBox(host, [40, 30, 3.5]);
    const small = await newBox(host, [6, 6, 20], [100, 0, 0]);
    const wide = await newBox(host, [40, 30, 15], [0, 100, 0]);
    const before = [await timelineIds(host), await volume(host, thin), await volume(host, small), await volume(host, wide)];
    const same = async () => assert.deepEqual([await timelineIds(host), await volume(host, thin), await volume(host, small), await volume(host, wide)], before, "nothing was written");
    await assert.rejects(addZipTieChannel(host, { body: thin, face: `${thin}:+z` }), /too thin below the face: 3\.5 mm, the channel needs 2\.75 mm plus 1 mm of floor/);
    await same();
    await assert.rejects(addZipTieChannel(host, { body: small, face: `${small}:+z` }), /does not fit on the face: it needs 5\.5 x 3\.5 mm/);
    await same();
    await assert.rejects(addZipTieChannel(host, { body: wide, face: `${wide}:+z`, at: [2, 115, 15] }), /does not fit on the face/);
    await assert.rejects(addZipTieChannel(host, { body: wide, face: `${wide}:+z`, width: 0 }), /width must be a number above 0/);
    await assert.rejects(addZipTieChannel(host, { body: wide, face: `${wide}:+z`, at: [20, 115, 9] }), /not on face/);
    await assert.rejects(addZipTieChannel(host, { body: wide, face: `${wide}:nope` }), /not found/);
    await same();
    // the same box takes the channel once it is on a clear spot, and a second one on top of it is refused by the volume check
    await addZipTieChannel(host, { body: wide, face: `${wide}:+z`, at: [20, 115, 15] });
    const mid = await volume(host, wide);
    const ids = await timelineIds(host);
    await assert.rejects(addZipTieChannel(host, { body: wide, face: `${wide}:+z`, at: [20.5, 115, 15] }), /(did not cut as designed|does not fit)/);
    assert.equal(await volume(host, wide), mid);
    assert.deepEqual(await timelineIds(host), ids);
    // a wall of a channel that was already cut is not a flat face of the body to start from either
    await assertSound(host, wide);
  });
});

test("a full scan before and after reports the same: nothing from the channels' faces or edges", async () => {
  await inScratch("ffd-zt-scan", async (host) => {
    const body = await newBox(host, [40, 30, 15]);
    const first = await scan(host, { body });
    assert.deepEqual(first.findings.map((f) => f.rule), ["R2.1", "R2.1"], "the box's own sharp edges");
    // vertical run on the side face, near its corner, and a flat one on the top
    await addZipTieChannel(host, { body, face: `${body}:-y`, at: [6, 0, 9], rotation: 90 });
    await addZipTieChannel(host, { body, face: `${body}:-y`, at: [30, 0, 8] });
    await addZipTieChannel(host, { body, face: `${body}:+z`, at: [30, 6, 15], rotation: 45 });
    await addZipTieChannel(host, { body, face: `${body}:+x`, rotation: 20 });
    const after = await scan(host, { body });
    const sorted = (res) => res.findings.map((f) => ({ ...f, edges: [...(f.edges || [])].sort() }));
    assert.deepEqual(sorted(after), sorted(first));
    assert.deepEqual((await scan(host, { body, rules: ["R2.2", "R3.1", "R3.5"] })).findings, []);
    await assertSound(host, body);
  });
});

test("suggest: a big flat face offers the tool after the rule items; a tiny face, a hole wall, a hole floor and the channel's own faces do not", async () => {
  await inScratch("ffd-zt-suggest", async (host) => {
    const body = await newBox(host, [40, 30, 15]);
    const hole = await host.run("model.cylinder", { origin: [10, 15, 5], axis: [0, 0, 1], radius: 2, height: 11, operation: "cut" });
    const tiny = await newBox(host, [6, 6, 20], [100, 0, 0]);

    await pick(host, body, `${body}:-y`);
    const offered = (await suggest(host)).items;
    assert.deepEqual(offered.map((i) => [i.kind, i.rule, i.title]), [["tool", "R4.1", "Zip-tie channel"]]);
    assert.deepEqual(offered[0].fixes.map((f) => [f.command, f.args]), [["addZipTieChannel", { body, face: `${body}:-y` }]]);
    await pick(host, body, `${body}:+z`);
    assert.equal((await suggest(host)).items.length, 1, "a top face with a hole in it still takes a channel");

    await pick(host, tiny, `${tiny}:+z`);
    assert.deepEqual((await suggest(host)).items, [], "6 x 6 mm is too small");
    await pick(host, body, `${hole.id}:cylinder`);
    assert.deepEqual((await suggest(host)).items.filter((i) => i.rule === "R4.1"), [], "a hole wall");
    const floor = (await host.run("inspect.body", { body })).faces.find((f) => f.name.startsWith(`${hole.id}:`) && f.surface === "plane");
    await pick(host, body, floor.name);
    assert.deepEqual((await suggest(host)).items, [], "the blind hole's floor");

    // the item's own fix works, and the faces of the channel are not offered again
    await pick(host, body, `${body}:-y`);
    const v0 = await volume(host, body);
    const made = await addZipTieChannel(host, (await suggest(host)).items[0].fixes[0].args);
    closeTo(v0 - (await volume(host, body)), vol(), 1e-6, "offered fix");
    const own = (await host.run("inspect.body", { body })).faces.filter((f) => f.name.startsWith(`${made.cut}:`));
    assert.ok(own.length >= 4, own.map((f) => f.name).join());
    for (const f of own) {
      await pick(host, body, f.name);
      assert.deepEqual((await suggest(host)).items, [], `${f.name} offers nothing`);
    }
  });
});

const sketchWithPoints = async (host, plane, points, extra = []) => {
  const sk = await host.run("sketch.create", { plane });
  for (const [at, construction] of points) await host.run("sketch.addPoint", { sketch: sk.id, at, ...(construction ? { construction: true } : {}) });
  for (const c of extra) await host.run("sketch.addCircle", { sketch: sk.id, ...c });
  await host.run("sketch.finish", {});
  return sk.id;
};
const selectEntities = (host, sketch, ids) => host.run("selection.set", { items: ids.map((id) => ({ type: "entity", sketch, id })) });

test("suggest: a face offers the zip-tie options (parameters as defaults, rotation as the command would pick it)", async () => {
  await inScratch("ffd-zt-options", async (host) => {
    await setup(host, { layer: 0.2, nozzle: 0.4, up: "+Z", zipTieWidth: 4, zipTieThickness: 2 });
    const body = await newBox(host, [40, 30, 15]);
    await pick(host, body, `${body}:-y`);
    const item = (await suggest(host)).items[0];
    assert.deepEqual(item.options.map((o) => [o.name, o.default]), [["width", 4], ["thickness", 2], ["bridge", 2.5], ["rotation", 90]]);
    const v0 = await volume(host, body);
    const made = await addZipTieChannel(host, { ...item.fixes[0].args, bridge: 3, width: 5 });
    closeTo(v0 - (await volume(host, body)), vol({ width: 5, thickness: 2, bridge: 3 }), 1e-6, "edited options");
    assert.equal(made.name, "Zip-tie channel 5×2 (R4.1)");
    await assert.rejects(addZipTieChannel(host, { ...item.fixes[0].args, thickness: -1 }), /thickness must be a number above 0/);
  });
});

test("sketch points: one channel per point (construction points too, circles never) in ONE named group", async () => {
  await inScratch("ffd-zt-points", async (host) => {
    const body = await newBox(host, [60, 30, 15]);
    const sk = await sketchWithPoints(host, { body, face: `${body}:+z` }, [[[12, 15]], [[30, 15], true], [[48, 15]]], [{ center: [30, 6], radius: 1 }]);
    const v0 = await volume(host, body);
    const r = await addZipTieChannelsAtPoints(host, { sketch: sk });
    assert.equal(r.count, 3);
    assert.equal(r.name, "Zip-tie channels ×3 3.5×1.5 (R4.1)");
    closeTo(v0 - (await volume(host, body)), 3 * vol(), 1e-6, "removed volume");
    const doc = await assertSound(host, body, r.name);
    assert.equal(doc.featureGroups.filter((g) => /R4\.1/.test(g.name)).length, 1, "one group");
    assert.equal(doc.featureGroups.find((g) => g.id === r.group).features.length, 6, "a sketch and a cut per channel");
    assert.deepEqual(r.channels.map((c) => c.at.map((v) => Math.round(v * 1e6) / 1e6)), [[12, 15, 15], [30, 15, 15], [48, 15, 15]]);
    for (const c of r.channels) assert.equal((await host.run("sketch.get", { sketch: c.sketch })).status.dof, 0);
  });
});

test("sketch points: a subset, a sketch on a side face, and the offer from every selection that means the sketch", async () => {
  await inScratch("ffd-zt-points-pick", async (host) => {
    const body = await newBox(host, [60, 30, 15]);
    // side face -y: sketch x = +X, sketch y = +Z, so (20, 8) is the world point (20, 0, 8)
    const sk = await sketchWithPoints(host, { body, face: `${body}:-y` }, [[[20, 8]], [[45, 8]]]);
    const ents = (await host.run("sketch.get", { sketch: sk })).entities.filter((e) => e.kind === "point").map((e) => e.id);

    await selectEntities(host, sk, [ents[1]]);
    const some = (await suggest(host)).items;
    assert.deepEqual(some.map((i) => [i.title, i.fixes[0].args]), [["Zip-tie channels at sketch points", { sketch: sk, points: [ents[1]] }]]);
    await selectEntities(host, sk, ents);
    assert.deepEqual((await suggest(host)).items.map((i) => i.fixes[0].args), [{ sketch: sk, points: ents }]);
    await host.run("selection.set", { items: [{ type: "feature", id: sk }] });
    const whole = (await suggest(host)).items;
    assert.deepEqual(whole.map((i) => [i.kind, i.rule, i.fixes[0].title, i.fixes[0].args]), [["tool", "R4.1", "Zip-tie channels ×2", { sketch: sk }]]);
    assert.deepEqual(whole[0].options.map((o) => [o.name, o.default]), [["width", 3.5], ["thickness", 1.5], ["bridge", 2.5], ["rotation", 90]]);

    const v0 = await volume(host, body);
    const one = await addZipTieChannelsAtPoints(host, some[0].fixes[0].args);
    assert.equal(one.count, 1);
    assert.equal(one.name, "Zip-tie channels ×1 3.5×1.5 (R4.1)");
    closeTo(v0 - (await volume(host, body)), vol(), 1e-6, "one channel");
    assert.deepEqual(one.channels[0].at.map((v) => Math.round(v * 1e6) / 1e6), [45, 0, 8]);
    assert.equal(one.channels[0].rotation, 90, "the tie runs along the print direction on a side face");
    await assertSound(host, body, one.name);
  });
});

test("sketch points: refused with a clear message and nothing written when there are no points, the plane is an origin plane, or a channel does not fit or overlaps", async () => {
  await inScratch("ffd-zt-points-refuse", async (host) => {
    const body = await newBox(host, [60, 30, 15]);
    const none = await sketchWithPoints(host, { body, face: `${body}:+z` }, [], [{ center: [30, 15], radius: 2 }]);
    const origin = await sketchWithPoints(host, { plane: "XY" }, [[[10, 10]]]);
    const edge = await sketchWithPoints(host, { body, face: `${body}:+z` }, [[[30, 15]], [[2, 15]]]);
    const close2 = await sketchWithPoints(host, { body, face: `${body}:+z` }, [[[30, 15]], [[31, 15]]]);
    const v0 = await volume(host, body);
    const ids = await timelineIds(host);
    const same = async () => {
      assert.equal(await volume(host, body), v0, "volume unchanged");
      assert.deepEqual(await timelineIds(host), ids, "timeline unchanged");
    };
    await assert.rejects(addZipTieChannelsAtPoints(host, { sketch: none }), /has no points/);
    await assert.rejects(addZipTieChannelsAtPoints(host, { sketch: origin }), /does not lie on a planar face of a body/);
    await assert.rejects(addZipTieChannelsAtPoints(host, { sketch: edge }), /Point e\d+ at \(2, 15\): The channel does not fit on the face/);
    await same();
    await assert.rejects(addZipTieChannelsAtPoints(host, { sketch: close2 }), /Point e\d+ at \(31, 15\)/);
    await same();
    await assert.rejects(addZipTieChannelsAtPoints(host, { sketch: close2, points: ["e999"] }), /no point e999/);
    await assert.rejects(addZipTieChannelsAtPoints(host, { sketch: "f999" }), /f999/);
    await same();
    // no offer for a sketch without points, nor for one on an origin plane
    await host.run("selection.set", { items: [{ type: "feature", id: none }] });
    assert.deepEqual((await suggest(host)).items, []);
    await host.run("selection.set", { items: [{ type: "feature", id: origin }] });
    assert.deepEqual((await suggest(host)).items, []);
  });
});
