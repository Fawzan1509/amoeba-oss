import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sha256Hex, verifyJwt } from "./utils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

let WebSocketServer;
try {
  // Prefer bundled ws from amoeba-runtime so Brain has zero external install steps
  const wsPath = path.resolve(__dirname, "../app/resources/app/amoeba-runtime/node_modules/ws/index.js");
  ({ WebSocketServer } = require(wsPath));
} catch {
  ({ WebSocketServer } = require("ws"));
}

export const PROTOCOL_VERSION = 4;

export function attachWsHub(server, store) {
  const wss = new WebSocketServer({ noServer: true });
  /** @type {Map<string, Set<import('ws').WebSocket>>} */
  const subsByWorkspace = new Map();
  /** @type {Map<import('ws').WebSocket, Set<string>>} */
  const workspacesBySocket = new Map();

  const hub = {
    publish(workspaceId, event) {
      const sockets = subsByWorkspace.get(workspaceId);
      if (!sockets || sockets.size === 0) return;
      const frame = JSON.stringify({
        type: "event",
        workspaceId,
        event: {
          workspaceSequence: event.workspaceSequence,
          kind: event.kind,
          sessionId: event.sessionId ?? null,
          actorUserId: event.actorUserId ?? null,
          payload: event.payload ?? {},
          ts: event.ts,
        },
      });
      for (const ws of sockets) {
        if (ws.readyState === ws.OPEN) {
          try {
            ws.send(frame);
          } catch {
            // ignore transient send error
          }
        }
      }
    },
    close() {
      for (const ws of wss.clients) {
        try {
          ws.close(1001, "shutdown");
        } catch {}
      }
      wss.close();
    },
  };

  store.wsHub = hub;

  server.on("upgrade", (req, socket, head) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
    } catch {
      socket.destroy();
      return;
    }
    if (parsedUrl.pathname !== "/v1/ws") {
      socket.destroy();
      return;
    }

    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : (parsedUrl.searchParams.get("token") || "");
    const tokenHash = token ? sha256Hex(token) : "";
    const payload = token && !store.state.revokedTokens[tokenHash] ? verifyJwt(token, store.state.jwtSecret) : null;
    if (!payload || !store.state.users[payload.sub]) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req, payload.sub);
    });
  });

  wss.on("connection", (ws, _req, userId) => {
    const ownedWorkspaces = new Set();
    workspacesBySocket.set(ws, ownedWorkspaces);

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
        return;
      }

      if (msg.type === "subscribe" && typeof msg.workspaceId === "string") {
        const workspaceId = msg.workspaceId;
        if (!store.state.workspaces[workspaceId] || !store.isMember(workspaceId, userId)) {
          ws.send(JSON.stringify({ type: "error", workspaceId, code: "not_found", message: "Workspace not found" }));
          return;
        }
        ownedWorkspaces.add(workspaceId);
        let set = subsByWorkspace.get(workspaceId);
        if (!set) {
          set = new Set();
          subsByWorkspace.set(workspaceId, set);
        }
        set.add(ws);

        const lastSeq = typeof msg.lastSeq === "number" ? msg.lastSeq : -1;
        const headSeq = store.state.workspaceSeqCounters[workspaceId] ?? -1;
        const missed = store.state.activity
          .filter((e) => e.workspaceId === workspaceId && e.workspaceSequence > lastSeq)
          .slice(-200);

        ws.send(JSON.stringify({
          type: "subscribed",
          protocolVersion: PROTOCOL_VERSION,
          workspaceId,
          headSeq,
          replayTruncated: false,
          snapshot: {
            workspace: store.state.workspaces[workspaceId],
            sessions: Object.values(store.state.sessions).filter((s) => s.workspaceId === workspaceId),
          },
        }));

        for (const evt of missed) {
          ws.send(JSON.stringify({
            type: "event",
            workspaceId,
            event: {
              workspaceSequence: evt.workspaceSequence,
              kind: evt.kind,
              sessionId: evt.sessionId ?? null,
              actorUserId: evt.actorUserId ?? null,
              payload: evt.payload ?? {},
              ts: evt.ts,
            },
          }));
        }
      }

      if (msg.type === "unsubscribe" && typeof msg.workspaceId === "string") {
        ownedWorkspaces.delete(msg.workspaceId);
        subsByWorkspace.get(msg.workspaceId)?.delete(ws);
      }
    });

    ws.on("close", () => {
      for (const workspaceId of ownedWorkspaces) {
        subsByWorkspace.get(workspaceId)?.delete(ws);
      }
      workspacesBySocket.delete(ws);
    });
  });

  return hub;
}
