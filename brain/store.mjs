import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomTokenHex, nowIso, hashPassword } from "./utils.mjs";

export function resolveCoordHome() {
  const fromEnv = process.env.COORD_HOME;
  if (typeof fromEnv === "string" && fromEnv.trim()) {
    return path.resolve(fromEnv.trim());
  }
  const fromConfig = process.env.COORD_CONFIG;
  if (typeof fromConfig === "string" && fromConfig.trim()) {
    return path.dirname(path.resolve(fromConfig.trim()));
  }
  return path.join(os.homedir(), ".amoeba-oss");
}

function createInitialState() {
  return {
    version: 1,
    jwtSecret: randomTokenHex(32),
    users: {},
    revokedTokens: {},
    deviceCodes: {},
    oauthAttempts: {},
    emailChallenges: {},
    workspaces: {},
    memberships: [],
    invites: {},
    sessions: {},
    participants: {},
    watchers: {},
    browsers: {},
    planSteps: {},
    transcriptChunks: {},
    locks: {},
    turns: {},
    checkpoints: {},
    workRequests: {},
    boardItems: {},
    agentMessages: {},
    alerts: {},
    approvals: {},
    guidance: {},
    memories: {},
    learningSettings: {},
    opportunities: {},
    subagents: {},
    laneTakeovers: {},
    agentRuns: {},
    amoebaChildren: {},
    swarmStates: {},
    workDependencies: {},
    workspaceGraphs: {},
    activity: [],
    workspaceSeqCounters: {},
    managedAccounts: {},
    errorReports: [],
  };
}

export class BrainStore {
  constructor(coordHome = resolveCoordHome()) {
    this.coordHome = coordHome;
    this.dbPath = path.join(coordHome, "brain-state.json");
    this.state = this.load();
    this.wsHub = null;
  }

  load() {
    try {
      if (fs.existsSync(this.dbPath)) {
        const raw = fs.readFileSync(this.dbPath, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return { ...createInitialState(), ...parsed };
        }
      }
    } catch {
      // fall through to clean state if unreadable
    }
    return createInitialState();
  }

  save() {
    fs.mkdirSync(this.coordHome, { recursive: true });
    const tmp = `${this.dbPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), "utf8");
    fs.renameSync(tmp, this.dbPath);
  }

  appendActivity(workspaceId, sessionId, actorUserId, kind, payload = {}) {
    const prev = this.state.workspaceSeqCounters[workspaceId] ?? 0;
    const workspaceSequence = prev + 1;
    this.state.workspaceSeqCounters[workspaceId] = workspaceSequence;
    const evt = {
      id: `evt_${Date.now()}_${workspaceSequence}`,
      workspaceId,
      sessionId: sessionId ?? null,
      workspaceSequence,
      actorUserId: actorUserId ?? null,
      kind,
      payload,
      ts: nowIso(),
    };
    this.state.activity.push(evt);
    if (this.state.activity.length > 5000) {
      this.state.activity = this.state.activity.slice(-4000);
    }
    if (this.wsHub) {
      this.wsHub.publish(workspaceId, {
        eventId: evt.id,
        workspaceSequence,
        sessionId: evt.sessionId,
        actorUserId: evt.actorUserId,
        kind,
        payload,
        ts: evt.ts,
      });
    }
    return evt;
  }

  ensureUserManaged(userId) {
    if (!this.state.managedAccounts[userId]) {
      this.state.managedAccounts[userId] = {
        plan: "oss",
        status: "active",
        creditsCents: 100000,
        allowance: { kind: "uncapped" },
        autoReload: { enabled: false, thresholdCents: 500, amountCents: 2000, monthlyCapCents: 10000 },
        apiKey: null,
        paymentConfigured: true,
        usageEvents: [],
        invoices: [],
      };
    }
    return this.state.managedAccounts[userId];
  }

  ensureDefaultLocalUser() {
    const existing = Object.values(this.state.users)[0];
    if (existing) return existing;
    const id = "usr_local_owner";
    const osUsername = os.userInfo().username;
    const friendlyName = !osUsername || osUsername === "root" ? "Local Developer" : osUsername;
    const user = {
      id,
      orgId: "org_local_owner",
      email: "local@amoeba-oss.local",
      emailVerified: true,
      passwordHash: hashPassword("amoeba-oss-local-password-15chars"),
      displayName: friendlyName,
      name: friendlyName,
      githubLogin: null,
      avatarUrl: null,
      googleLinked: false,
      githubLinked: false,
      gitConnected: true,
      steeringConsent: { version: 1, consentedAt: nowIso() },
      errorReportingEnabled: false,
      onboardingCompleted: ["email", "credits", "notifications"],
      createdAt: nowIso(),
    };
    this.state.users[id] = user;
    this.ensureUserManaged(id);
    this.save();
    return user;
  }

  getMembershipsForWorkspace(workspaceId) {
    return this.state.memberships.filter((m) => m.workspaceId === workspaceId);
  }

  isMember(workspaceId, userId) {
    return this.state.memberships.some((m) => m.workspaceId === workspaceId && m.userId === userId);
  }

  getMember(workspaceId, userId) {
    const m = this.state.memberships.find((x) => x.workspaceId === workspaceId && x.userId === userId);
    if (!m) return null;
    const u = this.state.users[m.userId];
    if (!u) return null;
    const steeringAllowed = m.steeringAllowed !== null && m.steeringAllowed !== undefined
      ? m.steeringAllowed
      : !!u.steeringConsent;
    return {
      userId: u.id,
      login: u.githubLogin ?? null,
      name: u.displayName || u.name || u.email || u.id,
      avatarUrl: u.avatarUrl ?? null,
      role: m.role || "owner",
      steeringAllowed,
      joinedAt: m.joinedAt,
    };
  }
}
