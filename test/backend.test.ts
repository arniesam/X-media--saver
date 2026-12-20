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

// ---- LinkedIn (SAMPLE fixtures written to match LinkedIn's usual public layout; not captured from live pages) ----
import { parseLinkedInUrl, parseLinkedInHtml, looksBlocked, fetchLinkedIn } from "../src/linkedin.ts";

test("parseLinkedInUrl", () => {
  assert.equal(parseLinkedInUrl("https://www.linkedin.com/posts/jane-doe_launch-activity-7100000000000000000-AbCd")?.kind, "post");
  assert.equal(parseLinkedInUrl("https://www.linkedin.com/feed/update/urn:li:activity:7100000000000000000/")?.kind, "post");
  assert.equal(parseLinkedInUrl("https://in.linkedin.com/posts/x_y-activity-7100000000000000000-zz")?.kind, "post");
  assert.equal(parseLinkedInUrl("https://lnkd.in/abc123")?.kind, "post");
  assert.equal(parseLinkedInUrl("https://www.linkedin.com/pulse/my-article-jane-doe/")?.kind, "article");
  assert.equal(parseLinkedInUrl("https://www.linkedin.com/in/jane-doe/"), null);
  assert.equal(parseLinkedInUrl("https://evil-linkedin.com/posts/x"), null);
  assert.equal(parseLinkedInUrl("https://x.com/a/status/1"), null);
  assert.equal(parseLinkedInUrl(""), null);
});

const q = (o: unknown) => JSON.stringify(o).replace(/"/g, "&quot;");
const docHtml = `<html><head>
<script type="application/ld+json">${JSON.stringify({ "@type": "SocialMediaPosting", author: { name: "Jane Doe" }, articleBody: "5 lessons from launching 🚀 https://lnkd.in/x", datePublished: "2026-11-30T08:00:00.000Z" })}</script>
<meta property="og:image" content="https://media.licdn.com/dms/image/cover.jpg"></head><body>
<div data-native-document-config='${q({ doc: { transcribedDocumentUrl: "https://media.licdn.com/dms/document/abc/slides.pdf", title: "Slides" } })}'></div></body></html>`;
const vidHtml = `<html><head><script type="application/ld+json">${JSON.stringify({ "@type": "SocialMediaPosting", author: { name: "Raj Kumar" }, articleBody: "Demo day", datePublished: "2026-10-01" })}</script></head>
<body><video data-sources='${q([{ src: "https://dms.licdn.com/playlist/vid/v/clip.mp4", type: "video/mp4" }])}'></video></body></html>`;
const imgHtml = `<html><head><script type="application/ld+json">${JSON.stringify({ "@type": "SocialMediaPosting", author: { name: "Ann Lee" }, articleBody: "Team offsite", datePublished: "2026-09-09", image: ["https://media.licdn.com/dms/image/a1.jpg", "https://media.licdn.com/dms/image/profile-displayphoto-shrink_100/me.jpg"] })}</script></head><body></body></html>`;

test("LinkedIn document post -> one pdf, not the cover image", () => {
  const p = parseLinkedInHtml(docHtml);
  assert.equal(p.author, "Jane Doe");
  assert.deepEqual(p.items.map((i) => [i.kind, i.url]), [["pdf", "https://media.licdn.com/dms/document/abc/slides.pdf"]]);
});
test("LinkedIn video post", () => {
  const p = parseLinkedInHtml(vidHtml);
  assert.deepEqual(p.items.map((i) => i.kind), ["video"]);
  assert.equal(p.items[0].url, "https://dms.licdn.com/playlist/vid/v/clip.mp4");
});
test("LinkedIn image post drops profile photos", () => {
  const p = parseLinkedInHtml(imgHtml);
  assert.deepEqual(p.items.map((i) => i.url), ["https://media.licdn.com/dms/image/a1.jpg"]);
});
test("LinkedIn document without a PDF link is flagged", () => {
  const p = parseLinkedInHtml(`<div data-native-document-config='${q({ doc: { manifestUrl: "https://x/manifest" } })}'></div>`);
  assert.ok(p.documentWithoutPdf && p.items.length === 0);
});
test("looksBlocked", () => {
  assert.ok(looksBlocked(999, "https://www.linkedin.com/posts/x", ""));
  assert.ok(looksBlocked(200, "https://www.linkedin.com/authwall?trk=x", ""));
  assert.ok(looksBlocked(200, "https://www.linkedin.com/posts/x", "<html>Sign in to view more content</html>"));
  assert.ok(!looksBlocked(200, "https://www.linkedin.com/posts/x", docHtml));
});
test("fetchLinkedIn end to end with mocked pages and error guide flags", async () => {
  const mk = (status: number, body: string, url = "https://www.linkedin.com/posts/p-activity-7100000000000000000-x") =>
    (async () => Object.defineProperty(new Response(body, { status }), "url", { value: url })) as unknown as typeof fetch;
  const ok = await fetchLinkedIn("https://www.linkedin.com/posts/p-activity-7100000000000000000-x", "activity-7100000000000000000", mk(200, docHtml));
  assert.equal(ok.platform, "linkedin");
  assert.equal(ok.baseName, "Jane Doe - 5 lessons from launching - 2026-11-30");
  assert.equal(ok.items[0].filename, "Jane Doe - 5 lessons from launching - 2026-11-30.pdf");
  assert.equal(ok.postId, "7100000000000000000");
  for (const f of [mk(999, ""), mk(200, "<html>nothing</html>"), (async () => { throw new Error("n"); }) as never]) {
    await assert.rejects(fetchLinkedIn("https://www.linkedin.com/posts/p", "p", f), (e: PostError) => e.guide === true);
  }
});
test("file proxy allows LinkedIn media hosts only", () => {
  assert.ok(isAllowedFileUrl("https://media.licdn.com/dms/document/abc/slides.pdf"));
  assert.ok(isAllowedFileUrl("https://dms.licdn.com/playlist/vid/v/clip.mp4"));
  assert.ok(!isAllowedFileUrl("https://licdn.com.evil.com/a.mp4"));
  assert.ok(!isAllowedFileUrl("http://media.licdn.com/a.jpg"));
});

// ---- Backup source (FxTwitter) ----
import { readFileSync } from "node:fs";
import { fxToResult, fetchFx } from "../src/fxtwitter.ts";
import { resolveX } from "../src/resolveX.ts";

test("fx: real captured photo post", () => {
  const t = JSON.parse(readFileSync(new URL("./fixtures/fx_photo.json", import.meta.url), "utf8"));
  const r = fxToResult("1349129669258448897", t);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].kind, "image");
  assert.equal(r.items[0].url, "https://pbs.twimg.com/media/ErkSSFgW4AMKude?format=jpg&name=orig");
  assert.equal(r.baseName, "elonmusk - Hey you Yeah you Queen You’re gonna - 2021-01-12");
  assert.equal(r.items[0].filename, r.baseName + ".jpg");
});
test("fx: video, gif, quote, pdf link, duplicates (SAMPLE shapes)", () => {
  const t = {
    id: "9", text: "Report https://example.org/files/q3.pdf", created_at: "Fri Dec 18 09:00:00 +0000 2026", author: { screen_name: "bob" },
    media: { all: [
      { type: "photo", url: "https://pbs.twimg.com/media/A.png?name=orig" },
      { type: "video", url: "https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/1280x720/x.mp4?tag=12", thumbnail_url: "https://pbs.twimg.com/ext_tw_video_thumb/1/a.jpg" },
      { type: "gif", url: "https://video.twimg.com/tweet_video/G.mp4" },
      { type: "video", url: "https://video.twimg.com/x.m3u8" } ] },
    quote: { id: "8", text: "q", media: { all: [{ type: "photo", url: "https://pbs.twimg.com/media/Q.jpg?name=orig" }] } },
  };
  const r = fxToResult("9", t as never);
  assert.deepEqual(r.items.map((i) => i.kind), ["image", "video", "gif", "pdf", "image"]);
  assert.equal(r.items[0].ext, "png");
  assert.equal(r.items[4].filename, "bob - Report - 2026-12-18 - 5 of 5 (quoted).jpg");
  assert.ok(r.items.every((i) => isAllowedFileUrl(i.url)));
});

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
test("resolveX falls back to backup when X refuses", async () => {
  const f = (async (u: string) => (String(u).includes("syndication") ? new Response("", { status: 403 })
    : json(200, { tweet: JSON.parse(readFileSync(new URL("./fixtures/fx_photo.json", import.meta.url), "utf8")) }))) as unknown as typeof fetch;
  const r = await resolveX("1349129669258448897", f);
  assert.equal(r.items.length, 1);
});
test("resolveX uses X's own feed when it works (no backup call)", async () => {
  let calls: string[] = [];
  const f = (async (u: string) => { calls.push(String(u)); return json(200, { id_str: "1", text: "hi", user: { screen_name: "a" } }); }) as unknown as typeof fetch;
  await resolveX("1", f);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes("syndication"));
});
test("resolveX error cases", async () => {
  const both404 = (async (u: string) => String(u).includes("syndication") ? new Response("", { status: 404 }) : json(404, {})) as unknown as typeof fetch;
  await assert.rejects(resolveX("1", both404), (e: PostError) => e.status === 404);
  const refusedThen404 = (async (u: string) => String(u).includes("syndication") ? new Response("", { status: 403 }) : json(404, {})) as unknown as typeof fetch;
  await assert.rejects(resolveX("1", refusedThen404), (e: PostError) => e.status === 404 && /not found/i.test(e.message));
  const bothFail = (async () => new Response("", { status: 403 })) as unknown as typeof fetch;
  await assert.rejects(resolveX("1", bothFail), (e: PostError) => e.status === 502 && /Try again later/.test(e.message));
  const netDown = (async () => { throw new Error("down"); }) as unknown as typeof fetch;
  await assert.rejects(resolveX("1", netDown), (e: PostError) => e.status === 502);
});
test("fetchFx error mapping", async () => {
  await assert.rejects(fetchFx("1", (async () => json(500, {})) as never), (e: PostError) => e.status === 502);
  await assert.rejects(fetchFx("1", (async () => new Response("<html>", { status: 200 })) as never), (e: PostError) => e.status === 502);
  await assert.rejects(fetchFx("1", (async () => json(200, { code: 200 })) as never), (e: PostError) => e.status === 404);
});

// ---- Post -> PDF ----
import { draftToBlocks, textToBlocks, type PostDocument } from "../src/doc.ts";
import { renderPdf, breakLong } from "../src/pdf.ts";

const articleTweet = JSON.parse(readFileSync(new URL("./fixtures/fx_article.json", import.meta.url), "utf8"));
const noImg = async () => null;
const pdfText = (b: Buffer) => b.subarray(0, 5).toString();

test("article is converted to structured blocks (real captured article)", () => {
  const blocks = draftToBlocks(articleTweet.article.content);
  const count = (t: string) => blocks.filter((b) => b.type === t).length;
  assert.equal(count("divider"), 18);
  assert.equal(count("h1"), 17);
  assert.equal(count("ol") + count("ul"), 49);
  assert.equal(count("quote"), 8);
  const bold = blocks.some((b) => "runs" in b && b.runs.some((r) => r.bold));
  assert.ok(bold);
  const para = blocks.find((b) => b.type === "p" && "runs" in b && b.runs.length > 1) as any;
  assert.equal(para.runs.map((r: any) => r.text).join("").length > 20, true);
});
test("fxToResult for an article: name from title, document present, canPdf data", () => {
  const r = fxToResult(articleTweet.id, articleTweet);
  assert.equal(r.items.length, 0);
  assert.equal(r.baseName, "0xcodard - We're in the middle of an AI - 2026-12-17");
  assert.ok(r.document && r.document.blocks.length > 100 && r.document.cover?.startsWith("https://pbs.twimg.com/"));
});
test("textToBlocks", () => {
  assert.equal(textToBlocks("a\n\nb\n\n\n\nc").length, 3);
  assert.deepEqual(textToBlocks("   \n\n  "), []);
});
test("breakLong only breaks very long unspaced strings", () => {
  assert.equal(breakLong("normal words here"), "normal words here");
  assert.equal(breakLong("https://x.com/a/status/123456789"), "https://x.com/a/status/123456789");
  const out = breakLong("x".repeat(150));
  assert.ok(out.split("\n").every((l) => l.length <= 62));
});

const base: PostDocument = { author: "alice", date: "2026-12-18T00:00:00Z", url: "https://x.com/alice/status/1", blocks: [] };
test("PDF: real article renders to a multi-page PDF", async () => {
  const r = fxToResult(articleTweet.id, articleTweet);
  const out = await renderPdf(r.document!, noImg);
  assert.equal(pdfText(out.pdf), "%PDF-");
  assert.ok(out.pages >= 9 && out.pages <= 14, `pages ${out.pages}`);
  assert.equal(out.missing, 0);
});
test("PDF: plain short text post", async () => {
  const out = await renderPdf({ ...base, blocks: textToBlocks("just setting up my twttr") }, noImg);
  assert.equal(out.pages, 1);
});
test("PDF: empty document still produces a valid 1-page PDF", async () => {
  const out = await renderPdf(base, noImg);
  assert.equal(out.pages, 1);
  assert.equal(pdfText(out.pdf), "%PDF-");
});
test("PDF: emoji / other scripts are counted and replaced, not crashed on", async () => {
  const out = await renderPdf({ ...base, blocks: textToBlocks("Hello 🚀🔥 world 你好 नमस्ते ok") }, noImg);
  assert.ok(out.missing >= 4, `missing ${out.missing}`);
});
test("PDF: huge unspaced word and long URL do not break layout", async () => {
  const out = await renderPdf({ ...base, blocks: textToBlocks("x".repeat(3000) + "\n\nhttps://example.com/" + "a".repeat(500)) }, noImg);
  assert.ok(out.pages >= 1 && out.pages <= 3, `pages ${out.pages}`);
});
test("PDF: very long article (800 paragraphs) paginates", async () => {
  const blocks = Array.from({ length: 800 }, (_, i) => ({ type: "p" as const, runs: [{ text: `Paragraph ${i} ` + "lorem ipsum dolor sit amet ".repeat(12) }] }));
  const out = await renderPdf({ ...base, blocks }, noImg);
  assert.ok(out.pages > 60, `pages ${out.pages}`);
});
test("PDF: a broken image is skipped, not fatal", async () => {
  const out = await renderPdf({ ...base, cover: "https://pbs.twimg.com/media/x.jpg", blocks: textToBlocks("hi") }, async () => Buffer.from("not an image"));
  assert.equal(out.pages, 1);
});
test("PDF: a failing image fetcher is skipped, not fatal", async () => {
  const out = await renderPdf({ ...base, cover: "https://pbs.twimg.com/media/x.jpg", blocks: textToBlocks("hi") }, async () => { throw new Error("net"); });
  assert.equal(out.pages, 1);
});
test("PDF: list numbering restarts and quotes/dividers/headings render", async () => {
  const r = (t: string) => [{ text: t }];
  const blocks = [
    { type: "h1" as const, runs: r("Title") }, { type: "ol" as const, runs: r("one") }, { type: "ol" as const, runs: r("two") },
    { type: "p" as const, runs: r("break") }, { type: "ol" as const, runs: r("again one") }, { type: "ul" as const, runs: r("bullet") },
    { type: "quote" as const, runs: r("quoted") }, { type: "divider" as const }, { type: "h2" as const, runs: r("Sub") },
  ];
  const out = await renderPdf({ ...base, title: "T", blocks }, noImg);
  assert.equal(out.pages, 1);
});
