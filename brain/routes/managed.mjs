import { newId, nowIso, readBodyJson, sendJson } from "../utils.mjs";
import { authenticateRequest } from "./auth.mjs";

const OSS_MANAGED_MODELS = [
  {
    id: "claude-sonnet-4-5",
    provider: "anthropic",
    displayName: "Claude Sonnet 4.5 (Local / BYOK)",
    description: "Balanced reasoning and coding model",
    contextWindow: 200000,
    maxOutputTokens: 16384,
    supportsReasoning: true,
    supportsVision: true,
    tiers: ["pro", "max", "oss"],
    rateCard: { inputPerMillionUsd: "0", outputPerMillionUsd: "0", revision: "oss-v1" },
  },
  {
    id: "gpt-5",
    provider: "openai",
    displayName: "GPT-5 (Local / BYOK)",
    description: "General coding & reasoning model",
    contextWindow: 256000,
    maxOutputTokens: 32768,
    supportsReasoning: true,
    supportsVision: true,
    tiers: ["pro", "max", "oss"],
    rateCard: { inputPerMillionUsd: "0", outputPerMillionUsd: "0", revision: "oss-v1" },
  },
  {
    id: "gemini-2.5-pro",
    provider: "google",
    displayName: "Gemini 2.5 Pro (Local / BYOK)",
    description: "Long-context coding & analysis model",
    contextWindow: 1000000,
    maxOutputTokens: 65536,
    supportsReasoning: true,
    supportsVision: true,
    tiers: ["pro", "max", "oss"],
    rateCard: { inputPerMillionUsd: "0", outputPerMillionUsd: "0", revision: "oss-v1" },
  },
];

export async function handleManagedRoutes(ctx) {
  const { req, res, pathname, store, brainBaseUrl } = ctx;
  const method = req.method;

  const isManaged = pathname.startsWith("/v1/managed/") || pathname.startsWith("/v1/billing");
  if (!isManaged) return false;

  const authCtx = await authenticateRequest(req, store);
  if (!authCtx) {
    sendJson(res, 401, { error: "unauthorized" });
    return true;
  }
  const user = authCtx.user;
  const acct = store.ensureUserManaged(user.id);

  // --- Models / Catalog / Resolve ---
  if (method === "GET" && (pathname === "/v1/managed/models" || pathname === "/v1/managed/catalog")) {
    sendJson(res, 200, {
      models: OSS_MANAGED_MODELS,
      rateCardRevision: "oss-v1",
      available: true,
    });
    return true;
  }

  if (method === "POST" && pathname === "/v1/managed/resolve-model") {
    const body = await readBodyJson(req);
    const preferred = body.modelChoice?.modelId
      ? OSS_MANAGED_MODELS.find((m) => m.id === body.modelChoice.modelId)
      : OSS_MANAGED_MODELS[0];
    const model = preferred || OSS_MANAGED_MODELS[0];
    sendJson(res, 200, {
      modelId: model.id,
      provider: model.provider,
      rateCardRevision: "oss-v1",
      reason: "oss_local_default",
    });
    return true;
  }

  // --- Billing & Credits (OSS local unlimited / unlocked) ---
  if (method === "GET" && pathname === "/v1/managed/billing") {
    sendJson(res, 200, {
      enabled: true,
      mode: "oss",
      plan: acct.plan || "oss",
      status: "active",
      creditsCents: acct.creditsCents,
      balanceUsd: (acct.creditsCents / 100).toFixed(2),
      allowance: acct.allowance,
      autoReload: acct.autoReload,
      paymentConfigured: true,
      hasApiKey: !!acct.apiKey,
      apiKeyLast4: acct.apiKey ? acct.apiKey.slice(-4) : null,
      modelsUrl: "https://useamoeba.com/models",
    });
    return true;
  }

  if (method === "GET" && pathname === "/v1/billing") {
    sendJson(res, 200, {
      plan: acct.plan || "oss",
      status: "active",
      currentPeriodEnd: nowIso(30 * 24 * 3600 * 1000),
      cancelAtPeriodEnd: false,
      localOss: true,
    });
    return true;
  }

  if (method === "POST" && pathname === "/v1/billing/checkout") {
    sendJson(res, 409, { recovery: "manage_billing", error: "local_oss_plan" });
    return true;
  }

  if (method === "POST" && pathname === "/v1/billing/portal") {
    sendJson(res, 503, { error: "billing_portal_unavailable_in_oss" });
    return true;
  }

  if (method === "GET" && pathname === "/v1/managed/access/setup") {
    sendJson(res, 200, { ready: true, configured: true, mode: "local-byok" });
    return true;
  }

  if (method === "POST" && pathname === "/v1/managed/access/setup") {
    sendJson(res, 200, { ready: true, configured: true, mode: "local-byok" });
    return true;
  }

  if (method === "POST" && pathname === "/v1/managed/api-key") {
    acct.apiKey = acct.apiKey || `amoss_${newId("key")}`;
    store.save();
    sendJson(res, 200, { apiKey: acct.apiKey, key: acct.apiKey });
    return true;
  }

  if (method === "DELETE" && pathname === "/v1/managed/api-key") {
    acct.apiKey = null;
    store.save();
    sendJson(res, 200, { revoked: true });
    return true;
  }

  if (method === "GET" && pathname === "/v1/managed/allowance") {
    sendJson(res, 200, { allowance: acct.allowance });
    return true;
  }

  if (method === "PUT" && pathname === "/v1/managed/allowance") {
    const body = await readBodyJson(req);
    acct.allowance = body;
    store.save();
    sendJson(res, 200, { allowance: acct.allowance });
    return true;
  }

  if (method === "POST" && pathname === "/v1/managed/allowance/reset") {
    store.save();
    sendJson(res, 200, { allowance: acct.allowance, reset: true });
    return true;
  }

  if (method === "GET" && pathname === "/v1/managed/credits/auto-reload") {
    sendJson(res, 200, acct.autoReload);
    return true;
  }

  if (method === "PUT" && pathname === "/v1/managed/credits/auto-reload") {
    const body = await readBodyJson(req);
    acct.autoReload = { ...acct.autoReload, ...body };
    store.save();
    sendJson(res, 200, acct.autoReload);
    return true;
  }

  if (method === "GET" && pathname === "/v1/managed/usage/summary") {
    sendJson(res, 200, {
      range: "14d",
      totalCostUsd: "0.00",
      totalTokensIn: acct.usageEvents.reduce((a, e) => a + (e.tokensIn || 0), 0),
      totalTokensOut: acct.usageEvents.reduce((a, e) => a + (e.tokensOut || 0), 0),
      events: acct.usageEvents.slice(-50),
    });
    return true;
  }

  if (method === "GET" && pathname === "/v1/managed/invoices") {
    sendJson(res, 200, { invoices: acct.invoices || [], nextCursor: null });
    return true;
  }

  // --- /v1/managed/prompts/prepare & settle ---
  if (method === "POST" && pathname === "/v1/managed/prompts/prepare") {
    const body = await readBodyJson(req);
    const runId = newId("run");
    const turnId = newId("trn");
    const now = nowIso();
    const model = OSS_MANAGED_MODELS[0];
    const run = {
      id: runId,
      workspaceId: body.workspaceId,
      sessionId: body.sessionId,
      participantId: body.participantId,
      initiatorUserId: user.id,
      parentRunId: null,
      status: "active",
      mode: body.mode || "managed",
      modeVersion: 1,
      modelChoice: body.modelChoice || { kind: "auto" },
      provider: model.provider,
      modelId: model.id,
      rateCardRevision: "oss-v1",
      input: { prompt: body.prompt, ...(body.checkpoint ? { checkpoint: body.checkpoint } : {}) },
      createdAt: now,
      updatedAt: now,
      endedAt: null,
    };
    const turn = {
      id: turnId,
      sessionId: body.sessionId,
      participantId: body.participantId,
      userId: user.id,
      runId,
      agentKind: "amoeba",
      model: model.id,
      effort: null,
      outcome: null,
      startedAt: now,
      endedAt: null,
    };
    store.state.agentRuns[runId] = run;
    store.state.turns[turnId] = turn;
    store.save();

    sendJson(res, 200, {
      state: "prepared",
      run,
      previousRun: null,
      resolved: { modelId: model.id, provider: model.provider, rateCardRevision: "oss-v1" },
      model,
      credential: {
        baseUrl: `${brainBaseUrl}/v1/managed/inference`,
        token: authCtx.token,
        expiresAt: nowIso(3600 * 1000),
        modeVersion: 1,
      },
      turn: { turn },
      context: {
        content: "",
        estimatedTokens: 0,
        budgetTokens: body.context?.budgetTokens || 1800,
        freshness: "fresh",
        partial: false,
        resyncRequired: false,
        writeBlocked: false,
        pendingAcknowledgements: [],
        nextCursors: {},
      },
      coordination: {
        sessionId: body.sessionId,
        enabled: !!store.state.swarmStates[body.sessionId]?.enabled,
        goal: store.state.swarmStates[body.sessionId]?.goal || null,
        messages: [],
      },
      requiredChecks: store.state.workspaces[body.workspaceId]?.requiredChecks || [],
      maintenance: [],
      contextBoundaryVersion: 1,
    });
    return true;
  }

  const settleMatch = /^\/v1\/managed\/prompts\/([^/]+)\/settle$/.exec(pathname);
  if (method === "POST" && settleMatch) {
    const runId = decodeURIComponent(settleMatch[1]);
    const body = await readBodyJson(req);
    const run = store.state.agentRuns[runId];
    const turn = store.state.turns[body.turnId];
    const endedAt = nowIso();
    if (run) {
      run.status = body.outcome === "failed" ? "failed" : body.outcome === "interrupted" ? "cancelled" : "completed";
      run.endedAt = endedAt;
      run.updatedAt = endedAt;
    }
    if (turn) {
      turn.outcome = body.outcome || "completed";
      turn.endedAt = endedAt;
    }
    store.save();
    sendJson(res, 200, {
      run: run || { id: runId, status: "completed" },
      execution: {
        runId,
        agentId: run?.participantId || null,
        sessionId: run?.sessionId || "",
        state: "stopped",
        ownerProcessId: body.ownerProcessId || null,
        fence: body.fence || 1,
        leaseUntil: null,
        priority: "human",
        blocker: null,
        goalRevision: null,
        taskId: null,
        taskRevision: null,
      },
      turn: { turn: turn || { id: body.turnId, outcome: body.outcome || "completed", endedAt } },
    });
    return true;
  }

  if (method === "POST" && pathname === "/v1/managed/context/prepare") {
    const body = await readBodyJson(req);
    const scope = body.context?.scope || body.scope || {};
    const prepared = {
      content: "",
      estimatedTokens: 0,
      budgetTokens: body.context?.budgetTokens || body.budgetTokens || 1800,
      freshness: "fresh",
      partial: false,
      resyncRequired: false,
      writeBlocked: false,
      pendingAcknowledgements: [],
      nextCursors: {},
    };
    if (body.kind && scope.sessionId) {
      sendJson(res, 200, {
        execution: {
          runId: scope.runId || newId("run"),
          agentId: scope.participantId || null,
          sessionId: scope.sessionId,
          state: "executing",
          ownerProcessId: body.context?.execution?.ownerProcessId || null,
          fence: body.context?.execution?.fence || 1,
          leaseUntil: nowIso(90_000),
          priority: "human",
          blocker: null,
          goalRevision: null,
          taskId: null,
          taskRevision: null,
        },
        context: prepared,
        coordination: {
          sessionId: scope.sessionId,
          enabled: !!store.state.swarmStates[scope.sessionId]?.enabled,
          goal: store.state.swarmStates[scope.sessionId]?.goal || null,
          messages: [],
        },
        decision: { allowed: true, relationships: [] },
      });
      return true;
    }
    sendJson(res, 200, prepared);
    return true;
  }

  if (method === "POST" && pathname === "/v1/managed/context/consume") {
    sendJson(res, 200, { ok: true });
    return true;
  }

  // --- Managed inference proxy (BYOK / OpenAI-compatible env fallback) ---
  if (pathname.startsWith("/v1/managed/inference")) {
    const upstreamBase = process.env.AMOEBA_OSS_INFERENCE_BASE_URL;
    const upstreamKey = process.env.AMOEBA_OSS_INFERENCE_API_KEY || process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY;
    if (upstreamBase && upstreamKey) {
      const subPath = pathname.slice("/v1/managed/inference".length) || "/";
      const targetUrl = `${upstreamBase.replace(/\/+$/, "")}${subPath}`;
      const body = await readBodyJson(req).catch(() => ({}));
      const upstreamRes = await fetch(targetUrl, {
        method,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${upstreamKey}`,
          ...(process.env.ANTHROPIC_API_KEY ? { "x-api-key": process.env.ANTHROPIC_API_KEY } : {}),
        },
        body: method === "GET" || method === "HEAD" ? undefined : JSON.stringify(body),
      });
      const text = await upstreamRes.text();
      res.writeHead(upstreamRes.status, {
        "content-type": upstreamRes.headers.get("content-type") || "application/json",
      });
      res.end(text);
      return true;
    }
    sendJson(res, 503, {
      error: "byok_inference_unconfigured",
      message: "Connect your own provider (Claude Code, Codex, OpenAI/Anthropic API key, or set AMOEBA_OSS_INFERENCE_BASE_URL) in Settings.",
    });
    return true;
  }

  return false;
}
