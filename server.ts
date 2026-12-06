import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { BrainStore } from "./brain/store.mjs";
import { createBrainRequestHandler } from "./brain/server.mjs";
import { attachWsHub } from "./brain/ws.mjs";
import { authenticateRequest, issueTokenForUser } from "./brain/routes/auth.mjs";
import {
  buildGithubAuthorizeUrl,
  exchangeGithubWebCode,
  fetchGithubUser,
  getGithubWebOAuthConfig,
  isOfflineAuthForced,
} from "./brain/github.mjs";
import { newId, nowIso } from "./brain/utils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getAppBaseUrl(): string {
  const raw = (process.env.APP_URL || "http://localhost:3000").trim();
  return raw.replace(/\/+$/, "");
}

function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function ensureStarterWorkspace(store: BrainStore, userId: string): void {
  const existing = Object.values(store.state.workspaces).filter((w: any) =>
    store.isMember(w.id, userId)
  );
  if (existing.length > 0) return;

  const wsId = newId("ws");
  const createdAt = nowIso();
  const ws = {
    id: wsId,
    orgId: store.state.users[userId]?.orgId || userId,
    name: "amoeba-oss",
    repoRemoteUrl: "https://github.com/amoeba-oss/amoeba-oss.git",
    defaultBranch: "main",
    iconColor: "gray",
    iconGlyph: "folder",
    iconDataUrl: null,
    visibility: "private",
    state: "live",
    requiredChecks: ["npm test"],
    autoGitSync: true,
    autoGitSyncVersion: 1,
    createdAt,
  };
  store.state.workspaces[wsId] = ws;
  store.state.memberships.push({
    workspaceId: wsId,
    userId,
    role: "owner",
    steeringAllowed: null,
    joinedAt: createdAt,
  });

  const sessionId = newId("ses");
  const participantId = newId("prt");
  const user = store.state.users[userId];
  store.state.sessions[sessionId] = {
    id: sessionId,
    workspaceId: wsId,
    taskTitle: "Local Brain & GitHub OAuth Integration",
    taskSummary: "Coordinate local agent runs, real-time WebSocket activity, and GitHub sign-in.",
    title: "Local Brain & GitHub OAuth Integration",
    branch: "main",
    baseCommit: "0".repeat(40),
    status: "active",
    startedBy: userId,
    flow: "native",
    outcome: null,
    outcomeNote: null,
    createdBy: userId,
    ownerUserId: userId,
    idempotencyKey: null,
    openedAtByUser: { [userId]: createdAt },
    createdAt,
    updatedAt: createdAt,
    lastOpenedAt: createdAt,
    endedAt: null,
  };
  store.state.participants[participantId] = {
    id: participantId,
    sessionId,
    userId,
    driverUserId: userId,
    userName: user?.displayName || user?.name || "Developer",
    avatarUrl: user?.avatarUrl ?? null,
    machineId: "local-web",
    agentKind: "amoeba",
    connection: "connected",
    presence: "active",
    dirtyFiles: [],
    writer: null,
    lastSeenAt: createdAt,
    joinedAt: createdAt,
  };
  store.state.planSteps[sessionId] = [
    {
      id: newId("stp"),
      planId: newId("pln"),
      sessionId,
      index: 0,
      description: "Mount local Brain HTTP & WebSocket server on port 3000",
      files: ["server.ts", "brain/server.mjs"],
      status: "done",
      blockedReason: null,
      ownerParticipantId: participantId,
      assigneeUserId: userId,
      assigneeName: user?.displayName || "Developer",
      assignedBy: userId,
      assignedAt: createdAt,
      taskId: null,
    },
    {
      id: newId("stp"),
      planId: newId("pln"),
      sessionId,
      index: 1,
      description: "Wire GitHub OAuth popup flow and Device Flow authentication",
      files: ["brain/github.mjs", "src/components/AuthGate.tsx"],
      status: "in_progress",
      blockedReason: null,
      ownerParticipantId: participantId,
      assigneeUserId: userId,
      assigneeName: user?.displayName || "Developer",
      assignedBy: userId,
      assignedAt: createdAt,
      taskId: null,
    },
    {
      id: newId("stp"),
      planId: newId("pln"),
      sessionId,
      index: 2,
      description: "Verify live WebSocket replay and workspace board state",
      files: ["brain/ws.mjs", "src/components/BoardView.tsx"],
      status: "unstarted",
      blockedReason: null,
      ownerParticipantId: null,
      assigneeUserId: null,
      assigneeName: null,
      assignedBy: null,
      assignedAt: null,
      taskId: null,
    },
  ];
  store.state.transcriptChunks[sessionId] = [
    {
      id: newId("chk"),
      participantId,
      seq: 0,
      role: "assistant",
      content: "Local Brain v4 initialized. Ready for session orchestration, plan tracking, and GitHub-synced workspaces.",
      authorUserId: null,
      agentKind: "amoeba",
      ts: createdAt,
    },
  ];
  store.state.locks[sessionId] = [
    { file: "brain/routes/auth.mjs", participantId, kind: "claim" },
  ];
  store.state.checkpoints[sessionId] = [];
  store.state.watchers[sessionId] = [];
  store.state.browsers[sessionId] = [];

  const boardItems = [
    {
      title: "Connect GitHub OAuth credentials for one-click popup sign-in",
      note: "Configure GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET or use GitHub Device Flow directly.",
      status: "open",
    },
    {
      title: "Audit swarm execution leases and concurrency caps",
      note: "Verify task assignment and cancellation transitions across active lanes.",
      status: "assigned",
    },
    {
      title: "Verify local Brain /v1/ws protocol v4 subscription replay",
      note: "Confirm missed workspace activity events stream in order after reconnect.",
      status: "done",
    },
  ];

  for (const item of boardItems) {
    const id = newId("brd");
    store.state.boardItems[id] = {
      id,
      workspaceId: wsId,
      title: item.title,
      note: item.note,
      status: item.status,
      assigneeUserId: item.status === "assigned" ? userId : null,
      assigneeName: item.status === "assigned" ? (user?.displayName || "Developer") : null,
      assignedBy: item.status === "assigned" ? userId : null,
      assignedByName: item.status === "assigned" ? (user?.displayName || "Developer") : null,
      assignedAt: item.status === "assigned" ? createdAt : null,
      takenBySessionId: null,
      createdBy: userId,
      createdAt,
    };
  }

  const memId = newId("mem");
  store.state.memories[memId] = {
    id: memId,
    workspaceId: wsId,
    sessionId,
    sourceSessionId: sessionId,
    scope: { kind: "workspace", workspaceId: wsId },
    kind: "fact",
    title: "Local Brain runs on port 3000 with embedded WebSocket hub",
    body: "All /v1/* HTTP routes, /v1/ws realtime events, and /auth/callback GitHub OAuth handlers are served from a single Node.js process.",
    filesReferenced: ["server.ts", "brain/server.mjs", "brain/ws.mjs"],
    currentCommit: "0".repeat(40),
    status: "fresh",
    version: 1,
    ageDays: 0,
    createdAt,
    updatedAt: createdAt,
  };

  store.appendActivity(wsId, null, userId, "workspace.created", { name: ws.name });
  store.appendActivity(wsId, sessionId, userId, "session.started", {
    title: store.state.sessions[sessionId].title,
    participantId,
  });
  store.save();
}

export async function createAppServer({
  coordHome,
  enableVite = process.env.NODE_ENV !== "production",
}: {
  coordHome?: string;
  enableVite?: boolean;
} = {}) {
  const app = express();
  app.disable("x-powered-by");

  const store = new BrainStore(coordHome);
  const oauthStates = new Map<
    string,
    { expiresAt: number; linkUserId: string | null; redirectUri: string }
  >();

  const pruneExpiredStates = () => {
    const now = Date.now();
    for (const [key, entry] of oauthStates.entries()) {
      if (entry.expiresAt < now) oauthStates.delete(key);
    }
  };

  // --- GitHub OAuth & Local Auth helper endpoints ---
  app.get("/api/auth/github/config", (_req, res) => {
    const appUrl = getAppBaseUrl();
    const callbackUrl = `${appUrl}/auth/callback`;
    const webOAuth = getGithubWebOAuthConfig();
    res.json({
      oauthConfigured: webOAuth.configured,
      deviceFlowAvailable: !isOfflineAuthForced(),
      callbackUrl,
      appUrl,
    });
  });

  app.get("/api/auth/github/url", async (req, res) => {
    pruneExpiredStates();
    const appUrl = getAppBaseUrl();
    const callbackUrl = `${appUrl}/auth/callback`;
    const webOAuth = getGithubWebOAuthConfig();

    if (!webOAuth.configured) {
      res.status(200).json({
        configured: false,
        url: null,
        callbackUrl,
        message: "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are not configured on the server.",
      });
      return;
    }

    const authCtx = await authenticateRequest(req, store);
    const state = crypto.randomBytes(24).toString("base64url");
    oauthStates.set(state, {
      expiresAt: Date.now() + 10 * 60 * 1000,
      linkUserId: authCtx?.user?.id || null,
      redirectUri: callbackUrl,
    });

    const url = buildGithubAuthorizeUrl({
      clientId: webOAuth.clientId,
      redirectUri: callbackUrl,
      state,
    });

    res.json({
      configured: true,
      url,
      state,
      callbackUrl,
    });
  });

  const handleGithubCallback = async (req: express.Request, res: express.Response) => {
    pruneExpiredStates();
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const oauthError = typeof req.query.error === "string" ? req.query.error : "";
    const oauthErrorDesc =
      typeof req.query.error_description === "string" ? req.query.error_description : "";

    const renderPopupResult = (payload: Record<string, unknown>, heading: string, detail: string) => {
      const serialized = escapeJsonForScript(payload);
      const safeHeading = escapeHtml(heading);
      const safeDetail = escapeHtml(detail);
      res.status(200).setHeader("content-type", "text/html; charset=utf-8");
      res.send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>GitHub Sign-In — Amoeba OSS</title>
    <style>
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
      .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 28px; max-width: 420px; width: 100%; }
      h1 { font-size: 18px; margin: 0 0 8px; }
      p { font-size: 14px; color: #475569; margin: 0 0 16px; line-height: 1.5; }
      button { background: #0f172a; color: #fff; border: 0; border-radius: 8px; padding: 10px 16px; font-size: 14px; cursor: pointer; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${safeHeading}</h1>
      <p>${safeDetail}</p>
      <button type="button" onclick="window.close()">Close window</button>
    </div>
    <script>
      (function() {
        var payload = ${serialized};
        if (window.opener) {
          window.opener.postMessage(payload, "*");
          setTimeout(function() { window.close(); }, 150);
        } else if (payload.type === "OAUTH_AUTH_SUCCESS") {
          window.location.href = "/";
        }
      })();
    </script>
  </body>
</html>`);
    };

    if (oauthError) {
      renderPopupResult(
        {
          type: "OAUTH_AUTH_ERROR",
          error: oauthError,
          message: oauthErrorDesc || "GitHub authorization was declined.",
        },
        "GitHub sign-in cancelled",
        oauthErrorDesc || "Authorization was not completed. You can close this window and try again."
      );
      return;
    }

    const pending = state ? oauthStates.get(state) : null;
    if (!code || !pending || pending.expiresAt < Date.now()) {
      renderPopupResult(
        {
          type: "OAUTH_AUTH_ERROR",
          error: "invalid_state",
          message: "Missing or expired OAuth state. Please start GitHub sign-in again.",
        },
        "Sign-in session expired",
        "The GitHub OAuth state expired or was invalid. Close this window and try again."
      );
      return;
    }
    oauthStates.delete(state);

    const webOAuth = getGithubWebOAuthConfig();
    if (!webOAuth.configured) {
      renderPopupResult(
        {
          type: "OAUTH_AUTH_ERROR",
          error: "oauth_not_configured",
          message: "GitHub OAuth credentials are not configured on the server.",
        },
        "GitHub OAuth not configured",
        "Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in the environment."
      );
      return;
    }

    try {
      const exchanged = await exchangeGithubWebCode({
        clientId: webOAuth.clientId,
        clientSecret: webOAuth.clientSecret,
        code,
        redirectUri: pending.redirectUri,
      });
      const ghUser = await fetchGithubUser(exchanged.accessToken);

      let user =
        (pending.linkUserId && store.state.users[pending.linkUserId]) ||
        Object.values(store.state.users).find(
          (u: any) =>
            (ghUser.githubId && u.githubId === ghUser.githubId) ||
            (u.githubLogin && u.githubLogin.toLowerCase() === ghUser.login.toLowerCase()) ||
            (ghUser.email && u.email && u.email.toLowerCase() === ghUser.email.toLowerCase())
        );

      if (!user) {
        const userId = newId("usr");
        user = {
          id: userId,
          orgId: `org_${userId}`,
          email: ghUser.email || `${ghUser.login}@users.noreply.github.com`,
          emailVerified: true,
          displayName: ghUser.name || ghUser.login,
          name: ghUser.name || ghUser.login,
          githubId: ghUser.githubId,
          githubLogin: ghUser.login,
          avatarUrl: ghUser.avatarUrl,
          githubToken: exchanged.accessToken,
          googleLinked: false,
          githubLinked: true,
          gitConnected: true,
          steeringConsent: { version: 1, consentedAt: nowIso() },
          errorReportingEnabled: false,
          onboardingCompleted: ["email", "github", "credits", "notifications"],
          createdAt: nowIso(),
        };
        store.state.users[userId] = user;
        store.ensureUserManaged(userId);
      } else {
        user.githubId = ghUser.githubId;
        user.githubLogin = ghUser.login;
        user.githubToken = exchanged.accessToken;
        user.displayName = ghUser.name || user.displayName || ghUser.login;
        user.name = ghUser.name || user.name || ghUser.login;
        if (ghUser.email) user.email = ghUser.email;
        if (ghUser.avatarUrl) user.avatarUrl = ghUser.avatarUrl;
        user.githubLinked = true;
        user.gitConnected = true;
      }

      ensureStarterWorkspace(store, user.id);
      store.save();

      const token = issueTokenForUser(store, user);
      res.cookie("amoeba_session", token, {
        httpOnly: true,
        secure: true,
        sameSite: "none",
        maxAge: 30 * 24 * 3600 * 1000,
      });

      renderPopupResult(
        {
          type: "OAUTH_AUTH_SUCCESS",
          token,
          user: {
            id: user.id,
            displayName: user.displayName,
            githubLogin: user.githubLogin,
            email: user.email,
            avatarUrl: user.avatarUrl,
          },
        },
        "Signed in with GitHub",
        `Authenticated as @${ghUser.login}. Returning to Amoeba OSS...`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "GitHub authentication failed";
      renderPopupResult(
        {
          type: "OAUTH_AUTH_ERROR",
          error: "github_exchange_failed",
          message,
        },
        "GitHub sign-in failed",
        message
      );
    }
  };

  app.get(["/auth/callback", "/auth/callback/"], handleGithubCallback);

  // Quick local profile sign-in for local-first exploration
  app.post("/api/auth/local-signin", (_req, res) => {
    const user = store.ensureDefaultLocalUser();
    ensureStarterWorkspace(store, user.id);
    const token = issueTokenForUser(store, user);
    res.cookie("amoeba_session", token, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      maxAge: 30 * 24 * 3600 * 1000,
    });
    res.json({
      token,
      user: {
        id: user.id,
        displayName: user.displayName,
        email: user.email,
        githubLogin: user.githubLogin,
        avatarUrl: user.avatarUrl,
      },
    });
  });

  // --- Mount Amoeba OSS Local Brain routes (/health, /v1/*) ---
  const brainHandler = createBrainRequestHandler({
    store,
    getBrainBaseUrl: () => getAppBaseUrl(),
  });

  app.use(async (req, res, next) => {
    if (
      req.path === "/health" ||
      req.path === "/v1/health" ||
      req.path.startsWith("/v1/")
    ) {
      const handled = await brainHandler(req, res);
      if (handled) return;
      res.status(404).json({ error: "Not Found", path: req.path });
      return;
    }
    next();
  });

  // --- Frontend serving (Vite dev middleware or built dist/) ---
  let viteServer: any = null;
  if (enableVite) {
    const { createServer: createViteServer } = await import("vite");
    viteServer = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: "spa",
    });
    app.use(viteServer.middlewares);
  } else {
    const distDir = path.join(__dirname, "dist");
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const httpServer = http.createServer(app);
  const wsHub = attachWsHub(httpServer, store);

  return {
    app,
    httpServer,
    store,
    wsHub,
    async close() {
      wsHub.close();
      if (viteServer) {
        await viteServer.close();
      }
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  const port = Number(process.env.PORT || 3000);
  const host = "0.0.0.0";
  const runtime = await createAppServer();

  runtime.httpServer.listen(port, host, () => {
    console.log(`Amoeba OSS running on http://${host}:${port}`);
  });

  const shutdown = async () => {
    await runtime.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
