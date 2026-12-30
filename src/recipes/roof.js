// Flat-roof fix: the teardrop's flanks, cut off by a roof line perpendicular to the print direction
// that sits one clearance above the hole (an offset circle keeps it following the hole's radius).
import { fmt } from "../core/vec.js";
import { classifyHole } from "../core/classify.js";
import { roofArea, roofPoints, roofGeometry } from "../core/roof.js";
import { loadHole } from "../rules/holes.js";
import { groupFix } from "../host/fix-groups.js";
import { openHoleSketch, addFlanks, cutAlongHole, rollbackSketch, pinKind } from "./hole-sketch.js";

export const ROOF_RECIPE_ID = "roof";

export async function applyRoofBridge({ host, body, face, overhang = 45, clearance = 0.2, profile }) {
  const up = profile.up;
  const hole = await loadHole(host, body, face, up);
  if (!hole.complete) throw new Error(`Face ${face} is not a full round hole`);
  if (hole.hasTeardrop) throw new Error(`Hole ${face} already has a teardrop or roof`);
  const orient = classifyHole(hole.axis, up);
  if (orient.kind !== "horizontal") throw new Error(`Hole ${face} is ${orient.kind} (${orient.angle.toFixed(1)}° to the print direction), not horizontal`);
  roofGeometry(hole.radius, overhang, clearance);

  const entry = hole.openings.find((e) => e.plane);
  if (!entry) throw new Error(`Hole ${face} does not open onto a plane square to its axis`);
  const far = entry === hole.ends.lo ? hole.ends.hi : hole.ends.lo;
  const state = { sketchId: null, active: false };
  try {
    const { sketchId, up2, circle, circleId } = await openHoleSketch(host, state, body, entry, up);
    const pin = pinKind(up2);
    if (!pin) throw new Error("The flat roof needs the print direction along a sketch axis of the hole's entry face");
    const { l1, l2 } = await addFlanks(host, sketchId, circle, circleId, 2 * overhang, up2);

    // the roof is tangent to a construction circle one clearance outside the hole, so it follows the radius
    let guide = circleId;
    if (clearance > 0) {
      const off = await host.run("sketch.offset", {
        sketch: sketchId,
        entities: [circleId],
        distance: clearance,
        toward: [circle.c[0] + (circle.r + 1) * up2[0], circle.c[1] + (circle.r + 1) * up2[1]],
      });
      guide = off.added[0];
      await host.run("sketch.toggleConstruction", { sketch: sketchId, ids: [guide] });
    }
    const pts = roofPoints(circle.c, circle.r, overhang, clearance, up2);
    const roof = (await host.run("sketch.addLine", { sketch: sketchId, a: pts.c1, b: pts.c2 })).ids[0];
    await host.run("sketch.addConstraints", {
      sketch: sketchId,
      constraints: [
        { type: "pointOnCurve", point: { e: roof, p: "a" }, curve: l1 },
        { type: "pointOnCurve", point: { e: roof, p: "b" }, curve: l2 },
        { type: "tangent", a: roof, b: guide },
        { type: pin === "vertical" ? "horizontal" : "vertical", points: [{ e: roof, p: "a" }, { e: roof, p: "b" }] },
      ],
    });

    const solved = await host.run("sketch.get", { sketch: sketchId });
    const want = roofArea(circle.r, overhang, clearance);
    const region = (solved.profiles || [])
      .filter((p) => p.holes === 0 && Math.abs(p.area - want) <= 0.02 * want)
      .sort((a, b) => Math.abs(a.area - want) - Math.abs(b.area - want))[0];
    if (!region) throw new Error("The roof sketch produced no region of the expected size");
    await host.run("sketch.finish", {});
    state.active = false;

    const extrude = await cutAlongHole(host, { body, sketchId, region: region.region, far, length: hole.length, what: "roof" });
    const name = `Roof bridge Ø${fmt(hole.diameter)} (R2.2)`;
    const group = await groupFix(host, { ids: [sketchId, extrude.id], name, kind: "roof", rule: "R2.2" });
    return { group, name, sketch: sketchId, extrude: extrude.id, face, body, overhang, clearance, up2d: up2 };
  } catch (err) {
    await rollbackSketch(host, state);
    throw err;
  }
}
