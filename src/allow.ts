/** Hosts the /file proxy may fetch from, so it can't be used as an open proxy. */
export function isAllowedFileUrl(u: string): boolean {
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  const h = url.hostname.toLowerCase();
  if (h === "pbs.twimg.com" || h === "video.twimg.com") return true;
  if (h === "licdn.com" || h.endsWith(".licdn.com")) return true; // LinkedIn media CDN
  // PDF links on other hosts are allowed only if they look like PDFs and are public hosts.
  if (url.pathname.toLowerCase().endsWith(".pdf")) {
    if (h === "localhost" || /^[\d.]+$/.test(h) || h.includes(":") || h.endsWith(".local") || h.endsWith(".internal")) {
      return false;
    }
    return true;
  }
  return false;
}
