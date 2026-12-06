import {
  newId,
  nowIso,
  readBodyJson,
  sendJson,
} from "../utils.mjs";
import { authenticateRequest } from "./auth.mjs";

function computeSessionUsage(store, sessionId) {
  let tokensIn = 0;
  let tokensOut = 0;
  let elapsedMs = 0;
  const byModel = {};
  for (const t of Object.values(store.state.turns)) {
    if (t.sessionId === sessionId) {
      const tin = t.tokensIn || 0;
      const tout = t.tokensOut || 0;
      tokensIn += tin;
      tokensOut += tout;
      if (t.model) {
        const entry = byModel[t.model] || (byModel[t.model] = { tokensIn: 0, tokensOut: 0 });
        entry.tokensIn += tin;
        entry.tokensOut += tout;
      }
      if (t.endedAt && t.startedAt) {
        elapsedMs += Math.max(0, Date.parse(t.endedAt) - Date.parse(t.startedAt));
      }
    }
  }
  return {
    tokensIn,
    tokensOut,
    byModel,
    elapsedMs,
    estimatedCostUsd: "0",
    costUsd: "0",
  };
}

function buildLanes(store, sessionId) {
  const parts = Object.values(store.state.participants).filter((p) => p.sessionId === sessionId);
  const allTurns = Object.values(store.state.turns).filter((t) => t.sessionId === sessionId);
  const allApprovals = Object.values(store.state.approvals).filter((a) => a.sessionId === sessionId && a.status === "pending");
  const allTakeovers = Object.values(store.state.laneTakeovers).filter((t) => t.sessionId === sessionId && t.status !== "cancelled" && !t.completedAt);

  return parts.map((p) => {
    const activeTurn = allTurns.find((t) => t.participantId === p.id && !t.endedAt);
    const pendingApproval = allApprovals.find((a) => a.requestingParticipantId === p.id);
    const takeover = allTakeovers.find((t) => t.participantId === p.id);
    const status = pendingApproval ? "blocked" : activeTurn ? "running" : takeover ? "waiting" : "idle";
    return {
      participantId: p.id,
      ownerUserId: p.userId,
      driverUserId: p.driverUserId || p.userId,
      agentKind: p.agentKind,
      model: activeTurn?.model ?? null,
      effort: activeTurn?.effort ?? null,
      status,
      turnId: activeTurn?.id ?? null,
      takeoverId: takeover?.id ?? null,
      pendingApprovalId: pendingApproval?.id ?? null,
      writer: p.writer ?? null,
    };
  });
}

export async function handleSessionRoutes(ctx) {
  const { req, res, pathname, url, store } = ctx;
  const method = req.method;

  const isSessionPath = pathname === "/v1/sessions"
    || pathname.startsWith("/v1/sessions/")
    || pathname.startsWith("/v1/turns/")
    || pathname === "/v1/transcripts"
    || pathname === "/v1/usage"
    || pathname === "/v1/heartbeat"
    || pathname.startsWith("/v1/work-requests")
    || pathname.startsWith("/v1/approvals")
    || pathname.startsWith("/v1/guidance")
    || pathname.startsWith("/v1/participants/")
    || pathname.startsWith("/v1/lane-takeovers/")
    || pathname.startsWith("/v1/subagents/");

  if (!isSessionPath) return false;

  const authCtx = await authenticateRequest(req, store);
  if (!authCtx) {
    sendJson(res, 401, { error: "unauthorized" });
    return true;
  }
  const user = authCtx.user;

  // --- POST /v1/sessions (register/create) ---
  if (method === "POST" && pathname === "/v1/sessions") {
    const body = await readBodyJson(req);
    const workspaceId = body.workspaceId;
    if (!store.state.workspaces[workspaceId]) {
      sendJson(res, 404, { error: "workspace not found" });
      return true;
    }
    if (!store.isMember(workspaceId, user.id)) {
      sendJson(res, 403, { error: "forbidden" });
      return true;
    }
    const existing = body.idempotencyKey
      ? Object.values(store.state.sessions).find((s) => s.workspaceId === workspaceId && s.idempotencyKey === body.idempotencyKey)
      : null;

    if (existing) {
      const part = Object.values(store.state.participants).find((p) => p.sessionId === existing.id && p.userId === user.id);
      sendJson(res, 200, { session: existing, participantId: part?.id ?? "", joinedExisting: true });
      return true;
    }

    const sessionId = newId("ses");
    const participantId = newId("prt");
    const createdAt = nowIso();
    const taskTitle = String(body.title || body.firstPrompt || body.taskDescription || "Untitled session").trim();
    const taskSummary = String(body.taskDescription || body.firstPrompt || body.title || "Session").trim();
    const session = {
      id: sessionId,
      workspaceId,
      taskTitle,
      taskSummary,
      title: taskTitle,
      branch: String(body.branch || store.state.workspaces[workspaceId].defaultBranch || "main"),
      baseCommit: typeof body.baseCommit === "string" && body.baseCommit.length === 40 ? body.baseCommit : "0".repeat(40),
      status: "active",
      startedBy: user.id,
      flow: body.flow || "native",
      outcome: null,
      outcomeNote: null,
      createdBy: user.id,
      ownerUserId: user.id,
      idempotencyKey: body.idempotencyKey || null,
      openedAtByUser: { [user.id]: createdAt },
      createdAt,
      updatedAt: createdAt,
      lastOpenedAt: createdAt,
      endedAt: null,
    };
    const participant = {
      id: participantId,
      sessionId,
      userId: user.id,
      driverUserId: user.id,
      userName: user.displayName || user.name || "Developer",
      avatarUrl: user.avatarUrl ?? null,
      machineId: body.machineId || "local-machine",
      agentKind: body.agentKind || "amoeba",
      connection: "connected",
      presence: "active",
      dirtyFiles: [],
      writer: null,
      lastSeenAt: createdAt,
      joinedAt: createdAt,
    };
    store.state.sessions[sessionId] = session;
    store.state.participants[participantId] = participant;
    store.state.planSteps[sessionId] = [];
    store.state.transcriptChunks[sessionId] = [];
    store.state.locks[sessionId] = [];
    store.state.checkpoints[sessionId] = [];
    store.state.watchers[sessionId] = [];
    store.state.browsers[sessionId] = [];
    store.appendActivity(workspaceId, sessionId, user.id, "session.started", { title: session.title, participantId });
    store.save();
    sendJson(res, 200, { session, participantId, joinedExisting: false });
    return true;
  }

  // --- /v1/turns/:id ---
  const turnPatch = /^\/v1\/turns\/([^/]+)$/.exec(pathname);
  if (method === "PATCH" && turnPatch) {
    const turn = store.state.turns[decodeURIComponent(turnPatch[1])];
    if (!turn) {
      sendJson(res, 404, { error: "turn not found" });
      return true;
    }
    const body = await readBodyJson(req);
    turn.outcome = body.outcome || "completed";
    turn.endedAt = nowIso();
    const s = store.state.sessions[turn.sessionId];
    let sourceEventId;
    if (s) {
      s.updatedAt = turn.endedAt;
      const evt = store.appendActivity(s.workspaceId, s.id, user.id, "turn.ended", { turnId: turn.id, outcome: turn.outcome });
      sourceEventId = evt.id;
    }
    store.save();
    sendJson(res, 200, { turn, ...(sourceEventId ? { sourceEventId } : {}) });
    return true;
  }

  // --- /v1/transcripts ---
  if (method === "POST" && pathname === "/v1/transcripts") {
    const body = await readBodyJson(req);
    const { sessionId, participantId, chunks = [] } = body;
    if (!store.state.sessions[sessionId]) {
      sendJson(res, 404, { error: "session not found" });
      return true;
    }
    const list = store.state.transcriptChunks[sessionId] || (store.state.transcriptChunks[sessionId] = []);
    const stored = [];
    const skippedSeqs = [];
    let nextSeq = list.reduce((max, c) => Math.max(max, c.seq), -1) + 1;

    for (const chunk of chunks) {
      if (typeof chunk.seq === "number" && list.some((c) => c.participantId === participantId && c.seq === chunk.seq)) {
        skippedSeqs.push(chunk.seq);
        continue;
      }
      const seq = typeof chunk.seq === "number" ? chunk.seq : nextSeq++;
      nextSeq = Math.max(nextSeq, seq + 1);
      const entry = {
        id: newId("chk"),
        participantId,
        seq,
        role: chunk.role || "assistant",
        content: String(chunk.content ?? ""),
        authorUserId: chunk.role === "user" ? user.id : null,
        agentKind: chunk.agentKind ?? null,
        turnMetrics: chunk.turnMetrics ?? undefined,
        ts: chunk.ts || nowIso(),
      };
      list.push(entry);
      stored.push({ seq: entry.seq, role: entry.role, ts: entry.ts });
    }
    const session = store.state.sessions[sessionId];
    session.updatedAt = nowIso();
    store.appendActivity(session.workspaceId, sessionId, user.id, "transcript.appended", { participantId, count: stored.length });
    store.save();
    sendJson(res, 200, { chunks: stored, skippedSeqs });
    return true;
  }

  // --- /v1/usage ---
  if (method === "POST" && pathname === "/v1/usage") {
    const body = await readBodyJson(req);
    const m = store.ensureUserManaged(user.id);
    if (Array.isArray(body.events)) {
      for (const ev of body.events) {
        m.usageEvents.push({ ...ev, turnId: body.turnId ?? null, participantId: body.participantId });
      }
    }
    if (body.turnId && store.state.turns[body.turnId]) {
      const t = store.state.turns[body.turnId];
      for (const ev of body.events || []) {
        t.tokensIn = (t.tokensIn || 0) + (ev.tokensIn || 0);
        t.tokensOut = (t.tokensOut || 0) + (ev.tokensOut || 0);
      }
    }
    store.save();
    sendJson(res, 204, null);
    return true;
  }

  // --- /v1/heartbeat ---
  if (method === "POST" && pathname === "/v1/heartbeat") {
    const body = await readBodyJson(req);
    const part = store.state.participants[body.participantId];
    if (part) {
      part.lastSeenAt = nowIso();
      if (Array.isArray(body.dirtyFiles)) part.dirtyFiles = body.dirtyFiles;
      if ("writer" in body) part.writer = body.writer;
      store.save();
    }
    sendJson(res, 204, null);
    return true;
  }

  // --- /v1/work-requests ---
  if (method === "POST" && pathname === "/v1/work-requests") {
    const body = await readBodyJson(req);
    const id = newId("wrq");
    const wr = {
      id,
      fromSessionId: body.fromSessionId,
      targetSessionId: body.targetSessionId,
      proposedStepIds: body.proposedStepIds || [],
      status: "pending",
      createdBy: user.id,
      createdAt: nowIso(),
    };
    store.state.workRequests[id] = wr;
    store.save();
    sendJson(res, 200, { request: wr, autoAccepted: false, joinedParticipantId: null });
    return true;
  }

  const wrRespond = /^\/v1\/work-requests\/([^/]+)\/respond$/.exec(pathname);
  if (method === "POST" && wrRespond) {
    const wr = store.state.workRequests[decodeURIComponent(wrRespond[1])];
    if (!wr) {
      sendJson(res, 404, { error: "work request not found" });
      return true;
    }
    const body = await readBodyJson(req);
    wr.status = body.accept ? "accepted" : "declined";
    store.save();
    sendJson(res, 200, { request: wr, joinedParticipantId: null, skippedStepIds: [] });
    return true;
  }

  // --- /v1/approvals ---
  if (method === "GET" && pathname === "/v1/approvals") {
    const sessionId = url.searchParams.get("sessionId");
    const approvals = Object.values(store.state.approvals).filter((a) => !sessionId || a.sessionId === sessionId);
    sendJson(res, 200, { approvals });
    return true;
  }

  if (method === "POST" && pathname === "/v1/approvals") {
    const body = await readBodyJson(req);
    const id = newId("apr");
    const approval = {
      id,
      sessionId: body.sessionId,
      requestingParticipantId: body.requestingParticipantId,
      requestingUserName: user.displayName || user.name || "Developer",
      sponsorUserName: user.displayName || user.name || "Developer",
      action: body.action || "Bash",
      target: body.target || "",
      reason: body.reason || "",
      capabilities: body.capabilities || [],
      argumentsHash: body.argumentsHash || "",
      status: "pending",
      decidedByName: null,
      decidedAt: null,
      createdAt: nowIso(),
    };
    store.state.approvals[id] = approval;
    store.save();
    sendJson(res, 200, { approval });
    return true;
  }

  const aprGet = /^\/v1\/approvals\/([^/]+)$/.exec(pathname);
  if (method === "GET" && aprGet) {
    const approval = store.state.approvals[decodeURIComponent(aprGet[1])];
    if (!approval) {
      sendJson(res, 404, { error: "approval not found" });
      return true;
    }
    sendJson(res, 200, { approval });
    return true;
  }

  const aprDecide = /^\/v1\/approvals\/([^/]+)\/decide$/.exec(pathname);
  if (method === "POST" && aprDecide) {
    const approval = store.state.approvals[decodeURIComponent(aprDecide[1])];
    if (!approval) {
      sendJson(res, 404, { error: "approval not found" });
      return true;
    }
    const body = await readBodyJson(req);
    approval.status = body.decision || "approved";
    approval.decidedByName = user.displayName || user.name || "Developer";
    approval.decidedAt = nowIso();
    store.save();
    sendJson(res, 200, { approval });
    return true;
  }

  // --- /v1/guidance & /v1/participants/:id/guidance ---
  if (method === "GET" && pathname === "/v1/guidance") {
    const sessionId = url.searchParams.get("sessionId");
    const list = Object.values(store.state.guidance).filter((g) => !sessionId || g.sessionId === sessionId);
    sendJson(res, 200, { guidance: list });
    return true;
  }

  if (method === "POST" && pathname === "/v1/guidance") {
    const body = await readBodyJson(req);
    const id = newId("gdn");
    const guidance = {
      id,
      sessionId: body.sessionId,
      targetParticipantId: body.targetParticipantId,
      authorUserId: user.id,
      authorName: user.displayName || user.name || "Developer",
      text: body.text || "",
      status: "pending",
      deliveredTurnId: null,
      createdAt: nowIso(),
    };
    store.state.guidance[id] = guidance;
    store.save();
    sendJson(res, 200, { guidance });
    return true;
  }

  const partGuidance = /^\/v1\/participants\/([^/]+)\/guidance$/.exec(pathname);
  if (method === "GET" && partGuidance) {
    const participantId = decodeURIComponent(partGuidance[1]);
    const list = Object.values(store.state.guidance).filter((g) => g.targetParticipantId === participantId && g.status === "pending");
    sendJson(res, 200, { guidance: list });
    return true;
  }

  const gdnAction = /^\/v1\/guidance\/([^/]+)\/(decide|deliver|undeliverable)$/.exec(pathname);
  if ((method === "POST" || method === "PATCH") && gdnAction) {
    const guidance = store.state.guidance[decodeURIComponent(gdnAction[1])];
    if (!guidance) {
      sendJson(res, 404, { error: "guidance not found" });
      return true;
    }
    const action = gdnAction[2];
    const body = await readBodyJson(req);
    if (action === "decide") guidance.status = body.decision === "denied" ? "undeliverable" : "pending";
    if (action === "deliver") {
      guidance.status = "delivered";
      guidance.deliveredTurnId = body.turnId ?? null;
    }
    if (action === "undeliverable") guidance.status = "undeliverable";
    store.save();
    sendJson(res, 200, { guidance });
    return true;
  }

  // --- /v1/participants/:id/takeover & /v1/lane-takeovers/:id/checkpoint ---
  const partTakeover = /^\/v1\/participants\/([^/]+)\/takeover$/.exec(pathname);
  if (method === "POST" && partTakeover) {
    const participantId = decodeURIComponent(partTakeover[1]);
    const part = store.state.participants[participantId];
    if (!part) {
      sendJson(res, 404, { error: "participant not found" });
      return true;
    }
    const body = await readBodyJson(req);
    const id = newId("lto");
    const takeover = {
      id,
      sessionId: part.sessionId,
      participantId,
      ownerUserId: part.userId,
      requestedByUserId: user.id,
      previousDriverUserId: part.driverUserId || part.userId,
      prompt: body.prompt || "",
      status: "waiting",
      requestedAt: nowIso(),
      completedAt: null,
    };
    part.driverUserId = user.id;
    store.state.laneTakeovers[id] = takeover;
    store.save();
    sendJson(res, 200, { takeover });
    return true;
  }

  const ltoCheckpoint = /^\/v1\/lane-takeovers\/([^/]+)\/checkpoint$/.exec(pathname);
  if (method === "POST" && ltoCheckpoint) {
    const takeover = store.state.laneTakeovers[decodeURIComponent(ltoCheckpoint[1])];
    if (!takeover) {
      sendJson(res, 404, { error: "takeover not found" });
      return true;
    }
    takeover.status = "active";
    takeover.completedAt = nowIso();
    const turnId = newId("trn");
    const turn = {
      id: turnId,
      sessionId: takeover.sessionId,
      participantId: takeover.participantId,
      userId: user.id,
      agentKind: "amoeba",
      model: null,
      effort: null,
      outcome: null,
      startedAt: nowIso(),
      endedAt: null,
    };
    store.state.turns[turnId] = turn;
    store.save();
    sendJson(res, 200, { takeover, turn });
    return true;
  }

  // --- /v1/subagents/:id ---
  const subPatch = /^\/v1\/subagents\/([^/]+)$/.exec(pathname);
  if (method === "PATCH" && subPatch) {
    const sub = store.state.subagents[decodeURIComponent(subPatch[1])];
    if (!sub) {
      sendJson(res, 404, { error: "subagent not found" });
      return true;
    }
    const body = await readBodyJson(req);
    Object.assign(sub, body);
    store.save();
    sendJson(res, 200, { subagent: sub });
    return true;
  }

  // --- /v1/sessions/:id/* ---
  const sesMatch = /^\/v1\/sessions\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (sesMatch) {
    const sessionId = decodeURIComponent(sesMatch[1]);
    const sub = sesMatch[2] || "";
    const session = store.state.sessions[sessionId];
    if (!session) {
      // Let swarm handler check if needed, or return 404
      sendJson(res, 404, { error: "session not found" });
      return true;
    }
    if (session.workspaceId && !store.isMember(session.workspaceId, user.id)) {
      sendJson(res, 403, { error: "forbidden" });
      return true;
    }

    if (method === "GET" && sub === "") {
      const parts = Object.values(store.state.participants).filter((p) => p.sessionId === sessionId);
      const activeSponsorsByParticipantId = {};
      for (const t of Object.values(store.state.turns)) {
        if (t.sessionId === sessionId && !t.endedAt) {
          activeSponsorsByParticipantId[t.participantId] = t.userId || user.id;
        }
      }
      sendJson(res, 200, {
        session,
        participants: parts,
        watchers: store.state.watchers[sessionId] || [],
        browsers: store.state.browsers[sessionId] || [],
        steps: store.state.planSteps[sessionId] || [],
        usage: computeSessionUsage(store, sessionId),
        activeSponsorsByParticipantId,
        lanes: buildLanes(store, sessionId),
      });
      return true;
    }

    if (method === "DELETE" && sub === "") {
      delete store.state.sessions[sessionId];
      for (const p of Object.values(store.state.participants)) {
        if (p.sessionId === sessionId) delete store.state.participants[p.id];
      }
      store.save();
      sendJson(res, 200, { deleted: true });
      return true;
    }

    if (method === "POST" && sub === "title") {
      const body = await readBodyJson(req);
      session.title = String(body.title || session.title).trim() || session.title;
      session.updatedAt = nowIso();
      store.save();
      sendJson(res, 200, { session });
      return true;
    }

    if (method === "POST" && sub === "end") {
      const body = await readBodyJson(req);
      session.status = body.result === "abandoned" ? "abandoned" : "completed";
      session.outcome = body.result === "abandoned" ? "abandoned" : "succeeded";
      session.outcomeNote = body.note ?? null;
      session.endedAt = nowIso();
      session.updatedAt = session.endedAt;
      store.appendActivity(session.workspaceId, sessionId, user.id, "session.ended", { status: session.status });
      store.save();
      sendJson(res, 200, { session });
      return true;
    }

    if (method === "POST" && sub === "open") {
      session.openedAtByUser = session.openedAtByUser || {};
      session.openedAtByUser[user.id] = nowIso();
      store.save();
      sendJson(res, 204, null);
      return true;
    }

    if (method === "POST" && sub === "outcome") {
      const body = await readBodyJson(req);
      session.outcome = body.outcome;
      session.outcomeNote = body.note;
      session.status = body.outcome === "abandoned" ? "abandoned" : "completed";
      session.endedAt = nowIso();
      session.updatedAt = session.endedAt;
      store.save();
      sendJson(res, 200, { session });
      return true;
    }

    if (method === "POST" && sub === "mark") {
      const body = await readBodyJson(req);
      const part = store.state.participants[body.participantId];
      if (part) {
        part.status = body.status;
        part.inFlight = body.inFlight ?? null;
      }
      store.save();
      sendJson(res, 204, null);
      return true;
    }

    if (method === "POST" && sub === "join") {
      const body = await readBodyJson(req);
      if (!body.machineId && !body.agentKind) {
        const watchers = store.state.watchers[sessionId] || (store.state.watchers[sessionId] = []);
        if (!watchers.some((w) => w.userId === user.id)) {
          watchers.push({
            userId: user.id,
            displayName: user.displayName || user.name || "Developer",
            avatarUrl: user.avatarUrl ?? null,
            since: nowIso(),
          });
        }
        store.save();
        sendJson(res, 200, { session, participantId: null, steps: store.state.planSteps[sessionId] || [] });
        return true;
      }
      const existing = Object.values(store.state.participants).find((p) => p.sessionId === sessionId && p.userId === user.id);
      const participantId = existing?.id || newId("prt");
      if (!existing) {
        store.state.participants[participantId] = {
          id: participantId,
          sessionId,
          userId: user.id,
          driverUserId: user.id,
          userName: user.displayName || user.name || "Developer",
          avatarUrl: user.avatarUrl ?? null,
          machineId: body.machineId || "local-machine",
          agentKind: body.agentKind || "amoeba",
          connection: "connected",
          presence: "active",
          dirtyFiles: [],
          writer: null,
          lastSeenAt: nowIso(),
          joinedAt: nowIso(),
        };
      }
      store.save();
      sendJson(res, 200, { session, participantId, steps: store.state.planSteps[sessionId] || [] });
      return true;
    }

    if (method === "POST" && sub === "leave") {
      const body = await readBodyJson(req);
      if (body.participantId && store.state.participants[body.participantId]) {
        store.state.participants[body.participantId].presence = "absent";
      }
      store.state.watchers[sessionId] = (store.state.watchers[sessionId] || []).filter((w) => w.userId !== user.id);
      store.save();
      sendJson(res, 204, null);
      return true;
    }

    if ((method === "POST" || method === "PUT") && sub === "browser") {
      const body = await readBodyJson(req);
      let list = store.state.browsers[sessionId] || (store.state.browsers[sessionId] = []);
      list = list.filter((b) => b.userId !== user.id);
      if (body.url) {
        list.unshift({
          userId: user.id,
          displayName: user.displayName || user.name || "Developer",
          url: body.url,
          title: body.title || "",
          updatedAt: nowIso(),
        });
      }
      store.state.browsers[sessionId] = list;
      store.save();
      sendJson(res, 204, null);
      return true;
    }

    if (method === "POST" && sub === "watcher") {
      const watchers = store.state.watchers[sessionId] || (store.state.watchers[sessionId] = []);
      if (!watchers.some((w) => w.userId === user.id)) {
        watchers.push({
          userId: user.id,
          displayName: user.displayName || user.name || "Developer",
          avatarUrl: user.avatarUrl ?? null,
          since: nowIso(),
        });
      }
      store.save();
      sendJson(res, 204, null);
      return true;
    }

    if (method === "POST" && sub === "plan") {
      const body = await readBodyJson(req);
      const planId = newId("pln");
      const validStatuses = new Set(["unstarted", "in_progress", "done", "blocked"]);
      const steps = (body.steps || []).map((st, idx) => ({
        id: st.id || newId("stp"),
        planId,
        sessionId,
        index: idx,
        description: st.description,
        files: st.files || [],
        status: validStatuses.has(st.status) ? st.status : "unstarted",
        blockedReason: st.blockedReason ?? null,
        ownerParticipantId: st.ownerParticipantId ?? null,
        assigneeUserId: st.assigneeUserId ?? null,
        assigneeName: st.assigneeName ?? null,
        assignedBy: st.assignedBy ?? null,
        assignedAt: st.assignedAt ?? null,
        taskId: st.taskId ?? null,
      }));
      store.state.planSteps[sessionId] = steps;
      if (session.status !== "completed" && session.status !== "abandoned") session.status = "active";
      session.updatedAt = nowIso();
      store.save();
      sendJson(res, 200, { steps });
      return true;
    }

    const stepMatch = /^plan\/steps\/([^/]+)$/.exec(sub);
    if (method === "PATCH" && stepMatch) {
      const stepId = decodeURIComponent(stepMatch[1]);
      const steps = store.state.planSteps[sessionId] || [];
      const step = steps.find((s) => s.id === stepId);
      if (!step) {
        sendJson(res, 404, { error: "step not found" });
        return true;
      }
      const body = await readBodyJson(req);
      if (body.status !== undefined) step.status = body.status;
      if (body.blockedReason !== undefined) step.blockedReason = body.blockedReason;
      if (body.ownerParticipantId !== undefined) step.ownerParticipantId = body.ownerParticipantId;
      if (body.assigneeUserId !== undefined) step.assigneeUserId = body.assigneeUserId;
      store.save();
      sendJson(res, 200, { step });
      return true;
    }

    if (sub === "locks") {
      const locks = store.state.locks[sessionId] || (store.state.locks[sessionId] = []);
      if (method === "GET") {
        sendJson(res, 200, { locks, others: [] });
        return true;
      }
      const body = await readBodyJson(req);
      const pid = body.participantId;
      const paths = Array.isArray(body.paths) ? body.paths : [];
      if (method === "POST") {
        for (const p of paths) {
          if (!locks.some((l) => l.file === p && l.participantId === pid)) {
            locks.push({ file: p, participantId: pid, kind: "claim" });
          }
        }
        store.save();
        sendJson(res, 200, { locks, others: [] });
        return true;
      }
      if (method === "DELETE") {
        const drop = new Set(paths);
        store.state.locks[sessionId] = locks.filter((l) => !(l.participantId === pid && drop.has(l.file)));
        store.save();
        sendJson(res, 204, null);
        return true;
      }
    }

    if (method === "POST" && sub === "turns") {
      const body = await readBodyJson(req);
      const id = newId("trn");
      const turn = {
        id,
        sessionId,
        participantId: body.participantId,
        userId: user.id,
        sponsorUserId: user.id,
        runId: body.runId ?? null,
        agentKind: body.agentKind || "amoeba",
        model: body.model ?? null,
        effort: body.effort ?? null,
        outcome: null,
        tokensIn: 0,
        tokensOut: 0,
        startedAt: nowIso(),
        endedAt: null,
      };
      store.state.turns[id] = turn;
      store.appendActivity(session.workspaceId, sessionId, user.id, "turn.started", { turnId: id, participantId: body.participantId });
      store.save();
      sendJson(res, 200, { turn });
      return true;
    }

    if (method === "GET" && sub === "transcript") {
      const all = store.state.transcriptChunks[sessionId] || [];
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 100)));
      sendJson(res, 200, { chunks: all.slice(-limit), nextBefore: null });
      return true;
    }

    if (method === "GET" && sub === "live-output") {
      const all = store.state.transcriptChunks[sessionId] || [];
      const last = all[all.length - 1];
      sendJson(res, 200, {
        sessionId,
        output: last?.content || "",
        updatedAt: last?.ts || session.updatedAt,
      });
      return true;
    }

    if (method === "GET" && sub === "checkpoints") {
      sendJson(res, 200, { checkpoints: store.state.checkpoints[sessionId] || [] });
      return true;
    }

    if (method === "POST" && sub === "checkpoints") {
      const body = await readBodyJson(req);
      const cp = { id: newId("cp"), sessionId, ...body, createdAt: nowIso() };
      (store.state.checkpoints[sessionId] = store.state.checkpoints[sessionId] || []).push(cp);
      store.save();
      sendJson(res, 200, { checkpoint: cp });
      return true;
    }

    if (method === "GET" && sub === "subagents") {
      const items = Object.values(store.state.subagents).filter((s) => s.sessionId === sessionId);
      sendJson(res, 200, { items });
      return true;
    }

    if (method === "POST" && sub === "subagents") {
      const body = await readBodyJson(req);
      const id = newId("sub");
      const subagent = {
        id,
        sessionId,
        commentId: body.commentId ?? null,
        parentTurnId: body.parentTurnId ?? null,
        parentRevision: body.parentRevision || "0".repeat(40),
        creatorUserId: user.id,
        sponsorUserId: user.id,
        participantId: null,
        machineId: body.machineId || "local-machine",
        agentKind: body.agentKind || "amoeba",
        permissionMode: body.permissionMode || "default",
        task: body.task || "",
        childRef: null,
        status: "running",
        files: [],
        checks: [],
        requiredChecks: body.requiredChecks || [],
        candidateRevision: null,
        resultRevision: null,
        checkedParentRevision: null,
        integration: "not_attempted",
        parentMoves: 0,
        capsuleDeliveredAt: null,
        createdAt: nowIso(),
        endedAt: null,
      };
      store.state.subagents[id] = subagent;
      store.save();
      sendJson(res, 200, { subagent });
      return true;
    }

    if (method === "POST" && sub === "takeover") {
      const body = await readBodyJson(req);
      const participantId = body.mode === "reserve" ? null : newId("prt");
      if (participantId) {
        store.state.participants[participantId] = {
          id: participantId,
          sessionId,
          userId: user.id,
          driverUserId: user.id,
          userName: user.displayName || user.name || "Developer",
          avatarUrl: user.avatarUrl ?? null,
          machineId: body.machineId || "local-machine",
          agentKind: body.agentKind || "amoeba",
          presence: "active",
          dirtyFiles: [],
          writer: null,
          lastSeenAt: nowIso(),
          joinedAt: nowIso(),
        };
      }
      store.save();
      sendJson(res, 200, {
        session,
        participantId,
        snapshot: null,
        plan: store.state.planSteps[sessionId] || [],
        inFlight: null,
        closedTurnId: null,
      });
      return true;
    }

    if (method === "POST" && sub === "invite") {
      const body = await readBodyJson(req);
      const id = newId("alrt");
      const alert = {
        id,
        workspaceId: session.workspaceId,
        sessionId,
        kind: "help_request",
        scope: "targeted",
        fromUserId: user.id,
        fromUserName: user.displayName || user.name || "Developer",
        targetUserId: body.userId,
        note: body.note ?? null,
        relatedRequestId: null,
        resolvedAt: null,
        createdAt: nowIso(),
      };
      store.state.alerts[id] = alert;
      store.save();
      sendJson(res, 200, { alert, seats: null });
      return true;
    }
  }

  return false;
}
