// Which edges to outline for scan findings, one coloured set per rule. Pure.

/** Outline colour per scan rule; panel.js has the same table for its cards. */
export const RULE_COLORS = Object.freeze({ "R2.1": "#00a3a3", "R2.2": "#e0218a", "R3.1": "#e03131", "R3.5": "#8a4fff" });

/**
 * One set per rule: {rule, color, edges:[{body, edge}]}, empty for a rule without findings. A face is outlined by the edges
 * that border it; `borders` is body -> Map(edge key -> face names).
 */
export function outlineSets(findings, borders) {
  return Object.entries(RULE_COLORS).map(([rule, color]) => {
    const keys = new Map();
    for (const f of findings.filter((x) => x.rule === rule)) {
      const wanted = new Set(f.edges || []);
      for (const [key, sides] of borders.get(f.body) || []) {
        // a closed face's seam has the same face on both sides and is no border
        if (sides[0] !== sides[1] && sides.some((n) => (f.faces || []).includes(n))) wanted.add(key);
      }
      for (const edge of wanted) keys.set(`${f.body} ${edge}`, { body: f.body, edge });
    }
    return { rule, color, edges: [...keys.values()] };
  });
}
