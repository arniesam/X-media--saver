import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { parsePostId } from "./parse.ts";
import { toResult } from "./extract.ts";
import { fetchTweet, PostError } from "./fetchTweet.ts";
import { isAllowedFileUrl } from "./allow.ts";
import { fetchLinkedIn, parseLinkedInUrl } from "./linkedin.ts";

const PORT = Number(process.env.PORT ?? 8787);
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml",
};

function serveStatic(pathname: string, res: http.ServerResponse): boolean {
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const full = path.join(PUBLIC_DIR, rel);
  if (!full.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return false;
  res.writeHead(200, {
    "content-type": MIME[path.extname(full)] ?? "application/octet-stream",
    "cache-control": "no-cache",
  });
  fs.createReadStream(full).pipe(res);
  return true;
}

function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
  });
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  let s = "";
  for await (const c of req) {
    s += c;
    if (s.length > 10_000) throw new PostError(413, "Request too large.");
  }
  return s;
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "content-type",
        "access-control-allow-methods": "GET,POST,OPTIONS",
      });
      return res.end();
    }
    if (req.method === "GET" && u.pathname === "/health") return send(res, 200, { ok: true });

    if (req.method === "POST" && u.pathname === "/resolve") {
      let link = "";
      try {
        link = JSON.parse(await readBody(req)).url ?? "";
      } catch {
        throw new PostError(400, "Send JSON like {\"url\": \"https://x.com/...\"}.");
      }
      const id = parsePostId(link);
      if (id) return send(res, 200, toResult(id, await fetchTweet(id)));
      const li = parseLinkedInUrl(link);
      if (li) {
        if (li.kind === "article")
          throw new PostError(422, "LinkedIn articles can't be fetched automatically.", true);
        return send(res, 200, await fetchLinkedIn(li.url, li.url));
      }
      throw new PostError(400, "That doesn't look like an x.com or LinkedIn post link.");
    }

    if (req.method === "GET" && u.pathname === "/file") {
      const target = u.searchParams.get("url") ?? "";
      if (!isAllowedFileUrl(target)) throw new PostError(400, "URL not allowed.");
      let upstream: Response;
      try {
        upstream = await fetch(target, { redirect: "error" });
      } catch {
        throw new PostError(502, "Could not download the file.");
      }
      if (!upstream.ok || !upstream.body) throw new PostError(502, "Could not download the file.");
      const name = (u.searchParams.get("name") ?? "download").replace(/[^\w.\-]+/g, "_");
      res.writeHead(200, {
        "content-type": upstream.headers.get("content-type") ?? "application/octet-stream",
        "content-disposition": `attachment; filename="${name}"`,
        "access-control-allow-origin": "*",
      });
      return Readable.fromWeb(upstream.body as never).pipe(res);
    }

    if (req.method === "GET" && serveStatic(decodeURIComponent(u.pathname), res)) return;
    send(res, 404, { error: "Not found." });
  } catch (e) {
    if (e instanceof PostError) return send(res, e.status, { error: e.message, guide: e.guide });
    console.error(e);
    send(res, 500, { error: "Server error." });
  }
});

server.listen(PORT, () => console.log(`x-media-saver backend on :${PORT}`));
