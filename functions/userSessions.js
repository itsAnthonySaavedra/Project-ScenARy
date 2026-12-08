const SESSION_LEASE_MS = 30 * 60 * 1000;
const SESSION_AUTH_TIME_WINDOW_SECONDS = 5 * 60;

const isSessionLockedByAnotherClient = (session, sessionId, nowMillis) => {
  const expiresAtMillis = session?.expiresAt?.toMillis?.();
  return Boolean(
    session?.sessionId &&
    session.sessionId !== sessionId &&
    Number.isFinite(expiresAtMillis) &&
    expiresAtMillis > nowMillis,
  );
};

const canClaimSession = (session, sessionId, authTime) => {
  if (!sessionId || !Number.isSafeInteger(authTime)) return false;
  if (!session?.sessionId) return true;
  if (session.sessionId === sessionId) return session.authTime === authTime;
  return Number.isSafeInteger(session.authTime) && authTime > session.authTime;
};

module.exports = {
  SESSION_LEASE_MS,
  SESSION_AUTH_TIME_WINDOW_SECONDS,
  isSessionLockedByAnotherClient,
  canClaimSession,
};
