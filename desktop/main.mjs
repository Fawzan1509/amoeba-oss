import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow, Menu, shell } from "electron";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function resolveResourcePaths() {
  if (app.isPackaged) {
    return {
      webDir: path.join(process.resourcesPath, "web"),
      brainDir: path.join(process.resourcesPath, "brain"),
      iconPath: path.join(process.resourcesPath, "icon.png"),
    };
  }
  const repoRoot = path.resolve(__dirname, "..");
  return {
    webDir: path.join(repoRoot, "dist"),
    brainDir: path.join(repoRoot, "brain"),
    iconPath: path.join(repoRoot, "public", "pwa-512x512.png"),
  };
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function serveStaticFile(webDir, reqPath, res) {
  const cleanPath = decodeURIComponent(reqPath.split("?")[0]);
  const relative = cleanPath === "/" ? "index.html" : cleanPath.replace(/^\/+/, "");
  const resolvedRoot = path.resolve(webDir);
  let target = path.resolve(resolvedRoot, relative);

  if (!target.startsWith(resolvedRoot + path.sep) && target !== resolvedRoot) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(resolvedRoot, "index.html");
  }

  if (!fs.existsSync(target)) {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    res.end("Amoeba OSS web bundle not found. Run `npm run build` first.");
    return;
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "content-type": MIME_TYPES[ext] || "application/octet-stream",
  });
  fs.createReadStream(target).pipe(res);
}

async function startEmbeddedServer({ webDir, brainDir }) {
  const loadBrain = (rel) => import(pathToFileURL(path.join(brainDir, rel)).href);
  const [storeMod, serverMod, wsMod, authMod, ghMod, utilsMod] = await Promise.all([
    loadBrain("store.mjs"),
    loadBrain("server.mjs"),
    loadBrain("ws.mjs"),
    loadBrain("routes/auth.mjs"),
    loadBrain("github.mjs"),
    loadBrain("utils.mjs"),
  ]);

  const coordHome = process.env.COORD_HOME || path.join(os.homedir(), ".amoeba-oss");
  const store = new storeMod.BrainStore(coordHome);
  const oauthStates = new Map();
  let baseUrl = "http://127.0.0.1:48621";

  const ensureStarterWorkspace = (userId) => {
    const existing = Object.values(store.state.workspaces).filter((w) =>
      store.isMember(w.id, userId)
    );
    if (existing.length > 0) return;

    const wsId = utilsMod.newId("ws");
    const createdAt = utilsMod.nowIso();
    store.state.workspaces[wsId] = {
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
    store.state.memberships.push({
      workspaceId: wsId,
      userId,
      role: "owner",
      steeringAllowed: null,
      joinedAt: createdAt,
    });
    store.appendActivity(wsId, null, userId, "workspace.created", { name: "amoeba-oss" });
    store.save();
  };

  const brainHandler = serverMod.createBrainRequestHandler({
    store,
    getBrainBaseUrl: () => baseUrl,
  });

  const renderPopupResult = (res, payload, heading, detail) => {
    const serialized = escapeJsonForScript(payload);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>GitHub Sign-In — Amoeba OSS</title></head>
  <body style="font-family:Segoe UI,sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;">
    <div style="background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:24px;max-width:420px;width:100%;">
      <h1 style="font-size:18px;margin:0 0 8px;">${escapeHtml(heading)}</h1>
      <p style="font-size:14px;color:#475569;margin:0 0 16px;">${escapeHtml(detail)}</p>
      <button type="button" onclick="window.close()" style="background:#0f172a;color:#fff;border:0;border-radius:8px;padding:10px 16px;cursor:pointer;">Close window</button>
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

  const httpServer = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", baseUrl);
      const pathname = url.pathname;

      if (req.method === "GET" && pathname === "/api/auth/github/config") {
        const webOAuth = ghMod.getGithubWebOAuthConfig();
        sendJson(res, 200, {
          oauthConfigured: webOAuth.configured,
          deviceFlowAvailable: !ghMod.isOfflineAuthForced(),
          callbackUrl: `${baseUrl}/auth/callback`,
          appUrl: baseUrl,
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/auth/github/url") {
        const webOAuth = ghMod.getGithubWebOAuthConfig();
        const callbackUrl = `${baseUrl}/auth/callback`;
        if (!webOAuth.configured) {
          sendJson(res, 200, {
            configured: false,
            url: null,
            callbackUrl,
            message: "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are not configured.",
          });
          return;
        }
        const authCtx = await authMod.authenticateRequest(req, store);
        const state = crypto.randomBytes(24).toString("base64url");
        oauthStates.set(state, {
          expiresAt: Date.now() + 10 * 60 * 1000,
          linkUserId: authCtx?.user?.id || null,
          redirectUri: callbackUrl,
        });
        sendJson(res, 200, {
          configured: true,
          url: ghMod.buildGithubAuthorizeUrl({
            clientId: webOAuth.clientId,
            redirectUri: callbackUrl,
            state,
          }),
          state,
          callbackUrl,
        });
        return;
      }

      if (req.method === "GET" && (pathname === "/auth/callback" || pathname === "/auth/callback/")) {
        const code = url.searchParams.get("code") || "";
        const state = url.searchParams.get("state") || "";
        const oauthError = url.searchParams.get("error") || "";
        const oauthErrorDesc = url.searchParams.get("error_description") || "";
        if (oauthError) {
          renderPopupResult(
            res,
            { type: "OAUTH_AUTH_ERROR", error: oauthError, message: oauthErrorDesc || "Declined." },
            "GitHub sign-in cancelled",
            oauthErrorDesc || "Authorization was not completed."
          );
          return;
        }
        const pending = state ? oauthStates.get(state) : null;
        if (!code || !pending || pending.expiresAt < Date.now()) {
          renderPopupResult(
            res,
            { type: "OAUTH_AUTH_ERROR", error: "invalid_state", message: "Expired OAuth state." },
            "Sign-in session expired",
            "Close this window and try again."
          );
          return;
        }
        oauthStates.delete(state);
        const webOAuth = ghMod.getGithubWebOAuthConfig();
        const exchanged = await ghMod.exchangeGithubWebCode({
          clientId: webOAuth.clientId,
          clientSecret: webOAuth.clientSecret,
          code,
          redirectUri: pending.redirectUri,
        });
        const ghUser = await ghMod.fetchGithubUser(exchanged.accessToken);
        let user =
          (pending.linkUserId && store.state.users[pending.linkUserId]) ||
          Object.values(store.state.users).find(
            (u) =>
              (ghUser.githubId && u.githubId === ghUser.githubId) ||
              (u.githubLogin && u.githubLogin.toLowerCase() === ghUser.login.toLowerCase())
          );
        if (!user) {
          const userId = utilsMod.newId("usr");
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
            steeringConsent: { version: 1, consentedAt: utilsMod.nowIso() },
            errorReportingEnabled: false,
            onboardingCompleted: ["email", "github", "credits", "notifications"],
            createdAt: utilsMod.nowIso(),
          };
          store.state.users[userId] = user;
          store.ensureUserManaged(userId);
        } else {
          user.githubId = ghUser.githubId;
          user.githubLogin = ghUser.login;
          user.githubToken = exchanged.accessToken;
          user.githubLinked = true;
          user.gitConnected = true;
        }
        ensureStarterWorkspace(user.id);
        store.save();
        const token = authMod.issueTokenForUser(store, user);
        renderPopupResult(
          res,
          { type: "OAUTH_AUTH_SUCCESS", token },
          "Signed in with GitHub",
          `Authenticated as @${ghUser.login}. Returning to Amoeba OSS...`
        );
        return;
      }

      if (req.method === "POST" && pathname === "/api/auth/local-signin") {
        const user = store.ensureDefaultLocalUser();
        ensureStarterWorkspace(user.id);
        const token = authMod.issueTokenForUser(store, user);
        sendJson(res, 200, {
          token,
          user: {
            id: user.id,
            displayName: user.displayName,
            email: user.email,
            githubLogin: user.githubLogin,
            avatarUrl: user.avatarUrl,
          },
        });
        return;
      }

      if (pathname === "/health" || pathname === "/v1/health" || pathname.startsWith("/v1/")) {
        const handled = await brainHandler(req, res);
        if (!handled) {
          sendJson(res, 404, { error: "Not Found", path: pathname });
        }
        return;
      }

      serveStaticFile(webDir, pathname, res);
    } catch (err) {
      sendJson(res, 500, {
        error: "internal_error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  const wsHub = wsMod.attachWsHub(httpServer, store);

  const preferredPort = Number(process.env.AMOEBA_BRAIN_PORT || 48621);
  const listenOnPort = (port) =>
    new Promise((resolve, reject) => {
      httpServer.once("error", reject);
      httpServer.listen(port, "127.0.0.1", () => resolve());
    });

  try {
    await listenOnPort(preferredPort);
  } catch {
    await listenOnPort(0);
  }

  const addr = httpServer.address();
  const boundPort = typeof addr === "object" && addr ? addr.port : preferredPort;
  baseUrl = `http://127.0.0.1:${boundPort}`;

  return {
    baseUrl,
    async close() {
      wsHub.close();
      httpServer.closeAllConnections?.();
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}

let mainWindow = null;
let embeddedServer = null;

function createAppMenu() {
  const template = [
    {
      label: "File",
      submenu: [{ role: "quit" }],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "close" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow(baseUrl, iconPath) {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: "Amoeba OSS",
    backgroundColor: "#F8FAFC",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.origin === baseUrl || parsed.hostname === "github.com") {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            width: 640,
            height: 760,
            autoHideMenuBar: true,
            webPreferences: {
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          },
        };
      }
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        shell.openExternal(url);
      }
    } catch {
      // ignore invalid URL
    }
    return { action: "deny" };
  });

  mainWindow.loadURL(baseUrl);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    createAppMenu();
    const paths = resolveResourcePaths();
    embeddedServer = await startEmbeddedServer(paths);
    createWindow(embeddedServer.baseUrl, paths.iconPath);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0 && embeddedServer) {
        createWindow(embeddedServer.baseUrl, paths.iconPath);
      }
    });
  });

  app.on("before-quit", async () => {
    if (embeddedServer) {
      const srv = embeddedServer;
      embeddedServer = null;
      await srv.close();
    }
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
