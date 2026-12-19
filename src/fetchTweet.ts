import type { SyndicationTweet } from "./extract.ts";

/** The syndication endpoint expects a token derived from the post ID. */
export function syndicationToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI).toString(6 ** 2).replace(/(0+|\.)/g, "");
}

export class PostError extends Error {
  constructor(
    public status: number,
    message: string,
    public guide = false,
  ) {
    super(message);
  }
}

// UNOFFICIAL endpoint: if X changes it, this is the only file to patch.
export async function fetchTweet(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SyndicationTweet> {
  const url = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${syndicationToken(id)}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      headers: { "user-agent": "Mozilla/5.0", accept: "application/json", referer: "https://platform.twitter.com/" },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new PostError(502, "Could not reach X. Try again later.");
  }
  if (res.status === 404) throw new PostError(404, "Post not found, deleted or private.");
  if (!res.ok) throw new PostError(502, `X returned status ${res.status}.`);
  const text = await res.text();
  if (!text.trim()) throw new PostError(404, "Post not found, deleted or private.");
  let data: SyndicationTweet & { __typename?: string };
  try {
    data = JSON.parse(text);
  } catch {
    throw new PostError(502, "Unexpected response from X.");
  }
  if (data.__typename === "TweetTombstone") {
    throw new PostError(404, "This post is unavailable (private, deleted or restricted).");
  }
  return data;
}
