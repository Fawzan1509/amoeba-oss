import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Circle,
  GitBranch,
  Lock,
  Plus,
  Send,
  Trash2,
  Users,
} from "lucide-react";
import { brainApi } from "../lib/api";
import type {
  FileLock,
  PlanStep,
  SessionDetail,
  SessionListItem,
  SwarmSnapshot,
  TranscriptChunk,
} from "../types/brain";
import { computePlanProgress, formatRelativeTime } from "../utils/authHelpers";

interface SessionRoomViewProps {
  sessions: SessionListItem[];
  activeSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onSessionEnded: () => Promise<void>;
}

type RoomTab = "plan" | "transcript" | "swarm" | "locks";

export function SessionRoomView({
  sessions,
  activeSessionId,
  onSelectSession,
  onSessionEnded,
}: SessionRoomViewProps) {
  const [roomTab, setRoomTab] = useState<RoomTab>("plan");
  const [detail, setDetail] = useState<SessionDetail | null>(null);
  const [transcript, setTranscript] = useState<TranscriptChunk[]>([]);
  const [locks, setLocks] = useState<FileLock[]>([]);
  const [swarm, setSwarm] = useState<SwarmSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Plan composer
  const [stepText, setStepText] = useState("");
  const [stepFiles, setStepFiles] = useState("");

  // Transcript composer
  const [messageText, setMessageText] = useState("");

  // Locks composer
  const [lockPath, setLockPath] = useState("");

  // Swarm controls
  const [goalText, setGoalText] = useState("");
  const [swarmCap, setSwarmCap] = useState(4);
  const [taskTitle, setTaskTitle] = useState("");

  const effectiveSessionId = activeSessionId || sessions[0]?.session.id || null;

  const loadSessionData = async (sessionId: string) => {
    setLoading(true);
    setError(null);
    try {
      const [det, tr, lk, sw] = await Promise.all([
        brainApi.getSession(sessionId),
        brainApi.getTranscript(sessionId),
        brainApi.getLocks(sessionId),
        brainApi.getSwarm(sessionId),
      ]);
      setDetail(det);
      setTranscript(tr.chunks || []);
      setLocks(lk.locks || []);
      setSwarm(sw);
      setGoalText(sw.goal?.text || "");
      setSwarmCap(sw.cap || 4);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load session details.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (effectiveSessionId) {
      loadSessionData(effectiveSessionId);
    } else {
      setDetail(null);
      setTranscript([]);
      setLocks([]);
      setSwarm(null);
    }
  }, [effectiveSessionId]);

  if (!effectiveSessionId) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
        <h2 className="font-display text-lg font-semibold text-slate-900">No session selected</h2>
        <p className="text-sm text-slate-600">
          Start a session from Mission Control to coordinate plan steps, transcripts, file locks,
          and swarm tasks.
        </p>
      </div>
    );
  }

  const primaryParticipantId = detail?.participants[0]?.id || "prt_local";
  const progress = computePlanProgress(detail?.steps || []);

  const handleAddStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    if (!stepText.trim()) {
      setError("Enter a description for the plan step.");
      return;
    }
    setError(null);
    const files = stepFiles
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const nextSteps = [
      ...detail.steps.map((s) => ({
        id: s.id,
        description: s.description,
        files: s.files,
        status: s.status,
      })),
      { description: stepText.trim(), files },
    ];
    try {
      const res = await brainApi.setSessionPlan(effectiveSessionId, nextSteps);
      setDetail({ ...detail, steps: res.steps });
      setStepText("");
      setStepFiles("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add plan step.");
    }
  };

  const handleToggleStep = async (step: PlanStep) => {
    if (!detail) return;
    setError(null);
    const nextStatus: PlanStep["status"] =
      step.status === "done"
        ? "unstarted"
        : step.status === "in_progress"
          ? "done"
          : "in_progress";
    try {
      const res = await brainApi.updatePlanStep(effectiveSessionId, step.id, nextStatus);
      setDetail({
        ...detail,
        steps: detail.steps.map((s) => (s.id === step.id ? res.step : s)),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update step status.");
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageText.trim()) return;
    setError(null);
    try {
      await brainApi.appendTranscript({
        sessionId: effectiveSessionId,
        participantId: primaryParticipantId,
        role: "user",
        content: messageText.trim(),
      });
      setMessageText("");
      const tr = await brainApi.getTranscript(effectiveSessionId);
      setTranscript(tr.chunks || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send transcript message.");
    }
  };

  const handleAddLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lockPath.trim()) {
      setError("Enter a file path to claim a lock.");
      return;
    }
    setError(null);
    try {
      const res = await brainApi.addLocks(effectiveSessionId, primaryParticipantId, [
        lockPath.trim(),
      ]);
      setLocks(res.locks || []);
      setLockPath("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not claim file lock.");
    }
  };

  const handleReleaseLock = async (file: string, participantId: string) => {
    setError(null);
    try {
      await brainApi.removeLocks(effectiveSessionId, participantId, [file]);
      const res = await brainApi.getLocks(effectiveSessionId);
      setLocks(res.locks || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not release file lock.");
    }
  };

  const handleSaveSwarm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const updated = await brainApi.configureSwarm(effectiveSessionId, {
        enabled: true,
        cap: swarmCap,
        goalText: goalText.trim() || "Coordinate workspace deliverables",
      });
      setSwarm(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save swarm configuration.");
    }
  };

  const handleAddSwarmTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) {
      setError("Enter a title for the swarm task.");
      return;
    }
    setError(null);
    try {
      await brainApi.addSwarmTask(effectiveSessionId, taskTitle.trim());
      setTaskTitle("");
      const sw = await brainApi.getSwarm(effectiveSessionId);
      setSwarm(sw);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not queue swarm task.");
    }
  };

  const handleAdmitAgent = async () => {
    setError(null);
    try {
      const res = await brainApi.admitSwarmAgent(effectiveSessionId, primaryParticipantId);
      setSwarm(res.snapshot);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not admit swarm agent.");
    }
  };

  const handleStopSwarm = async () => {
    setError(null);
    try {
      const sw = await brainApi.stopSwarm(effectiveSessionId);
      setSwarm(sw);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not stop swarm.");
    }
  };

  const handleEndSession = async () => {
    setError(null);
    try {
      await brainApi.endSession(effectiveSessionId, "completed");
      await onSessionEnded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not complete session.");
    }
  };

  return (
    <div className="space-y-6">
      {/* Session selector & header */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Select active session"
              value={effectiveSessionId}
              onChange={(e) => onSelectSession(e.target.value)}
              className="font-display text-base font-semibold text-slate-900 bg-transparent border-b border-slate-300 pb-0.5 focus:outline-none focus:border-slate-900 max-w-full"
            >
              {sessions.map((s) => (
                <option key={s.session.id} value={s.session.id}>
                  {s.session.title}
                </option>
              ))}
            </select>
          </div>
          {detail && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                <GitBranch className="w-3.5 h-3.5" />
                {detail.session.branch}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {progress.done}/{progress.total} steps ({progress.percent}%)
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{locks.length} file locks</span>
              <span aria-hidden="true">·</span>
              <span>Swarm {swarm?.enabled ? "active" : "idle"}</span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleEndSession}
          className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap self-start md:self-center"
        >
          Complete Session
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Segmented room navigation */}
      <div role="tablist" aria-label="Session room sections" className="inline-flex p-1 bg-slate-200/70 rounded-lg gap-1">
        {(
          [
            { id: "plan", label: `Plan (${detail?.steps.length ?? 0})` },
            { id: "transcript", label: `Transcript (${transcript.length})` },
            { id: "swarm", label: `Swarm (${swarm?.tasks.length ?? 0})` },
            { id: "locks", label: `File Locks (${locks.length})` },
          ] as Array<{ id: RoomTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={roomTab === t.id}
            onClick={() => setRoomTab(t.id)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
              roomTab === t.id
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading && !detail ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
          Loading session room...
        </div>
      ) : null}

      {roomTab === "plan" && detail && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-6 border-b border-slate-200">
            <form onSubmit={handleAddStep} className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-6">
                <label htmlFor="plan-step-desc" className="sr-only">
                  Plan step description
                </label>
                <input
                  id="plan-step-desc"
                  type="text"
                  value={stepText}
                  onChange={(e) => setStepText(e.target.value)}
                  placeholder="Add an implementation plan step..."
                  className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-slate-900"
                />
              </div>
              <div className="md:col-span-4">
                <label htmlFor="plan-step-files" className="sr-only">
                  Referenced files
                </label>
                <input
                  id="plan-step-files"
                  type="text"
                  value={stepFiles}
                  onChange={(e) => setStepFiles(e.target.value)}
                  placeholder="Files (comma-separated, optional)"
                  className="w-full px-3.5 py-2 text-sm font-mono rounded-lg border border-slate-200 focus:outline-none focus:border-slate-900"
                />
              </div>
              <div className="md:col-span-2">
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Step</span>
                </button>
              </div>
            </form>
          </div>

          {detail.steps.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No plan steps yet. Add the first step above to track progress.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {detail.steps.map((step, index) => (
                <div key={step.id} className="px-6 py-4 flex items-start justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => handleToggleStep(step)}
                    aria-label={`Toggle status for step ${step.description}`}
                    className="flex items-start gap-3 text-left flex-1 min-w-0 group"
                  >
                    {step.status === "done" ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <Circle className="w-5 h-5 text-slate-300 group-hover:text-slate-600 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-1 min-w-0">
                      <p
                        className={`text-sm font-medium ${
                          step.status === "done" ? "line-through text-slate-400" : "text-slate-900"
                        }`}
                      >
                        <span className="font-mono text-xs text-slate-400 mr-2 tabular-nums">
                          {String(index + 1).padStart(2, "0")}.
                        </span>
                        {step.description}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span>
                          {step.status === "done"
                            ? "Completed"
                            : step.status === "in_progress"
                              ? "In progress"
                              : "Unstarted"}
                        </span>
                        {step.files.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-slate-600">
                              {step.files.join(", ")}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {roomTab === "transcript" && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="p-6 space-y-4 max-h-[420px] overflow-y-auto">
            {transcript.length === 0 ? (
              <p className="text-sm text-slate-500">
                No transcript entries yet. Send a coordination note below.
              </p>
            ) : (
              transcript.map((chunk) => (
                <div key={chunk.id} className="space-y-1 border-b border-slate-100 pb-4 last:border-b-0 last:pb-0">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-slate-900 capitalize">{chunk.role}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">#{chunk.seq}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeTime(chunk.ts)}</span>
                  </div>
                  <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                    {chunk.content}
                  </p>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleSendMessage}
            className="p-4 border-t border-slate-200 bg-slate-50 flex items-center gap-3"
          >
            <label htmlFor="transcript-input" className="sr-only">
              Transcript message
            </label>
            <input
              id="transcript-input"
              type="text"
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              placeholder="Append a steering note or session update..."
              className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-slate-900"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </button>
          </form>
        </div>
      )}

      {roomTab === "swarm" && swarm && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Swarm Configuration
              </h3>
              <span className="text-xs font-medium text-slate-600">
                {swarm.enabled ? "Enabled" : "Disabled"} · Rev {swarm.revision}
              </span>
            </div>

            <form onSubmit={handleSaveSwarm} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="swarm-goal" className="block text-xs font-medium text-slate-700">
                  Goal statement
                </label>
                <textarea
                  id="swarm-goal"
                  rows={3}
                  value={goalText}
                  onChange={(e) => setGoalText(e.target.value)}
                  placeholder="Define the collective swarm objective..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-slate-900"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="swarm-cap" className="block text-xs font-medium text-slate-700">
                  Concurrency cap
                </label>
                <input
                  id="swarm-cap"
                  type="number"
                  min={1}
                  max={16}
                  value={swarmCap}
                  onChange={(e) => setSwarmCap(Number(e.target.value) || 1)}
                  className="w-28 px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 focus:outline-none focus:border-slate-900"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
                >
                  Enable & Save Goal
                </button>
                <button
                  type="button"
                  onClick={handleAdmitAgent}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Admit Agent ({swarm.agents.length})</span>
                </button>
                {swarm.enabled && (
                  <button
                    type="button"
                    onClick={handleStopSwarm}
                    className="px-3.5 py-2 rounded-lg border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                  >
                    Stop Swarm
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-slate-200">
              <form onSubmit={handleAddSwarmTask} className="flex items-center gap-3">
                <label htmlFor="swarm-task-title" className="sr-only">
                  Swarm task title
                </label>
                <input
                  id="swarm-task-title"
                  type="text"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  placeholder="Queue a swarm task deliverable..."
                  className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-slate-900"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
                >
                  Queue Task
                </button>
              </form>
            </div>

            {swarm.tasks.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No swarm tasks queued yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {swarm.tasks.map((task) => (
                  <div key={task.taskId} className="px-5 py-3.5 flex items-center justify-between gap-4">
                    <p className="text-sm font-medium text-slate-900">{task.title}</p>
                    <span className="text-xs font-mono text-slate-500 capitalize">
                      {task.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {roomTab === "locks" && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-5 border-b border-slate-200">
            <form onSubmit={handleAddLock} className="flex items-center gap-3">
              <label htmlFor="file-lock-path" className="sr-only">
                File path to lock
              </label>
              <input
                id="file-lock-path"
                type="text"
                value={lockPath}
                onChange={(e) => setLockPath(e.target.value)}
                placeholder="Claim a file path (e.g. brain/routes/auth.mjs)"
                className="flex-1 px-3.5 py-2 text-sm font-mono rounded-lg border border-slate-200 focus:outline-none focus:border-slate-900"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Claim Lock</span>
              </button>
            </form>
          </div>

          {locks.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No active file claims in this session.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {locks.map((lock) => (
                <div
                  key={`${lock.participantId}-${lock.file}`}
                  className="px-6 py-3.5 flex items-center justify-between gap-4"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-sm font-mono text-slate-900 truncate">{lock.file}</p>
                    <p className="text-xs text-slate-500">
                      Claimed by {lock.participantId} · {lock.kind}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Release lock on ${lock.file}`}
                    onClick={() => handleReleaseLock(lock.file, lock.participantId)}
                    className="p-1.5 rounded-md text-slate-500 hover:text-red-700 hover:bg-red-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
