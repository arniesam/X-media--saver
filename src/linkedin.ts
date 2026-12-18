import { buildBaseName } from "../public/naming.js";
import { nameItems, type MediaItem, type ResolveResult } from "./extract.ts";
import { PostError } from "./fetchTweet.ts";

// BEST EFFORT: LinkedIn has no public API for this and often blocks servers.
// Everything here is written from how LinkedIn's public post pages are normally laid out
// and has NOT been confirmed against live pages. If LinkedIn changes, patch this file only.

export type LinkedInRef = { kind: "post" | "article"; url: string };

export function parseLinkedInUrl(input: string): LinkedInRef | null {
  if (typeof input !== "string") return null;
  let raw = input.trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) raw = "https://" + raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const h = url.hostname.toLowerCase();
  if (h === "lnkd.in" || h === "www.lnkd.in") return { kind: "post", url: url.toString() };
  if (h !== "linkedin.com" && !h.endsWith(".linkedin.com")) return null;
  const p = url.pathname;
  if (/^\/pulse\//i.test(p)) return { kind: "article", url: url.toString() };
  if (/^\/(posts|feed\/update|embed\/feed\/update)\//i.test(p)) return { kind: "post", url: url.toString() };
  return null;
}

const ENT: Record<string, string> = { "&quot;": '"', "&amp;": "&", "&#39;": "'", "&#x27;": "'", "&lt;": "<", "&gt;": ">" };
const decode = (s: string) => s.replace(/&(quot|amp|lt|gt|#39|#x27);/g, (m) => ENT[m] ?? m);

function metaContent(html: string, prop: string): string | undefined {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, "i");
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, "i");
  const m = html.match(re) ?? html.match(re2);
  return m ? decode(m[1]) : undefined;
}

function jsonLd(html: string): any[] {
  const out: any[] = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const v = JSON.parse(m[1]);
      out.push(...(Array.isArray(v) ? v : [v]));
    } catch {
      /* ignore malformed block */
    }
  }
  return out;
}

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const imgUrl = (v: any): string | undefined => (typeof v === "string" ? v : v?.url ?? v?.contentUrl);
const isPostImage = (u: string) => {
  try {
    const x = new URL(u);
    return x.hostname.endsWith("licdn.com") && !/profile-|company-logo|\/logo/i.test(x.pathname);
  } catch {
    return false;
  }
};

export type ParsedLinkedIn = {
  author?: string;
  text?: string;
  date?: string;
  items: MediaItem[];
  documentWithoutPdf: boolean;
};

export function parseLinkedInHtml(html: string): ParsedLinkedIn {
  const ld = jsonLd(html).find((o) => /SocialMediaPosting|Article|VideoObject|DiscussionForumPosting/i.test(String(o?.["@type"])));
  const ogTitle = metaContent(html, "og:title");
  const author: string | undefined =
    ld?.author?.name ?? (ogTitle && / on LinkedIn/i.test(ogTitle) ? ogTitle.split(/ on LinkedIn/i)[0] : undefined);
  const text: string | undefined = ld?.articleBody ?? ld?.headline ?? ld?.name ?? metaContent(html, "og:description");
  const date: string | undefined = ld?.datePublished ?? ld?.dateCreated;

  const items: MediaItem[] = [];
  const seen = new Set<string>();
  const add = (it: Omit<MediaItem, "filename">) => {
    if (seen.has(it.url)) return;
    seen.add(it.url);
    items.push({ ...it, filename: "" });
  };

  // Document (carousel) posts: JSON in a data attribute.
  let documentWithoutPdf = false;
  const cfg = html.match(/data-native-document-config=(["'])([\s\S]*?)\1/i);
  if (cfg) {
    try {
      const doc = JSON.parse(decode(cfg[2]))?.doc ?? {};
      const pdf = doc.transcribedDocumentUrl ?? doc.documentUrl;
      if (typeof pdf === "string" && /^https:\/\//.test(pdf)) {
        add({ kind: "pdf", url: pdf, ext: "pdf", contentType: "application/pdf" });
      } else {
        documentWithoutPdf = true;
      }
    } catch {
      documentWithoutPdf = true;
    }
  }

  // Video: data-sources attribute or JSON-LD.
  const src = html.match(/data-sources=(["'])([\s\S]*?)\1/i);
  if (src) {
    try {
      const list = JSON.parse(decode(src[2])) as { src?: string; type?: string }[];
      const mp4 = list.find((x) => x.src && (x.type === "video/mp4" || /\.mp4(\?|$)/i.test(x.src))) ?? list.find((x) => x.src);
      if (mp4?.src && /^https:\/\//.test(mp4.src) && !/\.m3u8/i.test(mp4.src))
        add({ kind: "video", url: mp4.src, thumb: metaContent(html, "og:image"), ext: "mp4", contentType: "video/mp4" });
    } catch {
      /* ignore */
    }
  }
  for (const v of asArray(ld?.video)) {
    const u = v?.contentUrl;
    if (typeof u === "string" && /^https:\/\//.test(u) && !/\.m3u8/i.test(u))
      add({ kind: "video", url: u, thumb: imgUrl(v?.thumbnailUrl), ext: "mp4", contentType: "video/mp4" });
  }

  // Images (only when the post isn't a document or video, since those pages carry a cover image).
  if (!items.length && !documentWithoutPdf) {
    const candidates = [...asArray(ld?.image).map(imgUrl), metaContent(html, "og:image")].filter(
      (u): u is string => !!u && isPostImage(u),
    );
    for (const u of candidates) add({ kind: "image", url: u, thumb: u, ext: /\.png(\?|$)/i.test(u) ? "png" : "jpg", contentType: /\.png(\?|$)/i.test(u) ? "image/png" : "image/jpeg" });
  }
  return { author, text, date, items, documentWithoutPdf };
}

export function looksBlocked(status: number, finalUrl: string, html: string): boolean {
  if ([401, 403, 429, 999].includes(status)) return true;
  if (/\/(authwall|login|uas\/login|checkpoint)/i.test(finalUrl)) return true;
  return /authwall|sign in to view|join linkedin/i.test(html.slice(0, 20000)) && !/application\/ld\+json/i.test(html);
}

export async function fetchLinkedIn(
  url: string,
  postUrlForId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ResolveResult> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      redirect: "follow",
      headers: { "user-agent": "Mozilla/5.0", "accept-language": "en" },
    });
  } catch {
    throw new PostError(502, "Could not reach LinkedIn.", true);
  }
  const html = await res.text().catch(() => "");
  if (looksBlocked(res.status, res.url || url, html))
    throw new PostError(403, "LinkedIn wouldn't show this post without signing in, so it can't be fetched automatically.", true);
  if (!res.ok) throw new PostError(502, `LinkedIn returned status ${res.status}.`, true);

  const parsed = parseLinkedInHtml(html);
  if (parsed.documentWithoutPdf)
    throw new PostError(422, "This is a document post, but LinkedIn doesn't expose its PDF to the public page.", true);
  if (!parsed.items.length)
    throw new PostError(404, "No images, videos or documents found on the public version of this post.", true);
  const baseName = buildBaseName({ author: parsed.author, text: parsed.text, date: parsed.date });
  const id = postUrlForId.match(/(?:activity|share|ugcPost)[:-](\d{10,})/i)?.[1] ?? "linkedin";
  return { platform: "linkedin", postId: id, author: parsed.author, text: parsed.text, baseName, items: nameItems(baseName, parsed.items) };
}
