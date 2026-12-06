import React, { useState } from "react";
import {
  Activity,
  BookOpen,
  FolderGit2,
  Kanban,
  LayoutDashboard,
  LogOut,
  Plus,
  Settings,
  Terminal,
  X,
} from "lucide-react";
import type { AppNavSection, MeProfile, Workspace } from "../types/brain";
import { GithubMark } from "./GithubMark";

interface SidebarProps {
  me: MeProfile;
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  activeSection: AppNavSection;
  wsConnected: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectWorkspace: (workspaceId: string) => void;
  onSelectSection: (section: AppNavSection) => void;
  onCreateWorkspace: (input: { name: string; repoRemoteUrl: string; defaultBranch: string }) => Promise<void>;
  onSignOut: () => Promise<void>;
}

const NAV_ITEMS: Array<{ id: AppNavSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "overview", label: "Mission Control", icon: LayoutDashboard },
  { id: "session", label: "Session Room", icon: Terminal },
  { id: "board", label: "Work Board", icon: Kanban },
  { id: "activity", label: "Activity", icon: Activity },
  { id: "memories", label: "Memories", icon: BookOpen },
  { id: "settings", label: "Settings", icon: Settings },
];

export function Sidebar({
  me,
  workspaces,
  activeWorkspaceId,
  activeSection,
  wsConnected,
  mobileOpen,
  onCloseMobile,
  onSelectWorkspace,
  onSelectSection,
  onCreateWorkspace,
  onSignOut,
}: SidebarProps) {
  const [creating, setCreating] = useState(false);
  const [wsName, setWsName] = useState("");
  const [wsRemote, setWsRemote] = useState("");
  const [wsBranch, setWsBranch] = useState("main");
  const [wsError, setWsError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsName.trim()) {
      setWsError("Workspace name is required.");
      return;
    }
    setWsError(null);
    setSaving(true);
    try {
      await onCreateWorkspace({
        name: wsName.trim(),
        repoRemoteUrl: wsRemote.trim() || `https://github.com/${me.githubLogin || "local"}/${wsName.trim()}.git`,
        defaultBranch: wsBranch.trim() || "main",
      });
      setWsName("");
      setWsRemote("");
      setWsBranch("main");
      setCreating(false);
    } catch (err) {
      setWsError(err instanceof Error ? err.message : "Could not create workspace.");
    } finally {
      setSaving(false);
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-64">
      <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between gap-2">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
          Amoeba OSS
        </span>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Workspace selector */}
      <div className="p-4 border-b border-slate-200 space-y-2.5">
        <div className="flex items-center justify-between">
          <label htmlFor="workspace-select" className="text-xs font-medium text-slate-500">
            Workspace
          </label>
          <button
            type="button"
            onClick={() => {
              setCreating((v) => !v);
              setWsError(null);
            }}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New</span>
          </button>
        </div>

        <select
          id="workspace-select"
          value={activeWorkspaceId || ""}
          onChange={(e) => onSelectWorkspace(e.target.value)}
          className="w-full px-3 py-2 text-sm font-medium rounded-lg border border-slate-200 bg-slate-50 text-slate-900 focus:outline-none focus:border-slate-900"
        >
          {workspaces.length === 0 ? (
            <option value="">No workspaces yet</option>
          ) : (
            workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>
                {ws.name}
              </option>
            ))
          )}
        </select>

        {creating && (
          <form onSubmit={handleCreate} className="space-y-2 pt-2 border-t border-slate-100">
            <input
              type="text"
              aria-label="Workspace name"
              value={wsName}
              onChange={(e) => setWsName(e.target.value)}
              placeholder="Workspace name"
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 bg-white focus:outline-none focus:border-slate-900"
            />
            <input
              type="text"
              aria-label="Repository URL"
              value={wsRemote}
              onChange={(e) => setWsRemote(e.target.value)}
              placeholder="Git remote URL (optional)"
              className="w-full px-2.5 py-1.5 text-xs rounded-md border border-slate-200 bg-white focus:outline-none focus:border-slate-900"
            />
            <input
              type="text"
              aria-label="Default branch"
              value={wsBranch}
              onChange={(e) => setWsBranch(e.target.value)}
              placeholder="main"
              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 bg-white focus:outline-none focus:border-slate-900"
            />
            {wsError && <p className="text-xs text-red-600">{wsError}</p>}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 px-2.5 py-1.5 rounded-md bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-60"
              >
                {saving ? "Creating..." : "Create"}
              </button>
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="px-2.5 py-1.5 rounded-md border border-slate-200 text-xs text-slate-600 hover:text-slate-900"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Main navigation */}
      <nav aria-label="Workspace navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onCloseMobile();
              }}
              aria-current={active ? "page" : undefined}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Account footer */}
      <div className="p-4 border-t border-slate-200 space-y-3">
        <div className="flex items-center gap-3 min-w-0">
          {me.avatarUrl ? (
            <img
              src={me.avatarUrl}
              alt={me.displayName}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full border border-slate-200 object-cover shrink-0"
            />
          ) : (
            <div className="w-8 h-8 rounded-full bg-slate-900 text-white flex items-center justify-center text-xs font-semibold shrink-0">
              {(me.displayName || "D").slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-900 truncate">{me.displayName}</p>
            <p className="text-xs text-slate-500 truncate flex items-center gap-1">
              {me.authenticationMethods.includes("github") && (
                <GithubMark className="w-3 h-3 shrink-0" />
              )}
              <span>{me.githubLogin ? `@${me.githubLogin}` : me.email || "Local profile"}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
          <span className="truncate">
            {wsConnected ? "WebSocket connected" : "WebSocket standby"}
          </span>
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{sidebarContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="relative z-10">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Close navigation backdrop"
            onClick={onCloseMobile}
            className="flex-1 bg-slate-900/40"
          />
        </div>
      )}
    </>
  );
}
