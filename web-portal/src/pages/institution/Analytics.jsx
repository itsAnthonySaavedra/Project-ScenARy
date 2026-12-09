import React, { useEffect, useState } from "react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
} from "chart.js";
import { Bar } from "react-chartjs-2";
import { collection, getDocs, query, where, doc, getDoc } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import { auth, db } from "../../lib/firebase";
import PageHeader from "../../components/common/PageHeader";
import {
  formatAnalyticsDate,
  formatDuration,
  getRatingStats,
  getUserAnalyticsMetrics,
  cleanFeedbackComment,
  loadFeedback,
  loadUserAnalytics,
} from "../../lib/userAnalytics";
import { MODEL_CONTENT_TYPE, LEGACY_MODEL_CONTENT_TYPES } from "../../lib/contentTypes";
import { isContentForLandmark } from "../../lib/landmarkAttachments";
import { getSiteActivity } from "../../lib/siteActivity";
import { isLandmarkOnHold, isLandmarkPublished } from "../../lib/landmarkHold";
import { useActiveLandmark } from "../../context/ActiveLandmarkContext";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import dashboardStyles from "../../components/features/dashboard/Dashboard.module.css";

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
);

const InstituteAnalytics = () => {
  // Analytics follow the site picked in the sidebar. Content, points of interest, feedback,
  // revenue and visitor activity are all split by site. Visitor activity the phone app saved
  // before it recorded the site has no landmark, so it only shows in the institution-wide line.
  const { activeLandmarkId, landmarks: siteLandmarks } = useActiveLandmark();
  const [contents, setContents] = useState([]);
  const [pois, setPois] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [interactionCount, setInteractionCount] = useState(0);
  const [userAnalytics, setUserAnalytics] = useState([]);
  const [feedbackSearchTerm, setFeedbackSearchTerm] = useState("");
  const [feedback, setFeedback] = useState([]);
  const [feedbackPeriod, setFeedbackPeriod] = useState("30");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [siteRevenueLoading, setSiteRevenueLoading] = useState(true);
  const [siteRevenueError, setSiteRevenueError] = useState("");

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!user) {
        setLoading(false);
        setSiteRevenueLoading(false);
        return;
      }

      try {
        const profile = await getDoc(doc(db, "users", user.uid));
        const institutionId = profile.data()?.institutionId;
        if (!institutionId) {
          setLoading(false);
          setSiteRevenueLoading(false);
          return;
        }

        setSiteRevenueLoading(true);
        setSiteRevenueError("");
        const [contentSnap, poiSnap, analyticsRows, feedbackRows, revenueSnap] = await Promise.all([
          getDocs(query(collection(db, "content"), where("institutionId", "==", institutionId))),
          getDocs(query(collection(db, "pois"), where("institutionId", "==", institutionId))),
          loadUserAnalytics(institutionId),
          loadFeedback(institutionId),
          getDocs(collection(db, "siteAccess", institutionId, "transactions")).catch((revenueLoadError) => {
            console.error("Unable to load institution site revenue:", revenueLoadError);
            setSiteRevenueError(
              getFirebaseErrorMessage(revenueLoadError, "Unable to load recorded pass revenue."),
            );
            return null;
          }),
        ]);

        setTransactions(
          (revenueSnap?.docs || [])
            .map((item) => item.data())
            .filter(
              (item) =>
                item.currency === "PHP" &&
                Number.isSafeInteger(item.amountCentavos) &&
                item.amountCentavos >= 0,
            ),
        );
        setSiteRevenueLoading(false);

        setContents(contentSnap.docs.map((item) => ({ ...item.data(), id: item.id })));
        setPois(poiSnap.docs.map((item) => ({ ...item.data(), id: item.id })));
        setInteractionCount(
          analyticsRows.reduce((total, item) => total + Number(item.interactionCount || 0), 0),
        );
        setUserAnalytics(analyticsRows);
        setFeedback(feedbackRows);
      } catch (fetchError) {
        console.error("Unable to load institution analytics:", fetchError);
        setError("Unable to load live analytics.");
        setSiteRevenueLoading(false);
      } finally {
        setLoading(false);
      }
    });

    return unsubscribe;
  }, []);

  // --- Split everything that records a site down to the active site ---
  const activeSite = siteLandmarks.find((item) => item.id === activeLandmarkId) || null;
  const activeSiteName = activeSite?.landmarkName || activeSite?.institutionName || "this site";
  const sitePois = pois.filter((poi) => poi.landmarkId === activeLandmarkId);
  const sitePoiIds = new Set(sitePois.map((poi) => poi.id));
  const linkedContentIds = new Set(
    [
      ...(Array.isArray(activeSite?.contentIds) ? activeSite.contentIds : []),
      activeSite?.vrPublishedContentId,
      ...sitePois.flatMap((poi) => (Array.isArray(poi.contentIds) ? poi.contentIds : [])),
    ].filter(Boolean),
  );
  const siteContent = activeLandmarkId
    ? contents.filter((item) => isContentForLandmark(item, activeLandmarkId, sitePoiIds, linkedContentIds))
    : [];
  const siteContentIds = new Set(siteContent.map((item) => item.id));
  const isSiteFeedback = (item) =>
    item.landmarkId === activeLandmarkId ||
    (item.poiId && sitePoiIds.has(item.poiId)) ||
    (item.contentId && siteContentIds.has(item.contentId));
  const siteFeedback = feedback.filter(isSiteFeedback);
  const untaggedFeedbackCount = feedback.filter((item) => !item.landmarkId && !item.poiId && !item.contentId).length;
  const siteTransactions = transactions.filter((item) => item.landmarkId === activeLandmarkId);
  const untaggedTransactions = transactions.filter((item) => !item.landmarkId);
  const sumCentavos = (rows) => rows.reduce((total, item) => total + item.amountCentavos, 0);
  const analytics = {
    content: siteContent.length,
    published: siteContent.filter((item) => item.status === "Published").length,
    pois: sitePois.length,
    byType: siteContent.reduce((counts, item) => {
      const type = item.type || "Other";
      counts[type] = (counts[type] || 0) + 1;
      return counts;
    }, {}),
  };
  const siteStatusLabel = !activeSite
    ? "-"
    : isLandmarkOnHold(activeSite)
      ? "On hold"
      : isLandmarkPublished(activeSite) ? "Published" : "Unpublished";

  const contentTypeOrder = ["Information", "Quiz", MODEL_CONTENT_TYPE];
  const contentTypeCounts = contentTypeOrder.map((type) => ({
    type,
    count: type === MODEL_CONTENT_TYPE
      ? LEGACY_MODEL_CONTENT_TYPES.reduce(
        (count, legacyType) => count + (analytics.byType[legacyType] || 0),
        analytics.byType[type] || 0,
      )
      : analytics.byType[type] || 0,
  }));
  const periodDays = Number(feedbackPeriod);
  const periodStart = new Date();
  periodStart.setHours(0, 0, 0, 0);
  periodStart.setDate(periodStart.getDate() - periodDays + 1);
  const feedbackForPeriod = siteFeedback.filter((item) => {
    const date = typeof item.createdAt?.toDate === "function" ? item.createdAt.toDate() : new Date(item.createdAt);
    return !Number.isNaN(date.getTime()) && date >= periodStart;
  });
  const feedbackQuery = feedbackSearchTerm.trim().toLowerCase();
  const filteredFeedback = feedbackForPeriod.filter((item) =>
    [item.username, item.email, item.comment, item.rating]
      .some((value) => String(value ?? "").toLowerCase().includes(feedbackQuery)),
  );
  const ratingStats = getRatingStats(feedbackForPeriod);
  // Institution-wide totals from each visitor's all-sites summary, including older activity.
  const engagementTotals = userAnalytics.reduce((totals, item) => {
    const metrics = getUserAnalyticsMetrics(item);
    return {
      arClicks: totals.arClicks + metrics.arClicks,
      vrClicks: totals.vrClicks + metrics.vrClicks,
      quizClicks: totals.quizClicks + metrics.quizClicks,
      sessions: totals.sessions + metrics.sessionCount,
      sessionSeconds: totals.sessionSeconds + metrics.totalSessionDurationSeconds,
    };
  }, { arClicks: 0, vrClicks: 0, quizClicks: 0, sessions: 0, sessionSeconds: 0 });
  const siteActivity = getSiteActivity(userAnalytics, activeLandmarkId);
  const formatPeso = (centavos) =>
    new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(centavos / 100);
  const siteRevenueLabel = siteRevenueError
    ? "Unavailable"
    : siteRevenueLoading
      ? "Loading..."
      : formatPeso(sumCentavos(siteTransactions));
  const feedbackTrend = Array.from({ length: periodDays }, (_, index) => {
    const date = new Date(periodStart);
    date.setDate(periodStart.getDate() + index);
    const dateKey = date.toLocaleDateString();
    return {
      label: date.toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      count: feedbackForPeriod.filter((item) => {
        const createdAt = typeof item.createdAt?.toDate === "function" ? item.createdAt.toDate() : new Date(item.createdAt);
        return !Number.isNaN(createdAt.getTime()) && createdAt.toLocaleDateString() === dateKey;
      }).length,
    };
  });
  const feedbackTrendData = {
    labels: feedbackTrend.map((item) => item.label),
    datasets: [{ label: "Feedback responses", data: feedbackTrend.map((item) => item.count), backgroundColor: "#d4af37", borderRadius: 4 }],
  };
  const engagementData = {
    labels: contentTypeCounts.map((item) => item.type),
    datasets: [
      {
        label: "Content items",
        data: contentTypeCounts.map((item) => item.count),
        backgroundColor: ["#d4af37", "#eab308", "#fbbf24"],
        borderRadius: 6,
      },
    ],
  };

  const options = {
    responsive: true,
    plugins: { legend: { display: false } },
    scales: {
      y: {
        beginAtZero: true,
        ticks: { color: "#a8a29e" },
        grid: { color: "rgba(255, 255, 255, 0.05)" },
      },
      x: { ticks: { color: "#a8a29e" }, grid: { display: false } },
    },
  };

  if (loading) return <div style={{ padding: 20, color: "#fff" }}>Loading live analytics...</div>;
  if (error) return <div style={{ padding: 20, color: "#fbbf24" }}>{error}</div>;

  return (
    <div>
      <PageHeader
        eyebrow={`Site reports · ${activeSiteName}`}
        title="Analytics"
        description="Content, feedback, and day-pass revenue for the site selected in the sidebar. Switch sites with the Active Site picker."
      />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap", marginBottom: "1rem" }}>
        <p style={{ color: "#aaa", margin: 0 }}>Feedback below follows the selected period. Interaction totals are all-time.</p>
        <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", color: "#ddd" }} htmlFor="feedback-period">Feedback period
          <select id="feedback-period" value={feedbackPeriod} onChange={(event) => setFeedbackPeriod(event.target.value)} style={{ padding: "0.5rem", background: "#111", color: "#fff", border: "1px solid #555" }}>
            <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
          </select>
        </label>
      </div>
      <div className={dashboardStyles.statsGrid}>
        <div className={dashboardStyles.statCard}>
          <div className={dashboardStyles.statIcon} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <i className="fa-solid fa-layer-group" style={{ width: "auto", height: "auto" }}></i>
          </div>
          <div className={dashboardStyles.statInfo}>
            <h3>Content items</h3>
            <div className={dashboardStyles.value}>{analytics.content}</div>
          </div>
        </div>
        <div className={dashboardStyles.statCard}>
          <div className={dashboardStyles.statIcon} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <i className="fa-solid fa-circle-check" style={{ width: "auto", height: "auto" }}></i>
          </div>
          <div className={dashboardStyles.statInfo}>
            <h3>Published</h3>
            <div className={dashboardStyles.value}>{analytics.published}</div>
          </div>
        </div>
        <div className={dashboardStyles.statCard}>
          <div className={dashboardStyles.statIcon} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <i className="fa-solid fa-landmark" style={{ width: "auto", height: "auto" }}></i>
          </div>
          <div className={dashboardStyles.statInfo}>
            <h3>Site status</h3>
            <div className={dashboardStyles.value}>{siteStatusLabel}</div>
          </div>
        </div>
        <div className={dashboardStyles.statCard}>
          <div className={dashboardStyles.statIcon} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <i className="fa-solid fa-location-dot" style={{ width: "auto", height: "auto" }}></i>
          </div>
          <div className={dashboardStyles.statInfo}>
            <h3>Points of Interest</h3>
            <div className={dashboardStyles.value}>{analytics.pois}</div>
          </div>
        </div>
        <div className={dashboardStyles.statCard}>
          <div className={dashboardStyles.statIcon} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <i className="fa-solid fa-star" style={{ width: "auto", height: "auto" }}></i>
          </div>
          <div className={dashboardStyles.statInfo}>
            <h3>Average rating</h3>
            <div className={dashboardStyles.value}>{ratingStats.average === null ? "-" : `${ratingStats.average.toFixed(1)} / 5`}</div>
            <small style={{ color: "#888" }}>{ratingStats.reviewCount} reviews</small>
          </div>
        </div>
        <div className={dashboardStyles.statCard}>
          <div className={dashboardStyles.statIcon} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <i className="fa-solid fa-money-bill-wave" style={{ width: "auto", height: "auto" }}></i>
          </div>
          <div className={dashboardStyles.statInfo}>
            <h3>Recorded pass revenue</h3>
            <div className={dashboardStyles.value}>{siteRevenueLabel}</div>
            <small style={{ color: "#888" }}>
              {siteTransactions.length} recorded day passes for this site
            </small>
          </div>
        </div>
      </div>
      {siteRevenueError ? (
        <p role="alert" style={{ color: "#fca5a5" }}>{siteRevenueError}</p>
      ) : (
        <p style={{ color: "#888" }}>
          Revenue reflects System Admin-granted day passes recorded for this site. One-minute tests and phone purchases are not included.
          {untaggedTransactions.length > 0 && (
            <> {formatPeso(sumCentavos(untaggedTransactions))} from {untaggedTransactions.length} older pass
              {untaggedTransactions.length === 1 ? "" : "es"} doesn&apos;t record a site, so it isn&apos;t counted here.</>
          )}
        </p>
      )}
      {untaggedFeedbackCount > 0 && (
        <p style={{ color: "#888", marginTop: 0 }}>
          {untaggedFeedbackCount} feedback {untaggedFeedbackCount === 1 ? "entry doesn't" : "entries don't"} record a site,
          so {untaggedFeedbackCount === 1 ? "it isn't" : "they aren't"} counted in this site&apos;s ratings or comments.
        </p>
      )}

      <h2 style={{ color: "#f3d16f", fontSize: "1.1rem", margin: "2rem 0 0.25rem" }}>Visitor activity · {activeSiteName}</h2>
      <p style={{ color: "#888", margin: "0 0 1rem" }}>
        Clicks, quizzes, and sessions the phone app recorded at this site. Older activity saved before the app recorded sites isn&apos;t included here.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: "1rem", marginBottom: "0.75rem" }}>
        <section className={dashboardStyles.chartCard}>
          <h3>Visitors</h3>
          <div style={{ display: "grid", gap: "0.65rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", color: "#ddd" }}><span>Visitors</span><strong>{siteActivity.visitors}</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", color: "#ddd" }}><span>Total taps</span><strong>{siteActivity.taps}</strong></div>
          </div>
        </section>
        <section className={dashboardStyles.chartCard}>
          <h3>Clicks</h3>
          <div style={{ display: "grid", gap: "0.65rem" }}>
            {[["AR", siteActivity.arClicks], ["VR", siteActivity.vrClicks], ["Quiz", siteActivity.quizClicks]].map(([label, value]) => (
              <div key={label} style={{ display: "flex", justifyContent: "space-between", color: "#ddd" }}><span>{label}</span><strong>{value}</strong></div>
            ))}
          </div>
        </section>
        <section className={dashboardStyles.chartCard}>
          <h3>Quizzes</h3>
          <div style={{ display: "grid", gap: "0.65rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", color: "#ddd" }}><span>Attempts</span><strong>{siteActivity.quizAttempts}</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", color: "#ddd" }}><span>Accuracy</span><strong>{siteActivity.quizAccuracy === null ? "-" : `${siteActivity.quizAccuracy.toFixed(1)}%`}</strong></div>
          </div>
        </section>
        <section className={dashboardStyles.chartCard}>
          <h3>Sessions</h3>
          <div style={{ display: "grid", gap: "0.65rem" }}>
            <div style={{ display: "flex", justifyContent: "space-between", color: "#ddd" }}><span>Sessions</span><strong>{siteActivity.sessions}</strong></div>
            <div style={{ display: "flex", justifyContent: "space-between", color: "#ddd" }}><span>Total time</span><strong>{formatDuration(siteActivity.sessionSeconds)}</strong></div>
          </div>
        </section>
      </div>
      <p style={{ color: "#888", margin: "0 0 2.5rem", fontSize: "0.9rem" }}>
        Whole institution, all sites and older activity included: {interactionCount} interactions · {engagementTotals.sessions} sessions ({formatDuration(engagementTotals.sessionSeconds)}) · AR {engagementTotals.arClicks}, VR {engagementTotals.vrClicks}, Quiz {engagementTotals.quizClicks} clicks.
      </p>

      <div
        className={`${dashboardStyles.chartCard} ${dashboardStyles.fullWidth}`}
      >
        <h3>Content By Type · {activeSiteName}</h3>
        <div className={dashboardStyles.chartContainer}>
          <Bar
            data={engagementData}
            options={{ ...options, maintainAspectRatio: false }}
          />
        </div>
        <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", marginTop: "1rem" }}>
          {contentTypeCounts.map(({ type, count }) => (
            <div key={type} style={{ color: "#ddd", fontSize: "0.9rem" }}>
              <strong>{type}:</strong> {count}
            </div>
          ))}
        </div>
      </div>
      <div className={`${dashboardStyles.chartCard} ${dashboardStyles.fullWidth}`} style={{ marginTop: "2rem" }}><h3>Feedback activity</h3>{feedbackForPeriod.length === 0 ? <p style={{ color: "#888" }}>No feedback in this period.</p> : <div className={dashboardStyles.chartContainer}><Bar data={feedbackTrendData} options={{ ...options, maintainAspectRatio: false, scales: { ...options.scales, x: { ...options.scales.x, ticks: { ...options.scales.x.ticks, maxTicksLimit: 10 } } } }} /></div>}</div>
      <div className={`${dashboardStyles.chartCard} ${dashboardStyles.fullWidth}`} style={{ marginTop: "2rem" }}><h3>Rating Distribution</h3>{ratingStats.reviewCount === 0 ? <p style={{ color: "#888" }}>No star ratings in this period.</p> : ratingStats.distribution.map((item) => <div key={item.rating} style={{ display: "grid", gridTemplateColumns: "70px 1fr 50px", gap: "0.75rem", alignItems: "center", margin: "0.5rem 0" }}><span>{item.rating} star{item.rating === 1 ? "" : "s"}</span><div style={{ height: "8px", background: "#333" }}><div style={{ width: `${(item.count / ratingStats.reviewCount) * 100}%`, height: "100%", background: "#d4af37" }} /></div><span style={{ color: "#aaa" }}>{item.count}</span></div>)}</div>
      <div className={dashboardStyles.chartsGrid} style={{ marginTop: "2rem" }}>
        <div className={`${dashboardStyles.chartCard} ${dashboardStyles.fullWidth}`}>
          <h3>Recent Feedback ({feedbackForPeriod.filter((item) => item.comment?.trim()).length} comments)</h3>
          <input
            type="search"
            aria-label="Search feedback"
            placeholder="Search feedback by user, comment, or rating"
            value={feedbackSearchTerm}
            onChange={(event) => setFeedbackSearchTerm(event.target.value)}
            style={{ width: "min(100%, 360px)", padding: "0.65rem", marginBottom: "1rem", background: "#111", color: "#fff", border: "1px solid #444", borderRadius: "4px" }}
          />
          {feedbackForPeriod.length === 0 ? <p style={{ color: "#888" }}>No feedback in this period.</p> : filteredFeedback.length === 0 ? <p style={{ color: "#888" }}>No feedback matches that search.</p> : <div style={{ overflowX: "auto" }}><table style={{ width: "100%", textAlign: "left" }}><thead><tr><th>User</th><th>Rating</th><th>Date</th><th>Comment</th></tr></thead><tbody>{filteredFeedback.map((item) => <tr key={item.id}><td>{item.username}</td><td>{item.rating ? `${item.rating}/5` : "Unrated"}</td><td>{formatAnalyticsDate(item.createdAt)}</td><td>{item.comment ? cleanFeedbackComment(item.comment) : "—"}</td></tr>)}</tbody></table></div>}
        </div>
      </div>
    </div>
  );
};

export default InstituteAnalytics;