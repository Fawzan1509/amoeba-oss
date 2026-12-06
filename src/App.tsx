import React, { useCallback, useEffect, useRef, useState } from "react";
import { Menu, RefreshCw, X } from "lucide-react";
import { brainApi, getStoredToken, setStoredToken } from "./lib/api";
import type {
  ActivityEvent,
  AppNavSection,
  BoardItem,
  MemoryRecord,
  MeProfile,
  SessionListItem,
  Workspace,
} from "./types/brain";
import { buildWebSocketUrl } from "./utils/authHelpers";
import { AuthGate } from "./components/AuthGate";
import { Sidebar } from "./components/Sidebar";
import { MissionControlView } from "./components/MissionControlView";
import { SessionRoomView } from "./components/SessionRoomView";
import { BoardView } from "./components/BoardView";
import { ActivityView, MemoriesView } from "./components/ActivityMemoryView";
import { SettingsView } from "./components/SettingsView";
import { InstallAppButton } from "./components/InstallAppButton";
import { OfflineBanner } from "./components/OfflineBanner";

const SECTION_TITLES: Record<AppNavSection, string> = {
  overview: "Mission Control",
  session: "Session Room",
  board: "Work Board",
  activity: "Activity",
  memories: "Memories",
  settings: "Settings",
};

export function App() {
  const [booting, setBooting] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<MeProfile | null>(null);

  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<AppNavSection>("overview");
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const [sessions, setSessions] = useState<SessionListItem[]>([]);
  const [boardItems, setBoardItems] = useState<BoardItem[]>([]);
  const [activity, setActivity] = useState<ActivityEvent[]>([]);
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [appError, setAppError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);

  const loadWorkspaceData = useCallback(async (workspaceId: string) => {
    setSyncing(true);
    setAppError(null);
    try {
      const [sesRes, brdRes, actRes, memRes] = await Promise.all([
        brainApi.listWorkspaceSessions(workspaceId),
        brainApi.listBoard(workspaceId),
        brainApi.listActivity(workspaceId),
        brainApi.listMemories(workspaceId),
      ]);
      const nextSessions = sesRes.sessions || [];
      setSessions(nextSessions);
      setBoardItems(brdRes.items || []);
      setActivity(actRes.events || []);
      setMemories(memRes.memories || []);
      setActiveSessionId((prev) => {
        if (prev && nextSessions.some((s) => s.session.id === prev)) return prev;
        return nextSessions[0]?.session.id || null;
      });
    } catch (err) {
      setAppError(err instanceof Error ? err.message : "Could not sync workspace data.");
    } finally {
      setSyncing(false);
    }
  }, []);

  const hydrateSession = useCallback(async (activeToken: string) => {
    setStoredToken(activeToken);
    setToken(activeToken);
    const profile = await brainApi.getMe(activeToken);
    setMe(profile);
    const wsRes = await brainApi.listWorkspaces();
    const list = wsRes.workspaces || [];
    setWorkspaces(list);
    setActiveWorkspaceId((prev) => {
      if (prev && list.some((w) => w.id === prev)) return prev;
      return list[0]?.id || null;
    });
  }, []);

  // Boot check: restore stored token or honor ?autostart=1
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const stored = getStoredToken();
        if (stored) {
          await hydrateSession(stored);
          return;
        }
        const params = new URLSearchParams(window.location.search);
        if (params.get("autostart") === "1") {
          const local = await brainApi.localQuickSignin();
          if (active) {
            await hydrateSession(local.token);
          }
        }
      } catch {
        setStoredToken(null);
        setToken(null);
        setMe(null);
      } finally {
        if (active) setBooting(false);
      }
    };
    init();
    return () => {
      active = false;
    };
  }, [hydrateSession]);

  // Load workspace data when activeWorkspaceId changes
  useEffect(() => {
    if (!me || !activeWorkspaceId) {
      setSessions([]);
      setBoardItems([]);
      setActivity([]);
      setMemories([]);
      return;
    }
    loadWorkspaceData(activeWorkspaceId);
  }, [me, activeWorkspaceId, loadWorkspaceData]);

  // Real-time WebSocket subscription for active workspace
  useEffect(() => {
    if (!token || !activeWorkspaceId) {
      setWsConnected(false);
      return;
    }

    const wsUrl = buildWebSocketUrl(window.location.origin, token);
    const socket = new WebSocket(wsUrl);
    wsRef.current = socket;

    socket.addEventListener("open", () => {
      setWsConnected(true);
      socket.send(
        JSON.stringify({
          type: "subscribe",
          workspaceId: activeWorkspaceId,
          lastSeq: -1,
        })
      );
    });

    socket.addEventListener("message", (evt) => {
      try {
        const msg = JSON.parse(String(evt.data));
        if (msg.type === "event" && msg.workspaceId === activeWorkspaceId && msg.event) {
          setActivity((prev) => {
            const exists = prev.some(
              (item) => item.workspaceSequence === msg.event.workspaceSequence
            );
            if (exists) return prev;
            return [{ ...msg.event, workspaceId: activeWorkspaceId }, ...prev].slice(0, 100);
          });
        }
      } catch {
        // ignore malformed frame
      }
    });

    socket.addEventListener("close", () => {
      setWsConnected(false);
    });

    socket.addEventListener("error", () => {
      setWsConnected(false);
    });

    return () => {
      socket.close();
      wsRef.current = null;
      setWsConnected(false);
    };
  }, [token, activeWorkspaceId]);

  const handleSignOut = async () => {
    try {
      await brainApi.signOut();
    } catch {
      // ignore network failure on signout
    }
    setStoredToken(null);
    setToken(null);
    setMe(null);
    setWorkspaces([]);
    setActiveWorkspaceId(null);
    setActiveSessionId(null);
    setActiveSection("overview");
  };

  const handleCreateWorkspace = async (input: {
    name: string;
    repoRemoteUrl: string;
    defaultBranch: string;
  }) => {
    const res = await brainApi.createWorkspace(input);
    setWorkspaces((prev) => [...prev, res.workspace]);
    setActiveWorkspaceId(res.workspace.id);
    setActiveSection("overview");
  };

  const handleImportRepository = async (fullName: string) => {
    const res = await brainApi.importRepository(fullName);
    setWorkspaces((prev) =>
      prev.some((w) => w.id === res.workspace.id) ? prev : [...prev, res.workspace]
    );
    setActiveWorkspaceId(res.workspace.id);
  };

  const handleCreateSession = async (input: { title: string; branch: string }) => {
    if (!activeWorkspaceId) return;
    const res = await brainApi.createSession({
      workspaceId: activeWorkspaceId,
      title: input.title,
      branch: input.branch,
    });
    await loadWorkspaceData(activeWorkspaceId);
    setActiveSessionId(res.session.id);
    setActiveSection("session");
  };

  const handleCreateBoardItem = async (input: { title: string; note: string }) => {
    if (!activeWorkspaceId) return;
    const res = await brainApi.createBoardItem({
      workspaceId: activeWorkspaceId,
      title: input.title,
      note: input.note || undefined,
    });
    setBoardItems((prev) => [res.item, ...prev]);
  };

  const handleUpdateBoardStatus = async (id: string, status: string) => {
    const res = await brainApi.updateBoardItem(id, { status });
    setBoardItems((prev) => prev.map((item) => (item.id === id ? res.item : item)));
  };

  const handleDeleteBoardItem = async (id: string) => {
    await brainApi.deleteBoardItem(id);
    setBoardItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleCreateMemory = async (input: { body: string; filesReferenced: string[] }) => {
    if (!activeWorkspaceId) return;
    const res = await brainApi.createMemory({
      workspaceId: activeWorkspaceId,
      body: input.body,
      filesReferenced: input.filesReferenced,
    });
    setMemories((prev) => [res.memory, ...prev]);
  };

  const handleRetireMemory = async (id: string) => {
    await brainApi.retireMemory(id);
    setMemories((prev) => prev.filter((m) => m.id !== id));
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center text-sm text-slate-500">
        Connecting to Amoeba OSS Local Brain...
      </div>
    );
  }

  if (!me || !token) {
    return <AuthGate onAuthenticated={hydrateSession} />;
  }

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex">
      <Sidebar
        me={me}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        activeSection={activeSection}
        wsConnected={wsConnected}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onSelectWorkspace={setActiveWorkspaceId}
        onSelectSection={setActiveSection}
        onCreateWorkspace={handleCreateWorkspace}
        onSignOut={handleSignOut}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Contextual Top Bar */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 truncate">
                {activeWorkspace ? activeWorkspace.name : "Workspaces"}
              </span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-slate-900 whitespace-nowrap truncate">
                {SECTION_TITLES[activeSection]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <InstallAppButton variant="header" />
            {activeWorkspaceId && (
              <button
                type="button"
                onClick={() => loadWorkspaceData(activeWorkspaceId)}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
                <span>Refresh</span>
              </button>
            )}
          </div>
        </header>

        <OfflineBanner />

        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {appError && (
            <div
              role="alert"
              className="mb-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center justify-between gap-4"
            >
              <span>{appError}</span>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => setAppError(null)}
                className="p-1 rounded hover:bg-red-100 text-red-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {activeSection === "overview" && (
            <MissionControlView
              workspace={activeWorkspace}
              sessions={sessions}
              boardItems={boardItems}
              memories={memories}
              wsConnected={wsConnected}
              onOpenSession={(id) => {
                setActiveSessionId(id);
                setActiveSection("session");
              }}
              onCreateSession={handleCreateSession}
              onImportRepository={handleImportRepository}
              onOpenSettings={() => setActiveSection("settings")}
            />
          )}

          {activeSection === "session" && (
            <SessionRoomView
              sessions={sessions}
              activeSessionId={activeSessionId}
              onSelectSession={setActiveSessionId}
              onSessionEnded={async () => {
                if (activeWorkspaceId) {
                  await loadWorkspaceData(activeWorkspaceId);
                }
                setActiveSection("overview");
              }}
            />
          )}

          {activeSection === "board" && (
            <BoardView
              items={boardItems}
              onCreateItem={handleCreateBoardItem}
              onUpdateStatus={handleUpdateBoardStatus}
              onDeleteItem={handleDeleteBoardItem}
            />
          )}

          {activeSection === "activity" && (
            <ActivityView events={activity} wsConnected={wsConnected} />
          )}

          {activeSection === "memories" && (
            <MemoriesView
              memories={memories}
              onCreateMemory={handleCreateMemory}
              onRetireMemory={handleRetireMemory}
            />
          )}

          {activeSection === "settings" && (
            <SettingsView
              me={me}
              onRefreshAccount={async (nextToken) => {
                await hydrateSession(nextToken || token);
              }}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
