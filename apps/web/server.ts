import index from "./src/index.html";

/**
 * Serves the UI (Bun bundles the HTML, Tailwind and the React app) and forwards /api/* to the
 * Python API, so the browser sees one origin.
 */
const port = Number(process.env.PORT ?? 4317);
const api = `http://127.0.0.1:${Number(process.env.VIDEORECAP_API_PORT ?? 4318)}`;
const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];

/** Refuses what a foreign web page could send to this local server (CSRF, DNS rebinding). */
function refused(req: Request): Response | null {
  if (!hosts.includes(req.headers.get("host") ?? "")) {
    return Response.json({ error: "hôte refusé" }, { status: 403 });
  }
  const origin = req.headers.get("origin");
  if (origin && !hosts.some((h) => origin === `http://${h}`)) {
    return Response.json({ error: "origine refusée" }, { status: 403 });
  }
  if (req.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "origine refusée" }, { status: 403 });
  }
  return null;
}

Bun.serve({
  hostname: "127.0.0.1",
  port,
  development: process.env.VIDEORECAP_DEV === "1",
  // Uploaded videos stream through to the API; the default 128 MB cap is too small for them.
  maxRequestBodySize: 64 * 1024 ** 3,
  idleTimeout: 0,
  routes: {
    "/": index,
    "/jobs/*": index,
    "/settings": index,
    // Browsers ask for these two paths on their own; no <link> needed in the HTML.
    "/favicon.ico": new Response(Bun.file(`${import.meta.dir}/src/favicon.ico`), {
      headers: { "content-type": "image/x-icon" },
    }),
    "/apple-touch-icon.png": new Response(Bun.file(`${import.meta.dir}/src/apple-touch-icon.png`), {
      headers: { "content-type": "image/png" },
    }),
  },
  async fetch(req) {
    const no = refused(req);
    if (no) return no;
    const { pathname, search } = new URL(req.url);
    if (!pathname.startsWith("/api/")) return new Response("introuvable", { status: 404 });
    const headers = new Headers(req.headers);
    // fetch sets the API's own Host; the API checks it.
    headers.delete("host");
    try {
      return await fetch(`${api}${pathname}${search}`, {
        method: req.method,
        headers,
        body: req.body,
        redirect: "manual",
      });
    } catch {
      return Response.json(
        { error: `API injoignable sur ${api} : lancer make dev` },
        { status: 502 },
      );
    }
  },
});
