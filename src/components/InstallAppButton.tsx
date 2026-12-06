import React, { useState } from "react";
import { Check, Copy, Download, Monitor, X } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

interface InstallAppButtonProps {
  variant?: "header" | "card";
}

export function InstallAppButton({ variant = "header" }: InstallAppButtonProps) {
  const { canPromptInstall, isInstalled, isDesktopShell, isIOS, promptInstall } = usePWAInstall();
  const [guideOpen, setGuideOpen] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  if (isInstalled || isDesktopShell) {
    if (variant === "card") {
      return (
        <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-800">
          <Monitor className="w-3.5 h-3.5" />
          <span>{isDesktopShell ? "Running in Windows Desktop App" : "Installed as Desktop App"}</span>
        </div>
      );
    }
    return null;
  }

  const handleClick = async () => {
    if (canPromptInstall) {
      await promptInstall();
      return;
    }
    setGuideOpen(true);
  };

  const copyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          variant === "card"
            ? "inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
            : "inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
        }
      >
        <Download className="w-3.5 h-3.5" />
        <span>Install Windows App</span>
      </button>

      {guideOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-app-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h2
                  id="install-app-modal-title"
                  className="font-display text-base font-semibold text-slate-900"
                >
                  Install Amoeba OSS on Windows
                </h2>
                <p className="text-xs text-slate-600">
                  Run Amoeba OSS in its own desktop window with Start Menu &amp; taskbar integration.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close install guide"
                onClick={() => setGuideOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs text-slate-700">
                <p className="font-semibold text-slate-900">Install on iOS Safari</p>
                <p>
                  Tap the <strong>Share</strong> icon in Safari, then choose{" "}
                  <strong>Add to Home Screen</strong>.
                </p>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-slate-700">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-1.5">
                  <p className="font-semibold text-slate-900">
                    Option 1 · Instant Windows App (Edge / Chrome)
                  </p>
                  <p className="leading-relaxed">
                    Open the app directly in Microsoft Edge or Google Chrome, click the{" "}
                    <strong>Install App</strong> icon in the address bar (or menu →{" "}
                    <strong>Apps → Install this site as an app</strong>), and pin Amoeba OSS to
                    your Windows taskbar.
                  </p>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
                  <p className="font-semibold text-slate-900">
                    Option 2 · Standalone Windows Installer (.exe)
                  </p>
                  <p className="leading-relaxed">
                    Build the native Electron desktop app (NSIS installer + portable{" "}
                    <code className="font-mono">.exe</code>) from the repository root in PowerShell:
                  </p>
                  <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-3 py-2">
                    <code className="font-mono text-xs text-slate-900 truncate">
                      .\scripts\build-windows.ps1
                    </code>
                    <button
                      type="button"
                      onClick={() => copyCommand(".\\scripts\\build-windows.ps1")}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 shrink-0"
                    >
                      {copiedCmd ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedCmd ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="px-4 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-medium hover:bg-slate-800"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
