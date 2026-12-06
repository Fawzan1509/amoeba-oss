import React, { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { ActivityEvent, MemoryRecord } from "../types/brain";
import { formatRelativeTime } from "../utils/authHelpers";

interface ActivityViewProps {
  events: ActivityEvent[];
  wsConnected: boolean;
}

export function ActivityView({ events, wsConnected }: ActivityViewProps) {
  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Workspace Activity Ledger
          </h2>
          <p className="text-xs text-slate-500">
            Ordered workspace events streamed over <code className="font-mono">/v1/ws</code>
          </p>
        </div>
        <span className="text-xs font-medium text-slate-600 tabular-nums">
          {wsConnected ? "Live stream connected" : "Standby"} · {events.length} events
        </span>
      </div>

      {events.length === 0 ? (
        <div className="p-10 text-center text-sm text-slate-500">
          No workspace activity recorded yet. Start a session or update a workspace to see live
          events appear here.
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {events.map((evt, idx) => (
            <div
              key={evt.id || `${evt.workspaceSequence}-${idx}`}
              className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
            >
              <div className="flex items-baseline gap-3 min-w-0">
                <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                  #{String(evt.workspaceSequence).padStart(4, "0")}
                </span>
                <span className="font-mono text-xs font-semibold text-slate-900 shrink-0">
                  {evt.kind}
                </span>
                <span className="text-xs text-slate-600 truncate">
                  {Object.keys(evt.payload || {}).length > 0
                    ? Object.entries(evt.payload)
                        .map(([k, v]) => `${k}: ${String(v)}`)
                        .join(" · ")
                    : "Workspace state updated"}
                </span>
              </div>
              <span className="text-xs text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
                {formatRelativeTime(evt.ts)}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

interface MemoriesViewProps {
  memories: MemoryRecord[];
  onCreateMemory: (input: { body: string; filesReferenced: string[] }) => Promise<void>;
  onRetireMemory: (id: string) => Promise<void>;
}

export function MemoriesView({
  memories,
  onCreateMemory,
  onRetireMemory,
}: MemoriesViewProps) {
  const [body, setBody] = useState("");
  const [files, setFiles] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) {
      setError("Enter a workspace memory note before saving.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const filesReferenced = files
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      await onCreateMemory({ body: body.trim(), filesReferenced });
      setBody("");
      setFiles("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save memory.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Capture Workspace Memory
          </h2>
          <p className="text-sm text-slate-600">
            Save conventions, architectural invariants, or repository notes injected into prompt
            context hooks (<code className="font-mono text-xs">/v1/context</code>).
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor="memory-body" className="sr-only">
              Memory content
            </label>
            <textarea
              id="memory-body"
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Document a repository convention or architecture note..."
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-slate-900"
            />
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <label htmlFor="memory-files" className="sr-only">
              Referenced files
            </label>
            <input
              id="memory-files"
              type="text"
              value={files}
              onChange={(e) => setFiles(e.target.value)}
              placeholder="Referenced files (comma-separated, optional)"
              className="flex-1 px-3.5 py-2 text-sm font-mono rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-slate-900"
            />
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F172A] text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Save Memory</span>
            </button>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
        </form>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-900">
            Stored Memories
          </h2>
          <span className="text-xs text-slate-500 tabular-nums">{memories.length} active</span>
        </div>

        {memories.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No memories recorded for this workspace yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {memories.map((mem) => (
              <div key={mem.id} className="px-6 py-4 flex items-start justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <p className="text-sm font-medium text-slate-900 leading-relaxed">{mem.body}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span>v{mem.version}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeTime(mem.updatedAt)}</span>
                    {mem.filesReferenced && mem.filesReferenced.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-600">
                          {mem.filesReferenced.join(", ")}
                        </span>
                      </>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Retire memory ${mem.title || mem.body.slice(0, 40)}`}
                  onClick={async () => {
                    setError(null);
                    try {
                      await onRetireMemory(mem.id);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not retire memory.");
                    }
                  }}
                  className="p-2 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
