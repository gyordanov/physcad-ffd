// The plugin's commands as host-agnostic functions: `host.run(command, args)` is the only I/O.
import { makeProfile, profileFromParameters, profileToParameterSets, edgeSizesFromParameters, edgeSizeParameterSets } from "../core/profile.js";
import { vnorm, vscale } from "../core/vec.js";
import { analyseBody } from "../rules/index.js";
import { scanEdges, EDGE_RULE_ID } from "../rules/r2-1-edges.js";
import { scanOverhangs, OVERHANG_RULE_ID } from "../rules/r3-1-overhang.js";
import { overhangFromParameters, overhangParameterSet } from "../core/overhang.js";
import { ribThreadOffers } from "../rules/r5-4-rib-threads.js";
import { seamTeardropOffers } from "../rules/r2-3-seam-teardrop.js";
import { zipTieOffers, zipTieSketchOffer } from "../rules/r4-1-zip-tie.js";
import { zipTieFromParameters, zipTieParameterSets } from "../core/ziptie.js";
import { loadEdgeModel, edgeSelectionItems } from "../rules/r2-1-edges.js";
import { RECIPES } from "../recipes/index.js";
import { editItems, fixGroupItem, applyEdit } from "./edit.js";
import { normalizeSelection, bodiesToAnalyse, matchFindings, toItem, sketchPicks } from "../core/select.js";

export async function loadProfile(host) {
  const res = await host.run("parameters.list", {});
  return profileFromParameters(res.parameters ?? res);
}

/** Fillet radius and chamfer size from the document parameters (defaults when missing). */
export async function loadEdgeSizes(host) {
  const res = await host.run("parameters.list", {});
  return edgeSizesFromParameters(res.parameters ?? res);
}

/** Overhang limit (degrees from vertical) from the document parameter ffd_overhang (default 45). */
export async function loadOverhang(host) {
  const res = await host.run("parameters.list", {});
  return overhangFromParameters(res.parameters ?? res);
}

async function upFromBedFace(host, bedFace) {
  const res = await host.run("inspect.body", { body: bedFace.body, faces: { names: [bedFace.face] }, edges: false });
  const face = (res.faces || []).find((f) => f.name === bedFace.face);
  if (!face || face.surface !== "plane" || !face.normal) throw new Error("bedFace must be a planar face");
  // the bed face's outward normal points down into the bed
  return vscale(vnorm(face.normal), -1);
}

/** Zip-tie channel width and thickness from the document parameters (the article's values when missing). */
export async function loadZipTieSizes(host) {
  const res = await host.run("parameters.list", {});
  return zipTieFromParameters(res.parameters ?? res);
}

/** Stores the print profile in document parameters so it travels with the file. */
export async function setup(host, args = {}) {
  const current = await loadProfile(host);
  const up = args.bedFace ? await upFromBedFace(host, args.bedFace) : args.up;
  const profile = makeProfile({ layer: args.layer ?? current.layer, nozzle: args.nozzle ?? current.nozzle, up: up ?? current.up });
  const currentSizes = await loadEdgeSizes(host);
  const sizes = { fillet: args.fillet ?? currentSizes.fillet, chamfer: args.chamfer ?? currentSizes.chamfer };
  const overhang = args.overhang ?? (await loadOverhang(host));
  const currentTie = await loadZipTieSizes(host);
  const zipTie = { width: args.zipTieWidth ?? currentTie.width, thickness: args.zipTieThickness ?? currentTie.thickness };
  const sets = [...profileToParameterSets(profile), ...edgeSizeParameterSets(sizes), overhangParameterSet(overhang), ...zipTieParameterSets(zipTie)];
  for (const p of sets) await host.run("parameters.set", { ...p, compact: true });
  return { profile, sizes, overhang: Number(overhang), zipTie };
}

export async function resolveBody(host, body) {
  if (body) return body;
  const sel = await host.run("selection.get", {});
  const picked = [...new Set((sel.selection || []).map((s) => s.body).filter(Boolean))];
  if (picked.length === 1) return picked[0];
  if (picked.length > 1) throw new Error("More than one body is selected; select one body or pass `body`");
  const doc = await host.run("document.get", {});
  const visible = (doc.bodies || []).filter((b) => b.visible !== false);
  if (visible.length === 1) return visible[0].id;
  throw new Error(visible.length ? "Several bodies are visible: select one body or pass `body`" : "There is no body to scan");
}

export async function scan(host, args = {}) {
  const body = await resolveBody(host, args.body);
  const profile = await loadProfile(host);
  const sizes = await loadEdgeSizes(host);
  const overhang = await loadOverhang(host);
  const wanted = (id) => !args.rules || args.rules.includes(id);
  const findings = [];
  // hole findings first, then R2.1, then R3.1; `rules` limits what runs
  const holeRules = ["R2.2", "R3.5"].some(wanted);
  const analysed = holeRules || wanted(OVERHANG_RULE_ID) ? await analyseBody({ host, body, profile }) : null;
  if (holeRules) findings.push(...analysed.findings.filter((f) => wanted(f.rule)));
  if (wanted(EDGE_RULE_ID)) findings.push(...(await scanEdges({ host, body, profile, sizes })));
  if (wanted(OVERHANG_RULE_ID)) {
    findings.push(...(await scanOverhangs({ host, body, profile, limit: overhang, holes: analysed.holes, holeFindings: analysed.findings })));
  }
  return { profile, sizes, overhang, body, findings };
}

export async function fixTeardrop(host, args) {
  if (!args || !args.body || !args.face) throw new Error("fixTeardrop needs `body` and `face` (the hole's cylindrical face)");
  const profile = await loadProfile(host);
  return RECIPES.teardrop({ host, body: args.body, face: args.face, angle: args.angle ?? 90, profile });
}

export async function fixRoofBridge(host, args) {
  if (!args || !args.body || !args.face) throw new Error("fixRoofBridge needs `body` and `face` (the hole's cylindrical face)");
  const profile = await loadProfile(host);
  return RECIPES.roof({ host, body: args.body, face: args.face, overhang: args.overhang ?? 45, clearance: args.clearance ?? 0.2, profile });
}

export async function fixCounterboreBridges(host, args) {
  if (!args || !args.body || !args.face) throw new Error("fixCounterboreBridges needs `body` and `face` (the counterbore's cylindrical face or its ceiling)");
  const profile = await loadProfile(host);
  return RECIPES.counterbore({ host, body: args.body, face: args.face, profile });
}

export async function fixSeamTeardrop(host, args) {
  if (!args || !args.body || !args.face) throw new Error("fixSeamTeardrop needs `body` and `face` (the hole's cylindrical face)");
  const profile = await loadProfile(host);
  return RECIPES.seamTeardrop({ host, ...args, profile });
}

export async function fixRibThreads(host, args) {
  if (!args || !args.body || !args.face) throw new Error("fixRibThreads needs `body` and `face` (the hole's cylindrical face)");
  const profile = await loadProfile(host);
  return RECIPES.ribthreads({ host, ...args, profile });
}

/** Changes the options of an applied fix (`group`, or any `feature` inside it): rebuilt in the same group, untouched when refused. */
export async function editFix(host, args) {
  return applyEdit(host, args, await loadProfile(host));
}

/** The point a face was picked at, when the selection carries one (undefined otherwise). */
async function pickedPointOn(host, body, face) {
  try {
    const sel = await host.run("selection.get", {});
    const hit = (sel.selection || []).find((s) => s.body === body && s.face === face);
    const p = hit && (hit.point || hit.pickPoint);
    return Array.isArray(p) && p.length === 3 && p.every(Number.isFinite) ? p : undefined;
  } catch {
    return undefined;
  }
}

export async function addZipTieChannel(host, args) {
  if (!args || !args.body || !args.face) throw new Error("addZipTieChannel needs `body` and `face` (a planar face)");
  const profile = await loadProfile(host);
  const picked = args.at ? undefined : await pickedPointOn(host, args.body, args.face);
  return RECIPES.ziptie({ host, ...args, profile, picked });
}

export async function addZipTieChannelsAtPoints(host, args) {
  if (!args || !args.sketch) throw new Error("addZipTieChannelsAtPoints needs `sketch` (the id of a sketch with points)");
  const profile = await loadProfile(host);
  return RECIPES.zipTiePoints({ host, ...args, profile });
}

export async function fixFilletVertical(host, args) {
  if (!args || !args.body) throw new Error("fixFilletVertical needs `body`");
  const profile = await loadProfile(host);
  return RECIPES.filletVertical({ host, body: args.body, edges: args.edges, radius: args.radius, profile });
}

export async function fixChamferBottom(host, args) {
  if (!args || !args.body) throw new Error("fixChamferBottom needs `body`");
  const profile = await loadProfile(host);
  return RECIPES.chamferBottom({ host, body: args.body, edges: args.edges, size: args.size, profile });
}

export async function fixChamferUnderside(host, args) {
  if (!args || !args.body) throw new Error("fixChamferUnderside needs `body`");
  const profile = await loadProfile(host);
  return RECIPES.chamferUnderside({ host, body: args.body, faces: args.faces, profile, limit: await loadOverhang(host) });
}

/** Selects a finding's faces and edges and frames them. */
export async function show(host, args) {
  const items = [
    ...(args.faces || []).map((face) => ({ type: "face", body: args.body, face })),
    ...(args.edges || []).map((edge) => ({ type: "edge", body: args.body, edge })),
  ];
  await host.run("selection.set", { items });
  await host.run("view.fitSelection", {});
  return { selected: items.length };
}

/** Print fixes for what is picked right now (only the bodies owning a picked face or edge are analysed), or the edit form of the fix `group`. */
export async function suggest(host, { group } = {}) {
  if (group) return { selection: [], items: [await fixGroupItem(host, group)] };
  const raw = await host.run("selection.get", {});
  const selection = normalizeSelection(raw);
  const bodies = bodiesToAnalyse(selection);
  const picks = sketchPicks(raw);
  if (!bodies.length && !picks.sketches.size && !picks.features.length) return { selection, items: [] };
  const profile = await loadProfile(host);
  const editable = picks.features.length ? await editItems(host, picks.features).catch(() => []) : [];
  const sketchItems = await sketchToolItems(host, profile, picks);
  if (!bodies.length) return { selection, items: [...editable, ...sketchItems] };
  const findings = [];
  const tools = [];
  const edgeItems = [];
  const holeResults = new Map();
  const zipTie = [];
  for (const body of bodies) {
    const analysed = await analyseBody({ host, body, profile });
    holeResults.set(body, analysed);
    findings.push(...analysed.findings);
    tools.push(...ribThreadOffers({ body, holes: analysed.holes }));
    tools.push(...(await seamItems(host, profile, body, analysed.holes)));
    zipTie.push(...(await zipTieItems(host, profile, selection, body, analysed.holes)));
    // hole rims belong to the hole rules; only other picked edges are looked at for R2.1
    const picked = selection
      .filter((s) => s.type === "edge" && s.body === body && !matchFindings(findings, [s]).length)
      .map((s) => s.edge);
    if (picked.length) {
      const model = await loadEdgeModel(host, body, profile.up);
      edgeItems.push(...edgeSelectionItems({ body, model, picked, sizes: await loadEdgeSizes(host) }));
    }
  }
  // rule fixes first (holes, edges, overhangs); tools are the secondary action
  const items = [...matchFindings(findings, selection), ...edgeItems].map(toItem);
  const overhangs = await overhangItems(host, profile, selection, bodies, holeResults);
  return { selection, items: [...editable, ...items, ...overhangs, ...matchFindings([...tools, ...zipTie], selection).map(toItem), ...sketchItems] };
}

/** Zip-tie tool items for the picked sketches (and picked timeline features that are sketches); an unreadable one hides nothing else. */
async function sketchToolItems(host, profile, picks) {
  const sketches = new Map(picks.sketches);
  if (picks.features.length) {
    try {
      const doc = await host.run("document.get", {});
      for (const f of doc.timeline || []) if (f.type === "sketch" && picks.features.includes(f.id)) sketches.set(f.id, null);
    } catch {
      /* no timeline, no sketch features */
    }
  }
  const items = [];
  for (const [sketch, picked] of sketches) {
    try {
      const item = await zipTieSketchOffer({ host, sketch, picked, profile });
      if (item) items.push(toItem(item));
    } catch {
      /* the other items stand without it */
    }
  }
  return items;
}

/** Seam teardrop offers for a body's vertical holes; an unreadable model hides nothing else. */
async function seamItems(host, profile, body, holes) {
  try {
    return await seamTeardropOffers({ host, body, holes, profile });
  } catch {
    return [];
  }
}

/** Zip-tie channel offers for the picked faces of a body; an unreadable model hides nothing else. */
async function zipTieItems(host, profile, selection, body, holes) {
  const picked = selection.filter((s) => s.type === "face" && s.body === body).map((s) => s.face);
  if (!picked.length) return [];
  try {
    return await zipTieOffers({ host, body, picked, holes, profile });
  } catch {
    return [];
  }
}

/** The overhang item for each picked face that overhangs, with that face's angle; an unreadable model hides nothing else. */
async function overhangItems(host, profile, selection, bodies, holeResults) {
  const items = [];
  for (const body of bodies) {
    const picked = selection.filter((s) => s.type === "face" && s.body === body);
    if (!picked.length) continue;
    try {
      const { holes, findings: holeFindings } = holeResults.get(body);
      const found = await scanOverhangs({ host, body, profile, limit: await loadOverhang(host), holes, holeFindings });
      for (const f of matchFindings(found, picked)) {
        const angle = Math.max(...picked.map((s) => f.angles[s.face]).filter((a) => a != null));
        items.push({ ...toItem(f), angle });
      }
    } catch {
      /* the hole and edge items stand without it */
    }
  }
  return items;
}
