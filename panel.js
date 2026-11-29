// Print Advisor panel: print setup, Scan, and a findings list with Show / Fix.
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
let activeId = null;
let selToken = 0;
let lastSeq = 0;
let pollSig = null;
let findings = [];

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
      await run(() => physcad.commands.run(fix.command, { ...fix.args, ...extraArgs() }));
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
  head.textContent = "Selection";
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

const selectionSig = (sel) => JSON.stringify(sel || []);

async function refreshSelection() {
  const token = ++selToken;
  try {
    const res = await physcad.commands.run("suggest", {});
    if (token !== selToken) return;
    applySuggest(res);
  } catch (e) {
    if (token === selToken) applySuggest({ selection: [], items: [], error: e.message });
  }
}

// Fallback for hosts that do not deliver the main script's push: poll the selection and refresh on change.
async function pollSelection() {
  try {
    const sel = await physcad.commands.run("selection.get", {});
    const sig = selectionSig((sel.selection || []).map((s) => ({ type: s.type, body: s.body, face: s.face, edge: s.edge, sketch: s.sketch, id: s.id, region: s.region })));
    if (sig !== pollSig) {
      pollSig = sig;
      await refreshSelection();
    }
  } catch {
    /* try again next tick */
  }
}
function render() {
  listEl.replaceChildren();
  for (const f of findings) {
    const card = document.createElement("div");
    card.className = "finding" + (f.id === activeId ? " active" : "");
    card.dataset.id = f.id;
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
  scanBtn.disabled = true;
  setStatus("");
  try {
    const res = await physcad.commands.run("scan", {});
    findings = res.findings;
    applyProfile(res.profile, res.sizes, res.overhang);
    setStatus(findings.length ? "" : "No problems found.");
  } catch (e) {
    findings = [];
    setStatus(e.message);
  } finally {
    scanBtn.disabled = false;
    render();
  }
}

async function saveSetup() {
  await run(() => physcad.commands.run("setup", { layer: layerEl.value, nozzle: nozzleEl.value, fillet: filletEl.value, chamfer: chamferEl.value, overhang: overhangEl.value, up: upEl.value }));
  await doScan();
}

scanBtn.addEventListener("click", doScan);
for (const el of [upEl, layerEl, nozzleEl, filletEl, chamferEl, overhangEl]) el.addEventListener("change", saveSetup);

physcad.panel.onMessage((msg) => {
  if (!msg || msg.type !== "suggest" || msg.seq < lastSeq) return;
  lastSeq = msg.seq;
  selToken++;
  pollSig = selectionSig(msg.selection);
  applySuggest(msg);
});

renderSelection(null);
doScan().then(() => pollSelection());
setInterval(pollSelection, 800);
