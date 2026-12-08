const assert = require("node:assert/strict");
const test = require("node:test");
const { canClaimSession, isSessionLockedByAnotherClient } = require("./userSessions");

const session = (sessionId, expiresAt) => ({
  sessionId,
  expiresAt: { toMillis: () => expiresAt },
});

test("blocks another session while the current lease is active", () => {
  assert.equal(isSessionLockedByAnotherClient(session("active", 2000), "next", 1000), true);
});

test("allows the current session and an expired lease to continue", () => {
  assert.equal(isSessionLockedByAnotherClient(session("active", 2000), "active", 1000), false);
  assert.equal(isSessionLockedByAnotherClient(session("expired", 1000), "next", 1000), false);
});

test("allows a new session to replace an older sign-in and keeps the same session idempotent", () => {
  assert.equal(canClaimSession({ sessionId: "old", authTime: 100 }, "new", 101), true);
  assert.equal(canClaimSession({ sessionId: "active", authTime: 100 }, "active", 100), true);
});

test("does not allow a stale or invalid sign-in to reclaim the account", () => {
  assert.equal(canClaimSession({ sessionId: "active", authTime: 101 }, "stale", 100), false);
  assert.equal(canClaimSession({ sessionId: "active", authTime: 100 }, "new", 100), false);
  assert.equal(canClaimSession({ sessionId: "active", authTime: 100 }, "active", 101), false);
  assert.equal(canClaimSession({ sessionId: "active", authTime: 100 }, "new", Number.NaN), false);
});
