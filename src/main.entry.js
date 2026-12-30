// Print Advisor: registers commands, the toolbar button and the selection feed.
// `physcad` is the sandbox global; all document access goes through the host adapter.
import { createPluginHost } from "./host/plugin-host.js";
import { setup, scan, suggest, fixTeardrop, fixRoofBridge, fixCounterboreBridges, fixRibThreads, fixSeamTeardrop, addZipTieChannel, addZipTieChannelsAtPoints, editFix, fixFilletVertical, fixChamferBottom, fixChamferUnderside, show } from "./app/actions.js";
import { createSelectionFeed } from "./app/selection-feed.js";
import { createPanelLink } from "./app/panel-link.js";
import { createOutlines, recordBorders } from "./app/outlines.js";

const PANEL = "panel";
const host = createPluginHost(physcad);
const panel = createPanelLink((msg) => physcad.ui.sendToPanel(PANEL, msg));
const outlines = createOutlines({ view: physcad.view, storage: physcad.storage, panel });
const feed = createSelectionFeed({ host, send: panel.send, isOpen: panel.isOpen });

/** A command that changes the part: afterwards an open panel is told that its findings are out of date. */
const fixing = (action) => async (args) => {
  const result = await action(host, args);
  await panel.send({ type: "changed" }).catch(() => {});
  return result;
};

async function scanAndOutline(args) {
  const recorded = recordBorders(host);
  const result = await scan(recorded.host, args);
  await outlines.show(result.findings, recorded.borders).catch(() => {}); // the findings matter more than their outlines
  return result;
}

const UP_SCHEMA = {
  description: 'Print direction (the way "up" points while printing): [x,y,z] or "+Z", "-X", ...',
  anyOf: [{ type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 }, { type: "string" }],
};
const FACE_REF = {
  type: "object",
  properties: { body: { type: "string" }, face: { type: "string" } },
  required: ["body", "face"],
  additionalProperties: false,
};

physcad.commands.register({
  id: "setup",
  title: "Print setup",
  description:
    "Set the print profile stored in this document as parameters: layer height, nozzle diameter, print direction, fillet and chamfer " +
    "sizes, overhang limit and zip-tie channel sizes. What is not given stays as it is. " +
    "Use bedFace (the face lying on the print bed) instead of up to derive the direction from a face.",
  params: {
    type: "object",
    properties: {
      layer: { type: "number", description: "Layer height (mm), default 0.2" },
      nozzle: { type: "number", description: "Nozzle diameter (mm), default 0.4" },
      fillet: { type: "number", description: "Fillet radius for vertical edges (mm), parameter ffd_fillet, default 2" },
      chamfer: { type: "number", description: "Chamfer size for bottom edges (mm), parameter ffd_chamfer, default 0.6" },
      overhang: { type: "number", description: "Steepest overhang printed without support, degrees from vertical (R3.1), parameter ffd_overhang, default 45" },
      zipTieWidth: { type: "number", description: "Zip-tie channel width along its axis (mm), parameter ffd_ziptie_width, default 3.5" },
      zipTieThickness: { type: "number", description: "Zip-tie channel thickness, the room for the tie (mm), parameter ffd_ziptie_thickness, default 1.5" },
      up: UP_SCHEMA,
      bedFace: { ...FACE_REF, description: "Face resting on the bed; the print direction is its inward normal" },
    },
    additionalProperties: false,
  },
  run: (args) => setup(host, args),
});

physcad.commands.register({
  id: "scan",
  title: "Scan for print problems",
  description:
    "Scan a body for 3D-printing design problems: R2.2 horizontal round holes, R3.5 counterbores opening toward the bed, R2.1 sharp " +
    "vertical and bed edges, R3.1 faces that overhang more than the limit. Returns {profile, sizes, overhang, body, findings}; each finding " +
    "has its faces, edges or angles, `fixes` [{id, title, command, args, recommended}] and `fix`, the recommended one.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id (default: the selected body, else the only visible one)" },
      rules: { type: "array", items: { type: "string" }, description: 'Only these rule ids, e.g. ["R2.2","R3.5","R2.1","R3.1"] (default: all)' },
    },
    additionalProperties: false,
  },
  run: scanAndOutline,
});

physcad.commands.register({
  id: "fixTeardrop",
  title: "Teardrop a horizontal hole",
  description:
    "Cut a teardrop top above a horizontal round hole (rule R2.2) as native, parametric timeline features: a sketch on the hole's " +
    "entry face plus an extrude cut, grouped.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      face: { type: "string", description: "The hole's cylindrical face name, e.g. f2:cylinder" },
      angle: { type: "number", description: "Apex angle in degrees (default 90, rule R2.2)" },
    },
    required: ["body", "face"],
    additionalProperties: false,
  },
  run: fixing(fixTeardrop),
});

physcad.commands.register({
  id: "fixRoofBridge",
  title: "Flat roof on a horizontal hole",
  description:
    "Cut a flat-roofed top above a horizontal round hole (rule R2.2, suits larger holes): two flanks tangent to the " +
    "hole at the overhang angle, cut off by a roof perpendicular to the print direction at radius + clearance. " +
    "Native sketch + extrude cut, grouped; follows the hole's diameter.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      face: { type: "string", description: "The hole's cylindrical face name, e.g. f2:cylinder" },
      overhang: { type: "number", description: "Flank angle from vertical in degrees (default 45; the included angle is twice this)" },
      clearance: { type: "number", description: "Roof height above the hole's top in mm (default 0.2)" },
    },
    required: ["body", "face"],
    additionalProperties: false,
  },
  run: fixing(fixRoofBridge),
});

physcad.commands.register({
  id: "fixCounterboreBridges",
  title: "Bridge a counterbore ceiling",
  description:
    "For a counterbore opening toward the bed (rule R3.5): above its ceiling cut a strip as wide as the small hole " +
    "and as long as the counterbore, one layer high, then a square the size of the small hole, one layer higher. " +
    "Heights are the document parameter ffd_layer. Native sketches + cuts, grouped.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      face: { type: "string", description: "The counterbore's cylindrical face name (or its ceiling plane), e.g. f3:cylinder" },
    },
    required: ["body", "face"],
    additionalProperties: false,
  },
  run: fixing(fixCounterboreBridges),
});

physcad.commands.register({
  id: "fixRibThreads",
  title: "Rib threads in a round hole",
  description:
    "Thread-forming ribs (rule R5.4): around an existing round hole (any direction, through or blind) cut the ring between " +
    "the hole and the outer circle except three ribs a bolt cuts its own thread into, plus a lead-in at the entrance. " +
    "Native sketches + extrude cuts bound to the hole, grouped; the sketch dimensions stay editable (ids in the result).",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      face: { type: "string", description: "The hole's cylindrical face name, e.g. f2:cylinder" },
      size: { type: "string", description: "Thread size: M3, M4, M5, M6, M8 or 1/4-20 (default: the one whose tapping bore is nearest the hole; required when none is near)" },
      rotation: { type: "number", description: "Rotation of the ribs in degrees in the entry face's sketch (default 0)" },
      engagement: { type: "number", description: "How far the ribs reach into the thread, mm (default from the size)" },
      ribDiameter: { type: "number", description: "Diameter of each rib's circle, mm (default from the size)" },
    },
    required: ["body", "face"],
    additionalProperties: false,
  },
  run: fixing(fixRibThreads),
});

physcad.commands.register({
  id: "fixSeamTeardrop",
  title: "Seam teardrop in a vertical hole",
  description:
    "Give a vertical round hole a corner for the perimeter seam (rule R2.3): two flanks tangent to the hole's projected circle, cut along " +
    "the whole hole, through or blind. One fully constrained sketch + extrude cut, grouped; dimension ids are in the result. Refused, with " +
    "nothing left in the timeline, for a hole that is not vertical, not a full circle (it already has a fix), made by one of this plugin's " +
    "fixes, or whose corner does not cut cleanly.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      face: { type: "string", description: "The hole's cylindrical face name, e.g. f2:cylinder" },
      angle: { type: "number", description: "Corner angle in degrees, 20 to 160 (default 120, rule R2.3)" },
      rotation: { type: "number", description: "Direction the corner points, degrees from the entry face's sketch x axis (default 0)" },
      doubleSided: { type: "boolean", description: "Also cut a second corner opposite the first (default false)" },
    },
    required: ["body", "face"],
    additionalProperties: false,
  },
  run: fixing(fixSeamTeardrop),
});

physcad.commands.register({
  id: "addZipTieChannel",
  title: "Zip-tie channel",
  description:
    "Cut a zip-tie channel into a flat face (rule R4.1): half a hollow cylinder lying along the face, so a tie enters one mouth, passes " +
    "under the surface and leaves by the other. One fully constrained sketch + a 180 degree revolve cut, grouped; dimension ids are in the " +
    "result. Refused, with nothing written, when the channel and a 1 mm border do not fit on the face or the body below is not at least " +
    "1 mm thicker than the channel is deep.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      face: { type: "string", description: "A planar face name, e.g. f1:+z" },
      at: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "Centre of the channel, a world point on the face (default: picked point or face centre)" },
      width: { type: "number", description: "Channel width along its axis in mm (default: parameter ffd_ziptie_width, 3.5, which the channel then follows; a value given here is fixed)" },
      thickness: { type: "number", description: "Channel thickness, the room for the tie, in mm (default: parameter ffd_ziptie_thickness, 1.5, followed the same way)" },
      bridge: { type: "number", description: "Diameter of the material loop the tie wraps, mm (default 2.5); the channel is bridge + 2 x thickness across" },
      rotation: { type: "number", description: "Direction the tie runs across the face, degrees from the sketch x axis; the mouths lie on that line (default: keeps the channel's axis in the layer plane, so perimeters bridge across it)" },
    },
    required: ["body", "face"],
    additionalProperties: false,
  },
  run: fixing(addZipTieChannel),
});

physcad.commands.register({
  id: "addZipTieChannelsAtPoints",
  title: "Zip-tie channels at sketch points",
  description:
    "Cut one zip-tie channel (rule R4.1, see addZipTieChannel) at each point of a sketch that lies on a planar face of a body, " +
    "all in one feature group with a sketch and a revolve cut per point. The sizes and rotation apply to every channel. Refused, with " +
    "nothing left in the timeline, when the sketch has no points, is not on a body's planar face, or a channel does not fit (the " +
    "message names the point).",
  params: {
    type: "object",
    properties: {
      sketch: { type: "string", description: "Sketch id, e.g. f2" },
      points: { type: "array", items: { type: "string" }, description: "Point ids to use (default: all points of the sketch, construction points included)" },
      width: { type: "number", description: "Channel width along its axis in mm (default: parameter ffd_ziptie_width, 3.5, which the channel then follows; a value given here is fixed)" },
      thickness: { type: "number", description: "Channel thickness, the room for the tie, in mm (default: parameter ffd_ziptie_thickness, 1.5, followed the same way)" },
      bridge: { type: "number", description: "Diameter of the material loop the tie wraps, mm (default 2.5); the channel is bridge + 2 x thickness across" },
      rotation: { type: "number", description: "Direction the tie runs across the face, degrees from the sketch x axis; the mouths lie on that line (default: keeps the channel's axis in the layer plane, so perimeters bridge across it)" },
    },
    required: ["sketch"],
    additionalProperties: false,
  },
  run: fixing(addZipTieChannelsAtPoints),
});

physcad.commands.register({
  id: "editFix",
  title: "Edit an applied fix",
  description:
    "Change the options of a zip-tie channel (R4.1; every channel of a points group), rib threads (R5.4) or seam teardrop (R2.3) made by this " +
    "plugin. Only the options you pass change, the others are read from the document. The fix is rebuilt in a new group and the old one " +
    "removed; a refused value changes nothing. Returns the new fix's result plus {changed, replaced, edited}; {changed:false} when nothing differs.",
  params: {
    type: "object",
    properties: {
      group: { type: "string", description: "Timeline group id of the fix, e.g. g42" },
      feature: { type: "string", description: "Any feature id inside the fix's group (alternative to group)" },
      width: { type: "number", description: "Zip-tie channel width in mm" },
      thickness: { type: "number", description: "Zip-tie channel thickness in mm" },
      bridge: { type: "number", description: "Zip-tie bridge diameter in mm" },
      rotation: { type: "number", description: "Direction in degrees: the zip tie's run, the ribs' rotation or the seam corner's direction" },
      size: { type: "string", description: "Rib threads: size, M3, M4, M5, M6, M8 or 1/4-20" },
      angle: { type: "number", description: "Seam teardrop corner angle in degrees (20 to 160)" },
      doubleSided: { type: "boolean", description: "Seam teardrop: a second corner opposite the first" },
    },
    additionalProperties: false,
  },
  run: fixing(editFix),
});

physcad.commands.register({
  id: "fixFilletVertical",
  title: "Round vertical edges",
  description:
    "Fillet the sharp outside edges that run parallel to the print direction (rule R2.1) with one native, editable fillet " +
    "feature named \"Fillet vertical edges (R2.1)\". Do this before fixChamferBottom. A radius that does not fit fails " +
    "with nothing left in the timeline.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      edges: { type: "array", items: { type: "string" }, description: "Edge keys from the finding (default: all vertical edges)" },
      radius: { type: "number", description: "Radius in mm, fixed (default: the parameter ffd_fillet, which the fillet then follows)" },
    },
    required: ["body"],
    additionalProperties: false,
  },
  run: fixing(fixFilletVertical),
});

physcad.commands.register({
  id: "fixChamferBottom",
  title: "Chamfer bottom edges",
  description:
    "Chamfer the sharp edges around the face lying on the print bed (rule R2.1) with one native, editable chamfer feature named " +
    "\"Chamfer bottom edges (R2.1)\"; arcs left by rounded vertical edges are included. A size that does not fit fails with nothing left in the timeline.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      edges: { type: "array", items: { type: "string" }, description: "Edge keys from the finding (default: all bottom edges)" },
      size: { type: "number", description: "Chamfer size in mm, fixed (default: the parameter ffd_chamfer, which the chamfer then follows)" },
    },
    required: ["body"],
    additionalProperties: false,
  },
  run: fixing(fixChamferBottom),
});

physcad.commands.register({
  id: "fixChamferUnderside",
  title: "Chamfer the underside of a ledge",
  description:
    "Chamfer the concave corner under a flat ledge (rule R3.1) with a native, editable 45 degree chamfer as wide as the ledge sticks out, " +
    "so the ledge prints as a slope. For an overhang limit of 45 degrees or more and a wall under the ledge at least as tall as the ledge is wide. " +
    "A chamfer that does not fit fails with nothing left in the timeline.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      faces: { type: "array", items: { type: "string" }, description: "Ledge faces from the finding (default: every ledge that can take the chamfer)" },
    },
    required: ["body"],
    additionalProperties: false,
  },
  run: fixing(fixChamferUnderside),
});

physcad.commands.register({
  id: "show",
  title: "Show finding",
  description: "Select the given faces and edges of a body and fit the view to them.",
  params: {
    type: "object",
    properties: { body: { type: "string" }, faces: { type: "array", items: { type: "string" } }, edges: { type: "array", items: { type: "string" } } },
    required: ["body", "faces"],
    additionalProperties: false,
  },
  run: (args) => show(host, args),
});

physcad.commands.register({
  id: "open",
  title: "Print Advisor",
  description: "Open the Print Advisor panel.",
  run: () => physcad.ui.openPanel(PANEL),
});

physcad.commands.register({
  id: "openScan",
  title: "Scan in the panel",
  description: "Open the Print Advisor panel and scan there. To get the findings as data use scan instead.",
  async run() {
    // a panel that has to open scans by itself
    await panel.send({ type: "scan" }).catch(() => {});
    return physcad.ui.openPanel(PANEL);
  },
});

physcad.commands.register({
  id: "outlines",
  title: "Show or hide outlines",
  description:
    "Switch the coloured outlines of the scan findings on or off (one colour per rule); remembered on this computer. " +
    "They are drawn only while the Print Advisor panel is open and never change the selection. Returns {on}.",
  params: {
    type: "object",
    properties: { on: { type: "boolean", description: "true: show, false: hide (default: the other way than now)" } },
    additionalProperties: false,
  },
  async run(args) {
    const on = await outlines.toggle(args && args.on);
    const told = await panel.send({ type: "outlines", on }).catch(() => false);
    if (on && !told) await physcad.ui.toast(physcad.tx("Outlines are on: they show while the Print Advisor panel is open"), "info");
    return { on };
  },
});

function toolbarMenu() {
  if (!physcad.ui.supportsToolbarItems) return {};
  const items = [
    { command: "open", label: "Open panel", tip: "Print setup, findings and fixes for the selection" },
    { command: "openScan", label: "Scan", tip: "Open the panel and scan the selected or only visible body" },
    ...(outlines.supported ? [{ command: "outlines", label: "Show/hide outlines", tip: "Coloured edges around the findings while the panel is open" }] : []),
  ];
  const tips = physcad.ui.supportsToolbarItemTips;
  return { items: items.map(({ command, label, tip }) => ({ command, label: physcad.tx(label), ...(tips ? { tip: physcad.tx(tip) } : {}) })) };
}
physcad.ui.addToolbarButton({ command: "open", tip: physcad.tx("Print Advisor"), ...toolbarMenu() });

physcad.events.on("selectionChanged", feed.onSelectionChanged);
physcad.events.on("panelOpened", (e) => (e.panel === PANEL ? feed.push() : null));
physcad.events.on("panelClosed", (e) => (e.panel === PANEL ? outlines.forget() : null));
physcad.events.on("documentOpened", () => outlines.forget());

physcad.commands.register({
  id: "suggest",
  title: "Print fixes for the selection",
  description:
    "Print fixes for the current selection. A hole, counterbore, sharp edge or overhanging face gives its finding (kind \"finding\"); a hole, " +
    "flat face or sketch with points gives the tools that fit it (kind \"tool\"); a feature or group of one of this plugin's fixes gives its " +
    "edit form (kind \"edit\"). Returns {selection, items:[{id, kind, rule, title, detail, url, body, faces, fixes, options}]}; pass values for " +
    "`options` to the fix's command as extra args.",
  params: {
    type: "object",
    properties: {
      group: {
        type: "string",
        description:
          "Timeline group id of one of this plugin's fixes, e.g. g42: returns that fix's edit item whatever is selected " +
          "(without fixes, and saying so in `detail`, when it has no options)",
      },
    },
    additionalProperties: false,
  },
  run: (args) => suggest(host, args),
});

physcad.commands.register({
  id: "selectionState",
  title: "Selection event state",
  description:
    "What the plugin did on the last selection change: {events, at, selection, itemIds, sent, error}. " +
    "Events are always counted; the items are computed and sent only while the panel is open.",
  run: () => feed.state(),
});

// a plugin reloaded under an open panel hears no panelOpened
panel.send({ type: "changed" }).catch(() => {});
