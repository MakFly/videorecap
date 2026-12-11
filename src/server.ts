import { guard, handleApi } from "./api.ts";
import { dataDir, loadSettings } from "./config.ts";
import { Queue } from "./jobs/queue.ts";
import { log } from "./logger.ts";
import index from "./web/index.html";

const port = Number(process.env.PORT ?? 4317);
const queue = new Queue();
await queue.recover();

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  development: process.env.NODE_ENV !== "production" && process.env.VIDEORECAP_DEV === "1",
  // Uploaded videos stream to disk; the default 128 MB cap is too small for them.
  maxRequestBodySize: 64 * 1024 ** 3,
  idleTimeout: 0,
  routes: {
    "/": index,
    "/jobs/*": index,
    "/settings": index,
  },
  async fetch(req) {
    const started = performance.now();
    const { pathname } = new URL(req.url);
    const refused = guard(req, port);
    if (refused) {
      log.warn(
        {
          method: req.method,
          path: pathname,
          host: req.headers.get("host"),
          origin: req.headers.get("origin"),
        },
        "requête refusée (hôte ou origine)",
      );
      return refused;
    }
    if (!pathname.startsWith("/api/")) return new Response("introuvable", { status: 404 });
    let res: Response;
    try {
      res = await handleApi(req, queue);
    } catch (error) {
      log.error({ err: error, method: req.method, path: pathname }, "erreur de l'API");
      res = Response.json({ error: "erreur interne, voir les logs du serveur" }, { status: 500 });
    }
    // The UI polls the job list every 1.5 s: keep those lines at debug level.
    const polling = req.method === "GET" && /^\/api\/jobs(\/[\w-]+)?$/.test(pathname);
    log[polling && res.ok ? "debug" : "info"](
      {
        method: req.method,
        path: pathname,
        status: res.status,
        ms: Math.round(performance.now() - started),
      },
      "http",
    );
    return res;
  },
});

const settings = await loadSettings();
log.info(
  {
    url: `http://127.0.0.1:${server.port}`,
    data: dataDir(),
    engine:
      settings.engine === "anthropic"
        ? settings.anthropicModel
        : `${settings.localModel} @ ${settings.localUrl}`,
    dev: server.development,
  },
  "videorecap démarré",
);
