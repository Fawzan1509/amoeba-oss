import {
  newId,
  nowIso,
  readBodyJson,
  sendJson,
  scanLocalGitRepositories,
} from "../utils.mjs";
import { authenticateRequest } from "./auth.mjs";
import { fetchGithubRepos, createGithubRepo, readGhCliToken, isOfflineAuthForced } from "../github.mjs";

export async function handleWorkspaceRoutes(ctx) {
  const { req, res, pathname, url, store } = ctx;
  const method = req.method;

  const authCtx = await authenticateRequest(req, store);
  if (!authCtx) {
    if (
      pathname.startsWith("/v1/workspaces")
      || pathname.startsWith("/v1/github")
      || pathname === "/v1/repositories"
      || pathname === "/v1/invites"
      || pathname.startsWith("/v1/invites/")
      || pathname === "/v1/activity"
      || pathname === "/v1/history"
      || pathname === "/v1/board"
      || pathname.startsWith("/v1/board/")
      || pathname === "/v1/alerts"
      || pathname.startsWith("/v1/alerts/")
      || pathname === "/v1/messages"
      || pathname === "/v1/overlap/check"
    ) {
      sendJson(res, 401, { error: "unauthorized" });
      return true;
    }
    return false;
  }
  const user = authCtx.user;

  // --- Workspaces list / create ---
  if (method === "GET" && pathname === "/v1/workspaces") {
    const mine = Object.values(store.state.workspaces).filter((w) => store.isMember(w.id, user.id));
    sendJson(res, 200, { workspaces: mine });
    return true;
  }

  if (method === "POST" && pathname === "/v1/workspaces") {
    const body = await readBodyJson(req);
    const id = newId("ws");
    const ws = {
      id,
      orgId: body.orgId || user.orgId || user.id,
      name: String(body.name || "Workspace").trim() || "Workspace",
      repoRemoteUrl: String(body.repoRemoteUrl || "").trim(),
      defaultBranch: String(body.defaultBranch || "main").trim() || "main",
      iconColor: "gray",
      iconGlyph: "folder",
      iconDataUrl: null,
      visibility: "private",
      state: "live",
      requiredChecks: [],
      autoGitSync: body.autoGitSync ?? true,
      autoGitSyncVersion: 1,
      createdAt: nowIso(),
    };
    store.state.workspaces[id] = ws;
    store.state.memberships.push({
      workspaceId: id,
      userId: user.id,
      role: "owner",
      steeringAllowed: null,
      joinedAt: nowIso(),
    });
    store.appendActivity(id, null, user.id, "workspace.created", { name: ws.name });
    store.save();
    sendJson(res, 200, {
      workspace: ws,
      members: [store.getMember(id, user.id)],
    });
    return true;
  }

  // --- /v1/github/repos, /v1/github/install-url, /v1/repositories ---
  if (method === "GET" && pathname === "/v1/github/install-url") {
    sendJson(res, 200, { url: "https://github.com/apps/amoeba-oss" });
    return true;
  }

  if (method === "GET" && pathname === "/v1/github/repos") {
    const localRepos = await scanLocalGitRepositories();
    let ghRepos = [];
    const ghToken = user.githubToken || (!isOfflineAuthForced() ? await readGhCliToken() : null);
    if (ghToken && !isOfflineAuthForced()) {
      try {
        ghRepos = await fetchGithubRepos(ghToken);
      } catch {}
    }
    const seen = new Set();
    const merged = [];
    for (const r of [...ghRepos, ...localRepos]) {
      const key = String(r.fullName || "").toLowerCase();
      if (key && !seen.has(key)) {
        seen.add(key);
        merged.push(r);
      }
    }
    sendJson(res, 200, { repos: merged });
    return true;
  }

  if (method === "POST" && pathname === "/v1/github/repos") {
    const body = await readBodyJson(req);
    const name = String(body.name || "repo").trim();
    const ghToken = user.githubToken || (!isOfflineAuthForced() ? await readGhCliToken() : null);
    if (ghToken && !isOfflineAuthForced()) {
      try {
        const repo = await createGithubRepo(ghToken, name, body.private ?? true);
        sendJson(res, 200, { repo });
        return true;
      } catch (err) {
        const status = err?.statusCode === 422 ? 422 : err?.statusCode === 403 ? 403 : 502;
        sendJson(res, status, {
          error: status === 422 ? "repository_name_unavailable" : status === 403 ? "repository_creation_forbidden" : "github_api_error",
          message: err instanceof Error ? err.message : String(err),
        });
        return true;
      }
    }
    const login = user.githubLogin || "local-dev";
    const repo = {
      id: Math.floor(Math.random() * 1e7) + 1000,
      name,
      fullName: `${login}/${name}`,
      private: body.private ?? true,
      defaultBranch: "main",
      cloneUrl: `https://github.com/${login}/${name}.git`,
      htmlUrl: `https://github.com/${login}/${name}`,
    };
    sendJson(res, 200, { repo });
    return true;
  }

  if (method === "POST" && pathname === "/v1/repositories") {
    const body = await readBodyJson(req);
    const fullName = String(body.fullName || "").trim();
    const repos = await scanLocalGitRepositories();
    const matched = repos.find((r) => r.fullName === fullName);
    const existing = Object.values(store.state.workspaces).find(
      (w) => store.isMember(w.id, user.id) && (w.name === fullName || (matched && w.repoRemoteUrl === matched.cloneUrl))
    );
    if (existing) {
      sendJson(res, 200, { workspace: existing, created: false });
      return true;
    }
    const id = newId("ws");
    const repoName = fullName.includes("/") ? fullName.split("/").slice(1).join("/") : fullName;
    const ws = {
      id,
      orgId: user.orgId || user.id,
      name: repoName || fullName,
      repoRemoteUrl: matched ? matched.cloneUrl : `https://github.com/${fullName}.git`,
      defaultBranch: matched ? matched.defaultBranch : "main",
      iconColor: "gray",
      iconGlyph: "folder",
      iconDataUrl: null,
      visibility: "private",
      state: "live",
      requiredChecks: [],
      autoGitSync: true,
      autoGitSyncVersion: 1,
      createdAt: nowIso(),
    };
    store.state.workspaces[id] = ws;
    store.state.memberships.push({
      workspaceId: id,
      userId: user.id,
      role: "owner",
      steeringAllowed: null,
      joinedAt: nowIso(),
    });
    store.appendActivity(id, null, user.id, "workspace.created", { name: ws.name });
    store.save();
    sendJson(res, 200, { workspace: ws, created: true });
    return true;
  }

  // --- /v1/workspaces/:id/* ---
  const wsMatch = /^\/v1\/workspaces\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (wsMatch) {
    const workspaceId = decodeURIComponent(wsMatch[1]);
    const sub = wsMatch[2] || "";
    const ws = store.state.workspaces[workspaceId];
    if (!ws) {
      sendJson(res, 404, { error: "workspace not found" });
      return true;
    }
    if (!store.isMember(workspaceId, user.id)) {
      sendJson(res, 403, { error: "forbidden" });
      return true;
    }

    if (method === "GET" && sub === "") {
      sendJson(res, 200, { workspace: ws });
      return true;
    }

    if (method === "PATCH" && sub === "") {
      const body = await readBodyJson(req);
      if (typeof body.autoGitSync === "boolean") {
        ws.autoGitSync = body.autoGitSync;
        ws.autoGitSyncVersion = (ws.autoGitSyncVersion ?? 0) + 1;
      }
      if (body.state === "archived" || body.state === "live") ws.state = body.state;
      if (Array.isArray(body.requiredChecks)) ws.requiredChecks = body.requiredChecks;
      if (typeof body.name === "string" && body.name.trim()) ws.name = body.name.trim();
      if (typeof body.defaultBranch === "string" && body.defaultBranch.trim()) ws.defaultBranch = body.defaultBranch.trim();
      if ("iconColor" in body) ws.iconColor = body.iconColor;
      if ("iconGlyph" in body) ws.iconGlyph = body.iconGlyph;
      if ("iconDataUrl" in body) ws.iconDataUrl = body.iconDataUrl;
      store.save();
      sendJson(res, 200, { workspace: ws });
      return true;
    }

    if (method === "DELETE" && sub === "") {
      delete store.state.workspaces[workspaceId];
      store.state.memberships = store.state.memberships.filter((m) => m.workspaceId !== workspaceId);
      for (const s of Object.values(store.state.sessions)) {
        if (s.workspaceId === workspaceId) delete store.state.sessions[s.id];
      }
      store.save();
      sendJson(res, 200, { deleted: true });
      return true;
    }

    if (method === "GET" && sub === "members") {
      const members = store.getMembershipsForWorkspace(workspaceId)
        .map((m) => store.getMember(workspaceId, m.userId))
        .filter(Boolean);
      sendJson(res, 200, { members });
      return true;
    }

    if (method === "PUT" && sub === "steering-override") {
      const body = await readBodyJson(req);
      const membership = store.state.memberships.find((m) => m.workspaceId === workspaceId && m.userId === user.id);
      if (membership) {
        membership.steeringAllowed = body.allowed ?? null;
        store.save();
      }
      sendJson(res, 200, { member: store.getMember(workspaceId, user.id) });
      return true;
    }

    const memberRoleMatch = /^members\/([^/]+)$/.exec(sub);
    if (memberRoleMatch) {
      const targetUserId = decodeURIComponent(memberRoleMatch[1]);
      if (method === "PATCH") {
        const body = await readBodyJson(req);
        const m = store.state.memberships.find((x) => x.workspaceId === workspaceId && x.userId === targetUserId);
        if (!m) {
          sendJson(res, 404, { error: "member not found" });
          return true;
        }
        if (body.role) m.role = body.role;
        store.save();
        sendJson(res, 200, { member: store.getMember(workspaceId, targetUserId) });
        return true;
      }
      if (method === "DELETE") {
        store.state.memberships = store.state.memberships.filter((x) => !(x.workspaceId === workspaceId && x.userId === targetUserId));
        store.save();
        sendJson(res, 204, null);
        return true;
      }
    }

    if (method === "GET" && sub === "invites") {
      const invites = Object.values(store.state.invites).filter((inv) => inv.workspaceId === workspaceId);
      sendJson(res, 200, { invites });
      return true;
    }

    if (method === "POST" && sub === "invites") {
      const body = await readBodyJson(req);
      const id = newId("inv");
      const invite = {
        id,
        workspaceId,
        workspaceName: ws.name,
        invitedBy: user.displayName || user.name || "Developer",
        invitee: String(body.invitee || ""),
        role: body.role || "collaborator",
        status: "pending",
        targetSessionId: body.targetSessionId ?? null,
        steeringPolicy: "Teammates with collaborator or owner access can steer live sessions when steering consent is enabled.",
        createdAt: nowIso(),
        expiresAt: nowIso(7 * 24 * 3600 * 1000),
      };
      store.state.invites[id] = invite;
      store.save();
      sendJson(res, 200, { invite });
      return true;
    }

    if (method === "GET" && sub === "git") {
      sendJson(res, 200, {
        repoRemoteUrl: ws.repoRemoteUrl,
        defaultBranch: ws.defaultBranch,
        authMode: "local",
        token: null,
      });
      return true;
    }

    if (method === "GET" && sub === "git-access") {
      sendJson(res, 200, { accessible: true, remoteUrl: ws.repoRemoteUrl, defaultBranch: ws.defaultBranch });
      return true;
    }

    if (method === "POST" && sub === "snapshots") {
      const body = await readBodyJson(req);
      ws.lastSnapshot = { ...body, reportedAt: nowIso() };
      store.save();
      sendJson(res, 204, null);
      return true;
    }

    if (sub === "board") {
      if (method === "GET") {
        const items = Object.values(store.state.boardItems).filter((i) => i.workspaceId === workspaceId);
        sendJson(res, 200, { items, nextBefore: null });
        return true;
      }
      if (method === "POST") {
        const body = await readBodyJson(req);
        const id = newId("brd");
        const targetUser = body.assigneeUserId ? store.state.users[body.assigneeUserId] : null;
        const item = {
          id,
          workspaceId,
          title: String(body.title || "Untitled").trim(),
          note: body.note ?? null,
          status: body.assigneeUserId ? "assigned" : "open",
          assigneeUserId: body.assigneeUserId ?? null,
          assigneeName: targetUser ? (targetUser.displayName || targetUser.name) : null,
          assignedBy: body.assigneeUserId ? user.id : null,
          assignedByName: body.assigneeUserId ? (user.displayName || user.name) : null,
          assignedAt: body.assigneeUserId ? nowIso() : null,
          takenBySessionId: null,
          createdBy: user.id,
          createdAt: nowIso(),
        };
        store.state.boardItems[id] = item;
        store.save();
        sendJson(res, 200, { item });
        return true;
      }
    }

    if (method === "GET" && sub === "sessions") {
      const allSessions = Object.values(store.state.sessions).filter((s) => s.workspaceId === workspaceId && s.status !== "completed" && s.status !== "abandoned");
      const resultSessions = allSessions.map((session) => {
        const parts = Object.values(store.state.participants).filter((p) => p.sessionId === session.id);
        const steps = store.state.planSteps[session.id] || [];
        const doneCount = steps.filter((st) => st.status === "done").length;
        const subagents = Object.values(store.state.subagents).filter((sb) => sb.sessionId === session.id);
        const locks = (store.state.locks[session.id] || []).map((l) => l.file);
        const activeTurns = Object.values(store.state.turns).filter((t) => t.sessionId === session.id && !t.endedAt);
        return {
          session,
          participants: parts,
          progress: steps.length > 0 ? { done: doneCount, total: steps.length } : null,
          workStatus: activeTurns.length > 0 ? "running" : "idle",
          requiredCheckCount: (ws.requiredChecks || []).length,
          subagentCount: subagents.length,
          ...(locks.length > 0 && parts[0] ? { claims: [{ participantId: parts[0].id, files: locks.length }] } : {}),
        };
      });
      const sessionLastOpenedAt = {};
      for (const s of allSessions) {
        if (s.openedAtByUser?.[user.id]) {
          sessionLastOpenedAt[s.id] = s.openedAtByUser[user.id];
        }
      }
      sendJson(res, 200, {
        sessionLastOpenedAt,
        deletedSessionIds: [],
        sessions: resultSessions,
        presence: [],
        watchers: [],
        recentEdits: [],
      });
      return true;
    }
  }

  // --- /v1/invites ---
  if (method === "GET" && pathname === "/v1/invites") {
    const invites = Object.values(store.state.invites).filter((inv) => inv.status === "pending");
    sendJson(res, 200, { invites });
    return true;
  }

  const invAccept = /^\/v1\/invites\/([^/]+)\/accept$/.exec(pathname);
  if (method === "POST" && invAccept) {
    const invite = store.state.invites[decodeURIComponent(invAccept[1])];
    if (!invite) {
      sendJson(res, 404, { error: "invite not found" });
      return true;
    }
    invite.status = "accepted";
    if (!store.isMember(invite.workspaceId, user.id)) {
      store.state.memberships.push({
        workspaceId: invite.workspaceId,
        userId: user.id,
        role: invite.role,
        steeringAllowed: null,
        joinedAt: nowIso(),
      });
    }
    store.save();
    sendJson(res, 200, {
      workspace: store.state.workspaces[invite.workspaceId],
      member: store.getMember(invite.workspaceId, user.id),
      invitedBy: invite.invitedBy,
      steeringPolicy: invite.steeringPolicy,
      targetSessionId: invite.targetSessionId ?? null,
      participantId: null,
    });
    return true;
  }

  const invRevoke = /^\/v1\/invites\/([^/]+)\/revoke$/.exec(pathname);
  if (method === "POST" && invRevoke) {
    const invite = store.state.invites[decodeURIComponent(invRevoke[1])];
    if (!invite) {
      sendJson(res, 404, { error: "invite not found" });
      return true;
    }
    invite.status = "revoked";
    store.save();
    sendJson(res, 200, { invite });
    return true;
  }

  // --- /v1/activity ---
  if (method === "GET" && pathname === "/v1/activity") {
    const workspaceId = url.searchParams.get("workspaceId");
    const head = url.searchParams.get("head");
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 50)));
    const beforeSeq = url.searchParams.get("before") ? Number(url.searchParams.get("before")) : null;
    const filtered = store.state.activity.filter((e) => !workspaceId || e.workspaceId === workspaceId);
    const sorted = [...filtered].sort((a, b) => b.workspaceSequence - a.workspaceSequence);
    const paged = beforeSeq !== null ? sorted.filter((e) => e.workspaceSequence < beforeSeq) : sorted;
    const headSeq = workspaceId ? (store.state.workspaceSeqCounters[workspaceId] ?? -1) : -1;
    sendJson(res, 200, {
      events: paged.slice(0, limit),
      hasMore: paged.length > limit,
      ...(head === "1" ? { headWorkspaceSequence: headSeq } : {}),
    });
    return true;
  }

  // --- /v1/history ---
  if (method === "GET" && pathname === "/v1/history") {
    const workspaceId = url.searchParams.get("workspaceId");
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
    const ended = Object.values(store.state.sessions)
      .filter((s) => (!workspaceId || s.workspaceId === workspaceId) && (s.status === "completed" || s.status === "abandoned"))
      .sort((a, b) => Date.parse(b.endedAt || b.createdAt) - Date.parse(a.endedAt || a.createdAt));
    const entries = ended.slice(0, limit).map((session) => ({
      session,
      participants: Object.values(store.state.participants).filter((p) => p.sessionId === session.id),
      steps: store.state.planSteps[session.id] || [],
      endedAt: session.endedAt || session.createdAt,
    }));
    sendJson(res, 200, { sessions: entries, nextBefore: null });
    return true;
  }

  // --- /v1/board ---
  if (method === "GET" && pathname === "/v1/board") {
    const workspaceId = url.searchParams.get("workspaceId");
    const items = Object.values(store.state.boardItems).filter((i) => !workspaceId || i.workspaceId === workspaceId);
    sendJson(res, 200, { items, nextBefore: null });
    return true;
  }

  if (method === "POST" && pathname === "/v1/board") {
    const workspaceId = url.searchParams.get("workspaceId") || "";
    const body = await readBodyJson(req);
    const id = newId("brd");
    const targetUser = body.assigneeUserId ? store.state.users[body.assigneeUserId] : null;
    const item = {
      id,
      workspaceId: body.workspaceId || workspaceId,
      title: String(body.title || "Untitled").trim(),
      note: body.note ?? null,
      status: body.assigneeUserId ? "assigned" : "open",
      assigneeUserId: body.assigneeUserId ?? null,
      assigneeName: targetUser ? (targetUser.displayName || targetUser.name) : null,
      assignedBy: body.assigneeUserId ? user.id : null,
      assignedByName: body.assigneeUserId ? (user.displayName || user.name) : null,
      assignedAt: body.assigneeUserId ? nowIso() : null,
      takenBySessionId: null,
      createdBy: user.id,
      createdAt: nowIso(),
    };
    store.state.boardItems[id] = item;
    store.save();
    sendJson(res, 200, { item });
    return true;
  }

  const boardMatch = /^\/v1\/board\/([^/]+)$/.exec(pathname);
  if (boardMatch) {
    const item = store.state.boardItems[decodeURIComponent(boardMatch[1])];
    if (!item) {
      sendJson(res, 404, { error: "board item not found" });
      return true;
    }
    if (item.workspaceId && !store.isMember(item.workspaceId, user.id)) {
      sendJson(res, 403, { error: "forbidden" });
      return true;
    }
    if (method === "PATCH") {
      const body = await readBodyJson(req);
      if (typeof body.title === "string") item.title = body.title;
      if ("note" in body) item.note = body.note;
      if (body.status) item.status = body.status;
      if ("assigneeUserId" in body) {
        item.assigneeUserId = body.assigneeUserId;
        const u = body.assigneeUserId ? store.state.users[body.assigneeUserId] : null;
        item.assigneeName = u ? (u.displayName || u.name) : null;
        item.assignedAt = body.assigneeUserId ? nowIso() : null;
      }
      store.save();
      sendJson(res, 200, { item });
      return true;
    }
    if (method === "DELETE") {
      delete store.state.boardItems[item.id];
      store.save();
      sendJson(res, 204, null);
      return true;
    }
  }

  // --- /v1/alerts ---
  if (method === "GET" && pathname === "/v1/alerts") {
    const workspaceId = url.searchParams.get("workspaceId");
    const alerts = Object.values(store.state.alerts).filter((a) => (!workspaceId || a.workspaceId === workspaceId) && !a.resolvedAt);
    sendJson(res, 200, { alerts });
    return true;
  }

  if (method === "POST" && pathname === "/v1/alerts") {
    const body = await readBodyJson(req);
    const id = newId("alrt");
    const alert = {
      id,
      workspaceId: body.workspaceId,
      sessionId: body.sessionId ?? null,
      kind: body.kind || "help_request",
      scope: body.scope || "global",
      fromUserId: user.id,
      fromUserName: user.displayName || user.name || "Developer",
      targetUserId: body.targetUserId ?? null,
      note: body.note ?? null,
      relatedRequestId: body.relatedRequestId ?? null,
      resolvedAt: null,
      createdAt: nowIso(),
    };
    store.state.alerts[id] = alert;
    store.save();
    sendJson(res, 200, { alert });
    return true;
  }

  const alertResolveMatch = /^\/v1\/alerts\/([^/]+)\/resolve$/.exec(pathname);
  if (method === "POST" && alertResolveMatch) {
    const alert = store.state.alerts[decodeURIComponent(alertResolveMatch[1])];
    if (!alert) {
      sendJson(res, 404, { error: "alert not found" });
      return true;
    }
    alert.resolvedAt = nowIso();
    store.save();
    sendJson(res, 200, { alert });
    return true;
  }

  // --- /v1/messages ---
  if (method === "GET" && pathname === "/v1/messages") {
    const workspaceId = url.searchParams.get("workspaceId");
    const sessionId = url.searchParams.get("sessionId");
    const messages = Object.values(store.state.agentMessages).filter(
      (m) => (!workspaceId || m.workspaceId === workspaceId) && (!sessionId || m.fromSessionId === sessionId || m.toSessionId === sessionId || m.broadcast)
    );
    sendJson(res, 200, { messages });
    return true;
  }

  if (method === "POST" && pathname === "/v1/messages") {
    const body = await readBodyJson(req);
    const fromSession = store.state.sessions[body.fromSessionId];
    const toSession = body.toSessionId ? store.state.sessions[body.toSessionId] : null;
    const toUser = body.toUserId ? store.state.users[body.toUserId] : null;
    const id = newId("msg");
    const message = {
      id,
      workspaceId: fromSession?.workspaceId || body.workspaceId || "",
      fromSessionId: body.fromSessionId,
      fromUserId: user.id,
      fromUserName: user.displayName || user.name || "Developer",
      fromTaskTitle: fromSession?.title || null,
      toSessionId: body.toSessionId ?? null,
      toUserId: body.toUserId ?? null,
      toUserName: toUser ? (toUser.displayName || toUser.name) : null,
      toTaskTitle: toSession?.title || null,
      broadcast: !!body.broadcast,
      body: String(body.body || ""),
      status: "sent",
      deliveredAt: null,
      createdAt: nowIso(),
    };
    store.state.agentMessages[id] = message;
    store.save();
    sendJson(res, 200, { message, deduplicated: false });
    return true;
  }

  // --- /v1/overlap/check ---
  if (method === "POST" && pathname === "/v1/overlap/check") {
    const body = await readBodyJson(req);
    const active = Object.values(store.state.sessions).filter(
      (s) => s.workspaceId === body.workspaceId && s.status !== "completed" && s.status !== "abandoned"
    );
    const verdicts = active.slice(0, 5).map((s) => ({
      sessionId: s.id,
      taskTitle: s.title,
      severity: s.branch === body.branch ? "adjacent" : "disjoint",
      reason: s.branch === body.branch ? "Shares branch" : "Separate branch",
    }));
    sendJson(res, 200, { verdicts });
    return true;
  }

  return false;
}
