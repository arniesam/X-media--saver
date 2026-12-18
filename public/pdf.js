// Minimal PDF writer: one JPEG image per page. No dependencies.
const enc = new TextEncoder();

export function buildPdf(pages) {
  // pages: [{ jpeg: Uint8Array, width: number, height: number }]
  const chunks = [];
  const offsets = [];
  let length = 0;
  const push = (b) => {
    const u = typeof b === "string" ? enc.encode(b) : b;
    chunks.push(u);
    length += u.length;
  };
  const obj = (n, body) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
    body();
    push("\nendobj\n");
  };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const total = 2 + pages.length * 3;
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
  obj(2, () => push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`));

  pages.forEach((p, i) => {
    const pageN = 3 + i * 3, contentN = pageN + 1, imgN = pageN + 2;
    const scale = Math.min(1, 842 / Math.max(p.width, p.height));
    const w = +(p.width * scale).toFixed(2), h = +(p.height * scale).toFixed(2);
    obj(pageN, () =>
      push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${imgN} 0 R >> >> /Contents ${contentN} 0 R >>`));
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
    obj(contentN, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    obj(imgN, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
      push(p.jpeg);
      push("\nendstream");
    });
  });

  const xref = length;
  push(`xref\n0 ${total + 1}\n0000000000 65535 f \n`);
  for (let n = 1; n <= total; n++) push(String(offsets[n]).padStart(10, "0") + " 00000 n \n");
  push(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}
