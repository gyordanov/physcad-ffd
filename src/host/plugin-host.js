// Host adapter used inside the plugin sandbox: command names are PhysCAD's dotted names.

/** @param physcadApi the sandbox's global `physcad`; hosts without physcad.timeline get no group data */
export function createPluginHost(physcadApi) {
  const timeline = physcadApi.timeline || {};
  const host = {
    name: "plugin",
    run: (command, args = {}) => physcadApi.commands.run(command, args),
  };
  if (timeline.group) host.group = (ids, { name, data }) => timeline.group(ids, { name, data });
  if (timeline.groups) host.groupData = async () => new Map((await timeline.groups()).map((g) => [g.id, g.data]));
  return host;
}
