import { toResult, type ResolveResult } from "./extract.ts";
import { fetchTweet, PostError } from "./fetchTweet.ts";
import { fetchFx } from "./fxtwitter.ts";

/** Try X's own embed feed first; if X refuses us, fall back to the backup source. */
export async function resolveX(id: string, fetchImpl: typeof fetch = fetch): Promise<ResolveResult> {
  try {
    return toResult(id, await fetchTweet(id, fetchImpl));
  } catch (first) {
    if (!(first instanceof PostError)) throw first;
    try {
      return await fetchFx(id, fetchImpl);
    } catch (second) {
      // The backup source is authoritative about missing/private posts.
      if (second instanceof PostError && second.status === 404) throw second;
      throw new PostError(502, `X refused the request (${first.message.replace(/\.$/, "")}) and the backup source failed too (${(second as Error).message.replace(/\.$/, "")}). Try again later.`);
    }
  }
}
