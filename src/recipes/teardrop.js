// Teardrop fix: sketch on the face the hole opens onto, project the hole's own circle (linked),
// add the two tangent flanks, cut the tip region the hole's length, then group the features.
import { fmt } from "../core/vec.js";
import { classifyHole } from "../core/classify.js";
import { tipArea } from "../core/teardrop.js";
import { loadHole } from "../rules/holes.js";
import { groupFix } from "../host/fix-groups.js";
import { openHoleSketch, addFlanks, cutAlongHole, rollbackSketch } from "./hole-sketch.js";

export const RECIPE_ID = "teardrop";

export async function applyTeardrop({ host, body, face, angle = 90, profile }) {
  if (!(angle > 20 && angle < 160)) throw new Error("angle must be between 20 and 160 degrees");
  const up = profile.up;
  const hole = await loadHole(host, body, face, up);
  if (!hole.complete) throw new Error(`Face ${face} is not a full round hole`);
  if (hole.hasTeardrop) throw new Error(`Hole ${face} already has a teardrop or roof`);
  const orient = classifyHole(hole.axis, up);
  if (orient.kind !== "horizontal") throw new Error(`Hole ${face} is ${orient.kind} (${orient.angle.toFixed(1)}° to the print direction), not horizontal`);

  const entry = hole.openings.find((e) => e.plane);
  if (!entry) throw new Error(`Hole ${face} does not open onto a plane square to its axis`);
  const far = entry === hole.ends.lo ? hole.ends.hi : hole.ends.lo;
  const state = { sketchId: null, active: false };
  try {
    const { sketchId, up2, circle, circleId } = await openHoleSketch(host, state, body, entry, up);
    await addFlanks(host, sketchId, circle, circleId, angle, up2);

    const solved = await host.run("sketch.get", { sketch: sketchId });
    const want = tipArea(circle.r, angle);
    const region = (solved.profiles || [])
      .filter((p) => p.holes === 0 && Math.abs(p.area - want) <= 0.05 * want)
      .sort((a, b) => Math.abs(a.area - want) - Math.abs(b.area - want))[0];
    if (!region) throw new Error("The teardrop sketch produced no tip region of the expected size");
    await host.run("sketch.finish", {});
    state.active = false;

    const extrude = await cutAlongHole(host, { body, sketchId, region: region.region, far, length: hole.length, what: "teardrop" });
    const name = `Teardrop Ø${fmt(hole.diameter)} (R2.2)`;
    const group = await groupFix(host, { ids: [sketchId, extrude.id], name, kind: "teardrop", rule: "R2.2" });
    return { group, name, sketch: sketchId, extrude: extrude.id, face, body, angle, up2d: up2 };
  } catch (err) {
    await rollbackSketch(host, state);
    throw err;
  }
}
