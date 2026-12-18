import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePostId } from "../src/parse.ts";
import { toResult, fullSizeImage, isPdfUrl } from "../src/extract.ts";
import { fetchTweet, PostError, syndicationToken } from "../src/fetchTweet.ts";
import { isAllowedFileUrl } from "../src/allow.ts";

test("parsePostId handles common link shapes", () => {
  const id = "1850000000000000001";
  const ok = [
    `https://x.com/someone/status/${id}`,
    `https://x.com/someone/status/${id}?s=20&t=abc`,
    `https://twitter.com/someone/status/${id}/photo/2`,
    `https://mobile.twitter.com/someone/status/${id}`,
    `https://x.com/i/web/status/${id}`,
    `x.com/someone/status/${id}`,
    `  https://www.x.com/someone/status/${id}  `,
  ];
  for (const l of ok) assert.equal(parsePostId(l), id, l);
});

test("parsePostId accepts short IDs from old posts", () => {
  assert.equal(parsePostId("https://x.com/jack/status/20"), "20");
  assert.equal(parsePostId("https://twitter.com/jack/status/12345/photo/1"), "12345");
});

test("parsePostId rejects non-post links", () => {
  for (const l of ["", "hello", "https://example.com/a/status/1850000000000000001",
    "https://x.com/someone", "https://x.com/someone/status/abc", "https://evilx.com/u/status/1850000000000000001"]) {
    assert.equal(parsePostId(l), null, l);
  }
});

test("fullSizeImage upgrades to orig", () => {
  assert.equal(fullSizeImage("https://pbs.twimg.com/media/ABC.jpg"), "https://pbs.twimg.com/media/ABC?format=jpg&name=orig");
  assert.equal(fullSizeImage("https://pbs.twimg.com/media/ABC.png?name=small"), "https://pbs.twimg.com/media/ABC?format=png&name=orig");
});

test("isPdfUrl", () => {
  assert.ok(isPdfUrl("https://a.com/x/report.PDF"));
  assert.ok(isPdfUrl("https://a.com/x/report.pdf?dl=1"));
  assert.ok(!isPdfUrl("https://a.com/x/report.html"));
  assert.ok(!isPdfUrl("nope"));
});

const sample = {
  id_str: "111",
  text: "slides https://t.co/x",
  created_at: "2024-03-05T10:00:00.000Z",
  user: { screen_name: "alice" },
  mediaDetails: [
    { type: "photo", media_url_https: "https://pbs.twimg.com/media/P1.jpg", original_info: { width: 800, height: 600 } },
    { type: "photo", media_url_https: "https://pbs.twimg.com/media/P2.png" },
    { type: "video", media_url_https: "https://pbs.twimg.com/thumb/V.jpg", video_info: { variants: [
      { content_type: "application/x-mpegURL", url: "https://video.twimg.com/a.m3u8" },
      { content_type: "video/mp4", bitrate: 256000, url: "https://video.twimg.com/low.mp4" },
      { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/high.mp4" } ] } },
    { type: "animated_gif", media_url_https: "https://pbs.twimg.com/thumb/G.jpg", video_info: { variants: [
      { content_type: "video/mp4", bitrate: 0, url: "https://video.twimg.com/gif.mp4" } ] } },
  ],
  entities: { urls: [
    { expanded_url: "https://example.org/files/deck.pdf" },
    { expanded_url: "https://example.org/files/deck.pdf" },
    { expanded_url: "https://example.org/page" } ] },
  quoted_tweet: { id_str: "222", mediaDetails: [{ type: "photo", media_url_https: "https://pbs.twimg.com/media/Q.jpg" }] },
};

test("toResult extracts images, best video, gif, pdf (deduped), quoted media", () => {
  const r = toResult("111", sample as never);
  assert.equal(r.author, "alice");
  assert.deepEqual(r.items.map((i) => i.kind), ["image", "image", "video", "gif", "pdf", "image"]);
  assert.equal(r.items[2].url, "https://video.twimg.com/high.mp4");
  assert.equal(r.platform, "x");
  assert.equal(r.baseName, "alice - slides - 2024-03-05");
  assert.equal(r.items[1].filename, "alice - slides - 2024-03-05 - 2 of 6.png");
  assert.equal(r.items[2].filename, "alice - slides - 2024-03-05 - 3 of 6.mp4");
  assert.equal(r.items[4].filename, "alice - slides - 2024-03-05 - 5 of 6.pdf");
  assert.equal(r.items[5].filename, "alice - slides - 2024-03-05 - 6 of 6 (quoted).jpg");
});

test("post with no media returns empty list", () => {
  assert.deepEqual(toResult("1", { id_str: "1", text: "hi" }).items, []);
});

test("single item has no 'n of N'", () => {
  const r = toResult("1", { id_str: "1", text: "Hello", user: { screen_name: "bob" }, created_at: "2025-01-02T00:00:00Z",
    mediaDetails: [{ type: "photo", media_url_https: "https://pbs.twimg.com/media/X.jpg" }] } as never);
  assert.equal(r.items[0].filename, "bob - Hello - 2025-01-02.jpg");
});

test("syndicationToken is deterministic and has no zeros/dots", () => {
  const t = syndicationToken("1850000000000000001");
  assert.ok(t.length > 0 && !/[0.]/.test(t));
});

test("fetchTweet error mapping", async () => {
  const mk = (status: number, body = "") => (async () => new Response(body, { status })) as unknown as typeof fetch;
  await assert.rejects(fetchTweet("1", mk(404)), (e: PostError) => e.status === 404);
  await assert.rejects(fetchTweet("1", mk(200, "")), (e: PostError) => e.status === 404);
  await assert.rejects(fetchTweet("1", mk(500)), (e: PostError) => e.status === 502);
  await assert.rejects(fetchTweet("1", mk(200, "{bad")), (e: PostError) => e.status === 502);
  await assert.rejects(fetchTweet("1", mk(200, '{"__typename":"TweetTombstone"}')), (e: PostError) => e.status === 404);
  await assert.rejects(fetchTweet("1", (async () => { throw new Error("net"); }) as never), (e: PostError) => e.status === 502);
  const ok = await fetchTweet("1", mk(200, '{"id_str":"1"}'));
  assert.equal(ok.id_str, "1");
});

test("file proxy allowlist", () => {
  assert.ok(isAllowedFileUrl("https://pbs.twimg.com/media/A?format=jpg&name=orig"));
  assert.ok(isAllowedFileUrl("https://video.twimg.com/x.mp4"));
  assert.ok(isAllowedFileUrl("https://example.org/a/b.pdf"));
  assert.ok(!isAllowedFileUrl("http://pbs.twimg.com/a.jpg"));
  assert.ok(!isAllowedFileUrl("https://example.org/page"));
  assert.ok(!isAllowedFileUrl("https://127.0.0.1/a.pdf"));
  assert.ok(!isAllowedFileUrl("https://localhost/a.pdf"));
  assert.ok(!isAllowedFileUrl("https://evil.com/pbs.twimg.com/a.jpg"));
  assert.ok(!isAllowedFileUrl("garbage"));
});

import { cleanText, truncate, sanitizeFilename, isoDate, buildBaseName, itemName } from "../public/naming.js";

test("cleanText strips links, emoji, newlines, illegal characters", () => {
  assert.equal(cleanText("Big news 🚀🚀 https://t.co/abc\nread: this/that?"), "Big news read this that");
  assert.equal(cleanText("   "), "");
});
test("cleanText keeps non-English letters", () => {
  assert.equal(cleanText("नमस्ते दुनिया"), "नमस्ते दुनिया");
  assert.equal(cleanText("Café ñandú"), "Café ñandú");
});
test("truncate cuts at a word boundary", () => {
  const t = truncate("one two three four five six seven eight nine ten eleven", 20);
  assert.ok(t.length <= 20 && !t.endsWith(" ") && "one two three four five six seven eight nine ten eleven".startsWith(t), t);
  assert.equal(truncate("short", 40), "short");
  assert.equal(truncate("a".repeat(100), 10), "a".repeat(10));
});
test("sanitizeFilename", () => {
  assert.equal(sanitizeFilename('a/b\\c:d*e?f"g<h>i|j'), "a b c d e f g h i j");
  assert.equal(sanitizeFilename("  ...  "), "download");
  assert.equal(sanitizeFilename(""), "download");
  assert.ok(sanitizeFilename("x".repeat(400)).length <= 150);
});
test("isoDate", () => {
  assert.equal(isoDate("2026-12-18T23:59:00Z"), "2026-12-18");
  assert.match(isoDate("garbage"), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(isoDate(undefined), /^\d{4}-\d{2}-\d{2}$/);
});
test("buildBaseName", () => {
  assert.equal(buildBaseName({ author: "alice", text: "Q3 launch plan 🚀 https://t.co/x", date: "2026-12-18T00:00:00Z" }), "alice - Q3 launch plan - 2026-12-18");
  assert.equal(buildBaseName({ author: "alice", text: "https://t.co/x", date: "2026-12-18T00:00:00Z" }), "alice - 2026-12-18");
  assert.ok(buildBaseName({ author: "a", text: "word ".repeat(100), date: "2026-01-01" }).length < 70);
});
test("itemName", () => {
  assert.equal(itemName("base", 2, 8, "jpg"), "base - 2 of 8.jpg");
  assert.equal(itemName("base", 1, 1, "pdf"), "base.pdf");
  assert.equal(itemName("base", 3, 3, "jpg", true), "base - 3 of 3 (quoted).jpg");
});
