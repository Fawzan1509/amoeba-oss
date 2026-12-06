import type {
  ActivityEvent,
  AuthIdentities,
  BoardItem,
  FileLock,
  GithubDeviceFlowStart,
  GithubOAuthConfig,
  GithubRepo,
  ManagedBilling,
  ManagedModel,
  MemoryRecord,
  MeProfile,
  PlanStep,
  SessionDetail,
  SessionListItem,
  SessionRecord,
  SwarmSnapshot,
  TranscriptChunk,
  Workspace,
} from "../types/brain";

const TOKEN_STORAGE_KEY = "amoeba_oss_token";

export function getStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage restrictions
  }
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  const activeToken = options.token !== undefined ? options.token : getStoredToken();
  if (activeToken) {
    headers.authorization = `Bearer ${activeToken}`;
  }
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
  }

  const res = await fetch(path, {
    method: options.method || "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    throw new ApiError(
      res.status,
      json?.error || `http_${res.status}`,
      json?.message || json?.error || `Request failed (${res.status})`
    );
  }

  return json as T;
}

export const brainApi = {
  // --- Auth & GitHub Sign-In ---
  getGithubConfig(): Promise<GithubOAuthConfig> {
    return request<GithubOAuthConfig>("/api/auth/github/config");
  },

  getGithubOAuthUrl(token?: string | null): Promise<{
    configured: boolean;
    url: string | null;
    state?: string;
    callbackUrl: string;
    message?: string;
  }> {
    return request("/api/auth/github/url", { token });
  },

  startGithubDeviceFlow(): Promise<GithubDeviceFlowStart> {
    return request<GithubDeviceFlowStart>("/v1/auth/github/device", {
      method: "POST",
      body: {},
      token: null,
    });
  },

  pollGithubDeviceFlow(deviceCode: string): Promise<{ token: string; user: MeProfile }> {
    return request<{ token: string; user: MeProfile }>("/v1/auth/github/device/poll", {
      method: "POST",
      body: { deviceCode },
      token: null,
    });
  },

  localQuickSignin(): Promise<{ token: string; user: MeProfile }> {
    return request<{ token: string; user: MeProfile }>("/api/auth/local-signin", {
      method: "POST",
      body: {},
      token: null,
    });
  },

  passwordSignup(email: string, password: string): Promise<{
    challengeId: string;
    expiresAt: string;
    localDevCode?: string;
  }> {
    return request("/v1/auth/password/signup", {
      method: "POST",
      body: { email, password },
      token: null,
    });
  },

  verifyEmailChallenge(challengeId: string, code: string): Promise<{ token?: string; ok?: boolean }> {
    return request("/v1/auth/email/verify", {
      method: "POST",
      body: { challengeId, code },
      token: null,
    });
  },

  passwordSignin(email: string, password: string): Promise<{ token: string }> {
    return request("/v1/auth/password/signin", {
      method: "POST",
      body: { email, password },
      token: null,
    });
  },

  signOut(): Promise<{ signedOut: boolean }> {
    return request("/v1/auth/signout", { method: "POST", body: {} });
  },

  getMe(token?: string | null): Promise<MeProfile> {
    return request<MeProfile>("/v1/me", { token });
  },

  getIdentities(): Promise<AuthIdentities> {
    return request<AuthIdentities>("/v1/auth/identities");
  },

  disconnectGit(): Promise<{ disconnected: boolean }> {
    return request("/v1/auth/git-connection", { method: "DELETE" });
  },

  getBuilderProfile(): Promise<{
    profile: {
      status: string;
      builderType: string | null;
      narrative: string | null;
    };
    cardProfile: {
      evidence: {
        sessions: number;
        workspaces: number;
        outcomes: number;
        runs: number;
        prompts: number;
      };
    };
  }> {
    return request("/v1/me/builder-profile");
  },

  // --- Workspaces & Repositories ---
  listWorkspaces(): Promise<{ workspaces: Workspace[] }> {
    return request("/v1/workspaces");
  },

  createWorkspace(input: {
    name: string;
    repoRemoteUrl: string;
    defaultBranch: string;
  }): Promise<{ workspace: Workspace }> {
    return request("/v1/workspaces", { method: "POST", body: input });
  },

  listGithubRepos(): Promise<{ repos: GithubRepo[] }> {
    return request("/v1/github/repos");
  },

  importRepository(fullName: string): Promise<{ workspace: Workspace; created: boolean }> {
    return request("/v1/repositories", { method: "POST", body: { fullName } });
  },

  // --- Sessions, Plan, Transcript, Locks, Swarm ---
  listWorkspaceSessions(workspaceId: string): Promise<{ sessions: SessionListItem[] }> {
    return request(`/v1/workspaces/${encodeURIComponent(workspaceId)}/sessions`);
  },

  createSession(input: {
    workspaceId: string;
    title: string;
    branch: string;
    agentKind?: string;
  }): Promise<{ session: SessionRecord; participantId: string }> {
    return request("/v1/sessions", {
      method: "POST",
      body: {
        workspaceId: input.workspaceId,
        title: input.title,
        taskDescription: input.title,
        branch: input.branch,
        machineId: "web-workbench",
        agentKind: input.agentKind || "amoeba",
      },
    });
  },

  getSession(sessionId: string): Promise<SessionDetail> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}`);
  },

  endSession(sessionId: string, result: "completed" | "abandoned" = "completed"): Promise<{ session: SessionRecord }> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/end`, {
      method: "POST",
      body: { result },
    });
  },

  setSessionPlan(
    sessionId: string,
    steps: Array<{ id?: string; description: string; files?: string[]; status?: PlanStep["status"] }>
  ): Promise<{ steps: PlanStep[] }> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/plan`, {
      method: "POST",
      body: { steps },
    });
  },

  updatePlanStep(
    sessionId: string,
    stepId: string,
    status: PlanStep["status"]
  ): Promise<{ step: PlanStep }> {
    return request(
      `/v1/sessions/${encodeURIComponent(sessionId)}/plan/steps/${encodeURIComponent(stepId)}`,
      { method: "PATCH", body: { status } }
    );
  },

  getTranscript(sessionId: string): Promise<{ chunks: TranscriptChunk[] }> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/transcript?limit=100`);
  },

  appendTranscript(input: {
    sessionId: string;
    participantId: string;
    role: "user" | "assistant";
    content: string;
  }): Promise<{ chunks: Array<{ seq: number; role: string; ts: string }> }> {
    return request("/v1/transcripts", {
      method: "POST",
      body: {
        sessionId: input.sessionId,
        participantId: input.participantId,
        chunks: [{ role: input.role, content: input.content, ts: new Date().toISOString() }],
      },
    });
  },

  getLocks(sessionId: string): Promise<{ locks: FileLock[] }> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/locks`);
  },

  addLocks(sessionId: string, participantId: string, paths: string[]): Promise<{ locks: FileLock[] }> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/locks`, {
      method: "POST",
      body: { participantId, paths },
    });
  },

  removeLocks(sessionId: string, participantId: string, paths: string[]): Promise<void> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/locks`, {
      method: "DELETE",
      body: { participantId, paths },
    });
  },

  getSwarm(sessionId: string): Promise<SwarmSnapshot> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/swarm`);
  },

  configureSwarm(
    sessionId: string,
    input: { enabled: boolean; cap: number; goalText?: string; acceptance?: string[] }
  ): Promise<SwarmSnapshot> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/swarm`, {
      method: "PUT",
      body: {
        enabled: input.enabled,
        cap: input.cap,
        ...(input.goalText
          ? { goal: { text: input.goalText, acceptance: input.acceptance || [] } }
          : {}),
      },
    });
  },

  addSwarmTask(sessionId: string, title: string): Promise<{ task: SwarmSnapshot["tasks"][number] }> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/tasks`, {
      method: "POST",
      body: { title, deliverable: title, scope: [], acceptance: [] },
    });
  },

  admitSwarmAgent(sessionId: string, participantId?: string): Promise<{ admitted: boolean; snapshot: SwarmSnapshot }> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/swarm/admit`, {
      method: "POST",
      body: { participantId, harness: "amoeba", runtimeKey: "local-web" },
    });
  },

  stopSwarm(sessionId: string): Promise<SwarmSnapshot> {
    return request(`/v1/sessions/${encodeURIComponent(sessionId)}/swarm/stop`, {
      method: "POST",
      body: {},
    });
  },

  // --- Board, Activity, Memories ---
  listBoard(workspaceId: string): Promise<{ items: BoardItem[] }> {
    return request(`/v1/board?workspaceId=${encodeURIComponent(workspaceId)}`);
  },

  createBoardItem(input: {
    workspaceId: string;
    title: string;
    note?: string;
  }): Promise<{ item: BoardItem }> {
    return request(`/v1/board?workspaceId=${encodeURIComponent(input.workspaceId)}`, {
      method: "POST",
      body: input,
    });
  },

  updateBoardItem(
    id: string,
    patch: Partial<Pick<BoardItem, "status" | "title" | "note">>
  ): Promise<{ item: BoardItem }> {
    return request(`/v1/board/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: patch,
    });
  },

  deleteBoardItem(id: string): Promise<void> {
    return request(`/v1/board/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  listActivity(workspaceId: string): Promise<{ events: ActivityEvent[] }> {
    return request(`/v1/activity?workspaceId=${encodeURIComponent(workspaceId)}&limit=50`);
  },

  listMemories(workspaceId: string): Promise<{ memories: MemoryRecord[] }> {
    return request(`/v1/memories?workspaceId=${encodeURIComponent(workspaceId)}`);
  },

  createMemory(input: {
    workspaceId: string;
    body: string;
    filesReferenced?: string[];
  }): Promise<{ memory: MemoryRecord }> {
    return request("/v1/memories", {
      method: "POST",
      body: {
        workspaceId: input.workspaceId,
        scope: "workspace",
        body: input.body,
        filesReferenced: input.filesReferenced || [],
      },
    });
  },

  retireMemory(id: string): Promise<{ memory: MemoryRecord }> {
    return request(`/v1/memories/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  // --- Managed Models & Billing ---
  listManagedModels(): Promise<{ models: ManagedModel[] }> {
    return request("/v1/managed/models");
  },

  getManagedBilling(): Promise<ManagedBilling> {
    return request("/v1/managed/billing");
  },
};
