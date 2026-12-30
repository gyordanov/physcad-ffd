// Coloured outlines of the last scan's findings, drawn only while the panel is open and the person has them switched on.
import { outlineSets } from "../core/outlines.js";

const STORAGE_KEY = "outlines";

/** The host with a record of which faces every edge it reads belongs to: {host, borders: body -> Map(edge key -> faces)}. */
export function recordBorders(host) {
  const borders = new Map();
  const run = async (command, args) => {
    const res = await host.run(command, args);
    if (command === "inspect.body" && res && res.edges) {
      if (!borders.has(args.body)) borders.set(args.body, new Map());
      for (const e of res.edges) if (e.key && e.faces) borders.get(args.body).set(e.key, e.faces);
    }
    return res;
  };
  return { host: { ...host, run }, borders };
}

/** @param view physcad.view (may lack highlight on older hosts) @param storage physcad.storage (may be missing) */
export function createOutlines({ view, storage, panel }) {
  const supported = Boolean(view && view.highlight);
  let on = null; // null: not read from storage yet
  let sets = [];
  let drawn = false;
  let turn = 0;

  async function isOn() {
    if (on !== null) return on;
    const stored = storage ? await storage.get(STORAGE_KEY).catch(() => null) : null;
    if (on === null) on = stored !== false;
    return on;
  }

  async function clear() {
    turn += 1;
    if (!drawn) return;
    drawn = false;
    await view.clearHighlight();
  }

  async function draw() {
    if (!supported) return;
    const mine = ++turn;
    const visible = (await isOn()) && (await panel.isOpen());
    if (mine !== turn) return;
    if (!visible) return void (await clear());
    for (const { rule, color, edges } of sets) {
      if (mine !== turn) return; // cleared or redrawn meanwhile
      if (edges.length) drawn = true;
      await view.highlight(edges, { set: rule, color });
    }
  }

  return {
    supported,
    /** Outlines a scan's findings; `borders` comes from recordBorders. */
    async show(findings, borders) {
      sets = outlineSets(findings, borders);
      await draw();
    },
    /** Takes the outlines away and forgets the findings (panel closed, another document). */
    async forget() {
      sets = [];
      await clear();
    },
    /** Switches the outlines on or off (the other way when `value` is omitted) and remembers it; returns the new state. */
    async toggle(value) {
      if (!supported) throw new Error("This version of PhysCAD cannot draw outlines for plugins");
      on = value ?? !(await isOn());
      if (storage) await storage.set(STORAGE_KEY, on);
      await draw();
      return on;
    },
  };
}
