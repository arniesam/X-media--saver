const X_HOSTS = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
  "fxtwitter.com",
  "vxtwitter.com",
  "fixupx.com",
]);

/**
 * Pulls the numeric post ID out of an x.com / twitter.com link.
 * Accepts: /user/status/ID, /i/status/ID, /i/web/status/ID, trailing paths
 * (/photo/1, /video/1), and tracking params (?s=20&t=...).
 * Returns null when the input isn't a recognisable post link.
 */
export function parsePostId(input: string): string | null {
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
  if (!X_HOSTS.has(url.hostname.toLowerCase())) return null;
  const m = url.pathname.match(/\/status(?:es)?\/(\d{5,25})(?:\/|$)/);
  return m ? m[1] : null;
}
