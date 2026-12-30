// R2.1: fillets on the outside corners that run along the print direction, chamfers on the edges of the bed face.
// One finding per body and kind; a selected edge gets the matching item with a "this edge" and an "all like it" fix.
import { fmt } from "../core/vec.js";
import { ruleInfo } from "../core/rules.js";
import { analyseEdges, totalLength } from "../core/edges.js";
import { DEFAULT_EDGE_SIZES } from "../core/profile.js";
import { faceFeature, featureOwners } from "../core/overhang.js";
import { readDocument } from "../host/fix-groups.js";

export const EDGE_RULE_ID = "R2.1";

/** Rules whose fixes shape the outside of the part; every other fix cuts a hole or channel. */
const OUTSIDE_RULES = new Set([EDGE_RULE_ID, "R3.1"]);

/** Ids of the features that this plugin's hole and channel fixes made; empty when the timeline cannot be read. */
async function cutFeatureIds(host) {
  try {
    return new Set([...featureOwners(await readDocument(host))].filter(([, rule]) => !OUTSIDE_RULES.has(rule)).map(([id]) => id));
  } catch {
    return new Set();
  }
}

export async function loadEdgeModel(host, body, up) {
  const res = await host.run("inspect.body", { body });
  const cuts = await cutFeatureIds(host);
  // a channel's mouths and a seam teardrop's corner are meant to be sharp
  const edges = (res.edges || []).filter((e) => !(e.faces || []).some((n) => cuts.has(faceFeature(n))));
  return analyseEdges({ edges, faces: res.faces || [], up });
}

const keys = (edges) => edges.map((e) => e.key);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function fixFor(kind, body, edgeKeys, title, recommended) {
  const command = kind === "vertical" ? "fixFilletVertical" : "fixChamferBottom";
  return { id: kind === "vertical" ? "fillet-vertical" : "chamfer-bottom", title, command, args: edgeKeys ? { body, edges: edgeKeys } : { body }, recommended };
}

const KINDS = {
  vertical: {
    title: "Round vertical edges",
    detail: (n, len, s) =>
      `${plural(n, "sharp vertical edge")} (${fmt(len)} mm in all) on the outside: a fillet lets the printer keep its speed through the corner (fillet ${fmt(s.fillet)} mm)`,
    all: (n) => `Fillet ${n === 1 ? "this edge" : `all ${n}`}`,
    one: "Fillet this edge",
    many: (n) => `Fillet these ${n} edges`,
    allLike: (n) => `Fillet all ${n} like it on this body`,
  },
  bottom: {
    title: "Chamfer bottom edges",
    detail: (n, len, s) =>
      `${plural(n, "sharp edge")} (${fmt(len)} mm in all) around the face on the bed: a ${fmt(s.chamfer)} mm chamfer avoids the squashed first layer. ` +
      "Round the vertical edges first so the chamfer follows the rounded corners",
    all: (n) => `Chamfer ${n === 1 ? "this edge" : `all ${n}`}`,
    one: "Chamfer this edge",
    many: (n) => `Chamfer these ${n} edges`,
    allLike: (n) => `Chamfer all ${n} like it on this body`,
  },
};

/** Findings for a body from its edge model: at most one per kind, with every edge key listed under `edges`. */
export function edgeFindings({ body, model, sizes = DEFAULT_EDGE_SIZES }) {
  const info = ruleInfo(EDGE_RULE_ID);
  const base = { rule: EDGE_RULE_ID, url: info.url, body, faces: [] };
  const findings = [];
  for (const kind of ["vertical", "bottom"]) {
    const set = model[kind];
    if (!set.length) continue;
    const fix = fixFor(kind, body, null, KINDS[kind].all(set.length), true);
    findings.push({
      ...base,
      id: `${EDGE_RULE_ID}:${body}:${kind}`,
      severity: info.severity,
      title: KINDS[kind].title,
      detail: KINDS[kind].detail(set.length, totalLength(set), sizes),
      edges: keys(set),
      fix,
      fixes: [fix],
      measures: { count: set.length, length: totalLength(set) },
    });
  }
  if (model.bottomRounded.length) {
    findings.push({
      ...base,
      id: `${EDGE_RULE_ID}:${body}:bottom-fillet`,
      severity: "info",
      title: "Rounded bottom edge",
      detail:
        `${plural(model.bottomRounded.length, "bottom edge")} rounded with a fillet: it starts as a steep overhang that prints badly. ` +
        "Use a chamfer there instead (no automatic fix: change or remove the fillet feature)",
      edges: keys(model.bottomRounded),
      fixes: [],
      measures: { count: model.bottomRounded.length, length: totalLength(model.bottomRounded) },
    });
  }
  return findings;
}

export async function scanEdges({ host, body, profile, sizes }) {
  return edgeFindings({ body, model: await loadEdgeModel(host, body, profile.up), sizes });
}

/** Items for picked edges: the finding of their kind with "this edge" and "all N like it" fixes. */
export function edgeSelectionItems({ body, model, picked, sizes = DEFAULT_EDGE_SIZES }) {
  const findings = edgeFindings({ body, model, sizes });
  const items = [];
  for (const kind of ["vertical", "bottom"]) {
    const hit = model[kind].filter((e) => picked.includes(e.key));
    const finding = findings.find((f) => f.id === `${EDGE_RULE_ID}:${body}:${kind}`);
    if (!hit.length || !finding) continue;
    const text = KINDS[kind];
    const here = fixFor(kind, body, keys(hit), hit.length === 1 ? text.one : text.many(hit.length), true);
    const fixes = [here];
    if (model[kind].length > hit.length) fixes.push(fixFor(kind, body, null, text.allLike(model[kind].length), false));
    items.push({ ...finding, fix: here, fixes });
  }
  const rounded = findings.find((f) => f.id === `${EDGE_RULE_ID}:${body}:bottom-fillet`);
  if (rounded && model.bottomRounded.some((e) => picked.includes(e.key))) items.push(rounded);
  return items;
}
