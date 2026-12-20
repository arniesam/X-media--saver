// A post turned into a simple structured document, ready to lay out as a PDF.

export type Run = { text: string; bold?: boolean; italic?: boolean; link?: string };
export type Block =
  | { type: "h1" | "h2" | "h3" | "p" | "quote" | "ul" | "ol"; runs: Run[] }
  | { type: "divider" }
  | { type: "image"; url: string };
export type PostDocument = {
  title?: string;
  author?: string;
  date?: string;
  url: string;
  cover?: string;
  blocks: Block[];
};

// ---- Draft.js-style article content, as used by X Articles ----
type DraftBlock = {
  type?: string;
  text?: string;
  inlineStyleRanges?: { style: string; offset: number; length: number }[];
  entityRanges?: { key: number | string; offset: number; length: number }[];
};
type DraftEntity = { key?: string | number; value?: { type?: string; data?: any } };
export type DraftContent = { blocks?: DraftBlock[]; entityMap?: DraftEntity[] | Record<string, any> };

const TYPE_MAP: Record<string, "h1" | "h2" | "h3" | "p" | "quote" | "ul" | "ol"> = {
  unstyled: "p",
  "header-one": "h1",
  "header-two": "h2",
  "header-three": "h3",
  blockquote: "quote",
  "unordered-list-item": "ul",
  "ordered-list-item": "ol",
  "code-block": "p",
};

function entityFor(content: DraftContent, key: number | string): { type?: string; data?: any } | undefined {
  const em = content.entityMap;
  if (!em) return undefined;
  if (Array.isArray(em)) {
    const byKey = em.find((e) => String(e.key) === String(key));
    return (byKey ?? em[Number(key)])?.value;
  }
  return (em as any)[String(key)]?.value ?? (em as any)[String(key)];
}

function runsFor(b: DraftBlock, content: DraftContent): Run[] {
  const text = b.text ?? "";
  const n = text.length;
  const bold = new Array<boolean>(n).fill(false);
  const italic = new Array<boolean>(n).fill(false);
  const link = new Array<string | undefined>(n).fill(undefined);
  for (const r of b.inlineStyleRanges ?? []) {
    const arr = /bold/i.test(r.style) ? bold : /italic/i.test(r.style) ? italic : null;
    if (arr) for (let i = r.offset; i < Math.min(n, r.offset + r.length); i++) arr[i] = true;
  }
  for (const r of b.entityRanges ?? []) {
    const ent = entityFor(content, r.key);
    const url = ent?.type === "LINK" ? ent.data?.url : undefined;
    if (typeof url === "string" && /^https?:\/\//i.test(url))
      for (let i = r.offset; i < Math.min(n, r.offset + r.length); i++) link[i] = url;
  }
  const runs: Run[] = [];
  for (let i = 0; i < n; i++) {
    const last = runs[runs.length - 1];
    if (last && !!last.bold === bold[i] && !!last.italic === italic[i] && last.link === link[i]) last.text += text[i];
    else runs.push({ text: text[i], bold: bold[i] || undefined, italic: italic[i] || undefined, link: link[i] });
  }
  return runs;
}

export function draftToBlocks(content: DraftContent | undefined): Block[] {
  const out: Block[] = [];
  for (const b of content?.blocks ?? []) {
    if (b.type === "atomic") {
      const ent = b.entityRanges?.[0] ? entityFor(content!, b.entityRanges[0].key) : undefined;
      if (ent?.type === "DIVIDER") out.push({ type: "divider" });
      else {
        const url = JSON.stringify(ent?.data ?? {}).match(/https:\/\/pbs\.twimg\.com\/[^"\\]+/)?.[0];
        if (url) out.push({ type: "image", url });
      }
      continue;
    }
    const type = TYPE_MAP[b.type ?? "unstyled"] ?? "p";
    if (!(b.text ?? "").trim()) continue;
    out.push({ type, runs: runsFor(b, content!) });
  }
  return out;
}

/** Plain post text -> paragraphs (blank-line separated). */
export function textToBlocks(text: string): Block[] {
  return text
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => ({ type: "p" as const, runs: [{ text: s }] }));
}

export function postUrl(author: string | undefined, id: string): string {
  return `https://x.com/${author || "i"}/status/${id}`;
}
