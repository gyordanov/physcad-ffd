# Print Advisor (Fused Filament Design for PhysCAD)

A PhysCAD plugin that scans a body for 3D-printing design problems and fixes them with
**native, editable timeline features** (sketch + extrude cut, grouped under a readable name).
A part made with the plugin stays fully editable without the plugin installed.

![A bracket before, scanned and fixed, with close-ups of each fix](docs/screenshots/overview.png)

(The orange faces are tinted for the pictures, to show what the fixes made; the plugin does not colour them.)

**Install:** download the `.physcadplugin` file from the [latest release](https://github.com/gyordanov/physcad-ffd/releases/latest)
and install it from the file in PhysCAD's Plugin Browser.

Rules and fixes:

- **R2.2 Horizontal round hole**: a hole whose axis is within 15 deg of perpendicular to the print
  direction. Each finding offers two fixes (`fixes`; `fix` is the recommended one: teardrop below
  6 mm diameter, flat roof from 6 mm). A hole with either fix counts as clean on the next scan.
  - `fixTeardrop`: a sketch on the face the hole opens onto, with the hole's own circle projected
    (linked) and two 45 deg flanks tangent to it, cut the hole's length.
  - `fixRoofBridge {body, face, overhang=45, clearance=0.2}`: the same flanks (included angle
    2 x overhang) cut off by a flat roof perpendicular to the print direction at radius + clearance
    above the axis. Through and blind holes.
  Widening the hole later moves either fix with it.
- **R3.5 Counterbore printed upside down**: a vertical counterbore whose open end faces the bed,
  with a smaller coaxial hole continuing above its ceiling. A counterbore opening toward +up is fine.
  `fixCounterboreBridges {body, face}` (face: the counterbore's cylinder or its ceiling): two
  sketches on the ceiling with both hole edges projected (linked), a strip as wide as the small hole
  and as long as the counterbore, one layer high, and a square the size of the small hole, one layer
  higher. Heights are the document parameter `ffd_layer` (created from the profile when missing), so
  editing it rebuilds the cuts. The square is cut first (over both layers), then the strip.

- **R2.3 Seam teardrop** ("Use a teardrop shape for vertical holes to avoid inaccuracy due to perimeter seams.", a tool, never a scan
  finding): a perfectly round perimeter has no corner for the slicer to put the seam in, so the seam lands on the circle and distorts it;
  the article adds a corner with a 120 deg angle (not the 90 deg of the horizontal teardrop, R2.2). `fixSeamTeardrop {body, face, angle=120,
  rotation=0, doubleSided=false}` (face: the hole's cylinder): on the entry face (the opening facing the print direction most) a sketch with
  the hole's rim edge projected (linked) and two flanks tangent to it meeting at `angle` (20 to 160), cut along the whole hole (through or
  blind), grouped as "Seam teardrop Ø5 (R2.3)". The sketch is fully constrained: the angle is a driving dimension (id in
  `dimensions.angle`, edit with `sketch_setDimension`) and widening the hole moves the corner with it. `rotation` is the direction the
  corner points, in degrees from the entry face's sketch x axis (`corners` in the result gives it as a world vector); an arbitrary
  direction adds a rotation dimension (`dimensions.rotation`). `doubleSided` adds a second corner opposite the first, driven by the same
  angle dimension (the addon's symmetric variant). Offered on selection for a round hole whose axis is within 15 deg of the print direction
  and that is still a full circle, listed with the other tools after the rule fixes (and after rib threads on the same hole). Not offered on
  a horizontal hole (R2.2 owns it), on a hole that already has a seam teardrop, ribs, a teardrop or a roof, on holes made by this
  plugin's fixes, or on a hole that ends on a counterbore's ceiling. Rib threads and the seam teardrop each refuse the other's hole
  ("not a full round hole"). Refused, with nothing left in the timeline, when the cut does not remove the expected volume (the
  corner would leave the body or meet another cavity). Scans ignore it (its faces are tagged "(R2.3)").
  The article's second seam rule, R2.4 (a small notch somewhere to give the seam a corner), is not implemented: the article gives no
  dimensions or position for the notch.

- **R5.4 Rib threads** (a tool, never a scan finding): a bolt cuts its own thread into three ribs printed inside a
  plain hole. Offered on selection for any round hole (any direction, through or blind) whose diameter fits a thread
  size, once per hole; a hole that already has ribs is not offered again. `fixRibThreads {body, face, size?, rotation=0,
  engagement?, ribDiameter?}` (face: the hole's cylinder): on the entry face (the opening facing the print direction
  most) two sketches with the hole's rim edge projected (linked), cut along the hole, as native features:
  the ring between the hole and the outer circle except three ribs at 120 deg (rib circles clipped by the outer circle;
  the rib sketch is fully constrained and its outer diameter, rib-inner diameter, rib diameter and rotation are driving
  dimensions, ids returned in `dimensions`, edit with `sketch_setDimension`), then the entrance lead-in: a straight
  cylinder of the outer diameter as deep as the entrance depth, then a 20 deg tapered cut that narrows until it is inside
  the hole (extrudes with a start offset and a taper; the lead-in sketch projects the outer circle from the rib sketch).
  Grouped as "Rib threads M3 (R5.4)". `size` is M3, M4, M5, M6, M8 or 1/4-20 and defaults to the size whose tapping
  bore is nearest the hole (from its core drill to the bore + 0.25 mm), otherwise it is required. A hole wider than
  nominal - 2 x engagement is refused ("hole too large for ribs"). The table is the FusedFilamentDesign addon's.
  M3 note: rib diameter 10 mm is the addon's value and gives nearly flat ribs.
  PhysCAD's own Thread and Hole tools have a printable "Nubs" style too: it widens the hole to the screw's diameter plus a little play and
  adds 2 to 8 straight ribs reaching in to the tap drill size, as one feature. These ribs instead are cut around the hole as it is, as arcs of
  circles from the addon's table, with a round lead-in at the entrance, in sketches whose dimensions stay editable.

- **R4.1 Zip-tie channel** ("Use zip tie channels to fasten cables to a part.", a tool, never a scan finding): the article's channel
  is a section of a hollow cylinder; its drawing gives 3.5 mm wide, 1.5 mm thick, 5.5 mm across for a 100 mm tie, and the addon's
  bridge diameter is 2.5 mm (inner radius 1.25, outer radius 2.75). The cut is half of that hollow cylinder lying along a flat face:
  two rectangular mouths (width x thickness) open onto the face, the tie goes in through one, under the bridge of material and out
  through the other. `addZipTieChannel {body, face, at?, width?, thickness?, bridge?, rotation?}`: `at` is a world point on the face
  (default the picked point when the selection carries one, else the face centre); `rotation` is the direction the tie runs across the
  face, in degrees from the sketch x axis (the mouths lie on that line). Without it the channel's axis is kept in the layer plane (on a
  side face the tie runs along the print direction, on a face square to the print direction along x), so perimeters bridge across the
  channel as the article asks; a rotation that tilts the axis out of the layer plane is allowed and returns a warning. One native
  sketch (a rotated rectangle beside a construction axis, fully constrained; dimension ids in `dimensions`, edit with
  `sketch_setDimension`) and one 180 degree revolve cut around that axis, grouped as "Zip-tie channel 3.5×1.5 (R4.1)".
  `width` (along the axis) and `thickness` default to the document parameters `ffd_ziptie_width` and `ffd_ziptie_thickness` (category
  "Print", created by `setup` or the first channel) and the cut follows them; an explicit value is a plain number. `bridge` is the
  diameter of the material loop (default 2.5). Refused with nothing written when the channel plus a 1 mm border does not fit on the
  face, when the body below is thinner than the channel's depth (bridge/2 + thickness) plus 1 mm, or when the cut does not remove
  the expected volume (another cavity in the way). Offered on selection for a flat face large enough to hold a channel at its centre,
  except faces made by this plugin's fixes and the floors of holes and counterbores. Scans ignore the channel's faces and edges.

- **R2.1 Edge treatment** ("Use chamfers on edges parallel to the print surface. Use fillets on edges vertical to the print surface."), relative
  to the print direction. One finding per body and kind, with the edge count in the detail and every edge key under `edges`
  (`show` selects them all):
  - "Round vertical edges": straight sharp convex edges between two planes within 15 deg of the print direction (outside
    corners; hole rims, rib/teardrop/roof/counterbore geometry and concave corners are never reported).
    `fixFilletVertical {body, edges?, radius?}`: one native fillet feature "Fillet vertical edges (R2.1)" with square ends.
  - "Chamfer bottom edges": the sharp edges around the face(s) lying on the bed (downward planes at the lowest level), including
    the arcs that rounded vertical edges leave in the loop. `fixChamferBottom {body, edges?, size?}`: one native chamfer
    feature "Chamfer bottom edges (R2.1)".
  - "Rounded bottom edge": a fillet running tangent into the bed face prints as a steep overhang; finding and advice only, no fix
    (change or delete the fillet feature, then chamfer).
  Sizes are the document parameters `ffd_fillet` (default 2 mm) and `ffd_chamfer` (default 0.6 mm), category "Print", created by
  `setup` (or by the first fix); the features use the parameter as their expression, so editing it rebuilds them. `radius` /
  `size` give a plain number instead. A size that does not fit fails with "... does not fit ..." and nothing stays in the
  timeline. Recommended order: fillet the vertical edges first, then chamfer the bottom loop (the other order also works).
  A body with a pocket cut into the bed face reports the pocket's rim as a bottom edge too.

- **R3.1 Steep overhang** ("Avoid the necessity of support material."): downward faces that lean more than the limit
  (`ffd_overhang`, default 45 deg from vertical) over the print direction. The article gives the rule but no angle; 45 deg
  is the plugin's default and the angle of the article's chamfers and teardrops. One finding "Steep overhangs" per body
  lists every such face (`show` selects them all) with the worst angle in the detail and each face's angle under `angles`.
  Never reported: the face(s) on the bed, walls of horizontal round holes (R2.2), counterbore faces and their bridge steps
  (R3.5), rib threads (R5.4), faces the R2.1 bottom chamfers and fillets made, rounded bottom edges (R2.1 owns them),
  and slivers thinner than 0.05 mm. Planes are exact; cylinders and cones are exact over the arcs their edges give (the
  steepest point inside an arc is found analytically); any other surface (sphere, torus, free-form) is estimated from
  normals sampled at its edges and marked under `approximate`. A flat face between two supports prints as a bridge, which the
  article accepts for short spans; no length is given there, so such a face is reported anyway (the detail says so).
  `fixChamferUnderside {body, faces?}`: for a flat rectangular ledge whose wall continues below it at least as far as the ledge
  sticks out (and a limit of 45 deg or more), one native 45 deg chamfer "Chamfer underside (R3.1)" in the concave corner,
  as wide as the ledge. Anything else is advice only (`fixes: []`). A chamfer that does not fit takes back every chamfer made
  by the same call.

## Use

Right-hand panel "Print Advisor" (toolbar button; hovering it offers **Open panel**, **Scan** and **Show/hide outlines** where PhysCAD supports toolbar menus): a collapsed **Print setup** block (print direction, layer height, nozzle, fillet radius, chamfer size, overhang limit; its title line shows the current values), **Scan**,
and a findings list with **Show** (select and fit the faces) and **Fix**. A finding with several fixes
shows one button each, the recommended one highlighted.

**Outlines.** While the panel is open, a scan outlines the edges of all its findings in the model, one colour per rule (the finding cards carry
the same colour on their left edge); the selection is not touched. The **Outlines** switch turns them off and on and is remembered on this computer.
They are redrawn after a fix or a scan, and taken away when the panel closes or another document comes to the front. A scan run by an AI
while the panel is closed draws nothing.

The **Selection** section at the top follows what you click (PhysCAD's own context actions cannot be extended
by plugins, so the fixes show up here): click a hole's wall or its rim edge to get that hole's finding with its
fixes; click a counterbore's wall, ceiling or rim to get the R3.5 fix. Clicking anything else says there is no
print fix; nothing selected shows a hint. Click a sharp vertical or bottom edge for "Fillet this edge" / "Chamfer this edge" and "... all N like it on this body". A round hole of a thread size also shows "Tool: Rib threads M3" (any hole direction) as a secondary action beneath any rule fixes, with the article's rule link; a vertical round hole (axis within 15 deg of the print direction, still a full circle) shows "Tool: Seam teardrop" (R2.3) after the rib threads; a flat face big enough for a channel shows "Tool: Zip-tie channel" the same way. The matching card in the list is highlighted and scrolled into view.

**Tool options.** A "Tool:" entry shows its options under it, filled with defaults; only the values you change are sent with the button, so
untouched fields keep the command's own defaults. Zip-tie channel: width and thickness (the document parameters, so the channel keeps following
them until you override one), bridge diameter (2.5) and rotation in degrees (prefilled with the angle the tool would pick: it keeps the channel's axis in the layer plane).
Rib threads: a size picker listing only the thread sizes that fit the selected hole (the offered one preselected) and rotation.
Seam teardrop: angle (20 to 160, default 120), rotation and one or two corners. A value the command refuses shows its message in the panel and as a toast.
The `suggest` items carry the same description as `options` (`{name, label, kind, default, min, max, step, choices}`, the name being the command argument).

**Editing a fix.** Select one of Print Advisor's features in the timeline (any feature of a zip-tie channel, zip-tie channels group, rib threads or
seam teardrop group, or the group itself) to change its options: the Selection section shows "Edit: <group name>" with the same fields as when the fix
was made, filled with its current values (read back from the sketch dimensions, the hole and the group name), and
**Apply changes**. The fix is rebuilt in a new group as if it had been made with the new options (the name follows the sizes, e.g. "Zip-tie channel 4.5×2 (R4.1)" or
"Rib threads M4 (R5.4)"; a name you gave the group yourself is kept), the old one is removed, and everything stays one undo step. A value that is refused shows its message and leaves the document as it was.
A zip-tie size that follows its document parameter keeps following it unless you change it. Fillets, chamfers, teardrops, roofs and counterbore bridges have no options, so they offer no edit.
Double-clicking a fix's tile in the timeline opens the panel with the same form straight away, whatever is selected; it stays until you select something else.
A fix without options says so there.
Each group a fix makes stores which fix it is (`{v, kind, rule}`, no sizes), so it can be renamed and still be edited and left alone by scans. Groups from
version 0.1.0 have no such data and are recognised by their name, as before.
Command: `editFix {group | feature, width?, thickness?, bridge?, rotation?, size?, angle?, doubleSided?}` (only the options that fit the fix are accepted); `suggest` returns the form as an item of kind `edit`, and `suggest {group}` that of one fix without a selection.

**Zip-tie channels at sketch points.** Select a sketch (its feature, a profile, or some of its points) lying on a flat face of a body to get
"Tool: Zip-tie channels at sketch points" with the zip-tie fields. It cuts one channel per sketch point (construction points count, circles and
other geometry do not) in ONE group, e.g. "Zip-tie channels ×3 3.5×1.5 (R4.1)". Picking only some points of the sketch uses just those. It is refused,
leaving the timeline untouched, when the sketch has no points, is not on a planar face of a body (an origin plane does not count), or a channel
does not fit or overlaps another (the message names the point). The channels are placed once; they do not follow the points if the sketch is edited later.
No prior scan is needed (only the body you picked is analysed). While the panel is open the main script works out the fixes for each
selection change and pushes them to the panel; while it is closed nothing is analysed. If no push arrives the panel asks for the fixes itself.

Commands for the AI/MCP: `setup`, `scan`, `suggest` (print fixes for the current selection:
`{selection, items:[{id, rule, title, detail, body, faces, fixes}]}`), `selectionState` (what the last
selection event computed and sent to the panel: `{events, at, selection, itemIds, sent, error}`; with the panel closed only the events are counted),
`fixTeardrop`, `fixRoofBridge`, `fixCounterboreBridges`, `fixRibThreads`, `fixSeamTeardrop`, `addZipTieChannel`, `addZipTieChannelsAtPoints`, `editFix`, `fixFilletVertical`, `fixChamferBottom`, `fixChamferUnderside`, `show` (faces and edges), `open`, `openScan` (open the panel and scan there), `outlines {on?}` (show, hide or toggle the outlines).
`scan` takes an optional `rules` list of rule ids (default all: R2.2, R3.5, R2.1, R3.1, in that order) and returns
`{profile, sizes, overhang, body, findings}`. Clicking a face that overhangs gives the R3.1 item with that face's `angle`.

The print profile lives in the document as parameters (`ffd_layer`, `ffd_nozzle`, `ffd_up_x/y/z`, `ffd_fillet`, `ffd_chamfer`, `ffd_overhang`, `ffd_ziptie_width`, `ffd_ziptie_thickness`,
category "Print"), so it travels with the file. Defaults: layer 0.2, nozzle 0.4, up = +Z.

## Install / dev load

    node scripts/build.mjs        # src/ -> main.js (one script, no dependencies)
    node scripts/package.mjs      # builds, then writes dist/print-advisor-<version>.physcadplugin

Then in PhysCAD load this folder as a dev plugin (Plugins > load folder, approve the permissions).
`plugin.json` `devIgnore` keeps `src/`, `tests/`, `scripts/`, `docs/`, `dist/` out of the load.
The package is a zip of a fixed list of files (`plugin.json`, `main.js`, `panel.html`, `panel.js`, `icon.svg`, `LICENSE`, `NOTICE`), the same bytes for
the same files; packing fails when one of them, or a file `plugin.json` names, is missing.
On a PhysCAD without toolbar menus, outlines or timeline group data the plugin works without them.

## Layout

- `src/core` pure maths, print profile, hole analysis, rule registry (host-free)
- `src/host` the only code that calls PhysCAD: `run(command, args)` adapters (plugin; MCP HTTP for tests) and the fixes' timeline groups with their data
- `src/rules` scan rules, `src/recipes` fixes, `src/app` the commands, the selection feed and the outlines as host-agnostic functions
- `src/main.entry.js` registers commands, the toolbar button with its menu, and the event handlers

## Tests

    node --test 'tests/unit/*.test.mjs'     # pure maths, plugin.json rules, bundle, panel, package
    node --test --test-concurrency=1 'tests/live/*.test.mjs'     # real PhysCAD over MCP (http://127.0.0.1:47173/mcp), scratch tab only

The live tests refuse any write unless the active tab is their own scratch tab, and restore the
user's tab afterwards. Run the live files one at a time (`--test-concurrency=1`): they share the app's tab state.
Set `PHYSCAD_MCP_URL` for another port.
`tests/live/sandbox.test.mjs` runs the plugin's own commands through the app (`plugins_run`) and
skips unless the plugin is loaded with "Offer its commands to the AI" on; the host adapter allows only
`plugins_list` and `plugins_run` of this plugin's commands (never `open`, `openScan` or `outlines`) besides its usual guard.

## Credits and licence

Rules, ids, titles and anchors: Rahix, ["Design for 3D printing"](https://blog.rahix.de/design-for-3d-printing).
Ideas, the rib-thread size table (`src/core/ribthreads.js`), the zip-tie channel defaults (`src/core/ziptie.js`) and the seam teardrop's 120 deg default (`src/core/seam.js`) from the FusedFilamentDesign FreeCAD addon by Rahix,
licensed LGPL-2.1-or-later. This plugin is licensed **LGPL-2.1-or-later**; its full source is at https://github.com/gyordanov/physcad-ffd. See `NOTICE` and `LICENSE`, both in the package.
