// What makes a timeline group one of this plugin's fixes: the data stored on it, else (files from 0.1.0) its name. Pure.
import { findRibSize } from "./ribthreads.js";

const FIX_DATA_VERSION = 1;
const NUMBER = "\\d+(?:\\.\\d+)?";

/** Per kind: a name of this fix, the exact shape of the name the recipe gives it, and whether it has options to edit. */
const FIX_KINDS = {
  zipTiePoints: { named: /^Zip-tie channels ×\d+ .*\(R4\.1\)$/, automatic: new RegExp(`^Zip-tie channels ×\\d+ ${NUMBER}×${NUMBER} \\(R4\\.1\\)$`), editable: true },
  ziptie: { named: /^Zip-tie channel \d.*\(R4\.1\)$/, automatic: new RegExp(`^Zip-tie channel ${NUMBER}×${NUMBER} \\(R4\\.1\\)$`), editable: true },
  ribthreads: { named: /^Rib threads \S+ \(R5\.4\)$/, automatic: /^Rib threads (\S+) \(R5\.4\)$/, editable: true },
  seamTeardrop: { named: /^Seam teardrop .*\(R2\.3\)$/, automatic: new RegExp(`^Seam teardrop Ø${NUMBER} \\(R2\\.3\\)$`), editable: true },
  teardrop: { named: /^Teardrop .*\(R2\.2\)$/ },
  roof: { named: /^Roof bridge .*\(R2\.2\)$/ },
  counterbore: { named: /^Counterbore bridges .*\(R3\.5\)$/ },
};

/** Rule id from a trailing "(R2.2)" in a feature or group name, or null. */
export const ruleOfName = (name) => (/\((R\d+\.\d+)\)\s*$/.exec(String(name || "")) || [])[1] || null;

/** The data a fix stores on its group: which fix it is, never its sizes (the sketch is the record of those). */
export const fixData = (kind, rule) => ({ v: FIX_DATA_VERSION, kind, rule });

const kindOfName = (name) => Object.keys(FIX_KINDS).find((k) => FIX_KINDS[k].named.test(String(name || ""))) || null;

/** {kind, rule} of a timeline group (kind null when only the rule is known), or null for a group that is no fix of ours. */
export function fixOfGroup(group) {
  const d = group && group.data;
  if (d && d.v === FIX_DATA_VERSION && /^R\d+\.\d+$/.test(d.rule)) return { kind: Object.hasOwn(FIX_KINDS, d.kind) ? d.kind : null, rule: d.rule };
  const rule = ruleOfName(group && group.name);
  return rule ? { kind: kindOfName(group.name), rule } : null;
}

export const isEditableKind = (kind) => Boolean(kind && FIX_KINDS[kind].editable);

/** Edit kind by group name alone; null for a fix without options or any other group. */
export function editKindOfName(name) {
  const kind = kindOfName(name);
  return isEditableKind(kind) ? kind : null;
}

/** The name a person gave the group, or undefined when it still has the recipe's own (which follows the sizes). */
export function personalName(kind, name) {
  const m = FIX_KINDS[kind].automatic.exec(name);
  const automatic = m && (kind !== "ribthreads" || findRibSize(m[1]));
  return automatic ? undefined : name;
}
