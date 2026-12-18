export type MediaItem = {
  kind: "image" | "video" | "gif" | "pdf";
  url: string;
  thumb?: string;
  filename: string;
  contentType: string;
  width?: number;
  height?: number;
};

export type ResolveResult = {
  postId: string;
  author?: string;
  text?: string;
  items: MediaItem[];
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

export function extractItems(tweet: SyndicationTweet, prefix = ""): MediaItem[] {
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
        contentType: "application/pdf",
      });
    }
  }
  return items;
}

export function toResult(postId: string, tweet: SyndicationTweet): ResolveResult {
  const items = extractItems(tweet);
  if (tweet.quoted_tweet) items.push(...extractItems(tweet.quoted_tweet, "quoted_"));
  return {
    postId,
    author: tweet.user?.screen_name,
    text: tweet.text,
    items,
  };
}
