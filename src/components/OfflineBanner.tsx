import React from "react";
import { WifiOff } from "lucide-react";
import { useOnlineStatus } from "../hooks/useOnlineStatus";

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="bg-amber-50 border-b border-amber-200 px-4 sm:px-8 py-2.5 flex items-center gap-2 text-xs font-medium text-amber-900"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>
        You are currently offline. Cached Mission Control views remain available; changes will sync
        once your connection is restored.
      </span>
    </div>
  );
}
