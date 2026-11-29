// Option descriptions a tool item carries so the panel can draw its fields without knowing the tools.
// Each: {name (the command argument), label, kind: "length"|"angle"|"choice"|"toggle", default, min?, max?, step?, choices?}.
import { SEAM_ANGLE, SEAM_ANGLE_MIN, SEAM_ANGLE_MAX } from "./seam.js";
import { RIB_TABLE, ribParams, checkHoleFits } from "./ribthreads.js";
import { DEFAULT_ZIPTIE } from "./ziptie.js";

const round = (v, places = 2) => Math.round(v * 10 ** places) / 10 ** places;

const rotationOption = (def, label = "Rotation") => ({ name: "rotation", label, kind: "angle", default: round(def, 1), min: -360, max: 360, step: 5 });

/** Fields of the zip-tie tools: sizes default to the document parameters, rotation to the layer-plane-friendly angle. */
export function zipTieOptions({ width, thickness, run, bridge = DEFAULT_ZIPTIE.bridge }) {
  return [
    { name: "width", label: "Width", kind: "length", default: width, min: 0.1, step: 0.1 },
    { name: "thickness", label: "Thickness", kind: "length", default: thickness, min: 0.1, step: 0.1 },
    { name: "bridge", label: "Bridge Ø", kind: "length", default: bridge, min: 0.1, step: 0.1 },
    rotationOption(run),
  ];
}

/** Table rows a hole of this diameter can take: not below the core drill, and inside what the ribs leave open. */
export function fittingRibSizes(diameter) {
  return RIB_TABLE.filter((row) => {
    if (diameter < row.core_diameter - 1e-9) return false;
    try {
      checkHoleFits(ribParams(row), diameter);
      return true;
    } catch {
      return false;
    }
  });
}

/** Size picker (only fitting sizes, the offered one preselected) and rotation; no picker when nothing fits. */
export function ribOptions({ diameter, offered }) {
  const fitting = fittingRibSizes(diameter);
  const options = [];
  if (fitting.length) {
    const nearest = [...fitting].sort((a, b) => Math.abs(a.core_bore - diameter) - Math.abs(b.core_bore - diameter))[0];
    const chosen = fitting.find((r) => r.name === offered) || nearest;
    options.push({ name: "size", label: "Size", kind: "choice", default: chosen.name, choices: fitting.map((r) => ({ value: r.name, label: r.name })) });
  }
  options.push(rotationOption(0));
  return options;
}

/** Seam fields; the arguments are the fix's current values when an applied fix is being edited. */
export function seamOptions({ angle = SEAM_ANGLE, rotation = 0, doubleSided = false } = {}) {
  return [
    { name: "angle", label: "Angle", kind: "angle", default: angle, min: SEAM_ANGLE_MIN, max: SEAM_ANGLE_MAX, step: 5 },
    rotationOption(rotation),
    { name: "doubleSided", label: "Sides", kind: "toggle", default: doubleSided, choices: [{ value: false, label: "One" }, { value: true, label: "Two" }] },
  ];
}

/** Size picker for an applied rib fix: the sizes that fit its hole plus the current one, which is preselected; and the rotation. */
export function ribEditOptions({ diameter, size, rotation }) {
  const rows = fittingRibSizes(diameter);
  const current = RIB_TABLE.find((r) => r.name === size);
  const all = current && !rows.includes(current) ? [...rows, current] : rows;
  const order = (r) => RIB_TABLE.indexOf(r);
  const choices = [...all].sort((a, b) => order(a) - order(b)).map((r) => ({ value: r.name, label: r.name }));
  return [{ name: "size", label: "Size", kind: "choice", default: size, choices }, rotationOption(rotation)];
}
