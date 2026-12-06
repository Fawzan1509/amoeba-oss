export interface MeProfile {
  id: string;
  orgId: string;
  email: string | null;
  emailVerified: boolean;
  name: string;
  displayName: string;
  githubLogin: string | null;
  avatarUrl: string | null;
  gitConnected: boolean;
  authenticationMethods: string[];
  git: {
    name: string;
    email: string;
  };
}

export interface AuthIdentities {
  email: string | null;
  emailVerified: boolean;
  hasPassword: boolean;
  github: {
    login: string;
    gitConnected: boolean;
  } | null;
  google: {
    email: string | null;
  } | null;
  gitConnected: boolean;
}

export interface GithubOAuthConfig {
  oauthConfigured: boolean;
  deviceFlowAvailable: boolean;
  callbackUrl: string;
  appUrl: string;
}

export interface GithubDeviceFlowStart {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  interval: number;
  expiresIn: number;
}

export interface Workspace {
  id: string;
  orgId: string;
  name: string;
  repoRemoteUrl: string;
  defaultBranch: string;
  visibility: string;
  state: "live" | "archived";
  requiredChecks: string[];
  autoGitSync: boolean;
  createdAt: string;
}

export interface GithubRepo {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  cloneUrl: string;
  htmlUrl: string;
  description?: string;
  localPath?: string;
}

export interface SessionRecord {
  id: string;
  workspaceId: string;
  title: string;
  taskTitle?: string;
  taskSummary?: string;
  branch: string;
  status: string;
  outcome: string | null;
  outcomeNote: string | null;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
}

export interface ParticipantRecord {
  id: string;
  sessionId: string;
  userId: string;
  userName: string;
  agentKind: string;
  presence: string;
  lastSeenAt: string;
}

export interface SessionListItem {
  session: SessionRecord;
  participants: ParticipantRecord[];
  progress: { done: number; total: number } | null;
  workStatus: "running" | "idle";
  requiredCheckCount: number;
  subagentCount: number;
}

export interface PlanStep {
  id: string;
  sessionId: string;
  index: number;
  description: string;
  files: string[];
  status: "unstarted" | "in_progress" | "done" | "blocked";
  blockedReason: string | null;
}

export interface TranscriptChunk {
  id: string;
  participantId: string;
  seq: number;
  role: "user" | "assistant" | "system";
  content: string;
  agentKind: string | null;
  ts: string;
}

export interface FileLock {
  file: string;
  participantId: string;
  kind: string;
}

export interface SwarmTask {
  taskId: string;
  title: string;
  status: "queued" | "claimed" | "blocked" | "completed" | "failed";
  scope: string[];
  acceptance: string[];
}

export interface SwarmSnapshot {
  sessionId: string;
  enabled: boolean;
  cap: number;
  revision: number;
  occupancy: number;
  goal: {
    text: string;
    acceptance: string[];
    revision: number;
    status: string;
  } | null;
  agents: Array<{
    agentId: string;
    participantId: string;
    harness: string;
    runtimeKey: string;
  }>;
  tasks: SwarmTask[];
  overview: {
    partial: boolean;
    goalTasks: {
      queued: number;
      claimed: number;
      blocked: number;
      completed: number;
      failed: number;
    };
  };
}

export interface SessionDetail {
  session: SessionRecord;
  participants: ParticipantRecord[];
  steps: PlanStep[];
  usage: {
    tokensIn: number;
    tokensOut: number;
    elapsedMs: number;
    estimatedCostUsd: string;
  };
}

export interface BoardItem {
  id: string;
  workspaceId: string;
  title: string;
  note: string | null;
  status: "open" | "assigned" | "done" | string;
  assigneeName: string | null;
  createdAt: string;
}

export interface ActivityEvent {
  id?: string;
  workspaceId: string;
  sessionId: string | null;
  workspaceSequence: number;
  actorUserId: string | null;
  kind: string;
  payload: Record<string, unknown>;
  ts: string;
}

export interface MemoryRecord {
  id: string;
  workspaceId: string | null;
  kind: string;
  title: string;
  body: string;
  filesReferenced?: string[];
  status: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ManagedModel {
  id: string;
  provider: string;
  displayName: string;
  description: string;
  contextWindow: number;
  maxOutputTokens: number;
  supportsReasoning: boolean;
  supportsVision: boolean;
}

export interface ManagedBilling {
  enabled: boolean;
  mode: string;
  plan: string;
  status: string;
  balanceUsd: string;
  hasApiKey: boolean;
  apiKeyLast4: string | null;
}

export type AppNavSection =
  | "overview"
  | "session"
  | "board"
  | "activity"
  | "memories"
  | "settings";
