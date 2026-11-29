// Print Advisor: registers commands, the toolbar button and the selection feed.
// `physcad` is the sandbox global; all document access goes through the host adapter.
import { createPluginHost } from "./host/plugin-host.js";
import { setup, scan, suggest, fixTeardrop, fixRoofBridge, fixCounterboreBridges, fixRibThreads, fixSeamTeardrop, addZipTieChannel, addZipTieChannelsAtPoints, editFix, fixFilletVertical, fixChamferBottom, fixChamferUnderside, show } from "./app/actions.js";
import { createSelectionFeed } from "./app/selection-feed.js";

const host = createPluginHost(physcad);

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
    "Set the print profile stored in this document: layer height and nozzle diameter (mm), the print direction and the " +
    "fillet and chamfer sizes (mm), the overhang limit (degrees from vertical) and the zip-tie channel width and thickness (mm). " +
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
    "Scan a body for 3D-printing design problems (R2.2: horizontal round holes without a teardrop or roof; " +
    "R3.5: counterbores opening toward the bed; R2.1: sharp vertical edges to fillet and sharp edges around the bed face " +
    "to chamfer, one finding per body and kind with its edge keys under `edges`; R3.1: one finding per body listing the faces that lean below " +
    "the print direction by more than the overhang limit, with each face's angle under `angles`). Returns {profile, sizes, overhang, findings}; each finding has fixes " +
    "[{id, title, command, args, recommended}] and `fix`, the recommended one. Without `body` the selected body, " +
    "else the only visible body, is scanned.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      rules: { type: "array", items: { type: "string" }, description: 'Only these rule ids, e.g. ["R2.2","R3.5","R2.1","R3.1"] (default: all)' },
    },
    additionalProperties: false,
  },
  async run(args) {
    return scan(host, args);
  },
});

physcad.commands.register({
  id: "fixTeardrop",
  title: "Teardrop a horizontal hole",
  description:
    "Cut a teardrop top above a horizontal round hole as native, parametric timeline features (a sketch on the hole's " +
    "entry face plus an extrude cut, grouped). face is the hole's cylindrical face, from a scan finding.",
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
  run: (args) => fixTeardrop(host, args),
});

physcad.commands.register({
  id: "fixRoofBridge",
  title: "Flat roof on a horizontal hole",
  description:
    "Cut a flat-roofed top above a horizontal round hole (rule R2.2, suits larger holes): two flanks tangent to the " +
    "hole at the overhang angle, cut off by a roof perpendicular to the print direction at radius + clearance. " +
    "Native sketch + extrude cut, grouped; follows the hole's diameter. face is the hole's cylindrical face.",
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
  run: (args) => fixRoofBridge(host, args),
});

physcad.commands.register({
  id: "fixCounterboreBridges",
  title: "Bridge a counterbore ceiling",
  description:
    "For a counterbore opening toward the bed (rule R3.5): above its ceiling cut a strip as wide as the small hole " +
    "and as long as the counterbore, one layer high, then a square the size of the small hole, one layer higher. " +
    "Heights are the document parameter ffd_layer. face is the counterbore's cylindrical face (or its ceiling), from a scan finding.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      face: { type: "string", description: "The counterbore's cylindrical face name (or its ceiling plane), e.g. f3:cylinder" },
    },
    required: ["body", "face"],
    additionalProperties: false,
  },
  run: (args) => fixCounterboreBridges(host, args),
});

physcad.commands.register({
  id: "fixRibThreads",
  title: "Rib threads in a round hole",
  description:
    "Thread-forming ribs (rule R5.4): around an existing round hole (any direction, through or blind) cut the ring between " +
    "the hole and the outer circle except three ribs a bolt cuts its own thread into, plus a lead-in at the entrance. " +
    "Native sketches + extrude cuts bound to the hole, grouped; the sketch dimensions stay editable (ids in the result). " +
    "face is the hole's cylindrical face. size defaults to the thread whose tapping bore is nearest the hole, else it is required.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      face: { type: "string", description: "The hole's cylindrical face name, e.g. f2:cylinder" },
      size: { type: "string", description: "Thread size: M3, M4, M5, M6, M8 or 1/4-20 (default: from the hole diameter)" },
      rotation: { type: "number", description: "Rotation of the ribs in degrees in the entry face's sketch (default 0)" },
      engagement: { type: "number", description: "How far the ribs reach into the thread, mm (default from the size)" },
      ribDiameter: { type: "number", description: "Diameter of each rib's circle, mm (default from the size)" },
    },
    required: ["body", "face"],
    additionalProperties: false,
  },
  run: (args) => fixRibThreads(host, args),
});

physcad.commands.register({
  id: "fixSeamTeardrop",
  title: "Seam teardrop in a vertical hole",
  description:
    "Give a vertical round hole a corner for the perimeter seam (rule R2.3: \"Use a teardrop shape for vertical holes to avoid " +
    "inaccuracy due to perimeter seams.\"): a sketch on the hole's entry face with the hole's own circle projected and two flanks " +
    "tangent to it meeting at `angle` (default 120), cut along the whole hole (through or blind), grouped as \"Seam teardrop Ø<d> (R2.3)\". " +
    "The sketch is fully constrained and its dimension ids are in the result; editing the angle rebuilds the cut. rotation is the direction " +
    "the corner points, degrees from the entry face's sketch x axis (default 0); doubleSided adds a second corner opposite the first. " +
    "face is the hole's cylindrical face. Refused, with nothing left in the timeline, for a hole that is not vertical, not a full circle " +
    "(already has a seam teardrop, ribs, a teardrop or a roof), made by one of this plugin's fixes, or whose corner does not cut cleanly.",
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
  run: (args) => fixSeamTeardrop(host, args),
});

physcad.commands.register({
  id: "addZipTieChannel",
  title: "Zip-tie channel",
  description:
    "Cut a zip-tie channel into a flat face (rule R4.1): half a hollow cylinder lying along the face, so a zip tie enters one rectangular " +
    "mouth, passes under the surface and leaves by the other. One native sketch (fully constrained, dimension ids in the result) plus one " +
    "180 degree revolve cut, grouped as \"Zip-tie channel <width>×<thickness> (R4.1)\". width (along the channel's axis) and thickness (the tie's " +
    "room) default to the document parameters ffd_ziptie_width / ffd_ziptie_thickness (3.5 and 1.5 mm; created when missing) and the " +
    "channel follows them; an explicit value is a plain number. bridge is the diameter of the material loop the tie wraps (default 2.5), so " +
    "the channel is bridge + 2 x thickness deep and wide. at is a point [x,y,z] on the face (default: the picked point when the selection " +
    "carries one, else the face centre); rotation is the angle in degrees from the sketch x axis of the direction the tie runs across " +
    "the face (the mouths lie on that line). Default: the axis is kept in the layer plane (the tie runs along the in-plane print " +
    "direction on a side face, 0 on a face square to it) so perimeters bridge across the channel. Refused, with nothing written, when " +
    "the channel does not fit on the face with a 1 mm border or the body below is thinner than the channel's depth plus 1 mm.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      face: { type: "string", description: "A planar face name, e.g. f1:+z" },
      at: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "Centre of the channel, a world point on the face (default: picked point or face centre)" },
      width: { type: "number", description: "Channel width along its axis in mm (default: parameter ffd_ziptie_width, 3.5)" },
      thickness: { type: "number", description: "Channel thickness in mm (default: parameter ffd_ziptie_thickness, 1.5)" },
      bridge: { type: "number", description: "Diameter of the bridge the tie wraps, mm (default 2.5)" },
      rotation: { type: "number", description: "Direction the tie runs across the face, degrees from the sketch x axis (default: keeps the axis in the layer plane)" },
    },
    required: ["body", "face"],
    additionalProperties: false,
  },
  run: (args) => addZipTieChannel(host, args),
});

physcad.commands.register({
  id: "addZipTieChannelsAtPoints",
  title: "Zip-tie channels at sketch points",
  description:
    "Cut one zip-tie channel (rule R4.1, see addZipTieChannel) at each point of a sketch that lies on a planar face of a body, " +
    "all in ONE feature group named \"Zip-tie channels ×<n> <width>×<thickness> (R4.1)\" (n sketches and n revolve cuts inside it). " +
    "sketch is the sketch id; points limits it to those point ids (default: every point, construction points included). " +
    "width, thickness, bridge and rotation are as for addZipTieChannel and apply to every channel. Refused, with nothing left in the " +
    "timeline, when the sketch has no points, is not on a body's planar face, or any channel does not fit (the message names the point).",
  params: {
    type: "object",
    properties: {
      sketch: { type: "string", description: "Sketch id, e.g. f2" },
      points: { type: "array", items: { type: "string" }, description: "Point ids to use (default: all points of the sketch)" },
      width: { type: "number", description: "Channel width along its axis in mm (default: parameter ffd_ziptie_width, 3.5)" },
      thickness: { type: "number", description: "Channel thickness in mm (default: parameter ffd_ziptie_thickness, 1.5)" },
      bridge: { type: "number", description: "Diameter of the bridge the tie wraps, mm (default 2.5)" },
      rotation: { type: "number", description: "Direction the tie runs across the face, degrees from the sketch x axis (default: keeps the axis in the layer plane)" },
    },
    required: ["sketch"],
    additionalProperties: false,
  },
  run: (args) => addZipTieChannelsAtPoints(host, args),
});

physcad.commands.register({
  id: "editFix",
  title: "Edit an applied fix",
  description:
    "Change the options of a zip-tie channel (R4.1: width, thickness, bridge, rotation; every channel of a points group), rib threads " +
    "(R5.4: size, rotation) or seam teardrop (R2.3: angle, rotation, doubleSided) that this plugin made. group is the fix's timeline group " +
    "(feature: any feature inside it). Current values are read from the document; only the options you pass change. The fix is " +
    "rebuilt in a new group named by the same rule (new sizes in the name) and the old one removed; a refused value changes nothing. " +
    "Returns the new fix's result plus {changed, replaced, edited}; {changed:false} when nothing differs.",
  params: {
    type: "object",
    properties: {
      group: { type: "string", description: "Timeline group id of the fix, e.g. g42" },
      feature: { type: "string", description: "Any feature id inside the fix's group (alternative to group)" },
      width: { type: "number", description: "Zip-tie channel width in mm" },
      thickness: { type: "number", description: "Zip-tie channel thickness in mm" },
      bridge: { type: "number", description: "Zip-tie bridge diameter in mm" },
      rotation: { type: "number", description: "Direction in degrees (zip-tie run, rib rotation, seam corner direction)" },
      size: { type: "string", description: "Rib thread size: M3, M4, M5, M6, M8 or 1/4-20" },
      angle: { type: "number", description: "Seam teardrop corner angle in degrees (20 to 160)" },
      doubleSided: { type: "boolean", description: "Seam teardrop: a second corner opposite the first" },
    },
    additionalProperties: false,
  },
  run: (args) => editFix(host, args),
});

physcad.commands.register({
  id: "fixFilletVertical",
  title: "Round vertical edges",
  description:
    "Fillet the sharp outside edges that run parallel to the print direction (rule R2.1) with one native, editable fillet " +
    "feature named \"Fillet vertical edges (R2.1)\". The radius is the document parameter ffd_fillet unless `radius` is given. " +
    "edges (keys from a scan finding) default to all of them. Do this before fixChamferBottom. A radius that does not fit fails " +
    "with nothing left in the timeline.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      edges: { type: "array", items: { type: "string" }, description: "Edge keys from the finding (default: all vertical edges)" },
      radius: { type: "number", description: "Radius in mm (default: parameter ffd_fillet)" },
    },
    required: ["body"],
    additionalProperties: false,
  },
  run: (args) => fixFilletVertical(host, args),
});

physcad.commands.register({
  id: "fixChamferBottom",
  title: "Chamfer bottom edges",
  description:
    "Chamfer the sharp edges around the face lying on the print bed (rule R2.1) with one native, editable chamfer feature named " +
    "\"Chamfer bottom edges (R2.1)\"; arcs left by rounded vertical edges are included. The size is the document parameter " +
    "ffd_chamfer unless `size` is given. edges default to all of them. A size that does not fit fails with nothing left in the timeline.",
  params: {
    type: "object",
    properties: {
      body: { type: "string", description: "Body id" },
      edges: { type: "array", items: { type: "string" }, description: "Edge keys from the finding (default: all bottom edges)" },
      size: { type: "number", description: "Chamfer size in mm (default: parameter ffd_chamfer)" },
    },
    required: ["body"],
    additionalProperties: false,
  },
  run: (args) => fixChamferBottom(host, args),
});

physcad.commands.register({
  id: "fixChamferUnderside",
  title: "Chamfer the underside of a ledge",
  description:
    "Chamfer the concave corner under a flat ledge (rule R3.1) with a native, editable 45 degree chamfer named " +
    "\"Chamfer underside (R3.1)\", as wide as the ledge sticks out, so the ledge prints as a slope. Offered when the overhang limit is " +
    "45 degrees or more and the wall under the ledge is at least as tall as the ledge is wide. faces (from a scan finding) default to all such ledges. " +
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
  run: (args) => fixChamferUnderside(host, args),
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
  run: () => physcad.ui.openPanel("panel"),
});
physcad.ui.addToolbarButton({ command: "open", tip: physcad.tx("Print Advisor") });

const feed = createSelectionFeed({ host, send: (msg) => physcad.ui.sendToPanel("panel", msg) });
physcad.events.on("selectionChanged", feed.onSelectionChanged);

physcad.commands.register({
  id: "suggest",
  title: "Print fixes for the selection",
  description:
    "Print fixes that apply to the current selection: a hole's wall or rim edge gives that hole's R2.2 finding, a " +
    "counterbore's wall, ceiling or rim gives its R3.5 finding, anything else gives none. A plain round hole of a " +
    "thread size also gets a secondary item of kind \"tool\" (R5.4 rib threads, any direction), after the rule fixes, and a vertical one " +
    "(axis within 15 degrees of the print direction, full circle, not made by this plugin) the tool \"Seam teardrop\" (R2.3); a picked flat face " +
    "big enough for a channel (not made by this plugin's fixes, not a hole floor) gets the tool \"Zip-tie channel\" (R4.1); a picked sketch with points on a planar face (or just some of its points) gets \"Zip-tie channels at sketch points\". " +
    "Picking a timeline feature (or group) of one of this plugin's zip-tie, rib-thread or seam-teardrop fixes gives an item of kind \"edit\" (title \"Edit: <group name>\", fix editFix) whose `options` hold the fix's current values. " +
    "Each tool item carries `options` (name, label, kind, default, min/max/step, choices) for the fields the panel shows; the values go to the fix's command as extra args. " +
    "A picked sharp vertical edge or bed edge gets the R2.1 item with \"Fillet/Chamfer this edge\" and \"all N like it\" fixes. " +
    "A picked face that overhangs more than the limit gets the R3.1 item with that face's `angle`. " +
    "Analyses only the body that owns the selection. Returns {selection, items:[{id, kind, rule, title, detail, url, body, faces, fixes}]}.",
  run: () => suggest(host),
});

physcad.commands.register({
  id: "selectionState",
  title: "Selection event state",
  description:
    "What the plugin last computed and sent to its panel after a selection change: {events, at, selection, itemIds, sent, error}.",
  run: () => feed.state(),
});
