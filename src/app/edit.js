// Editing an applied fix: the options are read back from its group's sketches, and an edit rebuilds the group through
// the recipe. The old group is only suppressed while the new one is built, so a refusal leaves the document untouched.
import { fixGroups, editableGroups, readChannelSketch, readRibSketches, readSeamSketch } from "../core/readback.js";
import { zipTieOptions, ribEditOptions, seamOptions } from "../core/options.js";
import { isEditableKind, personalName } from "../core/fix-groups.js";
import { ruleInfo } from "../core/rules.js";
import { readDocument } from "../host/fix-groups.js";
import { RECIPES } from "../recipes/index.js";
import { rollbackFinished } from "../recipes/hole-sketch.js";

/** Which args an edit may change per fix kind, and the period of its rotation (equal modulo that is the same fix). */
const EDITABLE = {
  ziptie: { names: ["width", "thickness", "bridge", "rotation"], period: 180 },
  zipTiePoints: { names: ["width", "thickness", "bridge", "rotation"], period: 180 },
  ribthreads: { names: ["size", "rotation"], period: 120 },
  seamTeardrop: { names: ["angle", "rotation", "doubleSided"], period: 360 },
};

const SAME_EPS = 1e-6;

function sameValue(name, a, b, period) {
  if (typeof a === "number" && typeof b === "number") {
    if (name !== "rotation") return Math.abs(a - b) <= SAME_EPS;
    const d = (((a - b) % period) + period) % period;
    return Math.min(d, period - d) <= SAME_EPS;
  }
  return a === b;
}

/** What the document says the group's fix currently is: {kind, body, face, ...option values}. */
async function readGroup(host, doc, group) {
  const types = new Map((doc.timeline || []).map((t) => [t.id, t.type]));
  const sketches = [];
  for (const id of group.features) if (types.get(id) === "sketch") sketches.push(await host.run("sketch.get", { sketch: id }));
  if (!sketches.length) throw new Error(`Group ${group.name} has no sketch to read its options from`);
  if (group.kind === "ziptie") return { kind: group.kind, ...readChannelSketch(sketches[0]) };
  if (group.kind === "zipTiePoints") {
    const all = sketches.map(readChannelSketch);
    return { kind: group.kind, ...all[0], ats: all.map((c) => c.at) };
  }
  if (group.kind === "ribthreads") return { kind: group.kind, ...readRibSketches(sketches, group.name) };
  return { kind: group.kind, ...readSeamSketch(sketches.find((s) => (s.entities || []).some((e) => e.ref && e.ref.edge))) };
}

function optionsOf(c) {
  if (c.kind === "ribthreads") return ribEditOptions({ diameter: c.diameter, size: c.size, rotation: c.rotation });
  if (c.kind === "seamTeardrop") return seamOptions({ angle: c.angle, rotation: c.rotation, doubleSided: c.doubleSided });
  return zipTieOptions({ width: c.width, thickness: c.thickness, bridge: c.bridge, run: c.rotation });
}

/** The "edit" item of one group: its option fields when it has any, else `detail` says why there are none. */
function editItem(group, { detail, body = null, fixes = [], options = [] }) {
  return { id: `edit:${group.id}`, kind: "edit", rule: group.rule, title: `Edit: ${group.name}`, detail, url: ruleInfo(group.rule).url, body, faces: [], fixes, options };
}

async function editForm(host, doc, group) {
  const current = await readGroup(host, doc, group);
  return editItem(group, {
    detail: "Change the options and press Apply changes: the fix is rebuilt in the same group.",
    body: current.body,
    fixes: [{ id: "editFix", title: "Apply changes", command: "editFix", args: { group: group.id }, recommended: true }],
    options: optionsOf(current),
  });
}

/** The "edit" item of the fix with this group id; one without options, or that cannot be read back, says so in its detail. */
export async function fixGroupItem(host, groupId) {
  const doc = await readDocument(host);
  const group = fixGroups(doc).find((g) => g.id === groupId);
  if (!group) throw new Error(`${groupId} is not one of Print Advisor's fixes in this document`);
  if (!isEditableKind(group.kind)) {
    return editItem(group, { detail: "This fix has no options to change here. Edit its sketches in the timeline instead, or delete the group and apply a fix again." });
  }
  try {
    return await editForm(host, doc, group);
  } catch (err) {
    return editItem(group, { detail: `The options of this fix cannot be changed here: ${err.message}` });
  }
}

/** One "edit" item per editable fix group among the picked feature ids; a group that cannot be read back is left out. */
export async function editItems(host, featureIds) {
  const doc = await readDocument(host);
  const items = [];
  for (const group of editableGroups(doc, featureIds)) {
    try {
      items.push(await editForm(host, doc, group));
    } catch {
      /* a fix that cannot be read back is simply not editable here */
    }
  }
  return items;
}

/** The args of the recipe that recreates the group with `changed` applied to what it is now. */
function rebuildArgs(current, changed) {
  const { kind, body, face } = current;
  if (kind === "ribthreads") {
    const resized = changed.size != null;
    return { body, face, size: changed.size ?? current.size, rotation: changed.rotation ?? current.rotation, ...(resized ? {} : { engagement: current.engagement, ribDiameter: current.ribDiameter }) };
  }
  if (kind === "seamTeardrop") {
    return { body, face, angle: changed.angle ?? current.angle, rotation: changed.rotation ?? current.rotation, doubleSided: changed.doubleSided ?? current.doubleSided };
  }
  // a size that followed its document parameter keeps following it unless the edit sets it
  const size = (name, bound) => changed[name] ?? (bound ? undefined : current[name]);
  return {
    body, face, width: size("width", current.widthBound), thickness: size("thickness", current.thicknessBound),
    bridge: changed.bridge ?? current.bridge, rotation: changed.rotation ?? current.rotation,
  };
}

async function rebuild(host, current, args, profile) {
  if (current.kind === "ribthreads") return RECIPES.ribthreads({ host, ...args, profile });
  if (current.kind === "seamTeardrop") return RECIPES.seamTeardrop({ host, ...args, profile });
  if (current.kind === "ziptie") return RECIPES.ziptie({ host, ...args, at: current.at, profile });
  const made = await RECIPES.zipTieChannelsAt({ host, ...args, ats: current.ats, profile });
  const { env, channels } = made;
  return { group: made.group, name: made.name, body: current.body, face: current.face, count: channels.length, width: env.geo.width, thickness: env.geo.thickness, bridge: env.geo.bridge, channels };
}

/** Recreates one applied fix with new options; `group` (or any `feature` inside it) names it, the other args are the fix's own options. */
export async function applyEdit(host, args, profile) {
  const { group: groupId, feature, ...asked } = args || {};
  if (!groupId && !feature) throw new Error("editFix needs `group` (or `feature`, any feature inside the fix's group)");
  const doc = await readDocument(host);
  const group = editableGroups(doc, [groupId || feature]).find((g) => !groupId || g.id === groupId);
  if (!group) throw new Error(`${groupId || feature} is not one of Print Advisor's fix groups that can be edited`);
  const rules = EDITABLE[group.kind];
  const foreign = Object.keys(asked).filter((k) => asked[k] !== undefined && !rules.names.includes(k));
  if (foreign.length) throw new Error(`${group.name} has no option ${foreign.join(", ")} (it has ${rules.names.join(", ")})`);

  const current = await readGroup(host, doc, group);
  const changed = Object.fromEntries(rules.names.filter((n) => asked[n] != null && !sameValue(n, asked[n], current[n], rules.period)).map((n) => [n, asked[n]]));
  if (!Object.keys(changed).length) return { changed: false, group: group.id, name: group.name };

  const known = new Set((doc.timeline || []).map((t) => t.id));
  await host.run("timeline.suppress", { id: group.id, suppressed: true });
  let made;
  try {
    made = await rebuild(host, current, { ...rebuildArgs(current, changed), groupName: personalName(group.kind, group.name) }, profile);
    await host.run("timeline.delete", { id: group.id });
  } catch (err) {
    await host.run("timeline.suppress", { id: group.id, suppressed: false }).catch(() => {});
    // a sketch cancelled by the recipe has been seen to survive a later write of the same command, so sweep what is new
    const now = await host.run("document.get", {}).catch(() => null);
    await rollbackFinished(host, ((now && now.timeline) || []).map((t) => t.id).filter((id) => !known.has(id)));
    throw err;
  }
  await host.run("selection.set", { items: [{ type: "feature", id: made.group }] }).catch(() => {});
  return { ...made, changed: true, replaced: group.id, edited: Object.keys(changed) };
}
