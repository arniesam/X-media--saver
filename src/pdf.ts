import PDFDocument from "pdfkit";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Block, PostDocument, Run } from "./doc.ts";

const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fonts");
const FONTS = {
  R: path.join(FONT_DIR, "NotoSans_400Regular.ttf"),
  B: path.join(FONT_DIR, "NotoSans_700Bold.ttf"),
  I: path.join(FONT_DIR, "NotoSans_400Regular_Italic.ttf"),
  BI: path.join(FONT_DIR, "NotoSans_700Bold_Italic.ttf"),
};
const M = 56; // page margin (pt)
const INK = "#1a1a1a", MUTED = "#666666", LINK = "#1a5fd0", RULE = "#cccccc";

export type PdfResult = { pdf: Buffer; pages: number; missing: number };
export type ImageFetcher = (url: string) => Promise<Buffer | null>;

/** Break very long unspaced strings (URLs) so they wrap instead of running off the page. */
export function breakLong(s: string, every = 62): string {
  return s.replace(new RegExp(`[^\\s]{${every + 1},}`, "g"), (w) => w.replace(new RegExp(`(.{${every}})`, "g"), "$1\n"));
}

const longDate = (iso?: string) => {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d.getTime())
    ? d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    : "";
};

export async function renderPdf(post: PostDocument, getImage: ImageFetcher): Promise<PdfResult> {
  const doc: any = new PDFDocument({
    size: "A4",
    margins: { top: M, bottom: M + 10, left: M, right: M },
    bufferPages: true,
    info: { Title: post.title ?? `Post by @${post.author ?? "unknown"}`, Author: post.author ? `@${post.author}` : undefined, Creator: "X Media Saver" },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<void>((res) => doc.on("end", () => res()));
  for (const [k, f] of Object.entries(FONTS)) doc.registerFont(k, f);

  const width = doc.page.width - 2 * M;
  let missing = 0;
  let pageNo = 1;
  doc.on("pageAdded", () => pageNo++);

  // Replace characters the font can't draw (emoji, other scripts) and count them.
  const fontHas = (cp: number) => {
    try { return !!doc._font.font.hasGlyphForCodePoint(cp); } catch { return true; }
  };
  const safe = (s: string, font: string) => {
    doc.font(font);
    let out = "";
    for (const ch of s.normalize("NFC")) {
      const cp = ch.codePointAt(0)!;
      if (cp === 0xfe0f || cp === 0x200d || cp === 0x200b) continue; // invisible emoji/format joiners
      if (cp === 0x0a || cp === 0x09 || fontHas(cp)) out += ch;
      else { out += "?"; missing++; }
    }
    return breakLong(out);
  };
  const fontFor = (r: Run, base: "R" | "B" | "I" | "BI" = "R") => {
    const b = r.bold || base === "B" || base === "BI";
    const i = r.italic || base === "I" || base === "BI";
    return b && i ? "BI" : b ? "B" : i ? "I" : "R";
  };

  const need = (h: number) => { if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage(); };

  function writeRuns(runs: Run[], opts: { size: number; base?: "R" | "B" | "I" | "BI"; color?: string; x?: number; w?: number; gap?: number }) {
    const x = opts.x ?? M, w = opts.w ?? width;
    runs.forEach((r, idx) => {
      const font = fontFor(r, opts.base);
      const text = safe(r.text, font);
      doc.font(font).fontSize(opts.size).fillColor(r.link ? LINK : opts.color ?? INK);
      const o: any = { continued: idx < runs.length - 1, lineGap: opts.gap ?? 3, width: w };
      if (r.link) { o.link = r.link; o.underline = true; }
      if (idx === 0) doc.text(text, x, doc.y, o); else doc.text(text, o);
    });
    doc.x = M;
  }

  async function drawImage(url: string, maxH: number) {
    const buf = await getImage(url).catch(() => null);
    if (!buf) return;
    try {
      const img = doc.openImage(buf);
      const scale = Math.min(width / img.width, maxH / img.height, 1);
      const h = img.height * scale, w = img.width * scale;
      need(h + 12);
      doc.image(img, M + (width - w) / 2, doc.y, { width: w, height: h });
      doc.y += h + 12;
      doc.x = M;
    } catch { /* unsupported image type: skip */ }
  }

  // ---- header ----
  if (post.title) writeRuns([{ text: post.title }], { size: 22, base: "B", gap: 4 });
  else writeRuns([{ text: `Post by @${post.author ?? "unknown"}` }], { size: 18, base: "B" });
  doc.moveDown(0.4);
  const by = [post.title && post.author ? `@${post.author}` : "", longDate(post.date)].filter(Boolean).join("  ·  ");
  if (by) { writeRuns([{ text: by }], { size: 10, color: MUTED }); }
  writeRuns([{ text: post.url, link: post.url }], { size: 9 });
  doc.moveDown(0.8);
  if (post.cover) await drawImage(post.cover, 260);

  // ---- body ----
  let olCount = 0;
  for (const b of post.blocks as Block[]) {
    if (b.type !== "ol") olCount = 0;
    switch (b.type) {
      case "h1": need(70); doc.moveDown(0.6); writeRuns(b.runs, { size: 17, base: "B", gap: 3 }); doc.moveDown(0.3); break;
      case "h2": need(60); doc.moveDown(0.5); writeRuns(b.runs, { size: 14.5, base: "B", gap: 3 }); doc.moveDown(0.25); break;
      case "h3": need(50); doc.moveDown(0.4); writeRuns(b.runs, { size: 12.5, base: "B", gap: 3 }); doc.moveDown(0.2); break;
      case "p": writeRuns(b.runs, { size: 11 }); doc.moveDown(0.7); break;
      case "ul":
      case "ol": {
        need(30);
        const label = b.type === "ul" ? "•" : `${++olCount}.`;
        const y = doc.y, page = pageNo;
        doc.font("R").fontSize(11).fillColor(INK).text(label, M + 6, y, { width: 20, lineBreak: false });
        doc.y = pageNo === page ? y : doc.y;
        writeRuns(b.runs, { size: 11, x: M + 28, w: width - 28 });
        doc.moveDown(0.35);
        break;
      }
      case "quote": {
        need(40);
        const y0 = doc.y, page = pageNo;
        writeRuns(b.runs, { size: 11, base: "I", color: "#444444", x: M + 16, w: width - 16 });
        if (pageNo === page) doc.save().moveTo(M + 4, y0).lineTo(M + 4, doc.y - 2).lineWidth(2).strokeColor(RULE).stroke().restore();
        doc.moveDown(0.7);
        break;
      }
      case "divider": need(30); doc.moveDown(0.5); doc.save().moveTo(M + width * 0.3, doc.y).lineTo(M + width * 0.7, doc.y).lineWidth(0.8).strokeColor(RULE).stroke().restore(); doc.moveDown(1); break;
      case "image": await drawImage(b.url, 320); break;
    }
  }

  if (missing > 0) {
    need(40);
    doc.moveDown(1);
    writeRuns([{ text: `Note: ${missing} character${missing > 1 ? "s" : ""} (emoji or another script) couldn't be displayed and appear as “?”.` }], { size: 9, base: "I", color: MUTED });
  }

  // ---- page numbers ----
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font("R").fontSize(8.5).fillColor(MUTED).text(`${i + 1} / ${range.count}`, M, doc.page.height - 36, { width, align: "center", lineBreak: false });
    doc.page.margins.bottom = bottom;
  }
  doc.end();
  await done;
  return { pdf: Buffer.concat(chunks), pages: range.count, missing };
}
