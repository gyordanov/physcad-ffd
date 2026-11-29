// Fix options for a horizontal hole (R2.2) and which one to recommend.

export const ROOF_MIN_DIAMETER = 6;

export const recommendedHoleFix = (diameter) => (diameter < ROOF_MIN_DIAMETER ? "teardrop" : "roof");

/** The fixes list of an R2.2 finding; `fix` of the finding is the recommended entry. */
export function horizontalHoleFixes(body, face, diameter) {
  const best = recommendedHoleFix(diameter);
  const args = { body, face };
  return [
    { id: "teardrop", title: "Teardrop top", command: "fixTeardrop", args: { ...args }, recommended: best === "teardrop" },
    { id: "roof", title: "Flat roof", command: "fixRoofBridge", args: { ...args }, recommended: best === "roof" },
  ];
}
