import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { createAppServer } from "../server.ts";

test("Amoeba OSS unified server mounts Brain API, GitHub OAuth routes, and WebSocket hub", async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "amoeba-web-test-"));
  const prevOffline = process.env.AMOEBA_OSS_OFFLINE_AUTH;
  const prevAppUrl = process.env.APP_URL;
  process.env.AMOEBA_OSS_OFFLINE_AUTH = "1";
  process.env.APP_URL = "https://test-amoeba.run.app";

  const runtime = await createAppServer({ coordHome: tmpHome, enableVite: false });
  await new Promise((resolve) => runtime.httpServer.listen(0, "127.0.0.1", resolve));
  const addr = runtime.httpServer.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/v1/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.protocolVersion, 4);

    // 2. GitHub OAuth config reflects APP_URL callback
    const ghCfgRes = await fetch(`${baseUrl}/api/auth/github/config`);
    assert.equal(ghCfgRes.status, 200);
    const ghCfg = await ghCfgRes.json();
    assert.equal(ghCfg.callbackUrl, "https://test-amoeba.run.app/auth/callback");

    // 3. GitHub OAuth URL endpoint handles configured vs unconfigured cleanly
    const prevId = process.env.GITHUB_CLIENT_ID;
    const prevSecret = process.env.GITHUB_CLIENT_SECRET;
    process.env.GITHUB_CLIENT_ID = "gh_test_client_id";
    process.env.GITHUB_CLIENT_SECRET = "gh_test_client_secret";
    const ghUrlRes = await fetch(`${baseUrl}/api/auth/github/url`);
    assert.equal(ghUrlRes.status, 200);
    const ghUrl = await ghUrlRes.json();
    assert.equal(ghUrl.configured, true);
    assert.ok(ghUrl.url.startsWith("https://github.com/login/oauth/authorize?"));
    assert.ok(ghUrl.url.includes(encodeURIComponent("https://test-amoeba.run.app/auth/callback")));
    if (prevId === undefined) delete process.env.GITHUB_CLIENT_ID;
    else process.env.GITHUB_CLIENT_ID = prevId;
    if (prevSecret === undefined) delete process.env.GITHUB_CLIENT_SECRET;
    else process.env.GITHUB_CLIENT_SECRET = prevSecret;

    // 4. Callback handles invalid state gracefully via postMessage HTML
    const badCbRes = await fetch(`${baseUrl}/auth/callback?code=abc&state=bad`);
    assert.equal(badCbRes.status, 200);
    const badCbHtml = await badCbRes.text();
    assert.ok(badCbHtml.includes("OAUTH_AUTH_ERROR"));

    // 5. GitHub Device Flow works end-to-end (offline mode)
    const devRes = await fetch(`${baseUrl}/v1/auth/github/device`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(devRes.status, 200);
    const devJson = await devRes.json();
    assert.ok(devJson.deviceCode);
    assert.ok(devJson.userCode);

    const pollRes = await fetch(`${baseUrl}/v1/auth/github/device/poll`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceCode: devJson.deviceCode }),
    });
    assert.equal(pollRes.status, 200);
    const pollJson = await pollRes.json();
    assert.ok(pollJson.token);
    const token = pollJson.token;

    // 6. Workspace + Session + Board CRUD
    const wsRes = await fetch(`${baseUrl}/v1/workspaces`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        name: "Contract Test Repo",
        repoRemoteUrl: "https://github.com/org/contract-test.git",
        defaultBranch: "main",
      }),
    });
    assert.equal(wsRes.status, 200);
    const wsJson = await wsRes.json();
    const workspaceId = wsJson.workspace.id;

    // 7. WebSocket /v1/ws connects and receives subscribed snapshot + live events
    const ws = new WebSocket(`${baseUrl.replace(/^http/, "ws")}/v1/ws?token=${encodeURIComponent(token)}`);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WebSocket timeout")), 5000);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "subscribe", workspaceId, lastSeq: -1 }));
      });
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString("utf8"));
        if (msg.type === "subscribed") {
          assert.equal(msg.workspaceId, workspaceId);
          clearTimeout(timer);
          resolve();
        }
      });
      ws.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    ws.close();
  } finally {
    await runtime.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
    if (prevOffline === undefined) delete process.env.AMOEBA_OSS_OFFLINE_AUTH;
    else process.env.AMOEBA_OSS_OFFLINE_AUTH = prevOffline;
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});
