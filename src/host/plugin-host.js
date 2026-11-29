// Host adapter used inside the plugin sandbox: command names are PhysCAD's dotted names.

/** @param physcadApi the sandbox's global `physcad` */
export function createPluginHost(physcadApi) {
  return {
    name: "plugin",
    run: (command, args = {}) => physcadApi.commands.run(command, args),
  };
}
