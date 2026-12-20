import { buildBaseName, itemName } from "../public/naming.js";
import { postUrl, textToBlocks, type PostDocument } from "./doc.ts";

export type MediaItem = {
  kind: "image" | "video" | "gif" | "pdf";
  url: string;
  thumb?: string;
  filename: string;
  ext: string;
  quoted?: boolean;
  contentType: string;
  width?: number;
  height?: number;
};

export type ResolveResult = {
  platform: "x" | "linkedin";
  postId: string;
  author?: string;
  text?: string;
  baseName: string;
  items: MediaItem[];
  /** Server-side only: the post as a document, for "save as PDF". Not sent to the browser. */
  document?: PostDocument;
  /** Sent to the browser: true when a PDF of the post can be made. */
  canPdf?: boolean;
};

type Variant = { content_type?: string; bitrate?: number; url: string };
type MediaDetail = {
  type: "photo" | "video" | "animated_gif";
  media_url_https: string;
  original_info?: { width: number; height: number };
  video_info?: { variants: Variant[] };
};
type UrlEntity = { expanded_url?: string; url?: string };
export type SyndicationTweet = {
  id_str?: string;
  text?: string;
  created_at?: string;
  user?: { screen_name?: string };
  mediaDetails?: MediaDetail[];
  entities?: { urls?: UrlEntity[] };
  quoted_tweet?: SyndicationTweet;
};

/** Upgrade a pbs.twimg.com image URL to the original resolution. */
export function fullSizeImage(u: string): string {
  const url = new URL(u);
  url.search = "";
  const ext = url.pathname.match(/\.(jpg|jpeg|png|webp)$/i)?.[1]?.toLowerCase() ?? "jpg";
  url.pathname = url.pathname.replace(/\.(jpg|jpeg|png|webp)$/i, "");
  return `${url.origin}${url.pathname}?format=${ext === "jpeg" ? "jpg" : ext}&name=orig`;
}

export function isPdfUrl(u: string): boolean {
  try {
    return new URL(u).pathname.toLowerCase().endsWith(".pdf");
  } catch {
    return false;
  }
}

function baseName(u: string): string {
  try {
    const last = new URL(u).pathname.split("/").filter(Boolean).pop() ?? "file";
    return decodeURIComponent(last).replace(/[^\w.\-]+/g, "_");
  } catch {
    return "file";
  }
}

function bestVariant(variants: Variant[]): Variant | undefined {
  return variants
    .filter((v) => v.content_type === "video/mp4")
    .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
}

export function extractItems(tweet: SyndicationTweet, quoted = false): MediaItem[] {
  const prefix = quoted ? "quoted_" : "";
  const items: MediaItem[] = [];
  const id = tweet.id_str ?? "post";
  (tweet.mediaDetails ?? []).forEach((m, i) => {
    const n = i + 1;
    if (m.type === "photo") {
      const url = fullSizeImage(m.media_url_https);
      const ext = new URL(url).searchParams.get("format") ?? "jpg";
      items.push({
        kind: "image",
        url,
        thumb: m.media_url_https + (m.media_url_https.includes("?") ? "" : "?name=small"),
        filename: `${prefix}${id}_${n}.${ext}`,
        ext,
        quoted,
        contentType: ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg",
        width: m.original_info?.width,
        height: m.original_info?.height,
      });
    } else {
      const v = bestVariant(m.video_info?.variants ?? []);
      if (!v) return;
      items.push({
        kind: m.type === "animated_gif" ? "gif" : "video",
        url: v.url,
        thumb: m.media_url_https,
        filename: `${prefix}${id}_${n}.mp4`,
        ext: "mp4",
        quoted,
        contentType: "video/mp4",
        width: m.original_info?.width,
        height: m.original_info?.height,
      });
    }
  });
  const seen = new Set<string>();
  for (const e of tweet.entities?.urls ?? []) {
    const u = e.expanded_url;
    if (u && isPdfUrl(u) && !seen.has(u)) {
      seen.add(u);
      items.push({
        kind: "pdf",
        url: u,
        filename: prefix + baseName(u),
        ext: "pdf",
        quoted,
        contentType: "application/pdf",
      });
    }
  }
  return items;
}

/** Give every item a readable name: "author - words - date - n of N.ext". */
export function nameItems(base: string, items: MediaItem[]): MediaItem[] {
  return items.map((it, i) => ({ ...it, filename: itemName(base, i + 1, items.length, it.ext, it.quoted) }));
}

export function toResult(postId: string, tweet: SyndicationTweet): ResolveResult {
  const raw = extractItems(tweet);
  if (tweet.quoted_tweet) raw.push(...extractItems(tweet.quoted_tweet, true));
  const baseName = buildBaseName({ author: tweet.user?.screen_name, text: tweet.text, date: tweet.created_at });
  return {
    platform: "x",
    postId,
    author: tweet.user?.screen_name,
    text: tweet.text,
    baseName,
    items: nameItems(baseName, raw),
    document: tweet.text?.trim()
      ? {
          author: tweet.user?.screen_name,
          date: tweet.created_at,
          url: postUrl(tweet.user?.screen_name, postId),
          blocks: textToBlocks(tweet.text.replace(/https:\/\/t\.co\/\w+/g, "").trim()),
        }
      : undefined,
  };
}
