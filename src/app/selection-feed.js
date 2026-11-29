// Turns selection events into panel messages and remembers what it last did, so a test can see the event path fire.
import { suggest } from "./actions.js";

/** @param send delivers a message to the panel; may throw while the panel is closed */
export function createSelectionFeed({ host, send, now = () => Date.now() }) {
  const state = { events: 0, at: null, selection: [], itemIds: [], sent: false, error: null };
  let latest = 0;

  async function onSelectionChanged() {
    const seq = ++latest;
    state.events = seq;
    state.at = now();
    state.sent = false; // pending until this selection's result is delivered
    state.error = null;
    let result = { selection: [], items: [] };
    let error = null;
    try {
      result = await suggest(host);
    } catch (e) {
      error = String((e && e.message) || e);
    }
    if (seq !== latest) return; // a newer selection superseded this one
    state.selection = result.selection;
    state.itemIds = result.items.map((i) => i.id);
    state.error = error;
    state.sent = false;
    try {
      await send({ type: "suggest", seq, selection: result.selection, items: result.items, error });
      state.sent = true;
    } catch (e) {
      state.error = error || `panel not reachable: ${String((e && e.message) || e)}`;
    }
  }

  return { onSelectionChanged, state: () => ({ ...state }) };
}
