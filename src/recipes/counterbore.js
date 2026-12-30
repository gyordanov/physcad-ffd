// Counterbore bridge fix: on the counterbore's ceiling cut a strip (the disc clipped to the small hole's
// width) one layer high and the square circumscribing the small hole one layer higher. Both sketches are
// drawn before either cut, while the hole's ceiling edges exist. Heights are the parameter `ffd_layer`.
import { fmt } from "../core/vec.js";
import { findCounterbores, stripArea } from "../core/counterbore.js";
import { analyzeAllHoles } from "../rules/holes.js";
import { groupFix } from "../host/fix-groups.js";
import { rollbackSketch, rollbackFinished } from "./hole-sketch.js";

export const COUNTERBORE_RECIPE_ID = "counterbore";
export const LAYER_PARAMETER = "ffd_layer";
const REGION_TOL = 0.01;

/** Regions of about `area` with distinct centroids (the solver also lists duplicates of equal shape). */
function distinctRegions(profiles, area, count) {
  const seen = new Set();
  const out = [];
  for (const p of profiles) {
    const key = p.centroid.map((v) => v.toFixed(2)).join();
    if (p.holes !== 0 || Math.abs(p.area - area) > REGION_TOL * area || seen.has(key)) continue;
    seen.add(key);
    out.push(p.region);
  }
  if (out.length !== count) throw new Error(`The counterbore sketch produced ${out.length} bridge regions, expected ${count}`);
  return out;
}

async function ensureLayerParameter(host, profile) {
  const list = await host.run("parameters.list", {});
  if ((list.parameters ?? list).some((p) => p.name === LAYER_PARAMETER)) return;
  await host.run("parameters.set", { name: LAYER_PARAMETER, value: String(profile.layer), unit: "mm", category: "Print", note: "Print Advisor: layer height", compact: true });
}

export async function applyCounterboreBridges({ host, body, face, profile }) {
  const holes = await analyzeAllHoles(host, body, profile.up);
  const found = findCounterbores(holes, profile.up).find((c) => c.counterbore.name === face || c.ceiling === face);
  if (!found) throw new Error(`${face} is not a counterbore opening toward the bed with a smaller coaxial hole above it`);
  const { counterbore: cb, small, ceiling, ceilingEnd, smallEnd } = found;
  const d = small.diameter;
  if (!(cb.diameter > d * Math.SQRT2)) throw new Error("The counterbore must be wider than the small hole times 1.42 for the square bridge to fit");
  await ensureLayerParameter(host, profile);

  const state = { sketchId: null, active: false };
  const ids = [];
  try {
    // (a) strip: two lines tangent to the small hole, ending on the counterbore circle
    const stripSketch = await openCeilingSketch(host, state, body, ceiling, [ceilingEnd.edge, smallEnd.edge]);
    const [bigId, smallId] = stripSketch.projected;
    const big = stripSketch.circles[bigId];
    const sm = stripSketch.circles[smallId];
    const w = sm.r;
    const h = Math.sqrt(big.r * big.r - w * w);
    const constraints = [];
    for (const sx of [1, -1]) {
      const line = (await host.run("sketch.addLine", { sketch: state.sketchId, a: [sm.c[0] + sx * w, sm.c[1] - h], b: [sm.c[0] + sx * w, sm.c[1] + h] })).ids[0];
      constraints.push(
        { type: "vertical", line },
        { type: "tangent", a: line, b: smallId },
        { type: "pointOnCurve", point: { e: line, p: "a" }, curve: bigId },
        { type: "pointOnCurve", point: { e: line, p: "b" }, curve: bigId }
      );
    }
    await host.run("sketch.addConstraints", { sketch: state.sketchId, constraints });
    const stripRegions = distinctRegions((await host.run("sketch.get", { sketch: state.sketchId })).profiles, (stripArea(big.r, w) - Math.PI * w * w) / 2, 2);
    await host.run("sketch.finish", {});
    state.active = false;
    const stripSketchId = state.sketchId;
    ids.push(stripSketchId);

    // (b) square: four lines tangent to the small hole. Drawn before any cut so its projected edge still exists.
    const squareSketch = await openCeilingSketch(host, state, body, ceiling, [smallEnd.edge]);
    const sq = squareSketch.circles[squareSketch.projected[0]];
    const rect = await host.run("sketch.addRectangle", { sketch: state.sketchId, corner1: [sq.c[0] - sq.r, sq.c[1] - sq.r], corner2: [sq.c[0] + sq.r, sq.c[1] + sq.r] });
    await host.run("sketch.addConstraints", {
      sketch: state.sketchId,
      constraints: rect.ids.slice(0, 4).map((line) => ({ type: "tangent", a: line, b: squareSketch.projected[0] })),
    });
    const cornerArea = (4 * sq.r * sq.r - Math.PI * sq.r * sq.r) / 4;
    const squareRegions = distinctRegions((await host.run("sketch.get", { sketch: state.sketchId })).profiles, cornerArea, 4);
    await host.run("sketch.finish", {});
    state.active = false;
    const squareSketchId = state.sketchId;
    ids.push(squareSketchId);

    // The square goes first: the strip splits the ceiling face both sketches sit on, which would
    // leave a later feature "using a split face". It is cut over both layers; the strip is the first one.
    const square = await host.run("model.extrude", { sketch: squareSketchId, regions: squareRegions, operation: "cut", distance: `-2*${LAYER_PARAMETER}` });
    ids.push(square.id);
    checkCut(square, "square");
    const strip = await host.run("model.extrude", { sketch: stripSketchId, regions: stripRegions, operation: "cut", distance: `-${LAYER_PARAMETER}` });
    ids.push(strip.id);
    checkCut(strip, "strip");

    const name = `Counterbore bridges Ø${fmt(d)} (R3.5)`;
    const group = await groupFix(host, { ids, name, kind: "counterbore", rule: "R3.5" });
    return { group, name, sketches: [stripSketchId, squareSketchId], extrudes: [square.id, strip.id], face, body, counterbore: cb.name, hole: small.name, ceiling };
  } catch (err) {
    if (state.active) await rollbackSketch(host, state);
    await rollbackFinished(host, ids);
    throw err;
  }
}

function checkCut(extrude, what) {
  if (extrude.state && extrude.state !== "ok") throw new Error(`The ${what} cut failed (${extrude.state})`);
}

async function openCeilingSketch(host, state, body, ceiling, edgeKeys) {
  const created = await host.run("sketch.create", { plane: { body, face: ceiling } });
  state.sketchId = created.id;
  state.active = true;
  const projected = await host.run("sketch.project", { sketch: created.id, edges: edgeKeys.map((edge) => ({ body, edge })) });
  const sk = await host.run("sketch.get", { sketch: created.id });
  const circles = Object.fromEntries(sk.entities.filter((e) => e.kind === "circle").map((e) => [e.id, e]));
  if (!projected.ids.every((id) => circles[id])) throw new Error("Projecting the hole edges did not give circles");
  return { projected: projected.ids, circles };
}
