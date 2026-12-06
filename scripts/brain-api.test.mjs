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

    // 4. Callback escapes untrusted HTML in error_description and handles invalid state
    const xssPayload = "<script>alert(1)</script>";
    const xssCbRes = await fetch(
      `${baseUrl}/auth/callback?error=access_denied&error_description=${encodeURIComponent(xssPayload)}`
    );
    assert.equal(xssCbRes.status, 200);
    const xssCbHtml = await xssCbRes.text();
    assert.ok(!xssCbHtml.includes(xssPayload), "Expected raw script tag to be escaped");
    assert.ok(xssCbHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));

    const badCbRes = await fetch(`${baseUrl}/auth/callback?code=abc&state=bad`);
    assert.equal(badCbRes.status, 200);
    const badCbHtml = await badCbRes.text();
    assert.ok(badCbHtml.includes("OAUTH_AUTH_ERROR"));

    // 5. Local consent rejects untrusted external returnTo redirects
    const badRedirectRes = await fetch(
      `${baseUrl}/v1/auth/oauth/local-consent?attempt=oauth_test&completion=comp_test&returnTo=${encodeURIComponent("https://evil.example/steal")}`,
      { redirect: "manual" }
    );
    assert.equal(badRedirectRes.status, 400);

    // 6. Email verification rejects wrong verification code and accepts matching code
    const signupRes = await fetch(`${baseUrl}/v1/auth/password/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "member-a@example.com", password: "super-strong-pass-123" }),
    });
    assert.equal(signupRes.status, 200);
    const signupJson = await signupRes.json();
    assert.ok(signupJson.challengeId);
    assert.ok(signupJson.localDevCode);

    const badCodeRes = await fetch(`${baseUrl}/v1/auth/email/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeId: signupJson.challengeId, code: "000000" }),
    });
    assert.equal(badCodeRes.status, 400);

    const goodCodeRes = await fetch(`${baseUrl}/v1/auth/email/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        challengeId: signupJson.challengeId,
        code: signupJson.localDevCode,
      }),
    });
    assert.equal(goodCodeRes.status, 200);
    const userAToken = (await goodCodeRes.json()).token;
    assert.ok(userAToken);

    // 7. GitHub Device Flow works end-to-end (offline mode) as a second user (User B)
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

    // 8. Workspace + Session + Plan preservation + Board + Memory CRUD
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

    // Create a session and verify appending a plan step preserves completed step statuses
    const sesRes = await fetch(`${baseUrl}/v1/sessions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        workspaceId,
        title: "Plan Preservation Test",
        branch: "main",
      }),
    });
    assert.equal(sesRes.status, 200);
    const sessionId = (await sesRes.json()).session.id;

    const initPlanRes = await fetch(`${baseUrl}/v1/sessions/${sessionId}/plan`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        steps: [{ description: "Step 1", files: ["a.ts"] }],
      }),
    });
    assert.equal(initPlanRes.status, 200);
    const step1 = (await initPlanRes.json()).steps[0];

    const markDoneRes = await fetch(`${baseUrl}/v1/sessions/${sessionId}/plan/steps/${step1.id}`, {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ status: "done" }),
    });
    assert.equal(markDoneRes.status, 200);

    const appendPlanRes = await fetch(`${baseUrl}/v1/sessions/${sessionId}/plan`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        steps: [
          { id: step1.id, description: step1.description, files: step1.files, status: "done" },
          { description: "Step 2", files: ["b.ts"] },
        ],
      }),
    });
    assert.equal(appendPlanRes.status, 200);
    const updatedSteps = (await appendPlanRes.json()).steps;
    assert.equal(updatedSteps.length, 2);
    assert.equal(updatedSteps[0].id, step1.id);
    assert.equal(updatedSteps[0].status, "done");
    assert.equal(updatedSteps[1].status, "unstarted");

    // Create board item & memory and verify non-member User A gets 403
    const boardRes = await fetch(`${baseUrl}/v1/board`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ workspaceId, title: "Private Board Item" }),
    });
    assert.equal(boardRes.status, 200);
    const boardItemId = (await boardRes.json()).item.id;

    const memRes = await fetch(`${baseUrl}/v1/memories`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ workspaceId, body: "Private Workspace Note" }),
    });
    assert.equal(memRes.status, 200);
    const memId = (await memRes.json()).memory.id;

    const crossBoardPatch = await fetch(`${baseUrl}/v1/board/${boardItemId}`, {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${userAToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ status: "done" }),
    });
    assert.equal(crossBoardPatch.status, 403);

    const crossSessionGet = await fetch(`${baseUrl}/v1/sessions/${sessionId}`, {
      headers: { authorization: `Bearer ${userAToken}` },
    });
    assert.equal(crossSessionGet.status, 403);

    const crossMemDelete = await fetch(`${baseUrl}/v1/memories/${memId}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${userAToken}` },
    });
    assert.equal(crossMemDelete.status, 403);

    // 9. WebSocket /v1/ws connects for valid token and rejects revoked token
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

    // Sign out User A and verify revoked token is rejected on WebSocket upgrade
    const signoutRes = await fetch(`${baseUrl}/v1/auth/signout`, {
      method: "POST",
      headers: { authorization: `Bearer ${userAToken}` },
    });
    assert.equal(signoutRes.status, 200);

    await assert.rejects(
      () =>
        new Promise((resolve, reject) => {
          const revokedWs = new WebSocket(
            `${baseUrl.replace(/^http/, "ws")}/v1/ws?token=${encodeURIComponent(userAToken)}`
          );
          revokedWs.on("open", () => {
            revokedWs.close();
            resolve();
          });
          revokedWs.on("unexpected-response", (_req, res) => {
            reject(new Error(`HTTP ${res.statusCode}`));
          });
          revokedWs.on("error", reject);
        }),
      /401/
    );
  } finally {
    await runtime.close();
    fs.rmSync(tmpHome, { recursive: true, force: true });
    if (prevOffline === undefined) delete process.env.AMOEBA_OSS_OFFLINE_AUTH;
    else process.env.AMOEBA_OSS_OFFLINE_AUTH = prevOffline;
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
  }
});

test("Windows desktop app files and PWA icon assets are present", () => {
  const requiredFiles = [
    "public/icon.svg",
    "public/apple-touch-icon.png",
    "public/pwa-192x192.png",
    "public/pwa-512x512.png",
    "public/pwa-maskable-512x512.png",
    "desktop/package.json",
    "desktop/main.mjs",
    "desktop/preload.mjs",
    "launch.ps1",
    "scripts/build-windows.ps1",
  ];
  for (const rel of requiredFiles) {
    assert.ok(fs.existsSync(rel), `Expected ${rel} to exist`);
  }
});
