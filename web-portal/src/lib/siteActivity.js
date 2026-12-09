// Visitor activity at one site. The phone app saves one row per visitor per landmark under
// userAnalytics/{userId}: buttonClicks/{landmarkId}, quizStats/{landmarkId} and
// landmarkSessions/{landmarkId}, each with a `landmarkId` field. Rows saved before the app recorded
// the site have no `landmarkId`; they only count toward the institution-wide totals.

const toCount = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};

/**
 * Totals for one landmark across every visitor. Each visitor is an item from loadUserAnalytics,
 * carrying `buttonClickRows`, `quizStatRows` and `landmarkSessionRows`.
 */
export const getSiteActivity = (visitors, landmarkId) => {
  const totals = {
    visitors: 0,
    arClicks: 0,
    vrClicks: 0,
    quizClicks: 0,
    taps: 0,
    quizAttempts: 0,
    quizQuestions: 0,
    quizCorrect: 0,
    quizAccuracy: null,
    sessions: 0,
    sessionSeconds: 0,
  };
  if (!landmarkId) return totals;

  const atSite = (rows) => (Array.isArray(rows) ? rows : []).filter((row) => row?.landmarkId === landmarkId);
  for (const visitor of visitors || []) {
    const clicks = atSite(visitor?.buttonClickRows);
    const quizzes = atSite(visitor?.quizStatRows);
    const sessions = atSite(visitor?.landmarkSessionRows);
    if (clicks.length || quizzes.length || sessions.length) totals.visitors += 1;

    for (const row of clicks) {
      totals.arClicks += toCount(row.arClicks);
      totals.vrClicks += toCount(row.vrClicks);
      totals.quizClicks += toCount(row.quizClicks);
    }
    for (const row of quizzes) {
      totals.quizAttempts += toCount(row.quizzesTaken);
      totals.quizQuestions += toCount(row.totalQuestions);
      // totalScore counts correct answers across every attempt; score is the older single-attempt field.
      totals.quizCorrect += toCount(row.totalScore ?? row.score);
    }
    for (const row of sessions) {
      totals.sessions += toCount(row.sessionCount);
      totals.sessionSeconds += toCount(row.totalSessionSeconds ?? row.totalSessionDurationSeconds);
    }
  }

  totals.taps = totals.arClicks + totals.vrClicks + totals.quizClicks;
  totals.quizAccuracy = totals.quizQuestions
    ? Math.min(100, (totals.quizCorrect / totals.quizQuestions) * 100)
    : null;
  return totals;
};
