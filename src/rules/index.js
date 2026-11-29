// Scan rule registry: each scanner takes {host, body, profile, holes} and returns findings.
import { scanHorizontalHoles } from "./r2-2-horizontal-hole.js";
import { scanCounterbores } from "./r3-5-counterbore.js";
import { analyzeAllHoles } from "./holes.js";

export const SCANNERS = [scanHorizontalHoles, scanCounterbores];

/** Analysed holes plus the rule findings computed from them. */
export async function analyseBody(ctx) {
  const holes = await analyzeAllHoles(ctx.host, ctx.body, ctx.profile.up);
  const findings = [];
  for (const scanner of SCANNERS) findings.push(...(await scanner({ ...ctx, holes })));
  return { holes, findings };
}

export async function scanBody(ctx) {
  return (await analyseBody(ctx)).findings;
}
