import crypto from "node:crypto";
import {
  newId,
  nowIso,
  hashPassword,
  verifyPassword,
  signJwt,
  sha256Hex,
  readBodyJson,
  sendJson,
  sendHtml,
  readLocalGitIdentity,
} from "../utils.mjs";
import {
  isOfflineAuthForced,
  readGhCliToken,
  startGithubDeviceFlow,
  pollGithubDeviceToken,
  fetchGithubUser,
} from "../github.mjs";

export function issueTokenForUser(store, user) {
  return signJwt(
    {
      sub: user.id,
      email: user.email ?? null,
      githubLogin: user.githubLogin ?? null,
    },
    store.state.jwtSecret
  );
}

export async function authenticateRequest(req, store) {
  const auth = req.headers.authorization;
  if (typeof auth !== "string" || !auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  if (store.state.revokedTokens[tokenHash]) return null;
  const payload = await import("../utils.mjs").then((m) => m.verifyJwt(token, store.state.jwtSecret));
  if (!payload || typeof payload.sub !== "string") return null;
  const user = store.state.users[payload.sub];
  if (!user) return null;
  return { user, token, tokenHash };
}

function buildAuthMethods(user) {
  const methods = [];
  if (user.githubLinked) methods.push("github");
  if (user.googleLinked) methods.push("google");
  if (user.email && user.passwordHash) methods.push("password");
  if (user.email) methods.push("email");
  return methods.length > 0 ? methods : ["local"];
}

function buildMePayload(user, gitIdentity) {
  const git = gitIdentity || { name: user.displayName || "Developer", email: user.email || "dev@localhost" };
  return {
    id: user.id,
    orgId: user.orgId || user.id,
    email: user.email ?? null,
    emailVerified: !!user.emailVerified,
    name: user.displayName || user.name || user.email || "Developer",
    displayName: user.displayName || user.name || user.email || "Developer",
    githubLogin: user.githubLogin ?? null,
    avatarUrl: user.avatarUrl ?? null,
    gitConnected: user.gitConnected !== false,
    authenticationMethods: buildAuthMethods(user),
    git,
    gitIdentity: git,
    steeringConsent: user.steeringConsent ?? null,
    errorReportingEnabled: !!user.errorReportingEnabled,
  };
}

export async function handleAuthRoutes(ctx) {
  const { req, res, pathname, url, store, brainBaseUrl } = ctx;
  const method = req.method;

  // --- /v1/auth/github/device ---
  if (method === "POST" && pathname === "/v1/auth/github/device") {
    if (!isOfflineAuthForced()) {
      try {
        const gh = await startGithubDeviceFlow();
        const deviceCode = newId("dev");
        store.state.deviceCodes[deviceCode] = {
          deviceCode,
          githubDeviceCode: gh.deviceCode,
          userCode: gh.userCode,
          interval: gh.interval,
          status: "pending",
          createdAt: nowIso(),
          expiresAt: Date.now() + gh.expiresIn * 1000,
        };
        store.save();
        sendJson(res, 200, {
          deviceCode,
          userCode: gh.userCode,
          verificationUri: gh.verificationUri,
          interval: gh.interval,
          expiresIn: gh.expiresIn,
        });
        return true;
      } catch {
        // Fall through to local/gh fallback if GitHub is unreachable
      }
    }

    const deviceCode = newId("dev");
    const userCode = `${crypto.randomBytes(2).toString("hex").toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    store.state.deviceCodes[deviceCode] = {
      deviceCode,
      userCode,
      interval: 1,
      status: "approved",
      createdAt: nowIso(),
      expiresAt: Date.now() + 15 * 60 * 1000,
    };
    store.save();
    sendJson(res, 200, {
      deviceCode,
      userCode,
      verificationUri: `${brainBaseUrl}/v1/auth/github/device/approve?code=${encodeURIComponent(userCode)}`,
      interval: 1,
      expiresIn: 900,
    });
    return true;
  }

  if (method === "GET" && pathname === "/v1/auth/github/device/approve") {
    sendHtml(
      res,
      200,
      `<!doctype html><html><body style="font-family:sans-serif;background:#111;color:#eee;padding:40px;text-align:center"><h2>Amoeba OSS GitHub Device Flow Approved</h2><p>You can return to Amoeba now.</p></body></html>`
    );
    return true;
  }

  if (method === "POST" && pathname === "/v1/auth/github/device/poll") {
    const body = await readBodyJson(req);
    const entry = store.state.deviceCodes[body.deviceCode];
    if (!entry || entry.expiresAt < Date.now()) {
      sendJson(res, 400, { error: "expired_token" });
      return true;
    }

    if (entry.githubDeviceCode) {
      const polled = await pollGithubDeviceToken(entry.githubDeviceCode);
      if (polled.status === "pending") {
        sendJson(res, 400, { error: polled.error || "authorization_pending" });
        return true;
      }
      if (polled.status === "error") {
        sendJson(res, 400, { error: polled.error || "access_denied" });
        return true;
      }
      const ghUser = await fetchGithubUser(polled.accessToken);
      const user = store.ensureDefaultLocalUser();
      user.githubToken = polled.accessToken;
      user.githubLogin = ghUser.login;
      user.displayName = ghUser.name || ghUser.login;
      user.name = ghUser.name || ghUser.login;
      if (ghUser.email) user.email = ghUser.email;
      if (ghUser.avatarUrl) user.avatarUrl = ghUser.avatarUrl;
      user.githubLinked = true;
      user.gitConnected = true;
      delete store.state.deviceCodes[body.deviceCode];
      store.save();
      const token = issueTokenForUser(store, user);
      sendJson(res, 200, { token, user: buildMePayload(user) });
      return true;
    }

    const user = store.ensureDefaultLocalUser();
    if (!user.githubToken && !isOfflineAuthForced()) {
      const cliTok = await readGhCliToken();
      if (cliTok) {
        try {
          const ghUser = await fetchGithubUser(cliTok);
          user.githubToken = cliTok;
          user.githubLogin = ghUser.login;
          user.displayName = ghUser.name || ghUser.login;
          if (ghUser.avatarUrl) user.avatarUrl = ghUser.avatarUrl;
        } catch {}
      }
    }
    user.githubLinked = true;
    user.gitConnected = true;
    store.save();
    const token = issueTokenForUser(store, user);
    sendJson(res, 200, { token, user: buildMePayload(user) });
    return true;
  }

  // --- /v1/auth/oauth/* ---
  if (method === "POST" && pathname === "/v1/auth/oauth/start") {
    const body = await readBodyJson(req);
    const provider = body.provider === "google" ? "google" : "github";
    const purpose = body.purpose || "signin";
    const attemptId = newId("oauth");
    const completion = crypto.randomBytes(32).toString("base64url");
    const expiresAt = nowIso(10 * 60 * 1000);

    if (provider === "github" && !isOfflineAuthForced()) {
      try {
        const gh = await startGithubDeviceFlow();
        const ghExpiresAt = nowIso(gh.expiresIn * 1000);
        store.state.oauthAttempts[attemptId] = {
          attemptId,
          provider,
          purpose,
          codeChallenge: body.codeChallenge,
          returnTo: body.returnTo,
          githubDeviceCode: gh.deviceCode,
          status: "pending",
          expiresAt: ghExpiresAt,
        };
        store.save();
        sendJson(res, 200, {
          attemptId,
          authorizationUrl: gh.verificationUri,
          expiresAt: ghExpiresAt,
          userCode: gh.userCode,
          interval: gh.interval,
        });
        return true;
      } catch {
        // Fall back to local consent if GitHub device flow is unreachable
      }
    }

    store.state.oauthAttempts[attemptId] = {
      attemptId,
      provider,
      purpose,
      codeChallenge: body.codeChallenge,
      returnTo: body.returnTo,
      completion,
      status: "complete",
      expiresAt,
    };
    store.save();

    const authorizationUrl = `${brainBaseUrl}/v1/auth/oauth/local-consent?attempt=${encodeURIComponent(attemptId)}&returnTo=${encodeURIComponent(body.returnTo || "")}&completion=${encodeURIComponent(completion)}`;
    sendJson(res, 200, {
      attemptId,
      authorizationUrl,
      expiresAt,
      ...(provider === "github" ? { userCode: "LOCAL-OSS1", interval: 1 } : {}),
    });
    return true;
  }

  if (method === "GET" && pathname === "/v1/auth/oauth/local-consent") {
    const returnTo = url.searchParams.get("returnTo");
    const attempt = url.searchParams.get("attempt");
    const completion = url.searchParams.get("completion");
    if (returnTo && attempt && completion) {
      let target;
      try {
        target = new URL(returnTo);
      } catch {
        sendJson(res, 400, { error: "invalid_return_to" });
        return true;
      }
      let brainHost = "";
      try {
        brainHost = new URL(brainBaseUrl).hostname;
      } catch {
        brainHost = "";
      }
      const allowedProtocol = target.protocol === "http:" || target.protocol === "https:";
      const allowedHost =
        target.hostname === "localhost" ||
        target.hostname === "127.0.0.1" ||
        (brainHost && target.hostname === brainHost);
      if (!allowedProtocol || !allowedHost) {
        sendJson(res, 400, { error: "untrusted_return_to" });
        return true;
      }
      target.searchParams.set("attempt", attempt);
      target.searchParams.set("completion", completion);
      res.writeHead(302, { Location: target.toString(), "cache-control": "no-store" });
      res.end();
      return true;
    }
    sendHtml(res, 200, "<!doctype html><html><body><h2>Local OAuth Completed</h2><p>Return to Amoeba.</p></body></html>");
    return true;
  }

  if (method === "POST" && pathname === "/v1/auth/oauth/finish") {
    const body = await readBodyJson(req);
    const attempt = store.state.oauthAttempts[body.attemptId];
    if (!attempt) {
      sendJson(res, 404, { error: "attempt_not_found" });
      return true;
    }
    const authCtx = await authenticateRequest(req, store);
    const user = authCtx?.user || store.ensureDefaultLocalUser();

    if (attempt.githubDeviceCode) {
      const polled = await pollGithubDeviceToken(attempt.githubDeviceCode);
      if (polled.status === "pending") {
        sendJson(res, 200, { status: "pending" });
        return true;
      }
      if (polled.status === "error") {
        delete store.state.oauthAttempts[body.attemptId];
        store.save();
        sendJson(res, 400, { error: polled.error || "access_denied", message: polled.message });
        return true;
      }
      const ghUser = await fetchGithubUser(polled.accessToken);
      user.githubToken = polled.accessToken;
      user.githubLogin = ghUser.login;
      user.displayName = ghUser.name || ghUser.login;
      user.name = ghUser.name || ghUser.login;
      if (ghUser.email) user.email = ghUser.email;
      if (ghUser.avatarUrl) user.avatarUrl = ghUser.avatarUrl;
      user.githubLinked = true;
      user.gitConnected = true;
      delete store.state.oauthAttempts[body.attemptId];
      store.save();
      const token = issueTokenForUser(store, user);
      sendJson(res, 200, {
        status: "complete",
        ...(attempt.purpose === "signin" ? { token } : {}),
      });
      return true;
    }

    if (attempt.provider === "github") {
      user.githubLinked = true;
      user.gitConnected = true;
    }
    if (attempt.provider === "google") {
      user.googleLinked = true;
    }
    store.save();
    const token = issueTokenForUser(store, user);
    delete store.state.oauthAttempts[body.attemptId];
    store.save();
    sendJson(res, 200, {
      status: "complete",
      ...(attempt.purpose === "signin" ? { token } : {}),
    });
    return true;
  }

  if (method === "POST" && pathname === "/v1/auth/oauth/cancel") {
    const body = await readBodyJson(req);
    const attempt = store.state.oauthAttempts[body.attemptId];
    if (attempt) {
      delete store.state.oauthAttempts[body.attemptId];
      store.save();
    }
    sendJson(res, 200, { status: "cancelled" });
    return true;
  }

  // --- Email / Password ---
  if (method === "POST" && pathname === "/v1/auth/password/signup") {
    const body = await readBodyJson(req);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!email || !password || [...password].length < 15 || [...password].length > 128) {
      sendJson(res, 400, { error: "invalid_password" });
      return true;
    }
    const existing = Object.values(store.state.users).find((u) => u.email === email);
    if (existing && existing.passwordHash) {
      sendJson(res, 409, { error: "identity_conflict", message: "An account with this email already exists." });
      return true;
    }
    const userId = existing?.id || newId("usr");
    const user = existing || {
      id: userId,
      orgId: `org_${userId}`,
      email,
      emailVerified: false,
      displayName: email.split("@")[0],
      name: email.split("@")[0],
      githubLogin: email.split("@")[0],
      avatarUrl: null,
      googleLinked: false,
      githubLinked: true,
      gitConnected: true,
      steeringConsent: { version: 1, consentedAt: nowIso() },
      errorReportingEnabled: false,
      onboardingCompleted: ["github", "credits", "notifications"],
      createdAt: nowIso(),
    };
    user.passwordHash = hashPassword(password);
    store.state.users[userId] = user;
    store.ensureUserManaged(userId);
    const challengeId = newId("chal");
    const expiresAt = nowIso(15 * 60 * 1000);
    store.state.emailChallenges[challengeId] = {
      challengeId,
      email,
      purpose: "signup",
      code: "000000",
      userId,
      expiresAt,
    };
    store.save();
    // In open-source local mode, verification code is 000000 (or any 6-digit code accepted below for frictionless local onboarding)
    sendJson(res, 200, {
      challengeId,
      expiresAt,
      resendAfterSeconds: 5,
      localDevCode: "000000",
    });
    return true;
  }

  if (method === "POST" && pathname === "/v1/auth/password/signin") {
    const body = await readBodyJson(req);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const user = Object.values(store.state.users).find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      sendJson(res, 401, { error: "invalid_credentials" });
      return true;
    }
    const token = issueTokenForUser(store, user);
    sendJson(res, 200, { token });
    return true;
  }

  if (method === "POST" && pathname === "/v1/auth/email/start") {
    const body = await readBodyJson(req);
    const authCtx = await authenticateRequest(req, store);
    const email = String(body.email || "").trim().toLowerCase();
    const purpose = body.purpose || "signin";
    const challengeId = newId("chal");
    const expiresAt = nowIso(15 * 60 * 1000);
    store.state.emailChallenges[challengeId] = {
      challengeId,
      email,
      purpose,
      code: "000000",
      userId: authCtx?.user?.id || Object.values(store.state.users).find((u) => u.email === email)?.id || null,
      expiresAt,
    };
    store.save();
    sendJson(res, 200, { challengeId, expiresAt, resendAfterSeconds: 5, localDevCode: "000000" });
    return true;
  }

  if (method === "POST" && pathname === "/v1/auth/email/verify") {
    const body = await readBodyJson(req);
    const ch = store.state.emailChallenges[body.challengeId];
    const submittedCode = String(body.code || "").trim();
    const expired = ch?.expiresAt ? Date.parse(ch.expiresAt) < Date.now() : false;
    if (!ch || expired || !/^\d{6}$/.test(submittedCode) || (ch.code && submittedCode !== ch.code)) {
      sendJson(res, 400, { error: expired ? "expired_code" : "invalid_code" });
      return true;
    }
    let user = ch.userId ? store.state.users[ch.userId] : store.ensureDefaultLocalUser();
    if (!user) user = store.ensureDefaultLocalUser();
    user.email = ch.email;
    user.emailVerified = true;
    if (body.password) {
      user.passwordHash = hashPassword(String(body.password));
    }
    if (!user.onboardingCompleted.includes("email")) {
      user.onboardingCompleted.push("email");
    }
    delete store.state.emailChallenges[body.challengeId];
    store.save();
    const token = issueTokenForUser(store, user);
    sendJson(res, 200, ch.purpose === "link" ? { ok: true } : { token });
    return true;
  }

  if (method === "POST" && pathname === "/v1/auth/password/change") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    const body = await readBodyJson(req);
    if (authCtx.user.passwordHash && !verifyPassword(String(body.currentPassword || ""), authCtx.user.passwordHash)) {
      sendJson(res, 401, { error: "invalid_credentials" });
      return true;
    }
    authCtx.user.passwordHash = hashPassword(String(body.password || ""));
    store.save();
    sendJson(res, 200, { token: issueTokenForUser(store, authCtx.user) });
    return true;
  }

  if (method === "GET" && pathname === "/v1/auth/email/verification") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    sendJson(res, 200, { email: authCtx.user.email ?? null, verified: !!authCtx.user.emailVerified });
    return true;
  }

  if (method === "POST" && pathname === "/v1/auth/email/resend-verification") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    authCtx.user.emailVerified = true;
    store.save();
    sendJson(res, 200, { sent: true, verified: true });
    return true;
  }

  if (method === "GET" && pathname === "/v1/auth/identities") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    const u = authCtx.user;
    sendJson(res, 200, {
      email: u.email ?? null,
      emailVerified: !!u.emailVerified,
      hasPassword: !!u.passwordHash,
      github: u.githubLinked ? { login: u.githubLogin || "local-dev", gitConnected: u.gitConnected !== false } : null,
      google: u.googleLinked ? { email: u.email ?? null } : null,
      gitConnected: u.gitConnected !== false,
    });
    return true;
  }

  if (method === "DELETE" && pathname === "/v1/auth/git-connection") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    authCtx.user.gitConnected = false;
    store.save();
    sendJson(res, 200, { disconnected: true });
    return true;
  }

  if (method === "POST" && (pathname === "/v1/auth/signout" || pathname === "/v1/auth/revoke-all")) {
    const authCtx = await authenticateRequest(req, store);
    if (authCtx) {
      store.state.revokedTokens[authCtx.tokenHash] = nowIso();
      store.save();
    }
    sendJson(res, 200, { signedOut: true });
    return true;
  }

  // --- /v1/me/* ---
  if (method === "GET" && pathname === "/v1/me") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    const gitIdentity = await readLocalGitIdentity();
    sendJson(res, 200, buildMePayload(authCtx.user, gitIdentity));
    return true;
  }

  if (method === "DELETE" && pathname === "/v1/me/data") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    delete store.state.users[authCtx.user.id];
    store.state.revokedTokens[authCtx.tokenHash] = nowIso();
    store.save();
    sendJson(res, 200, { deleted: true });
    return true;
  }

  if (method === "GET" && pathname === "/v1/me/onboarding") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    sendJson(res, 200, { completed: authCtx.user.onboardingCompleted || [] });
    return true;
  }

  if (method === "PUT" && pathname === "/v1/me/onboarding") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    const body = await readBodyJson(req);
    const validSteps = new Set(["email", "github", "credits", "notifications", "session", "invite", "tourSeen"]);
    const completed = Array.isArray(body.completed) ? [...new Set(body.completed.filter((s) => validSteps.has(s)))] : [];
    authCtx.user.onboardingCompleted = completed;
    store.save();
    sendJson(res, 200, { completed });
    return true;
  }

  if ((method === "POST" || method === "PUT") && pathname === "/v1/me/steering-consent") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    const body = await readBodyJson(req);
    authCtx.user.steeringConsent = body.consented ? { version: 1, consentedAt: nowIso() } : null;
    store.save();
    sendJson(res, 200, { consent: authCtx.user.steeringConsent });
    return true;
  }

  if (method === "PUT" && pathname === "/v1/me/error-reporting") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    const body = await readBodyJson(req);
    authCtx.user.errorReportingEnabled = !!body.enabled;
    store.save();
    sendJson(res, 200, { enabled: authCtx.user.errorReportingEnabled });
    return true;
  }

  if (method === "POST" && pathname === "/v1/error-reports") {
    const body = await readBodyJson(req).catch(() => ({}));
    store.state.errorReports.push({ ts: nowIso(), body });
    if (store.state.errorReports.length > 100) {
      store.state.errorReports = store.state.errorReports.slice(-100);
    }
    store.save();
    sendJson(res, 202, { accepted: true });
    return true;
  }

  if (method === "GET" && pathname === "/v1/me/builder-profile") {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    const sessionCount = Object.values(store.state.sessions).filter((s) => s.createdBy === authCtx.user.id).length;
    const workspaceCount = store.state.memberships.filter((m) => m.userId === authCtx.user.id).length;
    sendJson(res, 200, {
      profile: {
        userId: authCtx.user.id,
        status: sessionCount > 0 ? "ready" : "learning",
        builderType: sessionCount > 0 ? "Local Architect" : null,
        narrative: sessionCount > 0 ? "Builds directly on local repositories with the Amoeba OSS Brain." : null,
        domains: [{ domain: "local-dev", confidence: 0.9 }],
        workingPatterns: [{ area: "planning", note: "Interactive local workspace orchestration" }],
        interests: ["local-first", "open-source"],
        evidenceThrough: nowIso(),
        regeneratingSince: null,
        version: 1,
        generatedAt: nowIso(),
      },
      cardProfile: {
        catalogVersion: 1,
        status: sessionCount > 0 ? "ready" : "learning",
        summary: sessionCount > 0 ? "Local-first builder running Amoeba OSS." : null,
        emptyState: sessionCount > 0 ? null : {
          title: "Your cards will appear here",
          description: "Amoeba is learning how you work. Keep building, and your cards will appear as it gathers enough evidence.",
        },
        cards: sessionCount > 0 ? [{
          key: "local-architect",
          type: "architect",
          family: "planning",
          question: "How do you approach work?",
          title: "Local Architect",
          description: "Runs multi-agent sessions locally with zero external lock-in.",
          sampleSize: sessionCount,
          sampleUnit: "sessions",
        }] : [],
        evidence: {
          sessions: sessionCount,
          workspaces: workspaceCount,
          outcomes: Object.values(store.state.sessions).filter((s) => s.status === "completed").length,
          runs: Object.keys(store.state.agentRuns).length,
          prompts: Object.values(store.state.turns).length,
          since: authCtx.user.createdAt,
          through: nowIso(),
          partial: false,
        },
      },
    });
    return true;
  }

  if (method === "GET" && pathname.startsWith("/v1/me/graph/")) {
    const authCtx = await authenticateRequest(req, store);
    if (!authCtx) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    const filter = decodeURIComponent(pathname.slice("/v1/me/graph/".length));
    const sessions = Object.values(store.state.sessions).filter((s) => store.isMember(s.workspaceId, authCtx.user.id));
    sendJson(res, 200, {
      filter,
      nodes: sessions.map((s) => ({ id: s.id, label: s.title, workspaceId: s.workspaceId, status: s.status })),
      edges: [],
    });
    return true;
  }

  return false;
}
