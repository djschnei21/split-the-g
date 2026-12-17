import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const port = Number(process.env.PORT ?? 4173);
const host = "127.0.0.1";

const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".png", "image/png"],
  [".webmanifest", "application/manifest+json"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
  [".ico", "image/x-icon"],
]);

function spa(pathname) {
  return pathname === "/" || /^\/join\/[^/]+$/u.test(pathname) || /^\/room\/[^/]+$/u.test(pathname);
}

function fileFor(pathname) {
  const decoded = decodeURIComponent(pathname);
  const relative = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, "");
  const path = join(dist, relative);
  if (!path.startsWith(dist.endsWith(sep) ? dist : dist + sep) && path !== dist.replace(/\/$/u, "")) return null;
  return path;
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${host}`);
  const pathname = url.pathname;
  const headers = {
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "permissions-policy": "camera=(self), microphone=()",
    "cache-control": "no-store",
  };
  const target = spa(pathname) ? join(dist, "index.html") : fileFor(pathname);
  if (!target) {
    response.writeHead(404, headers);
    response.end("Not found");
    return;
  }
  try {
    const body = await readFile(target);
    const type = types.get(extname(target)) ?? "application/octet-stream";
    response.writeHead(200, { ...headers, "content-type": type });
    response.end(body);
  } catch {
    response.writeHead(404, headers);
    response.end("Not found");
  }
});

server.listen(port, host, () => {
  process.stdout.write(`static pwa http://${host}:${port}\n`);
});
