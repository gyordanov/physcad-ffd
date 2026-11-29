// R2.1 fixes: one native fillet feature on the sharp vertical edges, one native chamfer feature on the bed edges.
// The size is the document parameter (ffd_fillet / ffd_chamfer) unless an explicit size is passed, so editing it
// rebuilds the feature. A feature the app cannot build is deleted again: nothing half-applied stays in the timeline.
import { fmt } from "../core/vec.js";
import { FILLET_PARAMETER, CHAMFER_PARAMETER, edgeSizeParameterSets, edgeSizesFromParameters } from "../core/profile.js";
import { loadEdgeModel } from "../rules/r2-1-edges.js";

export const timelineIds = async (host) => new Set(((await host.run("document.get", {})).timeline || []).map((t) => t.id));

export async function removeNewFeatures(host, before) {
  const now = [...(await timelineIds(host))].filter((id) => !before.has(id));
  for (const id of now.reverse()) {
    try {
      await host.run("timeline.delete", { id });
    } catch {
      /* the original error is the useful one */
    }
  }
}

async function ensureSizeParameters(host) {
  const list = (await host.run("parameters.list", {})).parameters ?? [];
  const sizes = edgeSizesFromParameters(list);
  for (const p of edgeSizeParameterSets(sizes)) {
    if (!list.some((x) => x.name === p.name)) await host.run("parameters.set", { ...p, compact: true });
  }
  return sizes;
}

function chooseEdges(set, requested, what) {
  if (!set.length) throw new Error(`No ${what} on body to fix`);
  if (requested == null) return set;
  const wanted = [...requested].map((e) => (typeof e === "string" ? e : e && e.edge));
  const bad = wanted.filter((k) => !set.some((e) => e.key === k));
  if (bad.length || !wanted.length) throw new Error(`${bad.length ? bad.join(", ") : "No edge"} ${bad.length === 1 ? "is" : "are"} not ${what}`);
  return set.filter((e) => wanted.includes(e.key));
}

async function applyEdgeFeature({ host, body, command, args, name, size, unit }) {
  const before = await timelineIds(host);
  let made;
  try {
    made = await host.run(command, args);
    if (made.state && made.state !== "ok") throw new Error(made.message || `feature state ${made.state}`);
    if (!(await host.run("inspect.body", { body, summary: true })).valid) throw new Error("the result is not a valid solid");
    await host.run("timeline.edit", { id: made.id, patch: { name } });
  } catch (err) {
    await removeNewFeatures(host, before);
    throw new Error(`${name.replace(/ \(R.*$/, "")} of ${fmt(size)} mm ${unit} does not fit: ${err.message}. Nothing was changed; use a smaller size.`);
  }
  return made;
}

export async function applyFilletVertical({ host, body, edges, radius, profile }) {
  if (radius != null && !(Number(radius) > 0)) throw new Error("radius must be a number above 0");
  const sizes = await ensureSizeParameters(host);
  const model = await loadEdgeModel(host, body, profile.up);
  const chosen = chooseEdges(model.vertical, edges, "a sharp vertical outside edge of this body");
  const r = radius != null ? Number(radius) : sizes.fillet;
  const name = "Fillet vertical edges (R2.1)";
  const made = await applyEdgeFeature({
    host,
    body,
    command: "model.fillet",
    args: { edges: chosen.map((e) => ({ body, edge: e.key })), radius: radius != null ? r : FILLET_PARAMETER, ends: "square" },
    name,
    size: r,
    unit: "radius",
  });
  return { feature: made.id, name, body, edges: chosen.map((e) => e.key), radius: r, parameter: radius != null ? null : FILLET_PARAMETER };
}

export async function applyChamferBottom({ host, body, edges, size, profile }) {
  if (size != null && !(Number(size) > 0)) throw new Error("size must be a number above 0");
  const sizes = await ensureSizeParameters(host);
  const model = await loadEdgeModel(host, body, profile.up);
  const chosen = chooseEdges(model.bottom, edges, "a sharp edge of the face on the bed");
  const d = size != null ? Number(size) : sizes.chamfer;
  const name = "Chamfer bottom edges (R2.1)";
  const made = await applyEdgeFeature({
    host,
    body,
    command: "model.chamfer",
    args: { edges: chosen.map((e) => ({ body, edge: e.key })), distance: size != null ? d : CHAMFER_PARAMETER, chain: "single" },
    name,
    size: d,
    unit: "size",
  });
  return { feature: made.id, name, body, edges: chosen.map((e) => e.key), size: d, parameter: size != null ? null : CHAMFER_PARAMETER };
}
