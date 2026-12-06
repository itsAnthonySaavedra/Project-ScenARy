const { initializeApp } = require("firebase-admin/app");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { logger } = require("firebase-functions");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { isExpiredSiteAccessPass } = require("./siteAccessExpiry");
const { SESSION_LEASE_MS, isSessionLockedByAnotherClient } = require("./userSessions");

initializeApp();

const db = getFirestore();
const MAX_CONCURRENT_TRANSACTIONS = 25;
const SESSION_REGION = "us-central1";

const requireSessionRequest = (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError("unauthenticated", "Sign in before managing this session.");
  }
  const sessionId = request.data?.sessionId;
  if (typeof sessionId !== "string" || !/^[a-zA-Z0-9-]{16,128}$/.test(sessionId)) {
    throw new HttpsError("invalid-argument", "A valid session identifier is required.");
  }
  return { uid: request.auth.uid, sessionId };
};

const sessionReference = (uid) => db.collection("authSessions").doc(uid);

const sessionLeaseData = (sessionId, now) => ({
  sessionId,
  expiresAt: Timestamp.fromMillis(now.toMillis() + SESSION_LEASE_MS),
  heartbeatAt: FieldValue.serverTimestamp(),
});

exports.acquireUserSession = onCall({ region: SESSION_REGION }, async (request) => {
  const { uid, sessionId } = requireSessionRequest(request);
  const reference = sessionReference(uid);
  const now = Timestamp.now();

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const current = snapshot.exists ? snapshot.data() : null;
    if (isSessionLockedByAnotherClient(current, sessionId, now.toMillis())) {
      throw new HttpsError(
        "failed-precondition",
        "This account is already signed in elsewhere. Sign out from that session or wait 30 minutes for it to expire.",
      );
    }

    transaction.set(reference, {
      ...sessionLeaseData(sessionId, now),
      ...(current?.sessionId === sessionId ? {} : { startedAt: now }),
    });
  });

  return { expiresAt: now.toMillis() + SESSION_LEASE_MS };
});

exports.refreshUserSession = onCall({ region: SESSION_REGION }, async (request) => {
  const { uid, sessionId } = requireSessionRequest(request);
  const reference = sessionReference(uid);
  const now = Timestamp.now();

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (!snapshot.exists || snapshot.data().sessionId !== sessionId) {
      throw new HttpsError(
        "failed-precondition",
        "This session is no longer active. Sign in again to continue.",
      );
    }
    transaction.set(reference, sessionLeaseData(sessionId, now), { merge: true });
  });

  return { expiresAt: now.toMillis() + SESSION_LEASE_MS };
});

exports.releaseUserSession = onCall({ region: SESSION_REGION }, async (request) => {
  const { uid, sessionId } = requireSessionRequest(request);
  const reference = sessionReference(uid);

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (snapshot.exists && snapshot.data().sessionId === sessionId) {
      transaction.delete(reference);
    }
  });

  return { released: true };
});

const expireIfStillPaid = async (document, now) =>
  db.runTransaction(async (transaction) => {
    const currentSnapshot = await transaction.get(document.ref);
    if (!currentSnapshot.exists) return false;

    const currentDocument = {
      ref: document.ref,
      data: () => currentSnapshot.data(),
    };
    if (!isExpiredSiteAccessPass(currentDocument, now.toMillis())) return false;

    transaction.update(document.ref, {
      status: "expired",
      expiredAt: now,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return true;
  });

exports.expireSiteAccessPasses = onSchedule(
  {
    schedule: "every 1 minutes",
    timeZone: "Etc/UTC",
    region: "us-central1",
  },
  async () => {
    const now = Timestamp.now();
    const snapshot = await db
      .collectionGroup("users")
      .where("status", "==", "paid")
      .where("expiresAt", "<=", now)
      .get();
    const candidates = snapshot.docs.filter((document) =>
      isExpiredSiteAccessPass(document, now.toMillis()),
    );
    let expiredCount = 0;

    for (let offset = 0; offset < candidates.length; offset += MAX_CONCURRENT_TRANSACTIONS) {
      const batch = candidates.slice(offset, offset + MAX_CONCURRENT_TRANSACTIONS);
      const results = await Promise.all(
        batch.map((document) => expireIfStillPaid(document, now)),
      );
      expiredCount += results.filter(Boolean).length;
    }

    logger.info("Finished expiring site-access passes.", {
      scannedCount: snapshot.size,
      expiredCount,
    });
  },
);
