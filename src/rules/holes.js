// Hole loading shared by the scan rules and the fix recipes.
import { analyzeHole } from "../core/hole.js";
import { channelFeatureIds, isChannelFace } from "./r4-1-zip-tie.js";

/** Loads one cylinder face as an analysed hole. */
export async function loadHole(host, body, faceName, up) {
  const cyl = await host.run("inspect.body", { body, faces: { names: [faceName] } });
  const face = (cyl.faces || []).find((f) => f.name === faceName);
  if (!face) throw new Error(`Face ${faceName} not found on body ${body}`);
  const hole = await analyzeWithPlanes(host, body, face, cyl.edges || [], up);
  if (!hole) throw new Error(`Face ${faceName} is not a round hole`);
  return hole;
}

async function analyzeWithPlanes(host, body, face, edges, up) {
  const names = [
    ...new Set(
      edges
        .filter((e) => e.curve === "circle" && e.faces.includes(face.name))
        .map((e) => e.faces.find((n) => n !== face.name))
        .filter(Boolean)
    ),
  ];
  const planes = {};
  if (names.length) {
    const res = await host.run("inspect.body", { body, faces: { names }, edges: false });
    for (const f of res.faces || []) planes[f.name] = f;
  }
  return analyzeHole(face, edges, planes, up);
}

/** Every internal cylinder of the body as an analysed hole. */
export async function analyzeAllHoles(host, body, up) {
  const all = await host.run("inspect.body", { body, faces: { surface: "cylinder" } });
  const holes = [];
  const channel = await channelFeatureIds(host);
  for (const face of all.faces || []) {
    if (!face.internal || isChannelFace(channel, face.name)) continue;
    const hole = await analyzeWithPlanes(host, body, face, all.edges || [], up);
    if (hole) holes.push(hole);
  }
  return holes;
}
