// Print profile: the per-document print settings the rules depend on.

export const DEFAULT_PROFILE = Object.freeze({ layer: 0.2, nozzle: 0.4, up: [0, 0, 1] });

const AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** Accepts [x,y,z] or "+Z" / "-x" / "z"; returns a unit vector. */
export function parseUp(up) {
  if (Array.isArray(up)) {
    if (up.length !== 3 || !up.every(Number.isFinite)) throw new Error("up must be [x,y,z] numbers");
    const l = Math.hypot(up[0], up[1], up[2]);
    if (!(l > 0)) throw new Error("up must not be the zero vector");
    return up.map((v) => v / l);
  }
  const m = /^\s*([+-]?)\s*([xyz])\s*$/i.exec(String(up));
  if (!m) throw new Error(`Unrecognised print direction "${up}" (use [x,y,z] or "+Z")`);
  const v = AXES[m[2].toLowerCase()];
  return m[1] === "-" ? v.map((c) => 0 - c) : [...v];
}

export function makeProfile(partial = {}) {
  const p = { ...DEFAULT_PROFILE, up: [...DEFAULT_PROFILE.up] };
  if (partial.layer != null) p.layer = positive(partial.layer, "layer");
  if (partial.nozzle != null) p.nozzle = positive(partial.nozzle, "nozzle");
  if (partial.up != null) p.up = parseUp(partial.up);
  return p;
}

function positive(v, name) {
  if (!(Number(v) > 0)) throw new Error(`${name} must be a number above 0`);
  return Number(v);
}

/** Profile from a parameters.list result; missing parameters keep their defaults. */
export function profileFromParameters(list) {
  const byName = Object.fromEntries((list || []).map((p) => [p.name, p]));
  const num = (n) => (byName[n] && Number.isFinite(Number(byName[n].value)) ? Number(byName[n].value) : null);
  const up = [num("ffd_up_x"), num("ffd_up_y"), num("ffd_up_z")];
  return makeProfile({
    layer: num("ffd_layer") ?? undefined,
    nozzle: num("ffd_nozzle") ?? undefined,
    up: up.every((v) => v != null) && up.some((v) => v !== 0) ? up : undefined,
  });
}

/** parameters.set argument objects that persist a profile inside the document. */
export function profileToParameterSets(p) {
  const base = { category: "Print" };
  return [
    { ...base, name: "ffd_layer", value: String(p.layer), unit: "mm", note: "Print Advisor: layer height" },
    { ...base, name: "ffd_nozzle", value: String(p.nozzle), unit: "mm", note: "Print Advisor: nozzle diameter" },
    { ...base, name: "ffd_up_x", value: String(round6(p.up[0])), unit: "", note: "Print Advisor: print direction x" },
    { ...base, name: "ffd_up_y", value: String(round6(p.up[1])), unit: "", note: "Print Advisor: print direction y" },
    { ...base, name: "ffd_up_z", value: String(round6(p.up[2])), unit: "", note: "Print Advisor: print direction z" },
  ];
}

const round6 = (v) => Math.round(v * 1e6) / 1e6;

export const DEFAULT_EDGE_SIZES = Object.freeze({ fillet: 2, chamfer: 0.6 });
export const FILLET_PARAMETER = "ffd_fillet";
export const CHAMFER_PARAMETER = "ffd_chamfer";

/** Fillet radius and chamfer size (mm) from a parameters.list result; kept apart from the profile the hole rules use. */
export function edgeSizesFromParameters(list) {
  const byName = Object.fromEntries((list || []).map((p) => [p.name, p]));
  const num = (n, fallback) => (byName[n] && Number(byName[n].value) > 0 ? Number(byName[n].value) : fallback);
  return { fillet: num(FILLET_PARAMETER, DEFAULT_EDGE_SIZES.fillet), chamfer: num(CHAMFER_PARAMETER, DEFAULT_EDGE_SIZES.chamfer) };
}

/** parameters.set argument objects for the two edge sizes. */
export function edgeSizeParameterSets(sizes = DEFAULT_EDGE_SIZES) {
  const base = { category: "Print", unit: "mm" };
  return [
    { ...base, name: FILLET_PARAMETER, value: String(positive(sizes.fillet, "fillet")), note: "Print Advisor: fillet radius for vertical edges" },
    { ...base, name: CHAMFER_PARAMETER, value: String(positive(sizes.chamfer, "chamfer")), note: "Print Advisor: chamfer size for bottom edges" },
  ];
}
