import { buildBaseName } from "../public/naming.js";
import { fullSizeImage, isPdfUrl, nameItems, type MediaItem, type ResolveResult } from "./extract.ts";
import { PostError } from "./fetchTweet.ts";
import { draftToBlocks, postUrl, textToBlocks, type DraftContent, type PostDocument } from "./doc.ts";

// BACKUP source (third-party public API that mirrors X post data), used only when X's own
// embed feed refuses us. If it changes, patch only this file.

type FxMedia = { type?: string; url?: string; thumbnail_url?: string; width?: number; height?: number };
export type FxTweet = {
  id?: string;
  text?: string;
  created_at?: string;
  author?: { screen_name?: string };
  media?: { all?: FxMedia[]; photos?: FxMedia[]; videos?: FxMedia[] };
  raw_text?: { facets?: { original?: string; replacement?: string; display?: string }[] };
  quote?: FxTweet;
  article?: {
    title?: string;
    preview_text?: string;
    cover_media?: { media_info?: { original_img_url?: string } };
    content?: DraftContent;
  };
};

function itemsFrom(t: FxTweet, quoted: boolean): Omit<MediaItem, "filename">[] {
  const out: Omit<MediaItem, "filename">[] = [];
  const list = t.media?.all ?? [...(t.media?.photos ?? []), ...(t.media?.videos ?? [])];
  for (const m of list) {
    if (!m.url || !/^https:\/\//.test(m.url)) continue;
    if (m.type === "photo") {
      const url = fullSizeImage(m.url);
      const ext = new URL(url).searchParams.get("format") ?? "jpg";
      out.push({ kind: "image", url, thumb: m.url.replace(/\?.*$/, "") + "?name=small", ext, quoted,
        contentType: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg", width: m.width, height: m.height });
    } else if (m.type === "video" || m.type === "gif") {
      if (/\.m3u8(\?|$)/i.test(m.url)) continue;
      out.push({ kind: m.type === "gif" ? "gif" : "video", url: m.url, thumb: m.thumbnail_url, ext: "mp4", quoted,
        contentType: "video/mp4", width: m.width, height: m.height });
    }
  }
  // PDF links mentioned in the post text
  const urls = new Set<string>();
  for (const u of (t.text ?? "").match(/https?:\/\/\S+/g) ?? []) urls.add(u.replace(/[).,]+$/, ""));
  for (const f of t.raw_text?.facets ?? []) for (const u of [f.original, f.replacement, f.display]) if (u && /^https?:\/\//.test(u)) urls.add(u);
  for (const u of urls) if (isPdfUrl(u)) out.push({ kind: "pdf", url: u, ext: "pdf", quoted, contentType: "application/pdf" });
  return out;
}

export function fxToResult(postId: string, t: FxTweet): ResolveResult {
  const raw = itemsFrom(t, false);
  if (t.quote) raw.push(...itemsFrom(t.quote, true));
  const seen = new Set<string>();
  const unique = raw.filter((i) => (seen.has(i.url) ? false : (seen.add(i.url), true)));
  const baseName = buildBaseName({ author: t.author?.screen_name, text: t.article?.title ?? t.text, date: t.created_at });
  const document = buildDocument(postId, t);
  return {
    platform: "x",
    postId,
    author: t.author?.screen_name,
    text: t.text,
    baseName,
    items: nameItems(baseName, unique.map((i) => ({ ...i, filename: "" }))),
    document,
  };
}

function buildDocument(postId: string, t: FxTweet): PostDocument | undefined {
  const url = postUrl(t.author?.screen_name, postId);
  const a = t.article;
  if (a?.content?.blocks?.length) {
    return {
      title: a.title,
      author: t.author?.screen_name,
      date: t.created_at,
      url,
      cover: a.cover_media?.media_info?.original_img_url,
      blocks: draftToBlocks(a.content),
    };
  }
  const text = (t.text ?? "").replace(/https:\/\/t\.co\/\w+/g, "").trim();
  if (!text) return undefined;
  return { author: t.author?.screen_name, date: t.created_at, url, blocks: textToBlocks(text) };
}

export async function fetchFx(id: string, fetchImpl: typeof fetch = fetch): Promise<ResolveResult> {
  let res: Response;
  try {
    res = await fetchImpl(`https://api.fxtwitter.com/i/status/${id}`, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(15000) });
  } catch {
    throw new PostError(502, "Could not reach the backup source.");
  }
  if (res.status === 404) throw new PostError(404, "Post not found, deleted or private.");
  if (!res.ok) throw new PostError(502, `The backup source returned status ${res.status}.`);
  let body: { tweet?: FxTweet };
  try {
    body = await res.json();
  } catch {
    throw new PostError(502, "Unexpected response from the backup source.");
  }
  if (!body.tweet) throw new PostError(404, "Post not found, deleted or private.");
  return fxToResult(id, body.tweet);
}
