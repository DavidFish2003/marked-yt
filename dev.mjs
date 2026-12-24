// Local test harness: serves public/ and runs api/*.js in-process with in-memory storage.
// Usage: node dev.mjs   (without GEMINI_API_KEY it uses mock AI answers)
import http from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { extname, join } from "node:path";

globalThis.__localDev = true;
if (!process.env.GEMINI_API_KEY) process.env.MOCK_AI = "1";
const PORT = +process.env.PORT || 8888;

const routes = {};
const apiDir = new URL("./api/", import.meta.url);
for (const f of await readdir(apiDir)) {
  if (f.startsWith("_") || !f.endsWith(".js")) continue;
  routes[`/api/${f.slice(0, -3)}`] = (await import(new URL(f, apiDir))).default;
}
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const fn = routes[url.pathname];
  if (fn) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(url, { method: req.method, headers: req.headers, body: req.method === "GET" ? undefined : Buffer.concat(chunks) });
    const out = await fn.fetch(request);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
    return;
  }
  const p = url.pathname === "/" || /^\/[qr]\//.test(url.pathname) ? "/index.html" : url.pathname;
  try {
    const data = await readFile(join("public", p));
    res.writeHead(200, { "content-type": types[extname(p)] || "application/octet-stream" }).end(data);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(PORT, () => console.log(`Local dev server ready: http://localhost:${PORT} (${process.env.MOCK_AI === "1" ? "mock AI" : "Gemini"})`));
