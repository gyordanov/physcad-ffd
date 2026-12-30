// Turns selection events into panel messages and remembers what it last did, so a test can see the event path fire.
import { suggest } from "./actions.js";

/**
 * @param send delivers a message to the panel, `false` or a throw when it cannot
 * @param isOpen whether the panel is open; nothing is analysed while it is closed, events are only counted
 */
export function createSelectionFeed({ host, send, isOpen = async () => true, now = () => Date.now() }) {
  const state = { events: 0, at: null, selection: [], itemIds: [], sent: false, error: null };
  // starts from the clock so that a reloaded plugin's messages are newer than the ones the panel already has
  const base = now();
  let latest = 0;

  /** Computes the current selection's items for the open panel and sends them. */
  async function push() {
    const seq = ++latest;
    Object.assign(state, { selection: [], itemIds: [], sent: false, error: null });
    if (!(await isOpen()) || seq !== latest) return;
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
    try {
      const answer = await send({ type: "suggest", seq: base + seq, selection: result.selection, items: result.items, error });
      if (seq === latest) state.sent = answer !== false;
    } catch (e) {
      if (seq === latest) state.error = error || `panel not reachable: ${String((e && e.message) || e)}`;
    }
  }

  async function onSelectionChanged() {
    state.events += 1;
    state.at = now();
    await push();
  }

  return { onSelectionChanged, push, state: () => ({ ...state }) };
}
