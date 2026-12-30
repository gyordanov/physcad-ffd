// Print Advisor panel: print setup, Scan, a findings list with Show / Fix, and the fixes or edit form for what is picked.
// SPDX-License-Identifier: LGPL-2.1-or-later
const $ = (id) => document.getElementById(id);
const upEl = $("up");
const layerEl = $("layer");
const nozzleEl = $("nozzle");
const filletEl = $("fillet");
const chamferEl = $("chamfer");
const overhangEl = $("overhang");
const scanBtn = $("scan");
const statusEl = $("status");
const listEl = $("findings");
const selEl = $("selection");
const setupSummaryEl = $("setup-summary");
const outlinesEl = $("outlines");
let activeId = null;
let selToken = 0;
let scanToken = 0;
let lastSeq = 0;
let findings = [];
let fixing = false;

/** Outline colour per rule, as in src/core/outlines.js. */
const RULE_COLORS = { "R2.1": "#00a3a3", "R2.2": "#e0218a", "R3.1": "#e03131", "R3.5": "#8a4fff" };

// The fix whose tile was double-clicked, {id, features}: its form shows until something else is picked.
let form = physcad.panel.group ? { id: physcad.panel.group.id, features: physcad.panel.group.features || [] } : null;

const UP_NAMES = { "1,0,0": "+X", "-1,0,0": "-X", "0,1,0": "+Y", "0,-1,0": "-Y", "0,0,1": "+Z", "0,0,-1": "-Z" };

function setStatus(text) {
  statusEl.textContent = text || "";
}

function applyProfile(p, sizes, overhang) {
  layerEl.value = p.layer;
  nozzleEl.value = p.nozzle;
  if (sizes) {
    filletEl.value = sizes.fillet;
    chamferEl.value = sizes.chamfer;
  }
  if (overhang != null) overhangEl.value = overhang;
  const name = UP_NAMES[p.up.map((v) => Math.round(v * 1000) / 1000).join(",")];
  if (name) upEl.value = name;
  setupSummaryEl.textContent = `Print setup: ${name || "custom direction"} up, ${p.layer} layer, ${p.nozzle} nozzle`;
}

const OPTION_EPS = 1e-9;

/** A labelled field for one option description; `changed()` is true once the value differs from the default. */
function optionField(opt) {
  const row = document.createElement("pc-row");
  row.setAttribute("label", opt.label);
  let input;
  let read;
  if (opt.kind === "length" || opt.kind === "angle") {
    input = document.createElement("pc-number");
    input.setAttribute("kind", opt.kind);
    for (const k of ["min", "max", "step"]) if (opt[k] != null) input.setAttribute(k, String(opt[k]));
    input.setAttribute("value", String(opt.default));
    read = () => Number(input.value);
  } else {
    input = document.createElement("pc-segmented");
    for (const c of opt.choices || []) {
      const b = document.createElement("button");
      b.value = String(c.value);
      b.textContent = c.label;
      input.append(b);
    }
    input.setAttribute("value", String(opt.default));
    read = () => (opt.kind === "toggle" ? String(input.value) === "true" : String(input.value));
  }
  row.append(input);
  const changed = () => {
    const v = read();
    return typeof v === "number" ? Number.isFinite(v) && Math.abs(v - opt.default) > OPTION_EPS : v !== opt.default;
  };
  return { row, name: opt.name, read, changed };
}

/** The option fields of a tool item in one compact block, and a function giving the args the user changed. */
function optionBlock(f) {
  const fields = (f.options || []).map(optionField);
  if (!fields.length) return { block: null, args: () => ({}) };
  const block = document.createElement("div");
  block.className = "options";
  block.append(...fields.map((x) => x.row));
  // only edited values go to the command, so untouched fields keep the command's own defaults (parameters, auto rotation)
  return { block, args: () => Object.fromEntries(fields.filter((x) => x.changed()).map((x) => [x.name, x.read()])) };
}

function fixButtons(f, extraArgs = () => ({})) {
  const buttons = [];
  const fixes = f.fixes && f.fixes.length ? f.fixes : f.fix ? [{ ...f.fix, title: "Fix", recommended: true }] : [];
  for (const fix of fixes) {
    const btn = document.createElement("button");
    if (fix.recommended) btn.className = "primary";
    btn.textContent = fix.title;
    btn.addEventListener("click", async () => {
      fixing = true;
      const made = await run(() => physcad.commands.run(fix.command, { ...fix.args, ...extraArgs() }));
      // an edit rebuilds the fix in a new group
      if (form && made && made.replaced === form.id) form = { id: made.group, features: [] };
      fixing = false;
      if (made === null) return; // refused: nothing changed, so its message and the typed values stay
      await doScan();
      await refreshSelection();
    });
    buttons.push(btn);
  }
  return buttons;
}

function renderSelection(res) {
  selEl.replaceChildren();
  const head = document.createElement("div");
  head.className = "rule";
  head.textContent = form ? "Editing" : "Selection";
  selEl.append(head);
  const items = (res && res.items) || [];
  if (!items.length) {
    const hint = document.createElement("div");
    hint.className = "hint";
    const picked = res && res.selection && res.selection.length;
    hint.textContent = res && res.error ? res.error : picked ? "No print fix for this selection" : "Click a hole wall, its rim, a sharp edge or a flat face to see print fixes, or one of this plugin's features in the timeline to change its options";
    selEl.append(hint);
    return;
  }
  const isTool = (f) => f.kind === "tool";
  const isEdit = (f) => f.kind === "edit";
  for (const f of [...items.filter(isEdit), ...items.filter((i) => !isTool(i) && !isEdit(i)), ...items.filter(isTool)]) {
    const title = document.createElement("div");
    title.className = isTool(f) ? "title tool" : "title";
    title.textContent = isTool(f) ? `Tool: ${f.title}` : f.title;
    const detail = document.createElement("div");
    detail.className = "detail";
    detail.textContent = f.detail;
    if (isTool(f) && f.url) {
      const link = document.createElement("a");
      link.href = f.url;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = ` Rule ${f.rule}`;
      detail.append(link);
    }
    const row = document.createElement("div");
    row.className = "row";
    const opts = isTool(f) || isEdit(f) ? optionBlock(f) : { block: null, args: () => ({}) };
    row.append(...fixButtons(f, opts.args));
    selEl.append(title, detail, ...(opts.block ? [opts.block] : []), row);
  }
}

function applySuggest(res) {
  renderSelection(res);
  const items = (res && res.items) || [];
  const lead = items.find((i) => i.kind !== "tool" && i.kind !== "edit");
  activeId = lead ? lead.id : null;
  render();
  const card = activeId && [...listEl.children].find((c) => c.dataset.id === activeId);
  if (card && card.scrollIntoView) card.scrollIntoView({ block: "nearest" });
}

async function refreshSelection() {
  const token = ++selToken;
  clearTimeout(pushTimer);
  try {
    const res = await physcad.commands.run("suggest", form ? { group: form.id } : {});
    if (token !== selToken) return;
    applySuggest(res);
  } catch (e) {
    if (token === selToken) applySuggest({ selection: [], items: [], error: e.message });
  }
}

// The main script pushes each selection's result; when nothing comes within this time the panel asks for it itself.
const PUSH_WAIT_MS = 1500;
let pushTimer = null;

function awaitPush() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(refreshSelection, PUSH_WAIT_MS);
}

const pickSig = (picks) => JSON.stringify((picks || []).map((s) => [s.type, s.body, s.face, s.edge, s.sketch, s.id, s.region]));
let pickedSig = null;

/** True while what is picked says nothing against the open form: nothing at all, or only the fix itself. */
const keepsForm = (e) => !(e.components || []).length && (e.picks || []).every((s) => s.type === "feature" && (s.id === form.id || form.features.includes(s.id)));

function onSelectionChanged(e) {
  const sig = pickSig(e.picks);
  const repicked = sig !== pickedSig;
  pickedSig = sig;
  if (form) {
    // rebuilding a fix moves the selection by itself
    if (fixing || !repicked || keepsForm(e)) return;
    leaveForm();
  }
  awaitPush();
}

function leaveForm() {
  form = null;
  selToken++; // an answer still on its way was for the form
}

/** Group ids mean something else in another document. */
function onDocumentOpened() {
  if (!form) return;
  leaveForm();
  refreshSelection();
}

async function rememberPicked() {
  const sel = await physcad.commands.run("selection.get", {}).catch(() => null);
  if (pickedSig === null && sel) pickedSig = pickSig(sel.selection);
}

function render() {
  listEl.replaceChildren();
  for (const f of findings) {
    const card = document.createElement("div");
    card.className = "finding" + (f.id === activeId ? " active" : "");
    card.dataset.id = f.id;
    if (RULE_COLORS[f.rule]) card.style.borderLeftColor = RULE_COLORS[f.rule];
    const rule = document.createElement("div");
    rule.className = "rule";
    rule.textContent = f.rule;
    const title = document.createElement("div");
    title.className = "title";
    title.textContent = f.title;
    const detail = document.createElement("div");
    detail.className = "detail";
    detail.textContent = f.detail;
    const row = document.createElement("div");
    row.className = "row";
    const showBtn = document.createElement("button");
    showBtn.textContent = "Show";
    showBtn.addEventListener("click", () => run(() => physcad.commands.run("show", { body: f.body, faces: f.faces, edges: f.edges || [] })));
    const buttons = [showBtn];
    buttons.push(...fixButtons(f));
    row.append(...buttons);
    card.append(rule, title, detail, row);
    listEl.append(card);
  }
}

async function run(fn) {
  try {
    return await fn();
  } catch (e) {
    setStatus(e.message);
    await physcad.ui.toast(e.message, "error");
    return null;
  }
}

async function doScan() {
  const token = ++scanToken;
  scanBtn.disabled = true;
  setStatus("");
  try {
    const res = await physcad.commands.run("scan", {});
    if (token !== scanToken) return;
    findings = res.findings;
    applyProfile(res.profile, res.sizes, res.overhang);
    setStatus(findings.length ? "" : "No problems found.");
  } catch (e) {
    if (token !== scanToken) return;
    findings = [];
    setStatus(e.message);
  } finally {
    if (token === scanToken) {
      scanBtn.disabled = false;
      render();
    }
  }
}

async function saveSetup() {
  await run(() => physcad.commands.run("setup", { layer: layerEl.value, nozzle: nozzleEl.value, fillet: filletEl.value, chamfer: chamferEl.value, overhang: overhangEl.value, up: upEl.value }));
  await doScan();
}

scanBtn.addEventListener("click", doScan);
for (const el of [upEl, layerEl, nozzleEl, filletEl, chamferEl, overhangEl]) el.addEventListener("change", saveSetup);

function onSuggest(msg) {
  if (form || msg.seq < lastSeq) return;
  lastSeq = msg.seq;
  selToken++;
  clearTimeout(pushTimer);
  applySuggest(msg);
}

/** Something outside the panel changed the part: list, outlines and form are read again. */
async function onChanged() {
  if (fixing) return;
  await doScan();
  await refreshSelection();
}

const MESSAGES = {
  suggest: onSuggest,
  scan: doScan,
  changed: onChanged,
  outlines: (msg) => {
    outlinesEl.value = msg.on ? "on" : "off";
  },
};
physcad.panel.onMessage((msg) => {
  if (msg && Object.hasOwn(MESSAGES, msg.type)) MESSAGES[msg.type](msg);
});

async function startOutlines() {
  if (!(physcad.view && physcad.view.highlight)) {
    $("outlines-row").hidden = true;
    return;
  }
  outlinesEl.addEventListener("change", () => run(() => physcad.commands.run("outlines", { on: outlinesEl.value === "on" })));
  const on = physcad.storage ? await physcad.storage.get("outlines").catch(() => null) : null;
  outlinesEl.value = on === false ? "off" : "on";
}

if (physcad.events) {
  physcad.events.on("selectionChanged", onSelectionChanged);
  physcad.events.on("documentOpened", onDocumentOpened);
}
startOutlines();
renderSelection(null);
if (form) {
  rememberPicked();
  refreshSelection();
} else {
  awaitPush();
}
doScan();
