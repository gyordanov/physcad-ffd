// R5.4 is a tool, not a defect: scans never report it; selecting a plain round hole of a thread size offers it.
import { fmt } from "../core/vec.js";
import { ruleInfo } from "../core/rules.js";
import { pickRibSize } from "../core/ribthreads.js";
import { ribOptions } from "../core/options.js";

export const RIB_RULE_ID = "R5.4";

/** One "tool" item per plain (complete, open) round hole whose diameter fits a rib thread size; any hole direction. */
export function ribThreadOffers({ body, holes }) {
  const info = ruleInfo(RIB_RULE_ID);
  const items = [];
  for (const hole of holes) {
    if (!hole.complete || !hole.openings.some((o) => o.plane)) continue;
    const size = pickRibSize(hole.diameter);
    if (!size) continue;
    const fix = { id: "ribthreads", title: `Rib threads ${size.name}`, command: "fixRibThreads", args: { body, face: hole.name, size: size.name }, recommended: false };
    items.push({
      id: `${RIB_RULE_ID}:${body}:${hole.name}`,
      kind: "tool",
      rule: RIB_RULE_ID,
      title: `Rib threads ${size.name}`,
      detail: `Ø${fmt(hole.diameter)} x ${fmt(hole.length)} mm hole: three printed ribs let a ${size.name} bolt form its own thread`,
      url: info.url,
      body,
      faces: [hole.name],
      fixes: [fix],
      options: ribOptions({ diameter: hole.diameter, offered: size.name }),
    });
  }
  return items;
}
