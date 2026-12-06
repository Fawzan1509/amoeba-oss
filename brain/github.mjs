import { execFile } from "node:child_process";

const DEFAULT_GITHUB_CLIENT_ID = "178c6fc778ccc68e1d6a"; // GitHub CLI public OAuth app supporting Device Flow

export function getGithubClientId() {
  return (process.env.AMOEBA_GITHUB_CLIENT_ID || DEFAULT_GITHUB_CLIENT_ID).trim();
}

export function getGithubWebOAuthConfig() {
  const clientId = (process.env.GITHUB_CLIENT_ID || "").trim();
  const clientSecret = (process.env.GITHUB_CLIENT_SECRET || "").trim();
  return {
    clientId,
    clientSecret,
    configured: Boolean(clientId && clientSecret),
  };
}

export function buildGithubAuthorizeUrl({ clientId, redirectUri, state, scope = "read:user user:email repo" }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope,
    state,
  });
  return `https://github.com/login/oauth/authorize?${params.toString()}`;
}

export async function exchangeGithubWebCode({ clientId, clientSecret, code, redirectUri }) {
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "user-agent": "Amoeba-OSS/0.1.53",
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `GitHub token exchange failed (${res.status})`);
  }
  return {
    accessToken: data.access_token,
    scope: data.scope || "",
    tokenType: data.token_type || "bearer",
  };
}

export function isOfflineAuthForced() {
  return process.env.AMOEBA_OSS_OFFLINE_AUTH === "1";
}

export function readGhCliToken() {
  return new Promise((resolve) => {
    execFile("gh", ["auth", "token"], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      if (err) resolve(null);
      else {
        const tok = stdout.trim();
        resolve(tok || null);
      }
    });
  });
}

export async function startGithubDeviceFlow() {
  const res = await fetch("https://github.com/login/device/code", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "user-agent": "Amoeba-OSS/0.1.53",
    },
    body: JSON.stringify({
      client_id: getGithubClientId(),
      scope: "repo read:user user:email",
    }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json();
  if (!res.ok || !data.device_code || !data.user_code) {
    throw new Error(data.error_description || data.error || `GitHub device flow failed (${res.status})`);
  }
  return {
    deviceCode: data.device_code,
    userCode: data.user_code,
    verificationUri: data.verification_uri || "https://github.com/login/device",
    interval: typeof data.interval === "number" && data.interval >= 1 ? data.interval : 5,
    expiresIn: typeof data.expires_in === "number" ? data.expires_in : 900,
  };
}

export async function pollGithubDeviceToken(deviceCode) {
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "user-agent": "Amoeba-OSS/0.1.53",
    },
    body: JSON.stringify({
      client_id: getGithubClientId(),
      device_code: deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json();
  if (data.access_token) {
    return { status: "complete", accessToken: data.access_token };
  }
  if (data.error === "authorization_pending" || data.error === "slow_down") {
    return { status: "pending", error: data.error };
  }
  return { status: "error", error: data.error || "access_denied", message: data.error_description };
}

export async function fetchGithubUser(accessToken) {
  const headers = {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${accessToken}`,
    "user-agent": "Amoeba-OSS/0.1.53",
  };
  const res = await fetch("https://api.github.com/user", { headers, signal: AbortSignal.timeout(8000) });
  if (!res.ok) {
    throw new Error(`GitHub user lookup failed (${res.status})`);
  }
  const user = await res.json();
  let email = user.email || null;
  if (!email) {
    try {
      const emRes = await fetch("https://api.github.com/user/emails", { headers, signal: AbortSignal.timeout(6000) });
      if (emRes.ok) {
        const emails = await emRes.json();
        const primary = Array.isArray(emails) ? emails.find((e) => e.primary && e.verified) || emails[0] : null;
        if (primary?.email) email = primary.email;
      }
    } catch {}
  }
  return {
    githubId: user.id,
    login: user.login,
    name: user.name || user.login,
    email,
    avatarUrl: user.avatar_url || null,
  };
}

export async function fetchGithubRepos(accessToken) {
  const res = await fetch("https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member", {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${accessToken}`,
      "user-agent": "Amoeba-OSS/0.1.53",
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`GitHub repos fetch failed (${res.status})`);
  }
  const repos = await res.json();
  if (!Array.isArray(repos)) return [];
  return repos.map((r) => ({
    id: r.id,
    name: r.name,
    fullName: r.full_name,
    private: !!r.private,
    defaultBranch: r.default_branch || "main",
    cloneUrl: r.clone_url,
    htmlUrl: r.html_url,
    description: r.description || "",
  }));
}

export async function createGithubRepo(accessToken, name, isPrivate) {
  const res = await fetch("https://api.github.com/user/repos", {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      authorization: `Bearer ${accessToken}`,
      "user-agent": "Amoeba-OSS/0.1.53",
    },
    body: JSON.stringify({
      name,
      private: !!isPrivate,
      auto_init: true,
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.message || `GitHub repo creation failed (${res.status})`);
    err.statusCode = res.status;
    throw err;
  }
  return {
    id: data.id,
    name: data.name,
    fullName: data.full_name,
    private: !!data.private,
    defaultBranch: data.default_branch || "main",
    cloneUrl: data.clone_url,
    htmlUrl: data.html_url,
  };
}
