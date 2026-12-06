import type { BoardItem, PlanStep } from "../types/brain";

export function isAllowedOAuthOrigin(origin: string, currentOrigin?: string): boolean {
  if (!origin) return false;
  if (currentOrigin && origin === currentOrigin) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
      return true;
    }
    if (parsed.protocol === "https:" && parsed.hostname.endsWith(".run.app")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function validateSignupCredentials(email: string, password: string): string | null {
  const trimmedEmail = email.trim().toLowerCase();
  if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    return "Enter a valid email address.";
  }
  const chars = [...password];
  if (chars.length < 15) {
    return "Password must be at least 15 characters.";
  }
  if (chars.length > 128) {
    return "Password must be 128 characters or fewer.";
  }
  return null;
}

export function validateSigninCredentials(email: string, password: string): string | null {
  const trimmedEmail = email.trim().toLowerCase();
  if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    return "Enter a valid email address.";
  }
  if (!password) {
    return "Enter your password.";
  }
  return null;
}

export function filterBoardItems(
  items: BoardItem[],
  statusFilter: string,
  searchQuery: string
): BoardItem[] {
  const query = searchQuery.trim().toLowerCase();
  return items.filter((item) => {
    const matchesStatus =
      statusFilter === "all" || item.status.toLowerCase() === statusFilter.toLowerCase();
    if (!matchesStatus) return false;
    if (!query) return true;
    const haystack = `${item.title} ${item.note ?? ""} ${item.assigneeName ?? ""}`.toLowerCase();
    return haystack.includes(query);
  });
}

export function computePlanProgress(steps: PlanStep[]): {
  done: number;
  total: number;
  percent: number;
} {
  const total = steps.length;
  if (total === 0) return { done: 0, total: 0, percent: 0 };
  const done = steps.filter((s) => s.status === "done").length;
  return {
    done,
    total,
    percent: Math.round((done / total) * 100),
  };
}

export function formatRelativeTime(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return "Just now";
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return "Just now";
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function buildWebSocketUrl(origin: string, token: string): string {
  const url = new URL(origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/v1/ws";
  url.search = `token=${encodeURIComponent(token)}`;
  return url.toString();
}
