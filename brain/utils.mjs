import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export function nowIso(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString();
}

export function newId(prefix = "") {
  const raw = crypto.randomUUID();
  return prefix ? `${prefix}_${raw}` : raw;
}

export function randomTokenHex(bytes = 24) {
  return crypto.randomBytes(bytes).toString("hex");
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password, stored) {
  if (typeof stored !== "string" || !stored.includes(":")) return false;
  const [salt, hashHex] = stored.split(":");
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function signJwt(payload, secret) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify({
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 30 * 24 * 3600,
    ...payload,
  })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

export function verifyJwt(token, secret) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto.createHmac("sha256", secret).update(`${header}.${body}`).digest();
  const actual = Buffer.from(sig, "base64url");
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof parsed.exp === "number" && parsed.exp * 1000 < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function readBodyJson(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("Request body too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
    req.on("error", reject);
  });
}

export function sendJson(res, status, data, extraHeaders = {}) {
  if (status === 204) {
    res.writeHead(204, { "cache-control": "no-store", ...extraHeaders });
    res.end();
    return;
  }
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

export function sendHtml(res, status, html) {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(html);
}

export function execGit(args, cwd) {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, timeout: 4000, windowsHide: true }, (err, stdout) => {
      if (err) resolve(null);
      else resolve(stdout.trim());
    });
  });
}

export async function readLocalGitIdentity() {
  const name = (await execGit(["config", "--global", "user.name"])) || os.userInfo().username || "Developer";
  const email = (await execGit(["config", "--global", "user.email"])) || `${name.toLowerCase().replace(/[^a-z0-9]/g, "") || "dev"}@localhost`;
  return { name, email };
}

export async function scanLocalGitRepositories(extraRoots = []) {
  const home = os.homedir();
  const roots = [...new Set([
    ...extraRoots,
    process.cwd(),
    path.join(home, "Downloads"),
    path.join(home, "Documents"),
    path.join(home, "Projects"),
    path.join(home, "src"),
    path.join(home, "code"),
    path.join(home, "repos"),
    path.join(home, "workspace"),
  ])].filter((dir) => {
    try {
      return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });

  const found = [];
  const seen = new Set();
  const deadline = Date.now() + 2500;

  const inspectDir = async (dir) => {
    if (Date.now() > deadline || found.length >= 25) return;
    const resolved = path.resolve(dir);
    if (seen.has(resolved)) return;
    seen.add(resolved);
    if (!fs.existsSync(path.join(resolved, ".git"))) return;
    const remote = (await execGit(["remote", "get-url", "origin"], resolved)) || resolved;
    const branch = (await execGit(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], resolved))?.replace(/^origin\//, "")
      || (await execGit(["rev-parse", "--abbrev-ref", "HEAD"], resolved))
      || "main";
    const name = path.basename(resolved);
    const fullNameMatch = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?$/i.exec(remote);
    const fullName = fullNameMatch ? fullNameMatch[1] : `local/${name}`;
    found.push({
      id: Math.abs(sha256Hex(resolved).slice(0, 8).split("").reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)),
      name,
      fullName,
      private: false,
      defaultBranch: branch === "HEAD" ? "main" : branch,
      cloneUrl: remote,
      localPath: resolved,
      htmlUrl: remote.startsWith("http") ? remote : `file://${resolved}`,
      description: `Local repository at ${resolved}`,
    });
  };

  for (const root of roots) {
    await inspectDir(root);
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "_extracted") continue;
        await inspectDir(path.join(root, entry.name));
      }
    } catch {
      // ignore permission errors on individual folders
    }
  }

  return found;
}
