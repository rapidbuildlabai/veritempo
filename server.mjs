// Server statico solo per lo sviluppo: ascolta soltanto su questo computer.
import http from "node:http"; import { readFile } from "node:fs/promises"; import path from "node:path"; import { fileURLToPath } from "node:url";
const root = path.dirname(fileURLToPath(import.meta.url)), port = Number(process.env.PORT) || 8791;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
http.createServer(async (q, r) => {
  try {
    const p = decodeURIComponent(new URL(q.url, "http://x").pathname), f = path.join(root, p === "/" ? "index.html" : p), type = types[path.extname(f)];
    if (!type || !f.startsWith(root + path.sep)) throw 0;
    const body = await readFile(f); r.writeHead(200, { "Content-Type": type + "; charset=utf-8", "Cache-Control": "no-store" }); r.end(body);
  } catch { r.writeHead(404); r.end("404"); }
}).listen(port, "127.0.0.1", () => console.log(`VeriTempo: http://localhost:${port}/`));
