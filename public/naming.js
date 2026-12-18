// Readable file names. Shared by the server (suggested names) and the browser (edited names).

const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

/** Make free text safe and short enough to use inside a file name. */
export function cleanText(s) {
  return String(s ?? "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[\r\n\t]+/g, " ")
    // keep letters (any language), digits, combining marks and light punctuation; drops emoji and symbols
    .replace(/[^\p{L}\p{N}\p{M} .,'’&()+#@!-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Cut at a word boundary near `max` characters. */
export function truncate(s, max) {
  const chars = Array.from(s);
  if (chars.length <= max) return s;
  let cut = chars.slice(0, max).join("");
  const sp = cut.lastIndexOf(" ");
  if (sp > max * 0.5) cut = cut.slice(0, sp);
  return cut.replace(/[\s.,\-–—'’&(+#@!]+$/u, "");
}

/** Clean a name the user typed: strip characters Drive/Files dislike. */
export function sanitizeFilename(s, max = 150) {
  let out = String(s ?? "").replace(ILLEGAL, " ").replace(/\s+/g, " ").trim();
  out = Array.from(out).slice(0, max).join("").replace(/^[.\s]+|[.\s]+$/g, "");
  return out || "download";
}

/** YYYY-MM-DD from an ISO string, falling back to today (UTC). */
export function isoDate(s) {
  const d = s ? new Date(s) : new Date();
  const ok = !isNaN(d.getTime());
  return (ok ? d : new Date()).toISOString().slice(0, 10);
}

/** "author - first words of the post - date" */
export function buildBaseName({ author, text, date }) {
  const a = cleanText(author).replace(/\s/g, "_");
  const snippet = truncate(cleanText(text), 40);
  return sanitizeFilename([a, snippet, isoDate(date)].filter(Boolean).join(" - "));
}

/** "base - 2 of 8 (quoted).jpg", or "base.jpg" when there is only one item. */
export function itemName(base, n, total, ext, quoted = false) {
  const num = total > 1 ? ` - ${n} of ${total}` : "";
  const q = quoted ? " (quoted)" : "";
  return `${sanitizeFilename(base)}${num}${q}.${ext}`;
}
