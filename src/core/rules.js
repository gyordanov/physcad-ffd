// Rule metadata registry. Rule ids and anchors follow Rahix's article; titles and advice are our own words.

export const ARTICLE_URL = "https://blog.rahix.de/design-for-3d-printing";

export const RULES = Object.freeze({
  "R2.1": Object.freeze({
    id: "R2.1",
    title: "Edge treatment",
    advice: "Chamfer the edges around the face on the bed, and round the outside corners that run up along the print direction.",
    anchor: "#rule-R2.1",
    severity: "warning",
  }),
  "R2.2": Object.freeze({
    id: "R2.2",
    title: "Horizontal round hole",
    advice: "Round holes lying flat print their top as an unsupported bridge; give them a teardrop or flat-roof top.",
    anchor: "#rule-R2.2",
    severity: "warning",
  }),
  "R2.3": Object.freeze({
    id: "R2.3",
    title: "Seam teardrop",
    advice: "A round hole along the print direction has no corner for the layer seam; a small pointed corner takes the seam and keeps the circle true.",
    anchor: "#rule-R2.3",
    severity: "tool",
  }),
  "R3.1": Object.freeze({
    id: "R3.1",
    title: "Steep overhang",
    advice: "Keep downward faces within the overhang limit so that the part prints without supports.",
    anchor: "#rule-R3.1",
    severity: "warning",
  }),
  "R3.5": Object.freeze({
    id: "R3.5",
    title: "Counterbore printed upside down",
    advice: "A counterbore that opens toward the bed leaves its ceiling as a wide unsupported bridge; bridge it with a one-layer strip, then a one-layer square.",
    anchor: "#rule-R3.5",
    severity: "warning",
  }),
  "R4.1": Object.freeze({
    id: "R4.1",
    title: "Zip-tie channel",
    advice: "Hold cables with a zip tie threaded through the part: a curved tunnel, half a hollow cylinder under the surface, printed with its axis in the layer plane.",
    anchor: "#rule-R4.1",
    severity: "tool",
  }),
  "R5.4": Object.freeze({
    id: "R5.4",
    title: "Thread-forming ribs",
    advice: "Print three ribs inside a plain hole instead of a thread: the bolt forms its own thread into them.",
    anchor: "#rule-R5.4",
    severity: "tool",
  }),
});

export const ruleUrl = (id) => ARTICLE_URL + RULES[id].anchor;

export function ruleInfo(id) {
  const r = RULES[id];
  if (!r) throw new Error(`Unknown rule ${id}`);
  return { ...r, url: ruleUrl(id) };
}
