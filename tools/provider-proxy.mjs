// Read proxy for the natillera frontend.
//
// Why this exists: a Vite build inlines every VITE_ variable, so a provider key
// placed there is published in the bundle and anyone can spend its quota. This
// proxy keeps the key on the machine that runs it and exposes only a read-only
// path to the browser.
//
//   PROVIDER_URL=https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0 \
//   PROVIDER_KEY=... \
//   node tools/provider-proxy.mjs
//
// Then the frontend uses:
//
//   VITE_PROVIDER_PROXY=http://localhost:8787/api/v0
//
// It forwards GET only, so it cannot be turned into a transaction submitter by
// whoever finds it, and it refuses anything outside the Blockfrost path shape.
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 8787);
const UPSTREAM = (process.env.PROVIDER_URL ?? "").replace(/\/+$/, "");
const KEY = process.env.PROVIDER_KEY ?? "";
const KEY_HEADER = process.env.PROVIDER_KEY_HEADER ?? "project_id";

if (UPSTREAM === "" || KEY === "") {
  console.error(
    "provider-proxy: faltan PROVIDER_URL y PROVIDER_KEY.\n" +
      "  PROVIDER_URL=https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0 PROVIDER_KEY=... node tools/provider-proxy.mjs",
  );
  process.exit(1);
}

/** Only the read paths the app needs, so a stray path cannot probe the rest. */
const ALLOWED = /^\/(blocks|epochs|addresses|txs|assets|genesis|network)\b/;

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  const path = url.pathname.replace(/^\/api\/v0/, "");

  const send = (status, body, type = "application/json") => {
    response.writeHead(status, {
      "content-type": type,
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
      "cache-control": "no-store",
    });
    response.end(body);
  };

  if (request.method === "OPTIONS") return send(204, "");
  if (request.method !== "GET") {
    // The proxy reads; submitting goes through the wallet's own submitter.
    return send(405, JSON.stringify({ error: "método no permitido: este proxy sólo lee" }));
  }
  if (!ALLOWED.test(path)) {
    return send(403, JSON.stringify({ error: `ruta no permitida: ${path}` }));
  }

  try {
    const upstream = await fetch(`${UPSTREAM}${path}${url.search}`, {
      headers: { [KEY_HEADER]: KEY, accept: "application/json" },
    });
    const body = await upstream.text();
    send(upstream.status, body, upstream.headers.get("content-type") ?? "application/json");
  } catch (error) {
    send(502, JSON.stringify({ error: `el proveedor no respondió: ${String(error)}` }));
  }
});

server.listen(PORT, () => {
  console.log(`provider-proxy escuchando en http://localhost:${PORT}/api/v0`);
  console.log(`  reenviando GET a ${UPSTREAM} (la llave no sale de esta máquina)`);
});
