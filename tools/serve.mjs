// One process for the whole project: serves the built frontend and proxies the
// read path to the provider, so the provider key stays in this process and never
// reaches the browser bundle.
//
//   PROVIDER_URL=https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0
//   PROVIDER_KEY=<the resource key>
//   node tools/serve.mjs
//
// The frontend is built with VITE_PROVIDER_PROXY=/api/v0, so it calls this server.
import { createServer } from "node:http";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";

const PORT = Number(process.env.PORT ?? 8080);
const DIST = resolve(process.env.DIST_DIR ?? "frontend/dist");
const UPSTREAM = (process.env.PROVIDER_URL ?? "").replace(/\/+$/, "");
const KEY = process.env.PROVIDER_KEY ?? "";
const KEY_HEADER = process.env.PROVIDER_KEY_HEADER ?? "project_id";

/** Only the read paths the app needs; nothing that could submit or probe. */
const READ_PATH = /^\/(blocks|epochs|addresses|txs|assets|genesis|network)\b/;

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
};

function send(response, status, body, type = "text/plain; charset=utf-8") {
  response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  response.end(body);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");

  // The proxy: GET only, read paths only.
  if (url.pathname.startsWith("/api/v0/")) {
    if (UPSTREAM === "" || KEY === "") {
      return send(response, 503, "provider-proxy: falta PROVIDER_URL o PROVIDER_KEY");
    }
    if (request.method !== "GET") {
      return send(response, 405, "provider-proxy: sólo lectura");
    }
    const path = url.pathname.replace(/^\/api\/v0/, "");
    if (!READ_PATH.test(path)) {
      return send(response, 403, `provider-proxy: ruta no permitida ${path}`);
    }
    try {
      const upstream = await fetch(`${UPSTREAM}${path}${url.search}`, {
        headers: { [KEY_HEADER]: KEY, accept: "application/json" },
      });
      const body = await upstream.text();
      response.writeHead(upstream.status, {
        "content-type": upstream.headers.get("content-type") ?? "application/json",
        "cache-control": "no-store",
      });
      return response.end(body);
    } catch (error) {
      return send(response, 502, `provider-proxy: el proveedor no respondió — ${String(error)}`);
    }
  }

  // The static build, with the SPA fallback the app needs on a deep link.
  if (!existsSync(DIST)) {
    return send(response, 500, `falta el build del frontend en ${DIST}: corra "npm run build"`);
  }
  const safe = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  const candidate = join(DIST, safe);
  const file = candidate.startsWith(DIST) && existsSync(candidate) && statSync(candidate).isFile()
    ? candidate
    : join(DIST, "index.html");

  response.writeHead(200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    // The hashed assets are immutable; index.html must always be revalidated.
    "cache-control": file.endsWith("index.html") ? "no-cache" : "public, max-age=31536000, immutable",
  });
  createReadStream(file).pipe(response);
});

server.listen(PORT, () => {
  console.log(`natillera en http://localhost:${PORT}`);
  console.log(`  estáticos   ${DIST}`);
  console.log(`  proxy de lectura /api/v0 → ${UPSTREAM || "(sin configurar)"}`);
  console.log(`  la llave ${KEY === "" ? "FALTA" : "vive en este proceso, no en el navegador"}`);
});
