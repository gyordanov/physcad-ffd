// R3.1 fix: a native 45 deg chamfer in the concave corner under a flat ledge, as wide as the ledge sticks out, so its
// underside becomes a slope within the limit. A chamfer the app cannot build is removed again with everything made before it.
import { loadOverhangModel } from "../rules/r3-1-overhang.js";
import { analyseBody } from "../rules/index.js";
import { timelineIds, removeNewFeatures } from "./edges.js";

const NAME = "Chamfer underside (R3.1)";

async function currentLedges({ host, body, profile, limit }) {
  const { holes, findings } = await analyseBody({ host, body, profile });
  return (await loadOverhangModel({ host, body, profile, limit, holes, holeFindings: findings })).ledges;
}

export async function applyChamferUnderside({ host, body, faces, profile, limit }) {
  const ctx = { host, body, profile, limit };
  const first = await currentLedges(ctx);
  const wanted = faces == null ? first.map((l) => l.face) : [...faces];
  const unknown = wanted.filter((f) => !first.some((l) => l.face === f));
  if (!wanted.length || unknown.length) {
    throw new Error(unknown.length ? `${unknown.join(", ")} is not a flat ledge with a wall below it` : "No flat ledge with a wall below it on this body to chamfer");
  }
  const before = await timelineIds(host);
  const features = [];
  const distances = [];
  try {
    // an edge key can change after a chamfer, so each ledge is looked up again by its face
    for (const face of wanted) {
      const ledge = (await currentLedges(ctx)).find((l) => l.face === face);
      if (!ledge) throw new Error(`${face} is no longer a flat ledge`);
      const made = await host.run("model.chamfer", { edges: [{ body, edge: ledge.edge }], distance: ledge.distance, chain: "single" });
      if (made.state && made.state !== "ok") throw new Error(made.message || `feature state ${made.state}`);
      features.push(made.id);
      distances.push(ledge.distance);
      await host.run("timeline.edit", { id: made.id, patch: { name: NAME } });
    }
    if (!(await host.run("inspect.body", { body, summary: true })).valid) throw new Error("the result is not a valid solid");
  } catch (err) {
    await removeNewFeatures(host, before);
    throw new Error(`Chamfer underside of ${wanted.join(", ")} does not fit: ${err.message}. Nothing was changed.`);
  }
  return { name: NAME, body, features, faces: wanted, distances };
}
