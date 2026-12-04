const assert = require("node:assert/strict");
const test = require("node:test");
const { isSessionLockedByAnotherClient } = require("./userSessions");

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
