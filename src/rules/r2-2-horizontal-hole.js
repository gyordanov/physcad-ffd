// R2.2: a round hole lying flat needs a teardrop or flat-roof top (it would otherwise print as an unsupported bridge).
import { fmt } from "../core/vec.js";
import { classifyHole } from "../core/classify.js";
import { ruleInfo } from "../core/rules.js";
import { horizontalHoleFixes } from "../core/fixes.js";
import { analyzeAllHoles } from "./holes.js";

export const RULE_ID = "R2.2";

export async function scanHorizontalHoles({ host, body, profile, holes }) {
  const all = holes || (await analyzeAllHoles(host, body, profile.up));
  const findings = [];
  for (const hole of all) {
    // a teardrop or a roof both leave flank edges and a partial circle behind
    if (!hole.complete || hole.hasTeardrop) continue;
    const orient = classifyHole(hole.axis, profile.up);
    if (orient.kind !== "horizontal") continue;
    const info = ruleInfo(RULE_ID);
    const depth = hole.through ? "through" : hole.blind ? "blind" : "closed";
    const fixes = horizontalHoleFixes(body, hole.name, hole.diameter);
    findings.push({
      id: `${RULE_ID}:${body}:${hole.name}`,
      rule: RULE_ID,
      severity: info.severity,
      title: `${info.title} Ø${fmt(hole.diameter)}`,
      detail: `Ø${fmt(hole.diameter)} x ${fmt(hole.length)} mm ${depth}, ${fmt(orient.angle)}° to the print direction`,
      url: info.url,
      body,
      faces: [hole.name],
      fix: fixes.find((f) => f.recommended),
      fixes,
      measures: { diameter: hole.diameter, length: hole.length, through: hole.through },
    });
  }
  return findings;
}
