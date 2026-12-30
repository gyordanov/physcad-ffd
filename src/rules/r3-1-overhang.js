// R3.1: avoid the necessity of support material. One finding per body listing every face that leans below the print
// direction by more than the limit (ffd_overhang), apart from what R2.1, R2.2 and R3.5 own.
import { fmt } from "../core/vec.js";
import { ruleInfo } from "../core/rules.js";
import { readDocument } from "../host/fix-groups.js";
import { classifyHole } from "../core/classify.js";
import { analyseEdges } from "../core/edges.js";
import { featureOwners, overhangCandidates, needsSamples, samplePoints, steepFaces, findLedges, FLAT_DEG } from "../core/overhang.js";

export const OVERHANG_RULE_ID = "R3.1";

const MAX_FACES = 5000;
const countOf = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const round2 = (v) => Math.round(v * 100) / 100;

/**
 * Reads the body and decides which faces overhang. `holes` and `holeFindings` come from the hole rules so that their
 * faces are left to them; normals of non-analytic surfaces are sampled through the app.
 */
export async function loadOverhangModel({ host, body, profile, limit, holes = [], holeFindings = [] }) {
  const res = await host.run("inspect.body", { body, maxFaces: MAX_FACES });
  const faces = res.faces || [];
  const edges = res.edges || [];
  const owners = featureOwners(await readDocument(host));
  const bed = analyseEdges({ edges, faces, up: profile.up });
  const rounded = bed.bottomRounded.flatMap((e) => e.faces).filter((n) => !bed.bedFaces.includes(n));
  const walls = holes.filter((h) => classifyHole(h.axis, profile.up).kind === "horizontal" && (h.complete || h.hasTeardrop)).map((h) => h.name);
  const skipFaces = [...rounded, ...walls, ...holeFindings.flatMap((f) => f.faces || [])];
  const candidates = overhangCandidates({ faces, edges, bedFaces: bed.bedFaces, owners, skipFaces });
  const samples = {};
  for (const face of candidates.filter((f) => needsSamples(f) || f.surface === "cone")) {
    const points = samplePoints(face, edges);
    if (points.length) samples[face.name] = ((await host.run("inspect.surfaceNormals", { body, face: face.name, points })).points || []).filter((s) => s.normal);
  }
  const steep = steepFaces({ candidates, edges, up: profile.up, limit, samples });
  return { limit, steep, ledges: findLedges({ faces, edges, up: profile.up, steep, limit }), bedFaces: bed.bedFaces };
}

/** The finding for a body from its overhang model; none when every face is within the limit. */
export function overhangFindings({ body, model }) {
  if (!model.steep.length) return [];
  const info = ruleInfo(OVERHANG_RULE_ID);
  const worst = model.steep[0].angle;
  const n = model.steep.length;
  const approximate = model.steep.filter((s) => !s.exact).map((s) => s.face);
  const fix = model.ledges.length
    ? { id: "chamfer-underside", title: "Chamfer the underside", command: "fixChamferUnderside", args: { body }, recommended: true }
    : null;
  const notes = [
    fix ? `${countOf(model.ledges.length, "flat ledge")} can take a 45° chamfer under it` : "no automatic fix: reshape the feature (chamfer or round it to the limit, or print another way up)",
    model.steep.some((s) => s.angle >= FLAT_DEG) ? "a flat face between two supports prints as a bridge and is fine when short" : null,
    approximate.length ? `${countOf(approximate.length, "curved face")} estimated from sampled normals` : null,
  ].filter(Boolean);
  return [
    {
      rule: OVERHANG_RULE_ID,
      id: `${OVERHANG_RULE_ID}:${body}:overhang`,
      severity: info.severity,
      title: "Steep overhangs",
      detail: `${countOf(n, "face")} lean${n === 1 ? "s" : ""} more than ${fmt(model.limit)}° from vertical (worst ${fmt(worst)}°): ${notes.join("; ")}`,
      url: info.url,
      body,
      faces: model.steep.map((s) => s.face),
      angles: Object.fromEntries(model.steep.map((s) => [s.face, round2(s.angle)])),
      ...(approximate.length ? { approximate } : {}),
      ...(fix ? { fix } : {}),
      fixes: fix ? [fix] : [],
      measures: { count: n, worst: round2(worst), limit: model.limit, exact: approximate.length === 0 },
    },
  ];
}

export async function scanOverhangs({ host, body, profile, limit, holes, holeFindings }) {
  return overhangFindings({ body, model: await loadOverhangModel({ host, body, profile, limit, holes, holeFindings }) });
}
