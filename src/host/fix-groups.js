// Grouping a fix's features and reading groups back, over any host adapter: `group` and `groupData` are optional on it.
import { fixData } from "../core/fix-groups.js";

/** Groups a fix's features and says on the group which fix it is, where the host can store that; returns the group id. */
export async function groupFix(host, { ids, name, kind, rule }) {
  if (host.group) return host.group(ids, { name, data: fixData(kind, rule) });
  return (await host.run("timeline.group", { ids, name })).group;
}

/** The document.get answer, each of this plugin's groups also carrying its stored `data`. */
export async function readDocument(host) {
  const doc = await host.run("document.get", {});
  if (!host.groupData || !((doc && doc.featureGroups) || []).length) return doc;
  try {
    const data = await host.groupData();
    return { ...doc, featureGroups: doc.featureGroups.map((g) => (data.has(g.id) ? { ...g, data: data.get(g.id) } : g)) };
  } catch {
    return doc; // the names still tell our groups apart
  }
}
