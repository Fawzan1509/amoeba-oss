import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, KeyRound, Loader2, Monitor } from "lucide-react";
import { ApiError, brainApi, getStoredToken } from "../lib/api";
import type {
  AuthIdentities,
  GithubDeviceFlowStart,
  GithubOAuthConfig,
  ManagedBilling,
  ManagedModel,
  MeProfile,
} from "../types/brain";
import { isAllowedOAuthOrigin } from "../utils/authHelpers";
import { GithubMark } from "./GithubMark";
import { InstallAppButton } from "./InstallAppButton";

interface SettingsViewProps {
  me: MeProfile;
  onRefreshAccount: (nextToken?: string) => Promise<void>;
}

export function SettingsView({ me, onRefreshAccount }: SettingsViewProps) {
  const [identities, setIdentities] = useState<AuthIdentities | null>(null);
  const [ghConfig, setGhConfig] = useState<GithubOAuthConfig | null>(null);
  const [models, setModels] = useState<ManagedModel[]>([]);
  const [billing, setBilling] = useState<ManagedBilling | null>(null);

  const [deviceFlow, setDeviceFlow] = useState<GithubDeviceFlowStart | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedWinCmd, setCopiedWinCmd] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const loadSettingsData = async () => {
    try {
      const [idRes, cfgRes, modRes, billRes] = await Promise.all([
        brainApi.getIdentities(),
        brainApi.getGithubConfig(),
        brainApi.listManagedModels(),
        brainApi.getManagedBilling(),
      ]);
      setIdentities(idRes);
      setGhConfig(cfgRes);
      setModels(modRes.models || []);
      setBilling(billRes);
    } catch {
      // keep partial state
    }
  };

  useEffect(() => {
    loadSettingsData();
    return () => {
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (!isAllowedOAuthOrigin(event.origin, window.location.origin)) return;
      if (event.data?.type === "OAUTH_AUTH_SUCCESS") {
        setStatusMessage("GitHub account connected.");
        setError(null);
        await onRefreshAccount(typeof event.data.token === "string" ? event.data.token : undefined);
        await loadSettingsData();
      } else if (event.data?.type === "OAUTH_AUTH_ERROR") {
        setError(event.data.message || "GitHub connection failed.");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onRefreshAccount]);

  const stopPolling = () => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setDeviceFlow(null);
  };

  const handleStartDeviceFlow = async () => {
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    stopPolling();
    try {
      const started = await brainApi.startGithubDeviceFlow();
      setDeviceFlow(started);
      const intervalMs = Math.max(2000, (started.interval || 5) * 1000);
      const pollOnce = async () => {
        try {
          const res = await brainApi.pollGithubDeviceFlow(started.deviceCode);
          if (res?.token) {
            stopPolling();
            setStatusMessage("GitHub account connected via Device Flow.");
            await onRefreshAccount(res.token);
            await loadSettingsData();
          }
        } catch (err) {
          if (err instanceof ApiError && (err.code === "authorization_pending" || err.code === "slow_down")) {
            return;
          }
          stopPolling();
          setError(err instanceof Error ? err.message : "Device authorization expired.");
        }
      };
      if (started.interval <= 1) {
        window.setTimeout(pollOnce, 450);
      }
      pollTimerRef.current = window.setInterval(pollOnce, intervalMs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start GitHub Device Flow.");
    } finally {
      setBusy(false);
    }
  };

  const handleConnectGithubOAuth = async () => {
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const res = await brainApi.getGithubOAuthUrl(getStoredToken());
      if (res.configured && res.url) {
        const popup = window.open(res.url, "github_oauth_popup", "width=600,height=720,noopener=no");
        if (!popup) {
          setError("Popup blocked. Allow popups or use GitHub Device Flow below.");
        } else {
          setStatusMessage("Waiting for GitHub authorization in the popup window...");
        }
      } else {
        await handleStartDeviceFlow();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open GitHub OAuth.");
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectGit = async () => {
    setError(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      await brainApi.disconnectGit();
      await onRefreshAccount();
      await loadSettingsData();
      setStatusMessage("Git connection disconnected.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect Git.");
    } finally {
      setBusy(false);
    }
  };

  const copyCommand = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedWinCmd(key);
      window.setTimeout(() => setCopiedWinCmd((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const copyValue = async (text: string, setter: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      setter(true);
      window.setTimeout(() => setter(false), 1800);
    } catch {
      // ignore clipboard error
    }
  };

  const callbackUrl = ghConfig?.callbackUrl || `${window.location.origin}/auth/callback`;

  return (
    <div className="space-y-6 max-w-4xl">
      {/* GitHub Identity & Sign-In */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="space-y-1 border-b border-slate-200 pb-5">
          <h2 className="font-display text-base font-semibold text-slate-900">
            GitHub Sign-In & Identity
          </h2>
          <p className="text-sm text-slate-600">
            Manage your connected GitHub identity, repository sync, and OAuth callback settings.
          </p>
        </div>

        {statusMessage && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {statusMessage}
          </div>
        )}
        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2 text-sm">
            <p className="text-xs font-medium text-slate-500">Signed-in Profile</p>
            <p className="font-semibold text-slate-900">{me.displayName}</p>
            <p className="text-slate-600">{me.email || "No email set"}</p>
            <p className="text-xs text-slate-500">
              GitHub: {identities?.github ? `@${identities.github.login}` : "Not linked"} · Git
              sync: {me.gitConnected ? "Connected" : "Disconnected"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 md:justify-end self-start">
            <button
              type="button"
              disabled={busy}
              onClick={handleConnectGithubOAuth}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GithubMark className="w-3.5 h-3.5" />}
              <span>{identities?.github ? "Reconnect GitHub" : "Connect GitHub"}</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleStartDeviceFlow}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Device Code</span>
            </button>

            {me.gitConnected && (
              <button
                type="button"
                onClick={handleDisconnectGit}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:text-red-700 hover:border-red-200 whitespace-nowrap"
              >
                Disconnect Git
              </button>
            )}
          </div>
        </div>

        {deviceFlow && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">GitHub Device Code</span>
              <button
                type="button"
                onClick={stopPolling}
                className="text-xs text-slate-500 hover:text-slate-900"
              >
                Cancel
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <code className="font-mono text-lg font-semibold tracking-widest bg-white border border-slate-200 px-3 py-1.5 rounded-md tabular-nums">
                {deviceFlow.userCode}
              </code>
              <button
                type="button"
                onClick={() => copyValue(deviceFlow.userCode, setCopiedCode)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? "Copied" : "Copy"}</span>
              </button>
              <a
                href={deviceFlow.verificationUri}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800"
              >
                <span>Open GitHub</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}

        <div className="border-t border-slate-200 pt-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-700">GitHub OAuth Callback URL</span>
            <span className="text-xs text-slate-500">
              {ghConfig?.oauthConfigured ? "OAuth App configured" : "Using Device Flow (OAuth env vars optional)"}
            </span>
          </div>
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <code className="font-mono text-xs text-slate-800 truncate flex-1">{callbackUrl}</code>
            <button
              type="button"
              onClick={() => copyValue(callbackUrl, setCopiedCallback)}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 shrink-0"
            >
              {copiedCallback ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedCallback ? "Copied" : "Copy"}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Windows Desktop App */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Monitor className="w-4 h-4 text-slate-700" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Windows Desktop App
              </h2>
            </div>
            <p className="text-sm text-slate-600">
              Install Amoeba OSS directly on Windows as a standalone desktop app, or package a
              native Electron installer (<code className="font-mono text-xs">.exe</code>) with the
              embedded Local Brain server.
            </p>
          </div>
          <div className="shrink-0">
            <InstallAppButton variant="card" />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
            <p className="text-xs font-semibold text-slate-900">
              Launch locally on Windows (PowerShell)
            </p>
            <p className="text-xs text-slate-600">
              Starts the native desktop window if built, or opens the embedded Local Brain in
              standalone Edge/Chrome app mode.
            </p>
            <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-3 py-2">
              <code className="font-mono text-xs text-slate-800 truncate">.\launch.ps1</code>
              <button
                type="button"
                onClick={() => copyCommand("launch", ".\\launch.ps1")}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 shrink-0"
              >
                {copiedWinCmd === "launch" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedWinCmd === "launch" ? "Copied" : "Copy"}</span>
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2">
            <p className="text-xs font-semibold text-slate-900">
              Build Windows NSIS Installer &amp; Portable .exe
            </p>
            <p className="text-xs text-slate-600">
              Compiles the web bundle and packages <code className="font-mono">desktop/</code> into
              distributable Windows binaries.
            </p>
            <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-3 py-2">
              <code className="font-mono text-xs text-slate-800 truncate">
                .\scripts\build-windows.ps1
              </code>
              <button
                type="button"
                onClick={() => copyCommand("build", ".\\scripts\\build-windows.ps1")}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 shrink-0"
              >
                {copiedWinCmd === "build" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedWinCmd === "build" ? "Copied" : "Copy"}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Managed Models & Local OSS Plan */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Local Brain Model Catalog
            </h2>
            <p className="text-xs text-slate-500">
              Available models via <code className="font-mono">/v1/managed/models</code> (BYOK
              proxy optional)
            </p>
          </div>
          {billing && (
            <span className="text-xs font-mono text-slate-600">
              Plan: {billing.plan.toUpperCase()} · {billing.status}
            </span>
          )}
        </div>

        <div className="divide-y divide-slate-200">
          {models.map((m) => (
            <div key={m.id} className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-slate-900">{m.displayName}</p>
                <p className="text-xs text-slate-600">{m.description}</p>
              </div>
              <div className="text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap">
                {m.provider} · {(m.contextWindow / 1000).toLocaleString()}k ctx
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
