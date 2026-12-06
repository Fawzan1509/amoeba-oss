import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, KeyRound, Loader2, ArrowRight } from "lucide-react";
import { brainApi, ApiError } from "../lib/api";
import type { GithubDeviceFlowStart, GithubOAuthConfig } from "../types/brain";
import {
  isAllowedOAuthOrigin,
  validateSigninCredentials,
  validateSignupCredentials,
} from "../utils/authHelpers";
import { GithubMark } from "./GithubMark";

interface AuthGateProps {
  onAuthenticated: (token: string) => Promise<void>;
}

type AuthTab = "github" | "email";
type EmailMode = "signin" | "signup";

export function AuthGate({ onAuthenticated }: AuthGateProps) {
  const [tab, setTab] = useState<AuthTab>("github");
  const [emailMode, setEmailMode] = useState<EmailMode>("signin");
  const [ghConfig, setGhConfig] = useState<GithubOAuthConfig | null>(null);

  // GitHub OAuth Popup + Device Flow state
  const [oauthWaiting, setOauthWaiting] = useState(false);
  const [deviceFlow, setDeviceFlow] = useState<GithubDeviceFlowStart | null>(null);
  const [deviceStatus, setDeviceStatus] = useState<string>("");
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [showOAuthSetup, setShowOAuthSetup] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  // Email / Password state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [verificationCode, setVerificationCode] = useState("");
  const [localDevCode, setLocalDevCode] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    brainApi
      .getGithubConfig()
      .then((cfg) => {
        if (active) setGhConfig(cfg);
      })
      .catch(() => {
        // non-fatal; UI still supports Device Flow
      });
    return () => {
      active = false;
    };
  }, []);

  // Listen for OAuth popup completion via postMessage
  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (!isAllowedOAuthOrigin(event.origin, window.location.origin)) {
        return;
      }
      if (event.data?.type === "OAUTH_AUTH_SUCCESS" && typeof event.data.token === "string") {
        setOauthWaiting(false);
        setError(null);
        setBusy(true);
        try {
          await onAuthenticated(event.data.token);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Failed to complete GitHub sign-in.");
        } finally {
          setBusy(false);
        }
      } else if (event.data?.type === "OAUTH_AUTH_ERROR") {
        setOauthWaiting(false);
        setError(event.data.message || "GitHub sign-in was cancelled or failed.");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onAuthenticated]);

  // Clean up device flow polling on unmount
  useEffect(() => {
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  const stopDevicePolling = () => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setDeviceFlow(null);
    setDeviceStatus("");
  };

  const startDeviceFlow = async () => {
    setError(null);
    setBusy(true);
    stopDevicePolling();
    try {
      const started = await brainApi.startGithubDeviceFlow();
      setDeviceFlow(started);
      setDeviceStatus("Waiting for GitHub authorization...");

      const intervalMs = Math.max(2000, (started.interval || 5) * 1000);
      const pollOnce = async () => {
        try {
          const result = await brainApi.pollGithubDeviceFlow(started.deviceCode);
          if (result?.token) {
            stopDevicePolling();
            await onAuthenticated(result.token);
          }
        } catch (err) {
          if (err instanceof ApiError) {
            if (err.code === "authorization_pending" || err.code === "slow_down") {
              return;
            }
            stopDevicePolling();
            setError(err.message || "GitHub device authorization expired.");
          }
        }
      };

      // Poll once quickly in case local offline mode auto-approved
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

  const handleGithubOAuthPopup = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await brainApi.getGithubOAuthUrl(null);
      if (res.configured && res.url) {
        const popup = window.open(
          res.url,
          "github_oauth_popup",
          "width=600,height=720,noopener=no"
        );
        if (!popup) {
          setError(
            "Popup blocked by your browser. Allow popups for this site or use GitHub Device Flow below."
          );
        } else {
          setOauthWaiting(true);
        }
      } else {
        // Gracefully start GitHub Device Flow immediately while exposing OAuth setup details
        setShowOAuthSetup(true);
        await startDeviceFlow();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not initiate GitHub sign-in.");
    } finally {
      setBusy(false);
    }
  };

  const handleLocalSignin = async () => {
    setError(null);
    setBusy(true);
    stopDevicePolling();
    try {
      const res = await brainApi.localQuickSignin();
      await onAuthenticated(res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Local profile sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (challengeId) {
      if (!/^\d{6}$/.test(verificationCode.trim())) {
        setError("Enter the 6-digit verification code.");
        return;
      }
      setBusy(true);
      try {
        const verified = await brainApi.verifyEmailChallenge(
          challengeId,
          verificationCode.trim()
        );
        if (verified.token) {
          await onAuthenticated(verified.token);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Invalid verification code.");
      } finally {
        setBusy(false);
      }
      return;
    }

    if (emailMode === "signup") {
      const validationError = validateSignupCredentials(email, password);
      if (validationError) {
        setError(validationError);
        return;
      }
      setBusy(true);
      try {
        const res = await brainApi.passwordSignup(email.trim(), password);
        setChallengeId(res.challengeId);
        setLocalDevCode(res.localDevCode || "000000");
        setVerificationCode(res.localDevCode || "000000");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not create account.");
      } finally {
        setBusy(false);
      }
      return;
    }

    const validationError = validateSigninCredentials(email, password);
    if (validationError) {
      setError(validationError);
      return;
    }
    setBusy(true);
    try {
      const res = await brainApi.passwordSignin(email.trim(), password);
      await onAuthenticated(res.token);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? "Invalid email or password."
          : err instanceof Error
            ? err.message
            : "Sign-in failed."
      );
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (value: string, setter: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(value);
      setter(true);
      window.setTimeout(() => setter(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const effectiveCallbackUrl =
    ghConfig?.callbackUrl || `${window.location.origin}/auth/callback`;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Amoeba OSS
          </span>
          <div className="hidden sm:flex items-center gap-4 text-xs text-slate-500">
            <span>Local Brain Server</span>
            <span aria-hidden="true">·</span>
            <span>Protocol v4</span>
            <span aria-hidden="true">·</span>
            <span>MIT Open Source</span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-12 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
        {/* Left column: Domain context */}
        <section className="lg:col-span-6 space-y-8 lg:pt-4">
          <div className="space-y-4">
            <p className="text-xs font-medium text-slate-500">
              Local-First Agent Coordination Workbench
            </p>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 leading-[1.15]">
              Coordinate workspaces, sessions, and GitHub repositories from one local Brain.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Sign in with GitHub to sync repositories and developer identity, or launch directly
              into Mission Control with your local profile. All sessions, plans, file locks, and
              WebSocket activity stay under your control.
            </p>
          </div>

          <div className="border-t border-slate-200 pt-6 grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div className="space-y-1.5">
              <h2 className="text-sm font-semibold text-slate-900">GitHub Identity & Repos</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Authenticate via GitHub OAuth popup or GitHub Device Flow to list and import
                repositories directly into workspaces.
              </p>
            </div>
            <div className="space-y-1.5">
              <h2 className="text-sm font-semibold text-slate-900">Live Swarm & Session Room</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Track plan steps, transcripts, file locks, and swarm goals with real-time WebSocket
                event replay on port 3000.
              </p>
            </div>
          </div>
        </section>

        {/* Right column: Sign-in panel */}
        <section className="lg:col-span-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 max-w-lg lg:ml-auto space-y-6">
            <div className="space-y-1">
              <h2 className="font-display text-xl font-semibold text-slate-900">
                Sign in to Amoeba OSS
              </h2>
              <p className="text-sm text-slate-600">
                Choose GitHub authentication or local email credentials.
              </p>
            </div>

            {/* Auth method tabs */}
            <div
              role="tablist"
              aria-label="Sign in method"
              className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === "github"}
                onClick={() => {
                  setTab("github");
                  setError(null);
                }}
                className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === "github"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                GitHub
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "email"}
                onClick={() => {
                  setTab("email");
                  stopDevicePolling();
                  setError(null);
                }}
                className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === "email"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Email & Password
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            {tab === "github" ? (
              <div className="space-y-5">
                {!deviceFlow ? (
                  <div className="space-y-3">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleGithubOAuthPopup}
                      className="w-full flex items-center justify-center gap-2.5 px-4 py-3 rounded-lg bg-[#0F172A] text-white text-sm font-medium hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900 transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {busy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <GithubMark className="w-4 h-4" />
                      )}
                      <span>
                        {ghConfig?.oauthConfigured
                          ? "Sign in with GitHub"
                          : "Sign in with GitHub"}
                      </span>
                    </button>

                    {ghConfig?.oauthConfigured && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={startDeviceFlow}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors whitespace-nowrap"
                      >
                        <KeyRound className="w-4 h-4" />
                        <span>Use GitHub Device Code</span>
                      </button>
                    )}

                    {oauthWaiting && (
                      <p className="text-xs text-slate-600 text-center">
                        Waiting for GitHub authorization in the popup window...
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        GitHub Device Verification
                      </span>
                      <button
                        type="button"
                        onClick={stopDevicePolling}
                        className="text-xs font-medium text-slate-500 hover:text-slate-900"
                      >
                        Cancel
                      </button>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      Copy the one-time code below and enter it on GitHub to sign in to your account.
                    </p>

                    <div className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded-lg px-4 py-3">
                      <code
                        data-testid="github-device-code"
                        className="font-mono text-xl font-semibold tracking-widest text-slate-900 tabular-nums"
                      >
                        {deviceFlow.userCode}
                      </code>
                      <button
                        type="button"
                        onClick={() => copyText(deviceFlow.userCode, setCopiedCode)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCode ? "Copied" : "Copy code"}</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <a
                        href={deviceFlow.verificationUri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 whitespace-nowrap"
                      >
                        <span>Open GitHub Verification</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <span className="text-xs text-slate-500 flex items-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{deviceStatus}</span>
                      </span>
                    </div>
                  </div>
                )}

                {/* OAuth App Configuration helper when custom OAuth keys are optional */}
                <div className="border-t border-slate-100 pt-4 space-y-2.5">
                  <button
                    type="button"
                    aria-expanded={showOAuthSetup}
                    onClick={() => setShowOAuthSetup((v) => !v)}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4"
                  >
                    {ghConfig?.oauthConfigured
                      ? "GitHub OAuth App connected"
                      : "Configure custom GitHub OAuth popup credentials"}
                  </button>

                  {showOAuthSetup && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs text-slate-600">
                      <p>
                        Device Flow works immediately without extra setup. To use a custom GitHub
                        OAuth popup, set <code className="font-mono text-slate-800">GITHUB_CLIENT_ID</code> and{" "}
                        <code className="font-mono text-slate-800">GITHUB_CLIENT_SECRET</code> with this
                        callback URL:
                      </p>
                      <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                        <code className="font-mono text-[11px] text-slate-800 truncate flex-1">
                          {effectiveCallbackUrl}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText(effectiveCallbackUrl, setCopiedCallback)}
                          aria-label="Copy GitHub OAuth callback URL"
                          className="text-xs font-medium text-slate-600 hover:text-slate-900 shrink-0"
                        >
                          {copiedCallback ? "Copied" : "Copy"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <form onSubmit={handleEmailSubmit} className="space-y-4">
                {!challengeId ? (
                  <>
                    <div className="flex items-center justify-between text-xs text-slate-600">
                      <span>
                        {emailMode === "signin"
                          ? "Sign in with your local Brain account"
                          : "Create a local Brain account"}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEmailMode(emailMode === "signin" ? "signup" : "signin");
                          setError(null);
                        }}
                        className="font-medium text-slate-900 underline underline-offset-4"
                      >
                        {emailMode === "signin" ? "Create account" : "Sign in instead"}
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700">
                        Email address
                      </label>
                      <input
                        id="auth-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="developer@example.com"
                        autoComplete="email"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700">
                        Password
                      </label>
                      <input
                        id="auth-password"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          emailMode === "signup" ? "At least 15 characters" : "Enter your password"
                        }
                        autoComplete={emailMode === "signup" ? "new-password" : "current-password"}
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
                      />
                      {emailMode === "signup" && (
                        <p className="text-xs text-slate-500">
                          Local Brain requires 15–128 characters for password accounts.
                        </p>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F172A] text-white text-sm font-medium hover:bg-slate-800 transition-colors disabled:opacity-60"
                    >
                      {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>{emailMode === "signin" ? "Sign in" : "Create account"}</span>
                    </button>
                  </>
                ) : (
                  <div className="space-y-4">
                    <p className="text-sm text-slate-600">
                      Verify <span className="font-medium text-slate-900">{email}</span> with the
                      6-digit code
                      {localDevCode ? (
                        <>
                          {" "}
                          (local code: <code className="font-mono font-semibold">{localDevCode}</code>)
                        </>
                      ) : null}
                      .
                    </p>
                    <div className="space-y-1.5">
                      <label htmlFor="auth-code" className="block text-xs font-medium text-slate-700">
                        Verification code
                      </label>
                      <input
                        id="auth-code"
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={verificationCode}
                        onChange={(e) => setVerificationCode(e.target.value)}
                        className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest rounded-lg border border-slate-200 bg-white text-slate-900 focus:outline-none focus:border-slate-900"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={busy}
                        className="flex-1 px-4 py-2.5 rounded-lg bg-[#0F172A] text-white text-sm font-medium hover:bg-slate-800"
                      >
                        Verify and sign in
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setChallengeId(null);
                          setVerificationCode("");
                        }}
                        className="px-4 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-600 hover:text-slate-900"
                      >
                        Back
                      </button>
                    </div>
                  </div>
                )}
              </form>
            )}

            <div className="border-t border-slate-200 pt-5 space-y-3">
              <button
                type="button"
                disabled={busy}
                onClick={handleLocalSignin}
                className="w-full flex items-center justify-between px-4 py-2.5 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors disabled:opacity-60"
              >
                <span>Continue with Local Profile</span>
                <ArrowRight className="w-4 h-4 text-slate-400" />
              </button>
              <p className="text-xs text-slate-500">
                You can connect or switch your GitHub account anytime from Settings.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
