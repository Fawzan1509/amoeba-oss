import { newId, nowIso, readBodyJson, sendJson } from "../utils.mjs";
import { authenticateRequest } from "./auth.mjs";

function getOrCreateSwarm(store, sessionId) {
  if (!store.state.swarmStates[sessionId]) {
    store.state.swarmStates[sessionId] = {
      sessionId,
      enabled: false,
      cap: 8,
      revision: 0,
      goal: null,
      agents: [],
      executions: {},
      tasks: [],
      messages: [],
      blockers: [],
    };
  }
  return store.state.swarmStates[sessionId];
}

function toSwarmSnapshot(swarm) {
  const tasks = swarm.tasks || [];
  const counts = { queued: 0, claimed: 0, blocked: 0, completed: 0, failed: 0 };
  for (const t of tasks) {
    if (counts[t.status] !== undefined) counts[t.status] += 1;
  }
  const executions = Object.values(swarm.executions || {});
  const occupancy = executions.filter((e) => e.state === "executing" || e.state === "reserved").length;
  return {
    overview: { partial: false, goalTasks: counts },
    sessionId: swarm.sessionId,
    enabled: swarm.enabled,
    cap: swarm.cap,
    revision: swarm.revision,
    goal: swarm.goal,
    occupancy,
    agents: swarm.agents || [],
    executions,
    tasks,
    blockers: swarm.blockers || [],
  };
}

export async function handleSwarmRoutes(ctx) {
  const { req, res, pathname, url, store, brainBaseUrl } = ctx;
  const method = req.method;

  const isSwarmPath = pathname.startsWith("/v1/agent-runs")
    || /^\/v1\/sessions\/[^/]+\/(?:swarm|tasks|agents|runnable-runs|amoeba-children|snapshot|guidance-requests)/.test(pathname);
  if (!isSwarmPath) return false;

  const authCtx = await authenticateRequest(req, store);
  if (!authCtx) {
    sendJson(res, 401, { error: "unauthorized" });
    return true;
  }
  const user = authCtx.user;

  // --- /v1/agent-runs* ---
  if (method === "POST" && pathname === "/v1/agent-runs") {
    const body = await readBodyJson(req);
    const id = newId("run");
    const run = {
      id,
      workspaceId: body.workspaceId,
      sessionId: body.sessionId,
      participantId: body.participantId,
      initiatorUserId: user.id,
      parentRunId: body.parentRunId ?? null,
      status: "active",
      mode: body.mode || "managed",
      modeVersion: 1,
      modelChoice: body.modelChoice || { kind: "auto" },
      provider: body.modelChoice?.provider || "local",
      modelId: body.modelChoice?.modelId || "default",
      rateCardRevision: "oss-v1",
      input: body.input ?? null,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      endedAt: null,
    };
    store.state.agentRuns[id] = run;
    store.save();
    sendJson(res, 200, run);
    return true;
  }

  const runMatch = /^\/v1\/agent-runs\/([^/]+)(?:\/(.*))?$/.exec(pathname);
  if (runMatch) {
    const runId = decodeURIComponent(runMatch[1]);
    const sub = runMatch[2] || "";
    const run = store.state.agentRuns[runId];
    if (!run) {
      sendJson(res, 404, { error: "agent run not found" });
      return true;
    }

    if (method === "GET" && sub === "") {
      sendJson(res, 200, run);
      return true;
    }

    if (method === "POST" && sub === "cancel") {
      run.status = "cancelled";
      run.endedAt = nowIso();
      run.updatedAt = run.endedAt;
      store.save();
      sendJson(res, 200, run);
      return true;
    }

    if (method === "POST" && sub === "finish") {
      const body = await readBodyJson(req);
      run.status = body.status === "failed" ? "failed" : "completed";
      run.endedAt = nowIso();
      run.updatedAt = run.endedAt;
      store.save();
      sendJson(res, 200, run);
      return true;
    }

    if (method === "PATCH" && sub === "mode") {
      const body = await readBodyJson(req);
      run.mode = body.mode || run.mode;
      run.modeVersion = (run.modeVersion || 1) + 1;
      run.updatedAt = nowIso();
      store.save();
      sendJson(res, 200, run);
      return true;
    }

    if (method === "POST" && sub === "gateway-credential") {
      sendJson(res, 200, {
        baseUrl: `${brainBaseUrl}/v1/managed/inference`,
        token: authCtx.token,
        expiresAt: nowIso(3600 * 1000),
        modeVersion: run.modeVersion || 1,
      });
      return true;
    }

    if (method === "POST" && sub === "execution") {
      const body = await readBodyJson(req);
      const swarm = getOrCreateSwarm(store, run.sessionId);
      const prev = swarm.executions[runId];
      const exec = {
        runId,
        agentId: run.participantId,
        sessionId: run.sessionId,
        state: "reserved",
        ownerProcessId: body.ownerProcessId,
        fence: (prev?.fence || 0) + 1,
        leaseUntil: nowIso((body.leaseSeconds || 90) * 1000),
        wakeMessageId: null,
        priority: body.priority || "human",
        blocker: null,
        goalRevision: swarm.goal?.revision ?? null,
        taskId: prev?.taskId ?? null,
        taskRevision: prev?.taskRevision ?? null,
      };
      swarm.executions[runId] = exec;
      store.save();
      sendJson(res, 200, exec);
      return true;
    }

    if (method === "PATCH" && sub === "execution") {
      const body = await readBodyJson(req);
      const swarm = getOrCreateSwarm(store, run.sessionId);
      const exec = swarm.executions[runId] || {
        runId,
        agentId: run.participantId,
        sessionId: run.sessionId,
        fence: body.fence || 1,
        priority: "human",
        blocker: null,
        goalRevision: swarm.goal?.revision ?? null,
        taskId: null,
        taskRevision: null,
      };
      exec.state = body.state || exec.state;
      exec.ownerProcessId = body.ownerProcessId || exec.ownerProcessId;
      exec.leaseUntil = nowIso((body.leaseSeconds || 90) * 1000);
      swarm.executions[runId] = exec;
      store.save();
      sendJson(res, 200, exec);
      return true;
    }

    if (method === "POST" && sub === "execution/reconcile") {
      const swarm = getOrCreateSwarm(store, run.sessionId);
      sendJson(res, 200, { execution: swarm.executions[runId] || null });
      return true;
    }

    if (method === "POST" && sub === "coordination-context") {
      const swarm = getOrCreateSwarm(store, run.sessionId);
      sendJson(res, 200, {
        sessionId: run.sessionId,
        enabled: swarm.enabled,
        goal: swarm.goal,
        messages: swarm.messages.filter((m) => m.toAgentId === run.participantId && m.state === "queued").slice(0, 20),
      });
      return true;
    }

    if (method === "GET" && sub === "inbox") {
      const swarm = getOrCreateSwarm(store, run.sessionId);
      sendJson(res, 200, {
        messages: swarm.messages.filter((m) => m.toAgentId === run.participantId).slice(0, 20),
      });
      return true;
    }

    if (method === "POST" && sub === "inbox/receipts") {
      const body = await readBodyJson(req);
      const swarm = getOrCreateSwarm(store, run.sessionId);
      const ids = new Set(body.messageIds || []);
      const updated = [];
      for (const m of swarm.messages) {
        if (ids.has(m.messageId)) {
          m.state = body.state || "consumed";
          m.deliveredRunId = runId;
          m.modelTurnId = body.modelTurnId ?? null;
          updated.push(m);
        }
      }
      store.save();
      sendJson(res, 200, { messages: updated.slice(0, 20) });
      return true;
    }

    // --- /v1/agent-runs/:id/children* ---
    if (sub === "children" && method === "GET") {
      const list = store.state.amoebaChildren[runId] || [];
      sendJson(res, 200, { children: list });
      return true;
    }

    if (sub === "children" && method === "POST") {
      const body = await readBodyJson(req);
      const list = store.state.amoebaChildren[runId] || (store.state.amoebaChildren[runId] = []);
      const child = {
        id: newId("chd"),
        parentRunId: runId,
        sessionId: run.sessionId,
        title: body.title || "Subtask",
        prompt: body.prompt || "",
        status: "queued",
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      list.push(child);
      store.save();
      sendJson(res, 200, { child });
      return true;
    }

    if (sub === "children/claim" && method === "POST") {
      const list = store.state.amoebaChildren[runId] || [];
      sendJson(res, 200, { children: list.filter((c) => c.status === "queued") });
      return true;
    }

    if (sub === "learning-source" && method === "POST") {
      sendJson(res, 200, { recorded: true, sourceEventId: newId("src") });
      return true;
    }

    if (sub === "learning-human-source" && method === "POST") {
      sendJson(res, 200, { recorded: true, sourceEventId: newId("hsrc") });
      return true;
    }

    if (sub === "learning-review" && method === "POST") {
      sendJson(res, 200, { reviewId: newId("rev"), state: "claimed" });
      return true;
    }

    if (sub === "procedure-use-source" && method === "POST") {
      sendJson(res, 200, { recorded: true });
      return true;
    }
  }

  // --- /v1/sessions/:id/(swarm|tasks|agents|runnable-runs|amoeba-children|snapshot|guidance-requests) ---
  const sesSwarm = /^\/v1\/sessions\/([^/]+)\/(.+)$/.exec(pathname);
  if (sesSwarm) {
    const sessionId = decodeURIComponent(sesSwarm[1]);
    const sub = sesSwarm[2];
    const session = store.state.sessions[sessionId];
    if (!session) {
      sendJson(res, 404, { error: "session not found" });
      return true;
    }
    const swarm = getOrCreateSwarm(store, sessionId);

    if (method === "GET" && (sub === "swarm" || sub === "swarm/overview")) {
      sendJson(res, 200, toSwarmSnapshot(swarm));
      return true;
    }

    if ((method === "PUT" || method === "PATCH" || method === "POST") && sub === "swarm") {
      const body = await readBodyJson(req);
      if (typeof body.enabled === "boolean") swarm.enabled = body.enabled;
      if (typeof body.cap === "number") swarm.cap = body.cap;
      swarm.revision += 1;
      if (body.goal) {
        swarm.goal = {
          text: body.goal.text,
          acceptance: body.goal.acceptance || [],
          revision: (swarm.goal?.revision || 0) + 1,
          status: "active",
          ownerAgentId: body.goal.ownerAgentId ?? null,
          sponsorUserId: body.sponsor ? user.id : null,
          maxAttempts: body.goal.maxAttempts || 100,
          attempts: 0,
          maxNoProgress: body.goal.maxNoProgress || 20,
          noProgress: 0,
        };
      }
      store.save();
      sendJson(res, 200, toSwarmSnapshot(swarm));
      return true;
    }

    if (method === "POST" && sub === "swarm/admit") {
      const body = await readBodyJson(req);
      const participantId = body.participantId || newId("prt");
      const agentId = participantId;
      if (!swarm.agents.some((a) => a.agentId === agentId)) {
        swarm.agents.push({
          agentId,
          sessionId,
          participantId,
          userId: user.id,
          runtimeKey: body.runtimeKey || "local",
          harness: body.harness || "amoeba",
          capabilities: body.capabilities || { controlledSpawn: true, confirmedCancellation: true, quiescentResume: true, safeDelivery: true },
        });
      }
      swarm.enabled = true;
      store.save();
      sendJson(res, 200, { admitted: true, agentId, snapshot: toSwarmSnapshot(swarm) });
      return true;
    }

    if (method === "POST" && sub === "swarm/stop") {
      swarm.enabled = false;
      if (swarm.goal) swarm.goal.status = "cancelled";
      for (const ex of Object.values(swarm.executions)) {
        ex.state = "stopped";
      }
      store.save();
      sendJson(res, 200, toSwarmSnapshot(swarm));
      return true;
    }

    if (method === "POST" && sub === "swarm/complete") {
      if (swarm.goal) swarm.goal.status = "completed";
      store.save();
      sendJson(res, 200, toSwarmSnapshot(swarm));
      return true;
    }

    if (sub === "swarm/messages" || sub === "swarm/human-messages") {
      if (method === "GET") {
        const msgs = (swarm.messages || []).map((m) => ({
          messageId: m.messageId,
          sessionId,
          fromAgentId: m.fromAgentId,
          fromUserId: m.fromUserId,
          toAgentId: m.toAgentId,
          toUserId: null,
          fromHarness: "amoeba",
          toHarness: "amoeba",
          fromName: user.displayName || "Developer",
          toName: "Agent",
          kind: m.kind || "message",
          body: m.body,
          taskId: m.taskId ?? null,
          replyTo: m.replyTo ?? null,
          replyBody: null,
          state: m.state || "queued",
          createdAt: m.createdAt || nowIso(),
          updatedAt: m.updatedAt || nowIso(),
          deliveredAt: m.deliveredAt ?? null,
          consumedAt: m.consumedAt ?? null,
        }));
        sendJson(res, 200, { sessionId, messages: msgs.slice(0, 50), nextBefore: null, nextAfter: null });
        return true;
      }
      if (method === "POST") {
        const body = await readBodyJson(req);
        const msg = {
          messageId: newId("smsg"),
          sessionId,
          fromAgentId: sub === "swarm/human-messages" ? null : (body.fromAgentId ?? null),
          fromUserId: user.id,
          toAgentId: body.toAgentId ?? null,
          kind: body.kind || (sub === "swarm/human-messages" ? "steering" : "message"),
          body: body.body || "",
          taskId: body.taskId ?? null,
          replyTo: body.replyTo ?? null,
          state: "queued",
          deliveredRunId: null,
          modelTurnId: null,
          createdAt: nowIso(),
          updatedAt: nowIso(),
          deliveredAt: null,
          consumedAt: null,
        };
        swarm.messages.push(msg);
        store.save();
        sendJson(res, 200, { message: msg });
        return true;
      }
    }

    if (method === "GET" && sub === "swarm/learning") {
      sendJson(res, 200, {
        sessionId,
        scope: { kind: "workspace", workspaceId: session.workspaceId },
        memories: [],
        nextCursor: null,
        partial: false,
        settings: { learningEnabled: true, profileUseEnabled: true, reviewBeforeActivation: false, version: 0 },
      });
      return true;
    }

    if (sub === "tasks" && method === "GET") {
      sendJson(res, 200, { tasks: swarm.tasks });
      return true;
    }

    if (sub === "tasks" && method === "POST") {
      const body = await readBodyJson(req);
      const task = {
        taskId: newId("tsk"),
        sessionId,
        deliverable: body.deliverable,
        goalRevision: body.goalRevision ?? swarm.goal?.revision ?? null,
        revision: 1,
        title: body.title || "Task",
        scope: body.scope || [],
        acceptance: body.acceptance || [],
        dependencies: body.dependencies || [],
        ownerAgentId: body.ownerAgentId ?? null,
        status: "queued",
        results: [],
      };
      swarm.tasks.push(task);
      store.save();
      sendJson(res, 200, { task });
      return true;
    }

    if (method === "GET" && sub === "agents") {
      sendJson(res, 200, { agents: swarm.agents });
      return true;
    }

    if (method === "GET" && sub === "runnable-runs") {
      const runs = Object.values(store.state.agentRuns).filter((r) => r.sessionId === sessionId && (r.status === "queued" || r.status === "active"));
      sendJson(res, 200, { runs });
      return true;
    }

    if (method === "GET" && sub === "amoeba-children") {
      const all = [];
      for (const r of Object.values(store.state.agentRuns)) {
        if (r.sessionId === sessionId && store.state.amoebaChildren[r.id]) {
          all.push(...store.state.amoebaChildren[r.id]);
        }
      }
      sendJson(res, 200, { children: all });
      return true;
    }

    if (method === "GET" && sub === "snapshot") {
      sendJson(res, 200, { snapshot: store.state.workspaces[session.workspaceId]?.lastSnapshot || null });
      return true;
    }

    if (method === "GET" && sub === "guidance-requests") {
      sendJson(res, 200, { requests: [] });
      return true;
    }
  }

  return false;
}
