// Host adapter for tests (Node only, never bundled): same `run(command, args)` interface, over the
// app's MCP HTTP port. Every state-changing call is refused unless the active tab is our scratch tab.

const READ_ONLY = /^(inspect\.|document\.get$|document\.getJson$|parameters\.list$|sketch\.get$|selection\.get$|tab\.list$|timeline\.list$)/;
const FORBIDDEN =
  /^(document\.(save|saveAs|saveAll|open|openRecent|load|autosaveNow)|file\.|app\.|plugins\.|plugin\.|settings\.|tab\.switch|edit\.applyOps)/;

// The only plugins.* commands tests may use: list (read-only) and run, which is limited to this plugin's
// own commands, never `open` / `openScan` (they open a panel) or `outlines` (it changes the person's remembered choice),
// and written only in the scratch tab.
const PLUGIN_ID = "com.platformis.print-advisor";
const PLUGIN_READ_ONLY = /^plugins\.list$/;
const PLUGIN_WRITE = /^plugins\.run$/;
const OWN_COMMAND = new RegExp(`^plugin\\.${PLUGIN_ID.replace(/\./g, "\\.")}\\.(?!(?:open|openScan|outlines)$)[A-Za-z][A-Za-z0-9]*$`);

export class GuardError extends Error {}

export function createMcpHost({ url = "http://127.0.0.1:47173/mcp" } = {}) {
  let scratchTab = null;
  let rpcId = 0;

  async function rpc(name, args) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name, arguments: args } }),
    });
    const raw = await res.text();
    const data = JSON.parse(raw.replace(/^data: /m, ""));
    if (data.error) throw new Error(`${name}: ${data.error.message}`);
    const text = data.result?.content?.[0]?.text;
    let value = text;
    try {
      value = JSON.parse(text);
    } catch {
      /* plain text answer */
    }
    if (data.result?.isError) throw new Error(`${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
    return value;
  }

  const toMcp = (command) => command.replace(/\./g, "_");

  async function assertScratchActive() {
    if (!scratchTab) throw new GuardError("No scratch tab: call createScratch() before writing");
    const tabs = await rpc("tab_list", {});
    if (tabs.active !== scratchTab) {
      throw new GuardError(`Active tab is ${tabs.active}, not scratch tab ${scratchTab}; refusing to write`);
    }
    const tab = tabs.tabs.find((t) => t.id === scratchTab);
    if (!tab || !tab.scratch) throw new GuardError(`Tab ${scratchTab} is not a scratch tab`);
  }

  return {
    name: "mcp",
    get scratchTab() {
      return scratchTab;
    },
    async createScratch(name = "ffd-test") {
      const before = await rpc("tab_list", {});
      const created = await rpc("document_new", { scratch: true, name });
      if (!created.scratch || !created.tab) throw new GuardError("document_new did not return a scratch tab");
      scratchTab = created.tab;
      if (before.tabs.some((t) => t.id === scratchTab)) throw new GuardError("Scratch tab id collides with an existing tab");
      return scratchTab;
    },
    async run(command, args = {}) {
      if (PLUGIN_WRITE.test(command) && !OWN_COMMAND.test(String(args.command))) {
        throw new GuardError(`plugins.run is limited to ${PLUGIN_ID} commands other than open, openScan and outlines (got ${args.command})`);
      }
      if (PLUGIN_READ_ONLY.test(command)) return rpc(toMcp(command), args);
      if (!PLUGIN_WRITE.test(command) && FORBIDDEN.test(command)) throw new GuardError(`Command ${command} is forbidden in tests`);
      if (!READ_ONLY.test(command)) await assertScratchActive();
      return rpc(toMcp(command), args);
    },
    /** Closes our scratch tab and leaves the user's tab active. Never touches other tabs. */
    async cleanup(restoreTab) {
      if (scratchTab) {
        const tabs = await rpc("tab_list", {});
        const mine = tabs.tabs.find((t) => t.id === scratchTab);
        if (mine && mine.scratch) await rpc("tab_close", { id: scratchTab });
        scratchTab = null;
      }
      const after = await rpc("tab_list", {});
      if (restoreTab && after.active !== restoreTab && after.tabs.some((t) => t.id === restoreTab)) {
        await rpc("tab_switch", { id: restoreTab });
      }
      return rpc("tab_list", {});
    },
    listTabs: () => rpc("tab_list", {}),
  };
}
