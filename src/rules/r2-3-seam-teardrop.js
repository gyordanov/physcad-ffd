// R2.3 is a tool, not a defect: scans never report it; selecting a vertical round hole offers the seam teardrop.
import { fmt } from "../core/vec.js";
import { ruleInfo } from "../core/rules.js";
import { faceFeature, featureOwners } from "../core/overhang.js";
import { readDocument } from "../host/fix-groups.js";
import { SEAM_ANGLE, seamRefusal } from "../core/seam.js";
import { findCounterbores } from "../core/counterbore.js";
import { holeFloors } from "./r4-1-zip-tie.js";
import { seamOptions } from "../core/options.js";

export const SEAM_RULE_ID = "R2.3";

/** Why a hole cannot take the tool, or null; shared by the offer and the command so they agree. */
export function seamHoleRefusal(hole, up, owners, holes) {
  const floors = holeFloors(holes);
  const floor = hole.openings.some((e) => e.plane && floors.has(e.plane));
  const counterbore = findCounterbores(holes, up).some((c) => c.counterbore.name === hole.name);
  return seamRefusal(hole, up, { owner: owners.get(faceFeature(hole.name)) || null, floor, counterbore });
}

/** One "tool" item per vertical, complete, open round hole that no plugin fix made and no seam teardrop sits on. */
export async function seamTeardropOffers({ host, body, holes, profile }) {
  const owners = featureOwners(await readDocument(host));
  const info = ruleInfo(SEAM_RULE_ID);
  const items = [];
  for (const hole of holes) {
    if (seamHoleRefusal(hole, profile.up, owners, holes)) continue;
    const fix = { id: "seamTeardrop", title: "Seam teardrop", command: "fixSeamTeardrop", args: { body, face: hole.name }, recommended: false };
    items.push({
      id: `${SEAM_RULE_ID}:${body}:${hole.name}`,
      kind: "tool",
      rule: SEAM_RULE_ID,
      title: "Seam teardrop",
      detail: `Ø${fmt(hole.diameter)} x ${fmt(hole.length)} mm vertical hole: a ${SEAM_ANGLE}° corner gives the perimeter seam a place that does not distort the circle`,
      url: info.url,
      body,
      faces: [hole.name],
      fixes: [fix],
      options: seamOptions(),
    });
  }
  return items;
}
