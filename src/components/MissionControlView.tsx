import React, { useEffect, useState } from "react";
import { ArrowUpRight, FolderGit2, GitBranch, Loader2, Plus, RefreshCw } from "lucide-react";
import { brainApi } from "../lib/api";
import type {
  BoardItem,
  GithubRepo,
  MemoryRecord,
  SessionListItem,
  Workspace,
} from "../types/brain";
import { formatRelativeTime } from "../utils/authHelpers";
import { GithubMark } from "./GithubMark";

interface MissionControlViewProps {
  workspace: Workspace | null;
  sessions: SessionListItem[];
  boardItems: BoardItem[];
  memories: MemoryRecord[];
  wsConnected: boolean;
  onOpenSession: (sessionId: string) => void;
  onCreateSession: (input: { title: string; branch: string }) => Promise<void>;
  onImportRepository: (fullName: string) => Promise<void>;
  onOpenSettings: () => void;
}

export function MissionControlView({
  workspace,
  sessions,
  boardItems,
  memories,
  wsConnected,
  onOpenSession,
  onCreateSession,
  onImportRepository,
  onOpenSettings,
}: MissionControlViewProps) {
  const [title, setTitle] = useState("");
  const [branch, setBranch] = useState(workspace?.defaultBranch || "main");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [repos, setRepos] = useState<GithubRepo[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [importingRepo, setImportingRepo] = useState<string | null>(null);

  useEffect(() => {
    setBranch(workspace?.defaultBranch || "main");
  }, [workspace?.defaultBranch]);

  const loadRepos = async () => {
    setLoadingRepos(true);
    try {
      const res = await brainApi.listGithubRepos();
      setRepos(res.repos || []);
    } catch {
      setRepos([]);
    } finally {
      setLoadingRepos(false);
    }
  };

  useEffect(() => {
    loadRepos();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace) {
      setFormError("Create or select a workspace first.");
      return;
    }
    if (!title.trim()) {
      setFormError("Enter a session title before starting.");
      return;
    }
    setFormError(null);
    setCreating(true);
    try {
      await onCreateSession({
        title: title.trim(),
        branch: branch.trim() || workspace.defaultBranch || "main",
      });
      setTitle("");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not start session.");
    } finally {
      setCreating(false);
    }
  };

  const openBoardCount = boardItems.filter((item) => item.status !== "done").length;

  return (
    <div className="space-y-8">
      {/* 4-column summary metrics */}
      <section aria-label="Workspace metrics" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Active Sessions</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {sessions.length}
          </p>
          <p className="text-xs text-slate-500">
            {workspace ? `Branch ${workspace.defaultBranch}` : "No workspace"}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Open Board Items</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {openBoardCount}
          </p>
          <p className="text-xs text-slate-500 tabular-nums">{boardItems.length} total tracked</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Workspace Memories</p>
          <p className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {memories.length}
          </p>
          <p className="text-xs text-slate-500">Shared prompt context</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-1">
          <p className="text-xs font-medium text-slate-500">Realtime Hub</p>
          <p className="text-lg font-semibold text-slate-900">
            {wsConnected ? "Connected" : "Standby"}
          </p>
          <p className="text-xs text-slate-500 font-mono">Protocol v4 · /v1/ws</p>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Start session + Active sessions table */}
        <section className="xl:col-span-8 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Launch Coordination Session
              </h2>
              <p className="text-sm text-slate-600">
                Create a tracked session room with plan steps, file locks, transcript turns, and
                swarm orchestration.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7">
                <label htmlFor="new-session-title" className="sr-only">
                  Session title
                </label>
                <input
                  id="new-session-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="What are you building or coordinating?"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
                />
              </div>
              <div className="sm:col-span-3">
                <label htmlFor="new-session-branch" className="sr-only">
                  Git branch
                </label>
                <input
                  id="new-session-branch"
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="main"
                  className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg border border-slate-200 bg-white text-slate-900 focus:outline-none focus:border-slate-900"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={creating || !workspace}
                  className="w-full h-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#0F172A] text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  <span>Start</span>
                </button>
              </div>
            </form>
            {formError && <p className="text-xs text-red-600">{formError}</p>}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Active Sessions
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {sessions.length} {sessions.length === 1 ? "session" : "sessions"}
              </span>
            </div>

            {sessions.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm font-medium text-slate-900">No active sessions yet</p>
                <p className="text-sm text-slate-500">
                  Launch a session above to coordinate plan steps, locks, and swarm tasks.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {sessions.map((item) => (
                  <div
                    key={item.session.id}
                    className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                  >
                    <div className="space-y-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {item.session.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                          <GitBranch className="w-3 h-3" />
                          {item.session.branch}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {item.progress
                            ? `${item.progress.done}/${item.progress.total} plan steps`
                            : "No plan steps"}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.workStatus === "running" ? "Running" : "Idle"}</span>
                        <span aria-hidden="true">·</span>
                        <span>Updated {formatRelativeTime(item.session.updatedAt)}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onOpenSession(item.session.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0 self-start sm:self-center"
                    >
                      <span>Open Room</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right: GitHub & Local Repositories */}
        <section className="xl:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GithubMark className="w-4 h-4 text-slate-900" />
              <h2 className="font-display text-sm font-semibold text-slate-900">
                GitHub & Local Repos
              </h2>
            </div>
            <button
              type="button"
              onClick={loadRepos}
              disabled={loadingRepos}
              aria-label="Refresh repositories"
              className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingRepos ? "animate-spin" : ""}`} />
            </button>
          </div>

          {loadingRepos ? (
            <div className="p-6 text-xs text-slate-500 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Scanning GitHub & local repositories...</span>
            </div>
          ) : repos.length === 0 ? (
            <div className="p-6 space-y-3 text-xs text-slate-500">
              <p className="font-medium text-slate-800">No repositories discovered yet</p>
              <p className="leading-relaxed">
                Connect your GitHub account to browse and import repositories, or create a workspace
                manually from the sidebar.
              </p>
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-medium hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <GithubMark className="w-3.5 h-3.5" />
                <span>Connect GitHub</span>
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 max-h-[420px] overflow-y-auto">
              {repos.slice(0, 12).map((repo) => (
                <div key={`${repo.fullName}-${repo.id}`} className="px-5 py-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-sm font-medium text-slate-900 truncate flex items-center gap-1.5">
                      <FolderGit2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{repo.fullName}</span>
                    </p>
                    <p className="text-xs text-slate-500 font-mono truncate">
                      {repo.defaultBranch} · {repo.private ? "Private" : "Public"}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={importingRepo === repo.fullName}
                    onClick={async () => {
                      setImportingRepo(repo.fullName);
                      try {
                        await onImportRepository(repo.fullName);
                      } finally {
                        setImportingRepo(null);
                      }
                    }}
                    className="px-3 py-1.5 rounded-md border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                  >
                    {importingRepo === repo.fullName ? "Opening..." : "Open"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
