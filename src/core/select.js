// Maps PhysCAD's selection entries onto scan findings. Pure: no host access.

/** Selection entries as {type, body, face?, edge?}; edges are keyed `faceA|faceB`. */
export function normalizeSelection(raw) {
  const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.selection) ? raw.selection : [];
  const out = [];
  for (const s of list) {
    if (!s || !s.body) continue;
    if (s.face) out.push({ type: "face", body: s.body, face: s.face, ...(Array.isArray(s.point) && s.point.length === 3 ? { point: s.point } : {}) });
    else if (s.edge || s.key) out.push({ type: "edge", body: s.body, edge: s.edge || s.key });
    else out.push({ type: "body", body: s.body });
  }
  return out;
}

/**
 * Sketches the raw selection points at: sketch -> null when a profile was picked (the whole sketch), else the set of
 * picked entity ids. `features` are picked timeline features, still to be checked for being sketches.
 */
export function sketchPicks(raw) {
  const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.selection) ? raw.selection : [];
  const sketches = new Map();
  const features = [];
  for (const s of list) {
    if (!s) continue;
    if (s.type === "feature" && s.id) features.push(s.id);
    else if (s.type === "region" && s.sketch) sketches.set(s.sketch, null);
    else if (s.type === "entity" && s.sketch && s.id) {
      if (!sketches.has(s.sketch)) sketches.set(s.sketch, new Set());
      const have = sketches.get(s.sketch);
      if (have) have.add(s.id);
    }
  }
  return { sketches, features };
}

/** Face names an entry touches: the face itself, or both sides of an edge key. */
export function faceNamesOf(entry) {
  if (entry.type === "face") return [entry.face];
  if (entry.type === "edge") return String(entry.edge).split("|");
  return [];
}

/** Bodies that need analysing: only those with a picked face or edge. */
export function bodiesToAnalyse(selection) {
  return [...new Set(selection.filter((s) => s.type !== "body").map((s) => s.body))];
}

/** Findings whose faces include a picked face or a side of a picked edge, on the same body. */
export function matchFindings(findings, selection) {
  return findings.filter((f) =>
    selection.some((s) => s.body === f.body && faceNamesOf(s).some((name) => f.faces.includes(name)))
  );
}

/** The panel-facing shape of a finding. */
export function toItem(f) {
  const item = { id: f.id, kind: f.kind || "finding", rule: f.rule, title: f.title, detail: f.detail, url: f.url, body: f.body, faces: f.faces, fixes: f.fixes };
  const extra = { ...(f.edges ? { edges: f.edges } : {}), ...(f.angles ? { angles: f.angles } : {}), ...(f.options ? { options: f.options } : {}) };
  return { ...item, ...extra };
}
