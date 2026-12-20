import { buildPdf } from "/pdf.js";
import { buildZip } from "/zip.js";
import { sanitizeFilename, itemName } from "/naming.js";

const $ = (id) => document.getElementById(id);
const linkEl = $("link"), msg = $("msg"), list = $("list"), bar = $("bar");
let items = []; // each: {..., selected, file, ready, failed}
let busy = false;
let pdfFile = null;
let baseName = "";
let canPdf = false;
let postLink = "";
let pdfKind = "images";

const say = (t, err = false) => { msg.textContent = t; msg.className = err ? "err" : ""; };
const looksLikePost = (s) => {
  const t = (s || "").trim();
  return /^(https?:\/\/)?(www\.|mobile\.)?(x|twitter)\.com\/.+\/status(es)?\/\d{1,}/i.test(t)
    || /^(https?:\/\/)?([\w-]+\.)?linkedin\.com\/(posts|feed\/update|embed\/feed\/update|pulse)\//i.test(t)
    || /^(https?:\/\/)?(www\.)?lnkd\.in\//i.test(t);
};
const fileUrl = (it) => `/file?url=${encodeURIComponent(it.url)}&name=${encodeURIComponent(it.filename)}`;
const selected = () => items.filter((i) => i.selected);
const currentBase = () => sanitizeFilename($("name").value || baseName);
const pdfName = () => (pdfKind === "post" ? `${currentBase()}.pdf` : `${currentBase()} - images.pdf`);
const nameFor = (it) => itemName(currentBase(), it.n, it.total, it.ext, it.quoted);
// Rename at hand-over time so edits to the name box always apply.
const named = (it) => new File([it.file], nameFor(it), { type: it.file.type });

async function fetchFile(it) {
  const r = await fetch(fileUrl(it));
  if (!r.ok) throw new Error(`Couldn't download ${it.filename}.`);
  const blob = await r.blob();
  return new File([blob], it.filename, { type: it.contentType || blob.type });
}

// Download in the background as soon as an item is ticked, so a later tap can open the share sheet instantly.
function prefetch(it) {
  if (it.fetching || it.ready) return;
  it.fetching = true;
  fetchFile(it).then((f) => { it.file = f; it.ready = true; }, () => { it.failed = true; })
    .finally(() => { it.fetching = false; refresh(); });
}

function refresh() {
  const sel = selected();
  const pending = sel.filter((i) => !i.ready && !i.failed).length;
  const failed = sel.filter((i) => i.failed).length;
  const btn = $("saveSel");
  btn.disabled = busy || sel.length === 0 || pending > 0;
  btn.textContent = sel.length === 0 ? "Tick items to save"
    : pending > 0 ? `Preparing… (${sel.length - pending - failed}/${sel.length})`
    : `Save selected (${sel.length - failed})`;
  $("pdfBtn").hidden = !items.some((i) => i.kind === "image");
  $("pdfBtn").disabled = busy || !sel.some((i) => i.kind === "image");
  $("selAll").disabled = $("selNone").disabled = busy;
  $("docBtn").hidden = !canPdf;
  $("docBtn").disabled = busy;
  document.querySelectorAll(".item .save1").forEach((b, idx) => { b.disabled = busy || !items[idx].ready; });
  document.querySelectorAll(".item input[type=checkbox]").forEach((c, idx) => { c.checked = items[idx].selected; });
}

function render() {
  list.innerHTML = "";
  bar.hidden = items.length === 0 && !canPdf;
  $("imgCtl").hidden = items.length === 0;
  items.forEach((it) => {
    const row = document.createElement("div");
    row.className = "item";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = it.selected;
    cb.onchange = () => { it.selected = cb.checked; if (it.selected) prefetch(it); pdfFile = null; $("pdfOut").hidden = true; refresh(); };
    const th = document.createElement(it.kind === "pdf" ? "div" : "img");
    th.className = "thumb";
    if (it.kind === "pdf") th.textContent = "PDF"; else { th.src = it.thumb || it.url; th.alt = ""; }
    th.onclick = () => openViewer(it);
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.innerHTML = `<b></b><span>${it.kind.toUpperCase()}</span>`;
    meta.querySelector("b").textContent = nameFor(it);
    it.nameEl = meta.querySelector("b");
    const one = document.createElement("button");
    one.className = "alt save1";
    one.textContent = "Save";
    one.onclick = () => deliver([named(it)]);
    row.append(cb, th, meta, one);
    list.append(row);
  });
  refresh();
}

function openViewer(it) {
  if (it.kind !== "image" || !it.ready) return;
  const u = URL.createObjectURL(it.file);
  $("vimg").src = u;
  $("viewer").hidden = false;
  $("vclose").onclick = () => { $("viewer").hidden = true; URL.revokeObjectURL(u); };
}

function downloadFile(file) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// IMPORTANT: this is called straight from a tap handler with files that are already downloaded,
// so the browser still counts the tap and allows the share sheet.
function deliver(files) {
  if (!files.length) return;
  if (navigator.canShare && navigator.canShare({ files })) {
    navigator.share({ files }).then(
      () => say("Done."),
      (e) => { if (e.name !== "AbortError") fallbackZip(files); else say("Cancelled."); },
    );
    return;
  }
  fallbackZip(files);
}

async function fallbackZip(files) {
  try {
    if (files.length === 1) { downloadFile(files[0]); say(`Downloaded ${files[0].name} (check Files → Downloads).`); return; }
    say("Sharing isn't available here, so I'm packing one ZIP file…");
    const data = [];
    for (const f of files) data.push({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
    downloadFile(new File([buildZip(data)], `x_media_${Date.now()}.zip`, { type: "application/zip" }));
    say("Downloaded one ZIP (Files → Downloads). Tap it to unzip, then save images from there.");
  } catch (e) { say(e.message || String(e), true); }
}

async function guard(fn) {
  if (busy) return;
  busy = true; refresh();
  try { await fn(); } catch (e) { say(e.message || String(e), true); }
  finally { busy = false; refresh(); }
}

function resetResults() {
  items = [];
  pdfFile = null;
  baseName = "";
  canPdf = false;
  postLink = "";
  $("name").value = "";
  $("pdfOut").hidden = true;
  $("guide").hidden = true;
  $("pdfSave").textContent = "Save PDF";
  $("viewer").hidden = true;
  render();
}

async function find(link) {
  resetResults();
  say("Looking up post…");
  let r;
  try {
    r = await fetch("/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: link }) });
  } catch { throw new Error("No connection. Check your internet and try again."); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    $("guide").hidden = !body.guide;
    throw new Error(body.error || `Request failed (${r.status}).`);
  }
  baseName = body.baseName || "download";
  canPdf = !!body.canPdf;
  postLink = link;
  $("name").value = baseName;
  items = body.items.map((i, idx) => ({ ...i, n: idx + 1, total: body.items.length, selected: true }));
  render();
  if (!items.length && !canPdf) throw new Error("No images, videos or PDFs found in that post.");
  if (!items.length) { say("No images, videos or PDFs in this post, but its text can be saved as a PDF."); return; }
  say(`Found ${items.length} item(s)${body.author ? " from @" + body.author : ""}. Untick any you don't want.${canPdf ? " You can also save the post text as a PDF." : ""}`);
  items.forEach(prefetch);
}

async function toJpeg(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 4096 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.92));
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: w, height: h };
}

async function makePdf() {
  const imgs = selected().filter((i) => i.kind === "image");
  const pages = [];
  for (let i = 0; i < imgs.length; i++) {
    say(`Building PDF… ${i + 1}/${imgs.length}`);
    if (!imgs[i].ready) throw new Error("Images are still downloading. Try again in a moment.");
    pages.push(await toJpeg(imgs[i].file));
  }
  pdfKind = "images";
  pdfFile = new File([buildPdf(pages)], pdfName(), { type: "application/pdf" });
  $("pdfOut").hidden = false;
  $("pdfSave").textContent = `Save PDF (${imgs.length} page${imgs.length > 1 ? "s" : ""}, ${(pdfFile.size / 1048576).toFixed(1)} MB)`;
  say("PDF is ready. Tap “Save PDF”, then choose Save to Files (iCloud Drive or Google Drive).");
}

$("go").onclick = () => guard(async () => {
  $("guide").hidden = true;
  const v = linkEl.value.trim();
  if (!looksLikePost(v)) throw new Error("Paste a link to an x.com or LinkedIn post first.");
  await find(v);
});
$("selAll").onclick = () => { items.forEach((i) => { i.selected = true; prefetch(i); }); render(); };
$("selNone").onclick = () => { items.forEach((i) => (i.selected = false)); render(); };
$("saveSel").onclick = () => deliver(selected().filter((i) => i.ready).map(named));
async function makePostPdf() {
  say("Building the PDF of the post…");
  let r;
  try {
    r = await fetch("/pdf", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: postLink }) });
  } catch { throw new Error("No connection. Check your internet and try again."); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Couldn't build the PDF (${r.status}).`);
  const blob = await r.blob();
  pdfKind = "post";
  pdfFile = new File([blob], pdfName(), { type: "application/pdf" });
  const pages = r.headers.get("x-pages"), missing = Number(r.headers.get("x-missing-chars") || 0);
  $("pdfOut").hidden = false;
  $("pdfSave").textContent = `Save PDF (${pages} page${pages === "1" ? "" : "s"}, ${(blob.size / 1048576).toFixed(1)} MB)`;
  say("PDF is ready. Tap “Save PDF”, then choose Save to Files (iCloud Drive or Google Drive)." + (missing ? ` Note: ${missing} character(s) such as emoji couldn't be drawn and show as “?”.` : ""));
}

$("pdfBtn").onclick = () => guard(makePdf);
$("docBtn").onclick = () => guard(makePostPdf);
$("pdfSave").onclick = () => { if (pdfFile) deliver([new File([pdfFile], pdfName(), { type: "application/pdf" })]); };
$("name").addEventListener("input", () => items.forEach((it) => { if (it.nameEl) it.nameEl.textContent = nameFor(it); }));
$("paste").onclick = () => guard(async () => {
  let t = "";
  try { t = await navigator.clipboard.readText(); } catch { throw new Error("Couldn't read the clipboard. Long-press the box and paste instead."); }
  linkEl.value = t.trim();
  if (!looksLikePost(t)) throw new Error("The clipboard doesn't hold an x.com or LinkedIn post link.");
  await find(t.trim());
});
$("clear").onclick = () => { linkEl.value = ""; resetResults(); say(""); };
// Pasting or typing a different link wipes the previous post's results straight away.
let lastLink = "";
linkEl.addEventListener("input", () => {
  const v = linkEl.value.trim();
  if (v !== lastLink) { lastLink = v; if (items.length || canPdf || !$("guide").hidden || !$("pdfOut").hidden) { resetResults(); say(""); } }
});
linkEl.addEventListener("keydown", (e) => { if (e.key === "Enter") $("go").click(); });

async function tryClipboard() {
  if (busy || linkEl.value || !navigator.clipboard?.readText) return;
  try {
    const t = (await navigator.clipboard.readText()).trim();
    if (looksLikePost(t)) { linkEl.value = t; guard(() => find(t)); }
  } catch { /* iPhone asks for a tap; the Paste button covers it */ }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) tryClipboard(); });
tryClipboard();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
