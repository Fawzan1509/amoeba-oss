import React, { useMemo, useState } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import type { BoardItem } from "../types/brain";
import { filterBoardItems, formatRelativeTime } from "../utils/authHelpers";

interface BoardViewProps {
  items: BoardItem[];
  onCreateItem: (input: { title: string; note: string }) => Promise<void>;
  onUpdateStatus: (id: string, status: string) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
}

const STATUS_TABS = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "assigned", label: "Assigned" },
  { id: "done", label: "Done" },
];

export function BoardView({
  items,
  onCreateItem,
  onUpdateStatus,
  onDeleteItem,
}: BoardViewProps) {
  const [statusFilter, setStatusFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const visibleItems = useMemo(
    () => filterBoardItems(items, statusFilter, query),
    [items, statusFilter, query]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Enter a title for the board item.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await onCreateItem({ title: title.trim(), note: note.trim() });
      setTitle("");
      setNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add board item.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Add item form */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="font-display text-base font-semibold text-slate-900">Add Board Item</h2>
          <p className="text-sm text-slate-600">
            Track workspace deliverables and assign them across coordination sessions.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5">
            <label htmlFor="board-title" className="sr-only">
              Board item title
            </label>
            <input
              id="board-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Work item title..."
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-slate-900"
            />
          </div>
          <div className="md:col-span-5">
            <label htmlFor="board-note" className="sr-only">
              Board item note
            </label>
            <input
              id="board-note"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Context or acceptance note (optional)"
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-slate-900"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#0F172A] text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add Item</span>
            </button>
          </div>
        </form>
        {error && <p className="text-xs text-red-600">{error}</p>}
      </section>

      {/* Filters & items list */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="inline-flex p-1 bg-slate-100 rounded-lg gap-1 self-start">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === tab.id
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="board-search" className="sr-only">
              Search board items
            </label>
            <input
              id="board-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter items..."
              className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-slate-900"
            />
          </div>
        </div>

        {visibleItems.length === 0 ? (
          <div className="p-10 text-center space-y-1.5">
            <p className="text-sm font-medium text-slate-900">No matching board items</p>
            <p className="text-xs text-slate-500">
              {items.length === 0
                ? "Add your first board item above to organize workspace deliverables."
                : "Adjust your search or status filter to view other items."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {visibleItems.map((item) => (
              <div
                key={item.id}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
              >
                <div className="space-y-1 min-w-0">
                  <p
                    className={`text-sm font-semibold ${
                      item.status === "done" ? "line-through text-slate-400" : "text-slate-900"
                    }`}
                  >
                    {item.title}
                  </p>
                  {item.note && <p className="text-xs text-slate-600 leading-relaxed">{item.note}</p>}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="capitalize">{item.status}</span>
                    {item.assigneeName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Assigned to {item.assigneeName}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>Added {formatRelativeTime(item.createdAt)}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    aria-label={`Change status for ${item.title}`}
                    value={item.status}
                    onChange={async (e) => {
                      setError(null);
                      try {
                        await onUpdateStatus(item.id, e.target.value);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Could not update item status.");
                      }
                    }}
                    className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 focus:outline-none focus:border-slate-900"
                  >
                    <option value="open">Open</option>
                    <option value="assigned">Assigned</option>
                    <option value="done">Done</option>
                  </select>
                  <button
                    type="button"
                    aria-label={`Delete board item ${item.title}`}
                    onClick={async () => {
                      setError(null);
                      try {
                        await onDeleteItem(item.id);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : "Could not delete board item.");
                      }
                    }}
                    className="p-2 rounded-lg text-slate-400 hover:text-red-700 hover:bg-red-50 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
