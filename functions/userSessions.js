const SESSION_LEASE_MS = 30 * 60 * 1000;

const isSessionLockedByAnotherClient = (session, sessionId, nowMillis) => {
  const expiresAtMillis = session?.expiresAt?.toMillis?.();
  return Boolean(
    session?.sessionId &&
    session.sessionId !== sessionId &&
    Number.isFinite(expiresAtMillis) &&
    expiresAtMillis > nowMillis,
  );
};

module.exports = {
  SESSION_LEASE_MS,
  isSessionLockedByAnotherClient,
};
