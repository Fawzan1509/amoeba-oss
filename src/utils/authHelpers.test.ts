import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWebSocketUrl,
  computePlanProgress,
  filterBoardItems,
  formatRelativeTime,
  isAllowedOAuthOrigin,
  validateSigninCredentials,
  validateSignupCredentials,
} from "./authHelpers";

test("isAllowedOAuthOrigin accepts localhost, current origin, and *.run.app over https", () => {
  assert.equal(isAllowedOAuthOrigin("http://localhost:3000"), true);
  assert.equal(isAllowedOAuthOrigin("http://127.0.0.1:3000"), true);
  assert.equal(
    isAllowedOAuthOrigin("https://ais-dev-example.europe-west2.run.app"),
    true
  );
  assert.equal(
    isAllowedOAuthOrigin("https://custom.example.org", "https://custom.example.org"),
    true
  );
  assert.equal(isAllowedOAuthOrigin("https://evil.example.com"), false);
  assert.equal(isAllowedOAuthOrigin("http://fake.run.app"), false);
  assert.equal(isAllowedOAuthOrigin(""), false);
});

test("validateSignupCredentials enforces Brain 15-character password policy", () => {
  assert.equal(validateSignupCredentials("bad-email", "a-valid-long-password-123"), "Enter a valid email address.");
  assert.equal(validateSignupCredentials("dev@example.com", "short-pass"), "Password must be at least 15 characters.");
  assert.equal(validateSignupCredentials("dev@example.com", "a".repeat(129)), "Password must be 128 characters or fewer.");
  assert.equal(validateSignupCredentials("dev@example.com", "a-valid-long-password-123"), null);
});

test("validateSigninCredentials checks email format and non-empty password", () => {
  assert.equal(validateSigninCredentials("", "secret"), "Enter a valid email address.");
  assert.equal(validateSigninCredentials("dev@example.com", ""), "Enter your password.");
  assert.equal(validateSigninCredentials("dev@example.com", "secret"), null);
});

test("filterBoardItems filters by status and search query", () => {
  const items = [
    {
      id: "1",
      workspaceId: "ws1",
      title: "Add GitHub Sign-In",
      note: "Support OAuth popup and Device Flow",
      status: "open",
      assigneeName: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "2",
      workspaceId: "ws1",
      title: "Fix WebSocket reconnect",
      note: "Replay missed activity events",
      status: "done",
      assigneeName: "Alex",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
  ];
  assert.equal(filterBoardItems(items, "all", "").length, 2);
  assert.equal(filterBoardItems(items, "open", "").length, 1);
  assert.equal(filterBoardItems(items, "done", "alex").length, 1);
  assert.equal(filterBoardItems(items, "open", "websocket").length, 0);
});

test("computePlanProgress calculates done/total and rounded percent", () => {
  assert.deepEqual(computePlanProgress([]), { done: 0, total: 0, percent: 0 });
  const result = computePlanProgress([
    { id: "1", sessionId: "s1", index: 0, description: "A", files: [], status: "done", blockedReason: null },
    { id: "2", sessionId: "s1", index: 1, description: "B", files: [], status: "in_progress", blockedReason: null },
    { id: "3", sessionId: "s1", index: 2, description: "C", files: [], status: "done", blockedReason: null },
  ]);
  assert.deepEqual(result, { done: 2, total: 3, percent: 67 });
});

test("formatRelativeTime formats seconds, minutes, hours, and days", () => {
  const now = Date.parse("2026-12-06T12:00:00.000Z");
  assert.equal(formatRelativeTime("2026-12-06T11:59:40.000Z", now), "Just now");
  assert.equal(formatRelativeTime("2026-12-06T11:59:05.000Z", now), "Just now");
  assert.equal(formatRelativeTime("2026-12-06T11:45:00.000Z", now), "15m ago");
  assert.equal(formatRelativeTime("2026-12-06T09:00:00.000Z", now), "3h ago");
  assert.equal(formatRelativeTime("2026-12-04T12:00:00.000Z", now), "2d ago");
});

test("buildWebSocketUrl upgrades protocol and encodes token", () => {
  assert.equal(
    buildWebSocketUrl("http://localhost:3000", "tok+1"),
    "ws://localhost:3000/v1/ws?token=tok%2B1"
  );
  assert.equal(
    buildWebSocketUrl("https://app.run.app", "abc"),
    "wss://app.run.app/v1/ws?token=abc"
  );
});
