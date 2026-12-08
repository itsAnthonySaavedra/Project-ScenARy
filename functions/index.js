const { initializeApp } = require("firebase-admin/app");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { logger } = require("firebase-functions");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { isExpiredSiteAccessPass } = require("./siteAccessExpiry");
const {
  SESSION_AUTH_TIME_WINDOW_SECONDS,
  canClaimSession,
} = require("./userSessions");

initializeApp();

const db = getFirestore();
const MAX_CONCURRENT_TRANSACTIONS = 25;

exports.claimUserSession = onCall(
  { region: "us-central1" },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Sign in before starting a session.");
    }

    const { sessionId } = request.data || {};
    if (typeof sessionId !== "string" || !/^[0-9a-f-]{36}$/i.test(sessionId)) {
      throw new HttpsError("invalid-argument", "A valid session identifier is required.");
    }

    const authTime = request.auth.token.auth_time;
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (
      !Number.isSafeInteger(authTime) ||
      authTime > nowSeconds ||
      nowSeconds - authTime > SESSION_AUTH_TIME_WINDOW_SECONDS
    ) {
      throw new HttpsError("failed-precondition", "Sign in again before starting a new session.");
    }

    const userRef = db.collection("users").doc(request.auth.uid);
    await db.runTransaction(async (transaction) => {
      const userSnapshot = await transaction.get(userRef);
      if (!userSnapshot.exists) {
        throw new HttpsError("not-found", "User profile not found.");
      }

      const profile = userSnapshot.data();
      if (["deactivated", "inactive", "banned"].includes(String(profile.status || "Active").toLowerCase())) {
        throw new HttpsError("permission-denied", "This account has been deactivated.");
      }

      const currentSession = {
        sessionId: profile.activeSessionId,
        authTime: profile.activeSessionAuthTime,
      };
      if (!canClaimSession(currentSession, sessionId, authTime)) {
        throw new HttpsError("failed-precondition", "A newer session is already active. Sign in again.");
      }

      transaction.update(userRef, {
        activeSessionId: sessionId,
        activeSessionAuthTime: authTime,
        activeSessionUpdatedAt: FieldValue.serverTimestamp(),
      });
    });

    return { sessionId, authTime };
  },
);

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