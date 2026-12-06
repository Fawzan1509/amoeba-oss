import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import { spawn, spawnSync, execFile } from "node:child_process";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const appDir = path.join(rootDir, "app", "resources", "app");
const sharedPath = path.join(appDir, "amoeba-runtime", "node_modules", "@coord", "shared", "dist", "index.js");
const swarmSharedPath = path.join(appDir, "amoeba-runtime", "node_modules", "@coord", "shared", "dist", "swarm-contracts.js");
const wsModulePath = path.join(appDir, "amoeba-runtime", "node_modules", "ws", "index.js");

const require = createRequire(import.meta.url);
const { WebSocket } = require(wsModulePath);
const shared = await import(pathToFileURL(sharedPath).href);
const swarmShared = await import(pathToFileURL(swarmSharedPath).href);
const { startLocalBrainServer } = await import(pathToFileURL(path.join(rootDir, "brain", "server.mjs")).href);

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "amoeba-oss-test-"));
console.log("Running tests with isolated COORD_HOME:", tmpHome);

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

process.env.AMOEBA_OSS_OFFLINE_AUTH = "1";
const brain = await startLocalBrainServer({ host: "127.0.0.1", port: 0, coordHome: tmpHome });
const baseUrl = brain.url;
console.log("Test Local Brain started at", baseUrl);

async function api(method, reqPath, body, token) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  return { status: res.status, ok: res.ok, json };
}

try {
  let token = "";
  let userId = "";
  let workspaceId = "";
  let sessionId = "";
  let participantId = "";

  await test("Health check returns oss-local and protocol v4", async () => {
    const r = await api("GET", "/v1/health");
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
    assert.equal(r.json.mode, "oss-local");
    assert.equal(r.json.protocolVersion, 4);
  });

  await test("Password signup, verification, and signin work offline", async () => {
    const su = await api("POST", "/v1/auth/password/signup", {
      email: "tester@example.com",
      password: "a-very-strong-oss-password-123",
    });
    assert.equal(su.status, 200);
    assert.ok(su.json.challengeId);

    const vr = await api("POST", "/v1/auth/email/verify", {
      challengeId: su.json.challengeId,
      code: "000000",
    });
    assert.equal(vr.status, 200);
    assert.ok(vr.json.token);

    const si = await api("POST", "/v1/auth/password/signin", {
      email: "tester@example.com",
      password: "a-very-strong-oss-password-123",
    });
    assert.equal(si.status, 200);
    assert.ok(si.json.token);
  });

  await test("GitHub device flow and OAuth local consent complete cleanly", async () => {
    const dev = await api("POST", "/v1/auth/github/device", {});
    assert.equal(dev.status, 200);
    assert.ok(dev.json.deviceCode);
    const poll = await api("POST", "/v1/auth/github/device/poll", { deviceCode: dev.json.deviceCode });
    assert.equal(poll.status, 200);
    assert.ok(poll.json.token);
    token = poll.json.token;

    const oa = await api("POST", "/v1/auth/oauth/start", {
      provider: "github",
      purpose: "signin",
      codeChallenge: "challenge",
      returnTo: "http://127.0.0.1:9999/cb",
    });
    assert.equal(oa.status, 200);
    assert.ok(oa.json.attemptId);
    const fin = await api("POST", "/v1/auth/oauth/finish", { attemptId: oa.json.attemptId });
    assert.equal(fin.status, 200);
    assert.equal(fin.json.status, "complete");
    token = fin.json.token;
  });

  await test("/v1/me, onboarding progress, and builder-profile match @coord/shared contracts", async () => {
    const me = await api("GET", "/v1/me", undefined, token);
    assert.equal(me.status, 200);
    assert.ok(me.json.id);
    assert.ok(me.json.gitIdentity?.name);
    userId = me.json.id;

    const ob = await api("GET", "/v1/me/onboarding", undefined, token);
    assert.equal(ob.status, 200);
    shared.zOnboardingProgress.parse(ob.json);

    const putOb = await api("PUT", "/v1/me/onboarding", { completed: ["email", "github", "tourSeen"] }, token);
    assert.equal(putOb.status, 200);
    shared.zOnboardingProgress.parse(putOb.json);

    const bp = await api("GET", "/v1/me/builder-profile", undefined, token);
    assert.equal(bp.status, 200);
    shared.zBuilderProfileRes.parse(bp.json);
  });

  await test("Workspace CRUD, Board, and /v1/github/repos match @coord/shared contracts", async () => {
    const cw = await api("POST", "/v1/workspaces", {
      name: "Amoeba OSS Repo",
      repoRemoteUrl: "https://github.com/amoeba-oss/demo.git",
      defaultBranch: "main",
    }, token);
    assert.equal(cw.status, 200);
    shared.zWorkspaceCreateRes.parse(cw.json);
    workspaceId = cw.json.workspace.id;

    const repos = await api("GET", "/v1/github/repos", undefined, token);
    assert.equal(repos.status, 200);
    assert.ok(Array.isArray(repos.json.repos));

    const cb = await api("POST", `/v1/board?workspaceId=${encodeURIComponent(workspaceId)}`, {
      workspaceId,
      title: "Verify local Brain server",
      note: "All board items work locally",
    }, token);
    assert.equal(cb.status, 200);
    shared.zBoardItemRes.parse(cb.json);

    const lb = await api("GET", `/v1/board?workspaceId=${encodeURIComponent(workspaceId)}`, undefined, token);
    assert.equal(lb.status, 200);
    shared.zBoardListRes.parse(lb.json);

    // Verify Git Smart HTTP clone against /v1/workspaces/:id/git/
    const cloneDest = path.join(tmpHome, "cloned-ws");
    const cloneEnv = { ...process.env, NO_PROXY: "127.0.0.1,localhost", GIT_TERMINAL_PROMPT: "0" };
    delete cloneEnv.HTTP_PROXY;
    delete cloneEnv.http_proxy;
    delete cloneEnv.HTTPS_PROXY;
    delete cloneEnv.https_proxy;
    await execFileAsync("git", ["clone", `${baseUrl}/v1/workspaces/${workspaceId}/git/`, cloneDest], {
      env: cloneEnv,
      timeout: 10000,
      windowsHide: true,
    });
    assert.ok(fs.existsSync(path.join(cloneDest, "README.md")));
  });

  await test("Sessions, Plans, Transcripts, Locks, Turns, Swarm, and Context match schemas", async () => {
    const cs = await api("POST", "/v1/sessions", {
      workspaceId,
      title: "Build Open Source Variant",
      taskDescription: "Build Open Source Variant",
      branch: "main",
      machineId: "machine-1",
      agentKind: "amoeba",
      idempotencyKey: "ses-idem-1",
    }, token);
    assert.equal(cs.status, 200);
    shared.zRegisterSessionRes.parse(cs.json);
    sessionId = cs.json.session.id;
    participantId = cs.json.participantId;

    const gs = await api("GET", `/v1/sessions/${sessionId}`, undefined, token);
    assert.equal(gs.status, 200);
    shared.zGetSessionRes.parse(gs.json);

    const wsSessions = await api("GET", `/v1/workspaces/${workspaceId}/sessions`, undefined, token);
    assert.equal(wsSessions.status, 200);
    shared.zWorkspaceSessionsRes.parse(wsSessions.json);

    const plan = await api("POST", `/v1/sessions/${sessionId}/plan`, {
      title: "Implementation Plan",
      steps: [{ description: "Implement local Brain", files: ["brain/server.mjs"] }],
    }, token);
    assert.equal(plan.status, 200);
    assert.equal(plan.json.steps.length, 1);

    const turn = await api("POST", `/v1/sessions/${sessionId}/turns`, {
      sessionId,
      participantId,
      idempotencyKey: "turn-idem-1",
      agentKind: "amoeba",
    }, token);
    assert.equal(turn.status, 200);
    const turnId = turn.json.turn.id;

    const tr = await api("POST", "/v1/transcripts", {
      sessionId,
      participantId,
      chunks: [{ role: "assistant", content: "Local Brain responding cleanly.", ts: new Date().toISOString() }],
    }, token);
    assert.equal(tr.status, 200);
    shared.zAppendTranscriptRes.parse(tr.json);

    const endTurn = await api("PATCH", `/v1/turns/${turnId}`, { outcome: "completed" }, token);
    assert.equal(endTurn.status, 200);

    const locks = await api("POST", `/v1/sessions/${sessionId}/locks`, {
      participantId,
      paths: ["brain/server.mjs"],
    }, token);
    assert.equal(locks.status, 200);
    shared.zLocksRes.parse(locks.json);

    const ctxRes = await api("POST", "/v1/context", {
      workspaceId,
      participantId,
      prompt: "hello",
    }, token);
    assert.equal(ctxRes.status, 200);
    shared.zContextBlock.parse(ctxRes.json);

    const swarmCfg = await api("PUT", `/v1/sessions/${sessionId}/swarm`, {
      expectedRevision: 0,
      enabled: true,
      cap: 4,
      goal: { text: "Complete build", acceptance: ["All tests pass"] },
    }, token);
    assert.equal(swarmCfg.status, 200);
    swarmShared.zSwarmSnapshot.parse(swarmCfg.json);
  });

  await test("Managed models and billing satisfy client schemas", async () => {
    const models = await api("GET", "/v1/managed/models?rateCardVersion=2", undefined, token);
    assert.equal(models.status, 200);
    assert.ok(Array.isArray(models.json.models) && models.json.models.length > 0);

    const billing = await api("GET", "/v1/managed/billing", undefined, token);
    assert.equal(billing.status, 200);
    assert.equal(billing.json.mode, "oss");
  });

  await test("WebSocket /v1/ws subscribes and receives live workspace activity", async () => {
    const wsUrl = `${baseUrl.replace(/^http/, "ws")}/v1/ws`;
    const ws = new WebSocket(wsUrl, { headers: { authorization: `Bearer ${token}` } });

    const messages = [];
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WebSocket timeout")), 5000);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "subscribe", workspaceId, lastSeq: -1 }));
        ws.send(JSON.stringify({ type: "ping" }));
      });
      ws.on("message", async (raw) => {
        const msg = JSON.parse(raw.toString("utf8"));
        messages.push(msg);
        if (msg.type === "subscribed") {
          // Trigger an event after subscription
          await api("POST", `/v1/sessions/${sessionId}/title`, { title: "Updated via WS test" }, token);
          await api("POST", "/v1/transcripts", {
            sessionId,
            participantId,
            chunks: [{ role: "user", content: "Ping ws!", ts: new Date().toISOString() }],
          }, token);
        }
        if (messages.some((m) => m.type === "subscribed") && messages.some((m) => m.type === "pong") && messages.some((m) => m.type === "event")) {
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
  });

  await test("UI assets preserve production appearance without #brain-test-strip warning", async () => {
    const onb = fs.readFileSync(path.join(appDir, "out/vs/code/electron-browser/onboarding/onboarding.html"), "utf8");
    const mc = fs.readFileSync(path.join(appDir, "out/vs/code/electron-browser/onboarding/mission-control.html"), "utf8");
    assert.ok(!onb.includes("TEST SERVER — this window talks to"), "onboarding.html must not contain test server warning");
    assert.ok(!mc.includes("TEST SERVER — this window talks to"), "mission-control.html must not contain test server warning");
  });

  await test("Electron Amoeba.exe boots embedded Brain + UI cleanly in isolated COORD_HOME", async () => {
    const electronUserData = fs.mkdtempSync(path.join(os.tmpdir(), "amoeba-oss-ud-"));
    const electronCoordHome = fs.mkdtempSync(path.join(os.tmpdir(), "amoeba-oss-ch-"));
    const testPort = 49152 + Math.floor(Math.random() * 10000);
    const exePath = path.join(rootDir, "app", "Amoeba.exe");

    const child = spawn(exePath, ["--no-sandbox", "--disable-gpu", `--user-data-dir=${electronUserData}`, `--extensions-dir=${path.join(electronUserData, "extensions")}`], {
      env: {
        ...process.env,
        USERPROFILE: electronUserData,
        HOME: electronUserData,
        COORD_HOME: electronCoordHome,
        AMOEBA_BRAIN_PORT: String(testPort),
        DAEMON_PORT: String(testPort + 1),
        VSCODE_APPDATA: electronUserData,
      },
      stdio: "ignore",
      windowsHide: true,
    });

    let healthy = false;
    try {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        if (child.exitCode !== null) {
          throw new Error(`Amoeba.exe exited prematurely with code ${child.exitCode}`);
        }
        try {
          const r = await fetch(`http://127.0.0.1:${testPort}/v1/health`, { signal: AbortSignal.timeout(500) });
          if (r.ok) {
            const j = await r.json();
            if (j.mode === "oss-local") {
              healthy = true;
              break;
            }
          }
        } catch {
          // retry while Electron starts up
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      assert.ok(healthy, `Expected embedded Brain started by Amoeba.exe on port ${testPort} to respond healthy`);
      const cfgPath = path.join(electronCoordHome, "config.json");
      assert.ok(fs.existsSync(cfgPath), "Expected Amoeba.exe to write COORD_HOME/config.json");
      const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
      assert.equal(cfg.brainUrl, `http://127.0.0.1:${testPort}`);

      // Exercise end-to-end onboarding auth directly against the live Brain inside Amoeba.exe
      const devRes = await fetch(`http://127.0.0.1:${testPort}/v1/auth/github/device`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(devRes.status, 200);
      const devJson = await devRes.json();
      const pollRes = await fetch(`http://127.0.0.1:${testPort}/v1/auth/github/device/poll`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deviceCode: devJson.deviceCode }),
      });
      assert.equal(pollRes.status, 200);
      const pollJson = await pollRes.json();
      assert.ok(pollJson.token, "Expected live Amoeba.exe Brain to issue JWT");
    } finally {
      try {
        const daemonTokenPath = path.join(electronCoordHome, "daemon-token");
        if (fs.existsSync(daemonTokenPath)) {
          const dt = fs.readFileSync(daemonTokenPath, "utf8").trim();
          await fetch(`http://127.0.0.1:${testPort + 1}/shutdown`, {
            method: "POST",
            headers: { "x-coord-daemon-token": dt },
            signal: AbortSignal.timeout(500),
          }).catch(() => {});
        }
      } catch {}
      try {
        spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
      } catch {}
      await new Promise((r) => setTimeout(r, 300));
      try {
        fs.rmSync(electronUserData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch {}
      try {
        fs.rmSync(electronCoordHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch {}
    }
  });
} finally {
  await brain.close();
  fs.rmSync(tmpHome, { recursive: true, force: true });
}

if (process.exitCode && process.exitCode !== 0) {
  console.error(`\nTests failed after ${passed} passes.`);
} else {
  console.log(`\nAll ${passed} tests passed!`);
}
process.exit(process.exitCode || 0);
