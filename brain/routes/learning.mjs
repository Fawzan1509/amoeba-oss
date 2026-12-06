import { newId, nowIso, readBodyJson, sendJson } from "../utils.mjs";
import { authenticateRequest } from "./auth.mjs";

function parseScope(raw) {
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
}

function scopeKey(scope) {
  if (!scope) return "global";
  if (scope.kind === "personal") return `personal:${scope.ownerUserId}`;
  if (scope.kind === "session") return `session:${scope.workspaceId}:${scope.sessionId}`;
  return `workspace:${scope.workspaceId}`;
}

export async function handleLearningRoutes(ctx) {
  const { req, res, pathname, url, store } = ctx;
  const method = req.method;

  const isLearningPath = pathname === "/v1/context"
    || pathname.startsWith("/v1/memories")
    || pathname.startsWith("/v1/opportunities")
    || pathname.startsWith("/v1/workspace-context/");
  if (!isLearningPath) return false;

  const authCtx = await authenticateRequest(req, store);
  if (!authCtx) {
    sendJson(res, 401, { error: "unauthorized" });
    return true;
  }
  const user = authCtx.user;

  // --- /v1/context (prompt-time context hook) ---
  if (method === "POST" && pathname === "/v1/context") {
    const body = await readBodyJson(req);
    const workspaceId = body.workspaceId;
    const participantId = body.participantId;
    const sessions = Object.values(store.state.sessions)
      .filter((s) => s.workspaceId === workspaceId && s.status !== "completed" && s.status !== "abandoned")
      .slice(0, 20);
    const memories = Object.values(store.state.memories)
      .filter((m) => m.workspaceId === workspaceId && m.status !== "retired" && m.status !== "archived")
      .slice(0, 10)
      .map((m) => ({
        body: m.body,
        ageDays: Math.max(0, Math.floor((Date.now() - Date.parse(m.createdAt || nowIso())) / 86400000)),
      }));
    const alerts = Object.values(store.state.alerts)
      .filter((a) => a.workspaceId === workspaceId && !a.resolvedAt)
      .slice(0, 10)
      .map((a) => ({ id: a.id, kind: a.kind, message: a.note || a.kind }));
    const agentMessages = Object.values(store.state.agentMessages)
      .filter((m) => m.workspaceId === workspaceId && m.status === "sent")
      .slice(0, 10)
      .map((m) => ({
        id: m.id,
        fromSessionId: m.fromSessionId,
        fromUserName: m.fromUserName || "Developer",
        fromTaskTitle: m.fromTaskTitle || "Session",
        body: m.body.slice(0, 500),
        truncated: m.body.length > 500,
        broadcast: !!m.broadcast,
      }));
    const activeSessions = sessions.map((s) => ({
      id: s.id,
      taskTitle: s.title,
      branch: s.branch,
      progress: s.status,
      owner: s.createdBy,
      participantId,
    }));
    sendJson(res, 200, {
      peerCount: activeSessions.length,
      activeSessions,
      overlapWarnings: [],
      memories,
      pendingRequests: [],
      lockWarnings: [],
      alerts,
      openComments: [],
      agentMessages,
      omitted: [],
      full: true,
      watermark: {
        seq: store.state.workspaceSeqCounters[workspaceId] ?? 0,
        digests: {
          activeSessions: "0",
          overlapWarnings: "0",
          memories: "0",
          pendingRequests: "0",
          lockWarnings: "0",
          alerts: "0",
          openComments: "0",
          agentMessages: "0",
        },
      },
      subagentCapsules: { items: [], truncated: false },
    });
    return true;
  }

  // --- /v1/workspace-context/* ---
  if (pathname.startsWith("/v1/workspace-context/")) {
    const sub = pathname.slice("/v1/workspace-context/".length);
    if (method === "POST" && sub === "revisions") {
      const body = await readBodyJson(req);
      const revisionId = newId("rev");
      store.state.workspaceGraphs[body.workspaceId] = {
        revisionId,
        publishedAt: nowIso(),
        nodes: body.nodes || [],
        edges: body.edges || [],
      };
      store.save();
      sendJson(res, 200, { revisionId, published: true });
      return true;
    }
    if (method === "POST" && sub === "query") {
      const body = await readBodyJson(req);
      const graph = store.state.workspaceGraphs[body.workspaceId];
      sendJson(res, 200, {
        revisionId: graph?.revisionId ?? null,
        cursor: "0",
        freshness: "fresh",
        content: graph ? `Indexed ${graph.nodes.length} symbols / ${graph.edges.length} edges.` : "",
        indexedAt: graph?.publishedAt ?? null,
        activeWork: [],
        dependencies: Object.values(store.state.workDependencies).filter((d) => d.workspaceId === body.workspaceId),
        peerChanges: [],
        notices: [],
      });
      return true;
    }
    if (method === "POST" && sub === "coordination-check") {
      sendJson(res, 200, { allowed: true, relationships: [] });
      return true;
    }
    if (method === "POST" && sub === "deliveries") {
      sendJson(res, 200, {
        revisionId: null,
        cursor: "0",
        freshness: "fresh",
        content: "",
        resyncRequired: false,
        deliveredCount: 0,
      });
      return true;
    }
    if (method === "POST" && (sub === "acknowledge" || sub === "complete-resync")) {
      sendJson(res, 204, null);
      return true;
    }
    if (sub === "dependencies") {
      if (method === "GET") {
        const workspaceId = url.searchParams.get("workspaceId");
        const deps = Object.values(store.state.workDependencies).filter((d) => !workspaceId || d.workspaceId === workspaceId);
        sendJson(res, 200, { dependencies: deps });
        return true;
      }
      if (method === "POST") {
        const body = await readBodyJson(req);
        const id = newId("dep");
        const dep = {
          id,
          ...body,
          status: "preparing",
          retainedRef: `refs/_coord/dependencies/${id}`,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        };
        store.state.workDependencies[id] = dep;
        store.save();
        sendJson(res, 200, { dependency: dep });
        return true;
      }
    }
    const depMatch = /^dependencies\/([^/]+)(?:\/(.*))?$/.exec(sub);
    if (depMatch) {
      const dep = store.state.workDependencies[decodeURIComponent(depMatch[1])];
      if (!dep) {
        sendJson(res, 404, { error: "dependency not found" });
        return true;
      }
      const action = depMatch[2] || "";
      const body = method === "GET" ? {} : await readBodyJson(req).catch(() => ({}));
      if (action === "cancel") dep.status = "cancelled";
      else if (action === "prepared") dep.status = "ready";
      else if (action === "integrate") dep.status = body.status || "integrated";
      else if (method === "PATCH") Object.assign(dep, body);
      dep.updatedAt = nowIso();
      store.save();
      sendJson(res, 200, { dependency: dep });
      return true;
    }
  }

  // --- /v1/memories* ---
  if (method === "GET" && pathname === "/v1/memories") {
    const scope = parseScope(url.searchParams.get("scope"));
    const workspaceId = url.searchParams.get("workspaceId") || scope?.workspaceId;
    const memories = Object.values(store.state.memories).filter(
      (m) => (!workspaceId || m.workspaceId === workspaceId) && m.status !== "retired"
    );
    sendJson(res, 200, { memories, nextCursor: null, nextBefore: null, partial: false });
    return true;
  }

  if (method === "POST" && pathname === "/v1/memories") {
    const body = await readBodyJson(req);
    const id = newId("mem");
    const memory = {
      id,
      workspaceId: body.workspaceId,
      sessionId: body.sessionId ?? null,
      sourceSessionId: body.sessionId ?? null,
      scope: body.scope === "workspace"
        ? { kind: "workspace", workspaceId: body.workspaceId }
        : { kind: "session", workspaceId: body.workspaceId, sessionId: body.sessionId },
      kind: "fact",
      title: String(body.body || "").slice(0, 80) || "Memory",
      body: String(body.body || ""),
      filesReferenced: body.filesReferenced || [],
      currentCommit: body.currentCommit || "0".repeat(40),
      status: "fresh",
      version: 1,
      ageDays: 0,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    store.state.memories[id] = memory;
    store.save();
    sendJson(res, 200, { memory });
    return true;
  }

  if (method === "POST" && pathname === "/v1/memories/recall") {
    const body = await readBodyJson(req);
    const list = Object.values(store.state.memories)
      .filter((m) => m.workspaceId === body.workspaceId && m.status !== "retired")
      .map((m) => ({ ...m, staleWarning: m.status === "needs_verification" }));
    sendJson(res, 200, { memories: list });
    return true;
  }

  if (method === "POST" && pathname === "/v1/memories/context") {
    sendJson(res, 200, {
      entries: [],
      procedures: [],
      omitted: [],
      nextCursor: null,
      partial: false,
      revision: "oss-0",
    });
    return true;
  }

  if (method === "POST" && pathname === "/v1/memories/capture") {
    const body = await readBodyJson(req);
    const id = newId("mem");
    const c = body.candidate || {};
    const record = {
      id,
      version: 1,
      scope: body.scope || { kind: "personal", ownerUserId: user.id },
      workspaceId: body.scope?.workspaceId || null,
      kind: c.kind || "fact",
      title: c.title || "Learned Note",
      body: c.body || "",
      status: "active",
      prerequisites: c.prerequisites || [],
      validation: { kind: "unverified" },
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    store.state.memories[id] = record;
    store.save();
    sendJson(res, 200, { record, state: "saved" });
    return true;
  }

  if (method === "POST" && pathname === "/v1/memories/maintenance/claim") {
    sendJson(res, 200, { leaseId: null, candidateIds: [], expiresAt: null, sourceEventId: null });
    return true;
  }

  if (method === "POST" && pathname === "/v1/memories/maintenance/apply") {
    sendJson(res, 200, {
      sourceEventId: newId("src"),
      recorded: true,
      canonicalRecordIds: [],
      archivedRecordIds: [],
      reviewRecordIds: [],
    });
    return true;
  }

  if (method === "GET" && pathname === "/v1/memories/settings") {
    const scope = parseScope(url.searchParams.get("scope")) || { kind: "personal", ownerUserId: user.id };
    const k = scopeKey(scope);
    const s = store.state.learningSettings[k] || {
      scope,
      learningEnabled: true,
      profileUseEnabled: true,
      reviewBeforeActivation: false,
      version: 0,
    };
    sendJson(res, 200, s);
    return true;
  }

  if (method === "PUT" && pathname === "/v1/memories/settings") {
    const body = await readBodyJson(req);
    const k = scopeKey(body.scope);
    const prev = store.state.learningSettings[k];
    const next = {
      scope: body.scope,
      learningEnabled: !!body.learningEnabled,
      profileUseEnabled: body.profileUseEnabled ?? prev?.profileUseEnabled ?? true,
      reviewBeforeActivation: !!body.reviewBeforeActivation,
      version: (prev?.version ?? 0) + 1,
    };
    store.state.learningSettings[k] = next;
    store.save();
    sendJson(res, 200, next);
    return true;
  }

  if (method === "GET" && pathname === "/v1/memories/profile") {
    const workspaceId = url.searchParams.get("workspaceId") || null;
    sendJson(res, 200, {
      settings: { learningEnabled: true, profileUseEnabled: true, reviewBeforeActivation: false, version: 0 },
      workspaceId,
      entries: [],
      pending: [],
      limits: { maxEntries: 50, maxTokens: 4000, maxBytes: 32768 },
      usage: { entries: 0, tokens: 0, bytes: 0 },
      partial: false,
    });
    return true;
  }

  if (method === "POST" && pathname === "/v1/memories/owner-declaration") {
    sendJson(res, 200, { state: "saved", record: null });
    return true;
  }

  if ((method === "GET" || method === "PUT") && pathname === "/v1/memories/preference-approval") {
    const workspaceId = url.searchParams.get("workspaceId") || "";
    if (method === "GET") {
      sendJson(res, 200, { workspaceId, revision: 0, items: [] });
    } else {
      sendJson(res, 200, { saved: true, revision: 1 });
    }
    return true;
  }

  if (method === "POST" && pathname === "/v1/memories/procedures/discover") {
    sendJson(res, 200, { items: [], nextCursor: null, partial: false, revision: "oss-0" });
    return true;
  }

  if (method === "POST" && pathname === "/v1/memories/procedure-use") {
    sendJson(res, 200, { recorded: true });
    return true;
  }

  if (method === "POST" && pathname === "/v1/history/search") {
    sendJson(res, 200, { items: [], nextCursor: null, partial: false });
    return true;
  }

  const memMatch = /^\/v1\/memories\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (memMatch) {
    const id = decodeURIComponent(memMatch[1]);
    const sub = memMatch[2] || "";
    const mem = store.state.memories[id];
    if (!mem) {
      sendJson(res, 404, { error: "memory not found" });
      return true;
    }
    if (mem.workspaceId && !store.isMember(mem.workspaceId, user.id)) {
      sendJson(res, 403, { error: "forbidden" });
      return true;
    }
    if (method === "PATCH" && sub === "") {
      const body = await readBodyJson(req);
      if (body.body !== undefined) mem.body = body.body;
      if (body.filesReferenced !== undefined) mem.filesReferenced = body.filesReferenced;
      if (body.status !== undefined) mem.status = body.status;
      mem.updatedAt = nowIso();
      store.save();
      sendJson(res, 200, { memory: mem });
      return true;
    }
    if (method === "DELETE" && sub === "") {
      mem.status = "retired";
      store.save();
      sendJson(res, 200, { memory: mem, note: "Memory retired." });
      return true;
    }
    if (method === "POST" && (sub === "revise" || sub === "human-revise")) {
      const body = await readBodyJson(req);
      if (body.body !== undefined) mem.body = body.body;
      if (body.title !== undefined) mem.title = body.title;
      mem.version = (mem.version || 1) + 1;
      mem.updatedAt = nowIso();
      store.save();
      sendJson(res, 200, mem);
      return true;
    }
    if (method === "POST" && sub === "forget") {
      mem.status = "retired";
      store.save();
      sendJson(res, 200, { forgotten: true });
      return true;
    }
    if (method === "GET" && sub.startsWith("versions/")) {
      sendJson(res, 200, mem);
      return true;
    }
  }

  // --- /v1/opportunities* ---
  if (method === "GET" && pathname === "/v1/opportunities") {
    const workspaceId = url.searchParams.get("workspaceId");
    const items = Object.values(store.state.opportunities).filter((o) => !workspaceId || o.workspaceId === workspaceId);
    sendJson(res, 200, { items, nextBefore: null });
    return true;
  }

  if (method === "POST" && pathname === "/v1/opportunities") {
    const body = await readBodyJson(req);
    const id = newId("opp");
    const opportunity = {
      id,
      workspaceId: body.workspaceId,
      sessionId: body.sessionId ?? null,
      kind: body.kind || "bug",
      sourceEvent: body.sourceEvent || "manual",
      sourceRevision: body.sourceRevision ?? null,
      summary: body.summary || "",
      domains: body.domains || [],
      status: "open",
      reportedBy: user.id,
      matchedUserId: null,
      matchDecision: null,
      alertId: null,
      createdAt: nowIso(),
      resolvedAt: null,
    };
    store.state.opportunities[id] = opportunity;
    store.save();
    sendJson(res, 200, { opportunity });
    return true;
  }

  const oppResolve = /^\/v1\/opportunities\/([^/]+)\/resolve$/.exec(pathname);
  if (method === "POST" && oppResolve) {
    const opp = store.state.opportunities[decodeURIComponent(oppResolve[1])];
    if (!opp) {
      sendJson(res, 404, { error: "opportunity not found" });
      return true;
    }
    opp.status = "resolved";
    opp.resolvedAt = nowIso();
    store.save();
    sendJson(res, 200, { opportunity: opp });
    return true;
  }

  return false;
}
