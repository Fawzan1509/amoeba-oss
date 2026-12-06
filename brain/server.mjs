import http from "node:http";
import { BrainStore } from "./store.mjs";
import { sendJson } from "./utils.mjs";
import { attachWsHub } from "./ws.mjs";
import { handleAuthRoutes } from "./routes/auth.mjs";
import { handleWorkspaceRoutes } from "./routes/workspaces.mjs";
import { handleSessionRoutes } from "./routes/sessions.mjs";
import { handleSwarmRoutes } from "./routes/swarm.mjs";
import { handleLearningRoutes } from "./routes/learning.mjs";
import { handleManagedRoutes } from "./routes/managed.mjs";
import { handleGitHttp } from "./git-http.mjs";

const ROUTE_HANDLERS = [
  handleGitHttp,
  handleAuthRoutes,
  handleManagedRoutes,
  handleLearningRoutes,
  handleSwarmRoutes,
  handleWorkspaceRoutes,
  handleSessionRoutes,
];

export async function startLocalBrainServer({
  host = "127.0.0.1",
  port = 48621,
  coordHome,
} = {}) {
  const store = new BrainStore(coordHome);

  let server;
  let actualUrl = "";

  const requestListener = async (req, res) => {
    try {
      const origin = actualUrl || `http://${host}:${port}`;
      const url = new URL(req.url || "/", origin);
      const pathname = url.pathname;

      if (req.method === "GET" && (pathname === "/health" || pathname === "/v1/health")) {
        sendJson(res, 200, { ok: true, mode: "oss-local", protocolVersion: 4 });
        return;
      }

      const ctx = {
        req,
        res,
        url,
        pathname,
        store,
        brainBaseUrl: actualUrl,
      };

      for (const handler of ROUTE_HANDLERS) {
        const handled = await handler(ctx);
        if (handled) return;
      }

      sendJson(res, 404, { error: "Not Found", path: pathname });
    } catch (err) {
      const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
      sendJson(res, status, {
        error: status === 500 ? "internal_error" : "bad_request",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  server = http.createServer(requestListener);
  const wsHub = attachWsHub(server, store);

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const boundPort = typeof addr === "object" && addr ? addr.port : port;
  actualUrl = `http://${host}:${boundPort}`;

  return {
    server,
    store,
    wsHub,
    url: actualUrl,
    port: boundPort,
    async close() {
      wsHub.close();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
