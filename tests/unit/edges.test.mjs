import { test } from "node:test";
import assert from "node:assert/strict";
import { analyseEdges, surfaceNormalAt, tiltBelowDeg, planesMeetConvex } from "../../src/core/edges.js";
import { edgeFindings, edgeSelectionItems } from "../../src/rules/r2-1-edges.js";
import { edgeSizesFromParameters, edgeSizeParameterSets } from "../../src/core/profile.js";

// Box faces and edges in the shapes inspect.body returns; face names are f1:<-x|+x|-y|+y|-z|+z>.
function box([sx, sy, sz]) {
  const dirs = { "-x": [-1, 0, 0], "+x": [1, 0, 0], "-y": [0, -1, 0], "+y": [0, 1, 0], "-z": [0, 0, -1], "+z": [0, 0, 1] };
  const size = [sx, sy, sz];
  const faces = Object.entries(dirs).map(([k, n]) => {
    const c = size.map((s, i) => (n[i] === 0 ? s / 2 : n[i] > 0 ? s : 0));
    return { surface: "plane", name: `f1:${k}`, normal: n, centroid: c };
  });
  const edges = [];
  const axes = ["x", "y", "z"];
  for (let a = 0; a < 3; a++) {
    const [b, c] = [0, 1, 2].filter((i) => i !== a);
    for (const sb of [0, 1]) {
      for (const sc of [0, 1]) {
        const p0 = [0, 0, 0];
        p0[b] = sb * size[b];
        p0[c] = sc * size[c];
        const p1 = [...p0];
        p1[a] = size[a];
        const names = [`f1:${sb ? "+" : "-"}${axes[b]}`, `f1:${sc ? "+" : "-"}${axes[c]}`];
        edges.push({ key: names.sort().join("|"), curve: "line", length: size[a], endpoints: [p0, p1], midpoint: p0.map((v, i) => (v + p1[i]) / 2), faces: names });
      }
    }
  }
  return { faces, edges };
}
const keysOf = (r, k) => r[k].map((e) => e.key).sort();
const lineKey = (e) => e.key;

test("box, print up +Z: four vertical edges, four edges around the -z bed face", () => {
  const r = analyseEdges({ ...box([60, 30, 20]), up: [0, 0, 1] });
  assert.deepEqual(keysOf(r, "vertical"), ["f1:+x|f1:+y", "f1:+x|f1:-y", "f1:+y|f1:-x", "f1:-x|f1:-y"]);
  assert.deepEqual(keysOf(r, "bottom"), ["f1:-x|f1:-z", "f1:-y|f1:-z", "f1:+x|f1:-z", "f1:+y|f1:-z"].sort());
  assert.deepEqual(r.bedFaces, ["f1:-z"]);
  assert.deepEqual(r.bottomRounded, []);
});

test("print up -Z flips the bed to the +z face; the vertical edges stay", () => {
  const r = analyseEdges({ ...box([60, 30, 20]), up: [0, 0, -1] });
  assert.deepEqual(r.bedFaces, ["f1:+z"]);
  assert.deepEqual(keysOf(r, "bottom"), ["f1:+x|f1:+z", "f1:+y|f1:+z", "f1:+z|f1:-x", "f1:+z|f1:-y"].sort());
  assert.equal(r.vertical.length, 4);
});

test("print up +X: the vertical edges run along X and the -x face is the bed", () => {
  const r = analyseEdges({ ...box([60, 30, 20]), up: [1, 0, 0] });
  assert.deepEqual(r.bedFaces, ["f1:-x"]);
  assert.equal(r.vertical.length, 4);
  assert.ok(r.vertical.every((e) => Math.abs(e.endpoints[1][0] - e.endpoints[0][0]) === 60));
  assert.ok(r.bottom.every((e) => e.faces.includes("f1:-x")) && r.bottom.length === 4);
});

test("a tilted print direction 10 deg off Z still has vertical edges but no bed face", () => {
  const t = (10 * Math.PI) / 180;
  const r = analyseEdges({ ...box([60, 30, 20]), up: [Math.sin(t), 0, Math.cos(t)] });
  assert.deepEqual(r.bedFaces, []);
  assert.deepEqual(r.bottom, []);
  assert.equal(r.vertical.length, 4);
  const far = analyseEdges({ ...box([60, 30, 20]), up: [Math.sin(0.5), 0, Math.cos(0.5)] });
  assert.equal(far.vertical.length, 0, "28 deg off: no edge is vertical (the edges along Y are 90 deg)");
});

test("concave and smooth edges are not sharp convex", () => {
  const { faces, edges } = box([60, 30, 20]);
  const e = edges.find((x) => x.key === "f1:+y|f1:-x");
  // pretend the second face lies on the other side: a concave edge
  const flipped = faces.map((f) => (f.name === "f1:+y" ? { ...f, centroid: [30, 60, 10], normal: [0, -1, 0] } : f));
  const a = flipped.find((f) => f.name === "f1:-x");
  const b = flipped.find((f) => f.name === "f1:+y");
  assert.equal(planesMeetConvex(e, a, b), false);
  const nearlyFlat = faces.map((f) => (f.name === "f1:+y" ? { ...f, normal: [-0.9987, 0.05, 0] } : f));
  const r = analyseEdges({ faces: nearlyFlat, edges, up: [0, 0, 1] });
  assert.ok(!r.vertical.some((x) => x.key === "f1:+y|f1:-x"), "a 3 deg kink between -x and +y is smooth");
  assert.equal(r.vertical.length, 3);
});

// A box whose four vertical edges are rounded: fillet cylinders (outside, axis along Z) with line and arc edges.
function roundedBox() {
  const m = box([60, 30, 20]);
  const corners = [[0, 0], [60, 0], [0, 30], [60, 30]];
  const faces = [...m.faces];
  const edges = m.edges.filter((e) => !(e.endpoints[0][0] === e.endpoints[1][0] && e.endpoints[0][1] === e.endpoints[1][1]));
  corners.forEach(([x, y], i) => {
    const name = `f2:fillet:${i}`;
    faces.push({ surface: "cylinder", name, internal: false, radius: 2, axis: { origin: [x ? 58 : 2, y ? 28 : 2, 0], dir: [0, 0, 1] }, centroid: [x ? 59 : 1, y ? 29 : 1, 10] });
    const mid = (z) => [x ? 58 + Math.SQRT1_2 * 2 : 2 - Math.SQRT1_2 * 2, y ? 28 + Math.SQRT1_2 * 2 : 2 - Math.SQRT1_2 * 2, z];
    for (const [z, plane] of [[0, "f1:-z"], [20, "f1:+z"]]) edges.push({ key: `${plane}|${name}`, curve: "circle", length: Math.PI, midpoint: mid(z), faces: [plane, name] });
    edges.push({ key: `f1:${x ? "+x" : "-x"}|${name}`, curve: "line", length: 20, endpoints: [[x, y ? 28 : 2, 0], [x, y ? 28 : 2, 20]], midpoint: [x, y ? 28 : 2, 10], faces: [`f1:${x ? "+x" : "-x"}`, name] });
    edges.push({ key: `f1:${y ? "+y" : "-y"}|${name}`, curve: "line", length: 20, endpoints: [[x ? 58 : 2, y, 0], [x ? 58 : 2, y, 20]], midpoint: [x ? 58 : 2, y, 10], faces: [`f1:${y ? "+y" : "-y"}`, name] });
  });
  return { faces, edges };
}

test("rounded vertical edges are done: no vertical finding, and the bed loop gets its four arcs", () => {
  const r = analyseEdges({ ...roundedBox(), up: [0, 0, 1] });
  assert.deepEqual(r.vertical, []);
  assert.equal(r.bottom.length, 8);
  assert.equal(r.bottom.filter((e) => e.curve === "circle").length, 4);
});

test("a hole rim (plane meets inside cylinder) is never an R2.1 edge", () => {
  const m = box([60, 30, 20]);
  const hole = { surface: "cylinder", name: "f2:cylinder", internal: true, radius: 2, axis: { origin: [10, 15, -1], dir: [0, 0, 1] }, centroid: [10, 15, 10] };
  const rim = { key: "f1:-z|f2:cylinder", curve: "circle", length: 4 * Math.PI, midpoint: [12, 15, 0], faces: ["f1:-z", "f2:cylinder"] };
  const base = analyseEdges({ ...m, up: [0, 0, 1] });
  const withHole = analyseEdges({ faces: [...m.faces, hole], edges: [...m.edges, rim], up: [0, 0, 1] });
  assert.deepEqual(keysOf(withHole, "bottom"), keysOf(base, "bottom"));
  assert.deepEqual(withHole.bottomRounded, []);
});

test("a rib left in a hole (outside cylinder next to the hole's wall) is not a bottom edge", () => {
  const m = box([60, 30, 20]);
  const wall = { surface: "cylinder", name: "f5:ring", internal: true, radius: 3, axis: { origin: [30, 15, 0], dir: [0, 0, 1] }, centroid: [30, 15, 10] };
  const rib = { surface: "cylinder", name: "f5:rib", internal: false, radius: 1, axis: { origin: [30, 17, 0], dir: [0, 0, 1] }, centroid: [30, 16, 10] };
  const arc = { key: "f1:-z|f5:rib", curve: "circle", length: 2, midpoint: [30, 16, 0], faces: ["f1:-z", "f5:rib"] };
  const seam = { key: "f5:rib|f5:ring", curve: "line", length: 20, endpoints: [[29, 16, 0], [29, 16, 20]], midpoint: [29, 16, 10], faces: ["f5:rib", "f5:ring"] };
  const r = analyseEdges({ faces: [...m.faces, wall, rib], edges: [...m.edges, arc, seam], up: [0, 0, 1] });
  assert.equal(r.bottom.length, 4);
  assert.ok(!r.bottom.some((e) => e.key === arc.key));
});

test("a chamfered bed edge (45 deg neighbour) is done, a steep tilt is not", () => {
  const m = box([60, 30, 20]);
  const s = Math.SQRT1_2;
  const chamfer = { surface: "plane", name: "f3:chamfer", normal: [-s, 0, -s], centroid: [0.3, 15, 0.3] };
  const edge = { key: "f1:-z|f3:chamfer", curve: "line", length: 30, endpoints: [[0.6, 0, 0], [0.6, 30, 0]], midpoint: [0.6, 15, 0], faces: ["f1:-z", "f3:chamfer"] };
  const wall = m.edges.filter((e) => e.key !== "f1:-x|f1:-z");
  const r = analyseEdges({ faces: [...m.faces.filter((f) => f.name !== "f1:-x"), chamfer], edges: [...wall, edge], up: [0, 0, 1] });
  assert.ok(!r.bottom.some((e) => e.key === edge.key));
  assert.equal(r.bottom.length, 3);
  assert.equal(tiltBelowDeg([-s, 0, -s], [0, 0, 1]).toFixed(1), "45.0");
  assert.equal(tiltBelowDeg([-1, 0, 0], [0, 0, 1]).toFixed(1), "0.0");
});

test("a fillet running tangent into the bed face is reported as a rounded bottom edge, not chamfered", () => {
  const m = box([60, 30, 20]);
  const round = { surface: "cylinder", name: "f3:fillet", internal: false, radius: 2, axis: { origin: [2, 0, 2], dir: [0, 1, 0] }, centroid: [0.6, 15, 0.6] };
  // tangent edge on the bed face at x = 2: the cylinder normal there is straight down
  const edge = { key: "f1:-z|f3:fillet", curve: "line", length: 30, endpoints: [[2, 0, 0], [2, 30, 0]], midpoint: [2, 15, 0], faces: ["f1:-z", "f3:fillet"] };
  const r = analyseEdges({ faces: [...m.faces.filter((f) => f.name !== "f1:-x"), round], edges: [...m.edges.filter((e) => e.key !== "f1:-x|f1:-z"), edge], up: [0, 0, 1] });
  assert.deepEqual(r.bottomRounded.map(lineKey), [edge.key]);
  assert.equal(r.bottom.length, 3);
  const findings = edgeFindings({ body: "f1", model: r });
  const rounded = findings.find((f) => f.id === "R2.1:f1:bottom-fillet");
  assert.deepEqual(rounded.fixes, []);
  assert.equal(rounded.fix, undefined);
  assert.match(rounded.detail, /chamfer/);
});

test("a downward face above the lowest point (a roof) is not a bed face", () => {
  const m = box([60, 30, 20]);
  const roof = { surface: "plane", name: "f4:roof", normal: [0, 0, -1], centroid: [10, 15, 12] };
  const r = analyseEdges({ faces: [...m.faces, roof], edges: m.edges, up: [0, 0, 1] });
  assert.deepEqual(r.bedFaces, ["f1:-z"]);
});

test("cylinder normals: outside is radial, other surfaces unknown", () => {
  const cyl = { surface: "cylinder", internal: false, axis: { origin: [0, 0, 0], dir: [0, 0, 1] }, radius: 2 };
  assert.deepEqual(surfaceNormalAt(cyl, [2, 0, 5]), [1, 0, 0]);
  assert.equal(surfaceNormalAt({ surface: "cone" }, [0, 0, 0]), null);
  assert.equal(surfaceNormalAt({ ...cyl, internal: true }, [2, 0, 0]), null, "a hole wall is not an outside surface");
});

test("findings: one per body and kind with all edge keys; sizes from parameters", () => {
  const r = analyseEdges({ ...box([60, 30, 20]), up: [0, 0, 1] });
  const f = edgeFindings({ body: "f1", model: r });
  assert.deepEqual(f.map((x) => [x.id, x.title, x.edges.length, x.fix.command, x.faces]), [
    ["R2.1:f1:vertical", "Round vertical edges", 4, "fixFilletVertical", []],
    ["R2.1:f1:bottom", "Chamfer bottom edges", 4, "fixChamferBottom", []],
  ]);
  assert.match(f[0].detail, /4 sharp vertical edges/);
  assert.deepEqual(f[0].fix.args, { body: "f1" });
  assert.deepEqual(edgeSizesFromParameters([]), { fillet: 2, chamfer: 0.6 });
  assert.deepEqual(edgeSizesFromParameters([{ name: "ffd_fillet", value: "1.5" }, { name: "ffd_chamfer", value: "x" }]), { fillet: 1.5, chamfer: 0.6 });
  assert.deepEqual(edgeSizeParameterSets().map((p) => [p.name, p.value, p.unit, p.category]), [["ffd_fillet", "2", "mm", "Print"], ["ffd_chamfer", "0.6", "mm", "Print"]]);
});

test("selection items: this edge, plus all N like it when there are more", () => {
  const r = analyseEdges({ ...box([60, 30, 20]), up: [0, 0, 1] });
  const v = edgeSelectionItems({ body: "f1", model: r, picked: ["f1:-x|f1:-y"] });
  assert.equal(v.length, 1);
  assert.deepEqual(v[0].fixes.map((x) => x.title), ["Fillet this edge", "Fillet all 4 like it on this body"]);
  assert.deepEqual(v[0].fixes[0].args, { body: "f1", edges: ["f1:-x|f1:-y"] });
  assert.deepEqual(v[0].fixes[1].args, { body: "f1" });
  const b = edgeSelectionItems({ body: "f1", model: r, picked: ["f1:-y|f1:-z"] });
  assert.deepEqual(b[0].fixes.map((x) => x.title), ["Chamfer this edge", "Chamfer all 4 like it on this body"]);
  assert.equal(b[0].fixes[0].command, "fixChamferBottom");
  assert.deepEqual(edgeSelectionItems({ body: "f1", model: r, picked: ["f1:+z|f1:-y"] }), []);
  const all = edgeSelectionItems({ body: "f1", model: r, picked: r.vertical.map((e) => e.key) });
  assert.deepEqual(all[0].fixes.map((x) => x.title), ["Fillet these 4 edges"]);
});
