import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { spawn, execFile } from "node:child_process";
import { sendJson } from "./utils.mjs";

function runGitPromise(args, cwd, { timeoutMs = 8000, input, extraEnv = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      args,
      {
        cwd,
        timeout: timeoutMs,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...extraEnv },
      },
      (err, stdout, stderr) => {
        if (err) reject(new Error(stderr || err.message));
        else resolve(stdout);
      }
    );
    if (input !== undefined) {
      child.stdin.end(input);
    }
  });
}

function pktLine(str) {
  const len = Buffer.byteLength(str, "utf8") + 4;
  return Buffer.from(len.toString(16).padStart(4, "0") + str, "utf8");
}

async function ensureBareRepo(store, ws) {
  const bareRoot = path.join(store.coordHome, "bare-repos");
  fs.mkdirSync(bareRoot, { recursive: true });
  const bareDir = path.join(bareRoot, `${ws.id.replace(/[^A-Za-z0-9._-]/g, "_")}.git`);
  if (fs.existsSync(path.join(bareDir, "HEAD"))) {
    return bareDir;
  }

  const rawBranch = String(ws.defaultBranch || "main").trim();
  const branch = /^[A-Za-z0-9._/-]+$/.test(rawBranch) && !rawBranch.startsWith("-") && !rawBranch.includes("..")
    ? rawBranch
    : "main";
  const remoteUrl = (ws.repoRemoteUrl || "").trim();
  const isSafeRemote = Boolean(remoteUrl) && !remoteUrl.startsWith("-");

  // If repoRemoteUrl is a local git repo or reachable remote, try bare-cloning it first
  const isLocalRemote = isSafeRemote && !/^https?:\/\//i.test(remoteUrl) && !/^git@/i.test(remoteUrl);
  if (isSafeRemote && (isLocalRemote || process.env.AMOEBA_OSS_OFFLINE_AUTH !== "1")) {
    try {
      const owner = Object.values(store.state.users).find((u) => u.githubToken);
      const cloneArgs = owner?.githubToken && /^https:\/\/github\.com\//i.test(remoteUrl)
        ? ["-c", `http.extraHeader=AUTHORIZATION: basic ${Buffer.from(`x-access-token:${owner.githubToken}`).toString("base64")}`, "clone", "--bare", "--", remoteUrl, bareDir]
        : ["clone", "--bare", "--", remoteUrl, bareDir];
      await runGitPromise(cloneArgs);
      if (fs.existsSync(path.join(bareDir, "HEAD"))) {
        return bareDir;
      }
    } catch {
      // Fall back to initializing a fresh local bare repo with an initial commit
      try {
        fs.rmSync(bareDir, { recursive: true, force: true });
      } catch {}
    }
  }

  await runGitPromise(["init", "--bare", "-b", branch, "--", bareDir]);

  // Seed an initial commit directly via git plumbing (no temp dir or sh.exe required)
  const blobSha = (await runGitPromise(["--git-dir", bareDir, "hash-object", "-w", "--stdin"], undefined, {
    input: `# ${ws.name}\n`,
  })).trim();
  const treeSha = (await runGitPromise(["--git-dir", bareDir, "mktree"], undefined, {
    input: `100644 blob ${blobSha}\tREADME.md\n`,
  })).trim();
  const commitSha = (await runGitPromise(["--git-dir", bareDir, "commit-tree", treeSha, "-m", "Initial commit"], undefined, {
    extraEnv: {
      GIT_AUTHOR_NAME: "Amoeba OSS",
      GIT_AUTHOR_EMAIL: "local@amoeba-oss.local",
      GIT_COMMITTER_NAME: "Amoeba OSS",
      GIT_COMMITTER_EMAIL: "local@amoeba-oss.local",
    },
  })).trim();
  await runGitPromise(["--git-dir", bareDir, "update-ref", `refs/heads/${branch}`, commitSha]);
  await runGitPromise(["--git-dir", bareDir, "symbolic-ref", "HEAD", `refs/heads/${branch}`]);

  return bareDir;
}

export async function handleGitHttp(ctx) {
  const { req, res, pathname, url, store } = ctx;
  const match = /^\/v1\/workspaces\/([^/]+)\/git\/(info\/refs|git-upload-pack|git-receive-pack)$/.exec(pathname);
  if (!match) return false;

  const workspaceId = decodeURIComponent(match[1]);
  const endpoint = match[2];
  const ws = store.state.workspaces[workspaceId];
  if (!ws) {
    sendJson(res, 404, { error: "workspace not found" });
    return true;
  }

  const bareDir = await ensureBareRepo(store, ws);

  if (req.method === "GET" && endpoint === "info/refs") {
    const service = url.searchParams.get("service");
    if (service !== "git-upload-pack" && service !== "git-receive-pack") {
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("Unsupported service");
      return true;
    }

    const subCmd = service.slice(4); // upload-pack | receive-pack
    res.writeHead(200, {
      "content-type": `application/x-${service}-advertisement`,
      "cache-control": "no-cache",
    });
    res.write(pktLine(`# service=${service}\n`));
    res.write(Buffer.from("0000"));

    const child = spawn("git", [subCmd, "--stateless-rpc", "--advertise-refs", bareDir], {
      windowsHide: true,
    });
    child.stdout.pipe(res);
    child.on("error", () => {
      if (!res.writableEnded) res.end();
    });
    return true;
  }

  if (req.method === "POST" && (endpoint === "git-upload-pack" || endpoint === "git-receive-pack")) {
    const service = endpoint;
    const subCmd = service.slice(4); // upload-pack | receive-pack
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    let bodyBuf = Buffer.concat(chunks);
    const encoding = String(req.headers["content-encoding"] || "").toLowerCase();
    if (encoding === "gzip" && bodyBuf.length > 0) {
      bodyBuf = zlib.gunzipSync(bodyBuf);
    }

    res.writeHead(200, {
      "content-type": `application/x-${service}-result`,
      "cache-control": "no-cache",
    });

    const child = spawn("git", [subCmd, "--stateless-rpc", bareDir], {
      windowsHide: true,
    });
    child.stdin.end(bodyBuf);
    child.stdout.pipe(res);
    child.on("error", () => {
      if (!res.writableEnded) res.end();
    });
    return true;
  }

  return false;
}
