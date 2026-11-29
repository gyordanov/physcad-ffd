// R3.5: a counterbore that opens toward the bed leaves a wide unsupported ceiling above the small hole.
import { findCounterbores } from "../core/counterbore.js";
import { fmt } from "../core/vec.js";
import { ruleInfo } from "../core/rules.js";
import { analyzeAllHoles } from "./holes.js";

export const COUNTERBORE_RULE_ID = "R3.5";

export async function scanCounterbores({ host, body, profile, holes }) {
  const all = holes || (await analyzeAllHoles(host, body, profile.up));
  const info = ruleInfo(COUNTERBORE_RULE_ID);
  return findCounterbores(all, profile.up).map(({ counterbore: cb, small, ceiling }) => {
    const fix = { id: "counterbore", title: "Bridge the ceiling", command: "fixCounterboreBridges", args: { body, face: cb.name }, recommended: true };
    return {
      id: `${COUNTERBORE_RULE_ID}:${body}:${cb.name}`,
      rule: COUNTERBORE_RULE_ID,
      severity: info.severity,
      title: `${info.title} Ø${fmt(cb.diameter)} over Ø${fmt(small.diameter)}`,
      detail: `Ø${fmt(cb.diameter)} x ${fmt(cb.length)} mm counterbore opens toward the bed above a Ø${fmt(small.diameter)} hole`,
      url: info.url,
      body,
      faces: [cb.name, ceiling],
      fix,
      fixes: [fix],
      measures: { diameter: small.diameter, counterboreDiameter: cb.diameter, counterboreDepth: cb.length },
    };
  });
}
