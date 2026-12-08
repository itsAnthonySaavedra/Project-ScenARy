import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { db } from "../../lib/firebase";
import { isContentReady } from "../../lib/contentQuality";
import { useAuth } from "../../context/AuthContext";
import styles from "./AdminActivityFeed.module.css";

const activityLabels = {
  "content.created": "Added content",
  "content.updated": "Updated content",
  "floorPlan.uploaded": "Uploaded a floor plan",
  "floorPlan.poi_placed": "Placed a point-of-interest pin",
  "floorPlan.poi_pin_removed": "Removed a point-of-interest pin",
  "landmark.updated": "Updated a landmark",
  "landmark.hold_review_requested": "Marked a site on hold as ready for review",
  "landmark.poi_qr_generated": "Generated a landmark QR",
  "poi.created": "Added a point of interest",
  "poi.updated": "Updated a point of interest",
  "poi.deleted": "Removed a point of interest",
  "content.model-uploaded": "Uploaded a VR model",
  "content.developer-approved": "Approved a VR model technically",
  "content.curator-approved": "Verified and published a VR model",
  "collaboration.message.created": "Added a landmark discussion message",
};

const relevantActions = new Set(Object.keys(activityLabels));

const formatTime = (value) => {
  if (!value) return "Just now";
  const date = typeof value.toDate === "function" ? value.toDate() : new Date(value);
  return Number.isNaN(date.getTime()) ? "Just now" : date.toLocaleString();
};

const AdminActivityFeed = () => {
  const { currentUser } = useAuth();
  const [activities, setActivities] = useState([]);
  const [needsAttentionCount, setNeedsAttentionCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const storageKey = currentUser?.uid ? `scenary-admin-activity-cleared:${currentUser.uid}` : null;

  useEffect(() => {
    const recentLogs = query(collection(db, "auditLogs"), orderBy("createdAt", "desc"), limit(100));
    const unsubscribeActivities = onSnapshot(recentLogs, (snapshot) => {
      let clearedAt = 0;
      if (storageKey) {
        try {
          clearedAt = Number(localStorage.getItem(storageKey)) || 0;
        } catch (error) {
          console.error("Unable to read cleared activity state:", error);
        }
      }
      const institutionActivities = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data({ serverTimestamps: "estimate" }) }))
        .filter((item) => {
          const timestamp = item.createdAt?.toMillis?.() || 0;
          return (
            timestamp > clearedAt &&
            ["institution", "curator", "3d-modeler"].includes(item.actorRole) &&
            relevantActions.has(item.action)
          );
        });
      setActivities(institutionActivities);
      setLoading(false);
      setHasError(false);
    }, (error) => {
      console.error("Unable to load institution activity:", error);
      setLoading(false);
      setHasError(true);
    });

    const unsubscribeContent = onSnapshot(collection(db, "content"), (snapshot) => {
      setNeedsAttentionCount(snapshot.docs.filter((item) => !isContentReady(item.data())).length);
    }, (error) => {
      console.error("Unable to load content attention reminders:", error);
    });

    return () => {
      unsubscribeActivities();
      unsubscribeContent();
    };
  }, [storageKey]);

  const visibleActivities = activities.slice(0, 5);

  const clearNotifications = () => {
    const timestamp = Date.now();
    if (storageKey) {
      try {
        localStorage.setItem(storageKey, String(timestamp));
      } catch (error) {
        console.error("Unable to save cleared notification state:", error);
      }
    }
    setActivities([]);
  };

  return (
    <section className={styles.feed} aria-label="Recent institution activity">
      <div className={styles.heading}>
        <div className={styles.titleGroup}>
          <span className={styles.icon} aria-hidden="true"><i className="fa-solid fa-bell" /></span>
          <div>
            <h3>Team activity</h3>
            <small><span className={styles.liveDot} /> Live updates</small>
          </div>
          <span className={styles.count}>{visibleActivities.length}</span>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.clearButton} onClick={clearNotifications} disabled={visibleActivities.length === 0}>Clear</button>
          <Link to="/admin/activity-logs" className={styles.allLink}>View all activity</Link>
        </div>
      </div>

      <div className={styles.scrollArea} role="log" aria-live="polite" aria-relevant="additions text">
        {needsAttentionCount > 0 && (
          <Link to="/admin/content?filter=Needs%20attention" className={styles.attentionReminder}>
            <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />
            <strong>{needsAttentionCount} content {needsAttentionCount === 1 ? "item needs" : "items need"} attention</strong>
            <i className="fa-solid fa-arrow-right" aria-hidden="true" />
          </Link>
        )}
        {loading ? (
          <p className={styles.empty}>Loading recent activity...</p>
        ) : hasError ? (
          <p className={styles.empty}>Activity updates are unavailable.</p>
        ) : visibleActivities.length === 0 ? (
          <p className={styles.empty}>No recent team updates.</p>
        ) : visibleActivities.map((activity) => {
          const metadata = activity.metadata || {};
          const subject = metadata.fileName || metadata.modelFileName || metadata.imageFileName || metadata.title || metadata.name;
          return (
            <article className={styles.activity} key={activity.id}>
              <span className={styles.activityIcon} aria-hidden="true"><i className="fa-solid fa-arrow-up-from-bracket" /></span>
              <div className={styles.activityText}>
                <strong>{activityLabels[activity.action]}{subject ? `: ${subject}` : ""}</strong>
                <small>{activity.actorName || "Institution account"} · {formatTime(activity.createdAt)}</small>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};

export default AdminActivityFeed;
