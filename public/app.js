import { buildPdf } from "/pdf.js";

const $ = (id) => document.getElementById(id);
const linkEl = $("link"), msg = $("msg"), list = $("list"), bar = $("bar"), autoEl = $("auto");
let items = [];
let busy = false;

autoEl.checked = localStorage.getItem("auto") !== "0";
autoEl.onchange = () => localStorage.setItem("auto", autoEl.checked ? "1" : "0");

const say = (t, err = false) => { msg.textContent = t; msg.className = err ? "err" : ""; };
const looksLikePost = (s) => /^(https?:\/\/)?(www\.|mobile\.)?(x|twitter)\.com\/.+\/status(es)?\/\d{1,}/i.test((s || "").trim());
const fileUrl = (it) => `/file?url=${encodeURIComponent(it.url)}&name=${encodeURIComponent(it.filename)}`;

async function getFile(it) {
  const r = await fetch(fileUrl(it));
  if (!r.ok) throw new Error(`Couldn't download ${it.filename}.`);
  const blob = await r.blob();
  return new File([blob], it.filename, { type: it.contentType || blob.type });
}

function download(file) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// Prefer the native share sheet (lets iPhone save to Photos); fall back to plain downloads.
async function deliver(files) {
  if (navigator.canShare && navigator.canShare({ files })) {
    try {
      await navigator.share({ files });
      return "shared";
    } catch (e) {
      if (e.name === "AbortError") return "cancelled";
      // NotAllowedError etc. -> fall through to downloads
    }
  }
  for (const f of files) { download(f); await new Promise((r) => setTimeout(r, 400)); }
  return "downloaded";
}

function render() {
  list.innerHTML = "";
  bar.hidden = items.length === 0;
  $("pdfBtn").hidden = !items.some((i) => i.kind === "image");
  items.forEach((it, idx) => {
    const row = document.createElement("div");
    row.className = "item";
    const th = document.createElement(it.kind === "pdf" ? "div" : "img");
    th.className = "thumb";
    if (it.kind === "pdf") th.textContent = "PDF"; else { th.src = it.thumb || it.url; th.alt = ""; }
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.innerHTML = `<b></b><span>${it.kind.toUpperCase()}</span>`;
    meta.querySelector("b").textContent = it.filename;
    const btn = document.createElement("button");
    btn.className = "alt";
    btn.textContent = "Save";
    btn.onclick = () => guard(async () => { say(`Saving ${it.filename}…`); await deliver([await getFile(it)]); say("Done."); });
    row.append(th, meta, btn);
    list.append(row);
  });
}

async function guard(fn) {
  if (busy) return;
  busy = true;
  document.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try { await fn(); } catch (e) { say(e.message || String(e), true); }
  finally { busy = false; document.querySelectorAll("button").forEach((b) => (b.disabled = false)); }
}

async function find(link) {
  say("Looking up post…");
  items = [];
  render();
  let r;
  try {
    r = await fetch("/resolve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: link }) });
  } catch { throw new Error("No connection. Check your internet and try again."); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `Request failed (${r.status}).`);
  items = body.items;
  render();
  if (!items.length) throw new Error("No images, videos or PDFs found in that post.");
  say(`Found ${items.length} item(s)${body.author ? " from @" + body.author : ""}.`);
}

async function saveAll() {
  say("Downloading…");
  const files = [];
  for (const it of items) files.push(await getFile(it));
  const how = await deliver(files);
  say(how === "cancelled" ? "Cancelled." : "Done.");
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
  const imgs = items.filter((i) => i.kind === "image");
  const pages = [];
  for (let i = 0; i < imgs.length; i++) {
    say(`Building PDF… ${i + 1}/${imgs.length}`);
    pages.push(await toJpeg(await getFile(imgs[i])));
  }
  const pdf = new File([buildPdf(pages)], `x_${Date.now()}.pdf`, { type: "application/pdf" });
  const how = await deliver([pdf]);
  say(how === "cancelled" ? "Cancelled." : "PDF ready.");
}

async function runFull(link, forceAuto) {
  await find(link);
  if ((forceAuto ?? autoEl.checked) && items.length) await saveAll();
}

$("go").onclick = () => guard(async () => {
  const v = linkEl.value.trim();
  if (!looksLikePost(v)) throw new Error("Paste a link to an x.com post first.");
  await runFull(v);
});
$("saveAll").onclick = () => guard(saveAll);
$("pdfBtn").onclick = () => guard(makePdf);
$("paste").onclick = () => guard(async () => {
  let t = "";
  try { t = await navigator.clipboard.readText(); } catch { throw new Error("Couldn't read the clipboard. Long-press the box and paste instead."); }
  linkEl.value = t.trim();
  if (!looksLikePost(t)) throw new Error("The clipboard doesn't hold an x.com post link.");
  await runFull(t.trim());
});
linkEl.addEventListener("keydown", (e) => { if (e.key === "Enter") $("go").click(); });

// Auto-pick up a copied link when the app opens (works where the browser allows silent clipboard reads).
async function tryClipboard() {
  if (busy || linkEl.value || !navigator.clipboard?.readText) return;
  try {
    const t = (await navigator.clipboard.readText()).trim();
    if (looksLikePost(t)) { linkEl.value = t; guard(() => find(t)); }
  } catch { /* needs a tap on this browser; the Paste button covers it */ }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) tryClipboard(); });
tryClipboard();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
