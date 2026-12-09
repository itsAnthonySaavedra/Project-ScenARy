import React, { useCallback, useState } from "react";
import { collection, doc, getDocs, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import PropTypes from "prop-types";
import { db } from "../../lib/firebase";
import { useAuth } from "../../context/AuthContext";
import { writeAuditLog } from "../../lib/auditLog";
import { syncGeneratedInstitutionTour } from "../../lib/generatedTours";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import { evaluateLandmarkReadiness } from "../../lib/contentQuality";
import {
  HELD_LANDMARK_STATUS,
  isLandmarkOnHold,
  isLandmarkPublished,
  wasPublishedBeforeHold,
} from "../../lib/landmarkHold";
import Modal from "./Modal";
import commonStyles from "./Common.module.css";

const formatDateTime = (value) =>
  typeof value?.toDate === "function" ? value.toDate().toLocaleString() : "";

const readSiteReadiness = async (landmark) => {
  const [poiSnapshot, contentSnapshot] = await Promise.all([
    getDocs(query(collection(db, "pois"), where("institutionId", "==", landmark.institutionId))),
    getDocs(query(collection(db, "content"), where("institutionId", "==", landmark.institutionId))),
  ]);
  return evaluateLandmarkReadiness(landmark, {
    pois: poiSnapshot.docs.map((item) => ({ id: item.id, ...item.data() })),
    contents: contentSnapshot.docs.map((item) => ({ id: item.id, ...item.data() })),
  });
};

// System Admin controls for hiding a whole site from visitors (Map System pin popup).
const LandmarkHoldControls = ({ landmark }) => {
  const { currentUser, currentRole } = useAuth();
  const [dialog, setDialog] = useState("");
  const [reason, setReason] = useState("");
  const [readiness, setReadiness] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const onHold = isLandmarkOnHold(landmark);
  const siteName = landmark.landmarkName || landmark.institutionName || "This site";

  const closeDialog = useCallback(() => {
    setDialog("");
    setReason("");
    setReadiness(null);
    setError("");
  }, []);

  const finishChange = async (action, metadata) => {
    const warnings = [];
    try {
      await writeAuditLog({
        actorId: currentUser?.uid,
        actorRole: currentRole,
        action,
        entityType: "landmark",
        entityId: landmark.id,
        metadata: { institutionId: landmark.institutionId || null, landmarkName: siteName, ...metadata },
        throwOnFailure: true,
      });
    } catch (auditError) {
      console.error("Site hold changed, but its activity record could not be written:", auditError);
      warnings.push("its activity record could not be written");
    }
    if (landmark.institutionId) {
      try {
        await syncGeneratedInstitutionTour(landmark.institutionId);
      } catch (tourError) {
        console.error("Site hold changed, but its generated tour could not be refreshed:", tourError);
        warnings.push("its generated tour could not be refreshed");
      }
    }
    return warnings;
  };

  const openReactivate = async () => {
    setDialog("reactivate");
    setError("");
    if (!wasPublishedBeforeHold(landmark)) return;
    setReadiness({ loading: true });
    try {
      setReadiness(await readSiteReadiness(landmark));
    } catch (readinessError) {
      console.error("Unable to check whether the site can be shown again:", readinessError);
      setReadiness({ error: getFirebaseErrorMessage(readinessError, "Unable to check whether this site is complete.") });
    }
  };

  const confirmHold = async () => {
    const note = reason.trim();
    if (!note || onHold) return;
    setSaving(true);
    setError("");
    const statusBeforeHold = isLandmarkPublished(landmark) ? "Published" : "Unpublished";
    try {
      await updateDoc(doc(db, "landmarks", landmark.id), {
        // Saved as Unpublished so the site's Curator and Model Creator can still preview it on
        // their phones; the `deactivated` flag is what stops it from being published again.
        status: HELD_LANDMARK_STATUS,
        isPublished: false,
        publishedAt: null,
        deactivated: true,
        deactivatedAt: serverTimestamp(),
        deactivatedBy: currentUser?.uid || null,
        holdReason: note,
        statusBeforeHold,
        holdReviewRequestedAt: null,
        holdReviewRequestedBy: null,
        updatedAt: serverTimestamp(),
      });
    } catch (holdError) {
      console.error("Unable to deactivate the site:", holdError);
      setError(getFirebaseErrorMessage(holdError, "Unable to deactivate this site. Please try again."));
      setSaving(false);
      return;
    }
    setSaving(false);
    closeDialog();
    const warnings = await finishChange("landmark.deactivated", { reason: note, previousStatus: statusBeforeHold });
    if (warnings.length) alert(`The site was deactivated, but ${warnings.join(" and ")}.`);
  };

  const confirmReactivate = async () => {
    if (!onHold) {
      closeDialog();
      return;
    }
    setSaving(true);
    setError("");
    let missing = [];
    if (wasPublishedBeforeHold(landmark)) {
      try {
        const latest = await readSiteReadiness(landmark);
        setReadiness(latest);
        missing = latest.canPublish ? [] : latest.missing;
      } catch (readinessError) {
        console.error("Unable to check whether the site can be shown again:", readinessError);
        setError(getFirebaseErrorMessage(readinessError, "Unable to check whether this site is complete."));
        setSaving(false);
        return;
      }
    }
    const showToVisitors = wasPublishedBeforeHold(landmark) && missing.length === 0;
    try {
      await updateDoc(doc(db, "landmarks", landmark.id), {
        status: showToVisitors ? "Published" : "Unpublished",
        isPublished: showToVisitors,
        publishedAt: showToVisitors ? serverTimestamp() : null,
        deactivated: false,
        deactivatedAt: null,
        deactivatedBy: null,
        holdReason: null,
        statusBeforeHold: null,
        holdReviewRequestedAt: null,
        holdReviewRequestedBy: null,
        reactivatedAt: serverTimestamp(),
        reactivatedBy: currentUser?.uid || null,
        updatedAt: serverTimestamp(),
      });
    } catch (reactivateError) {
      console.error("Unable to reactivate the site:", reactivateError);
      setError(getFirebaseErrorMessage(reactivateError, "Unable to reactivate this site. Please try again."));
      setSaving(false);
      return;
    }
    setSaving(false);
    closeDialog();
    const warnings = await finishChange("landmark.reactivated", {
      status: showToVisitors ? "Published" : "Unpublished",
      ...(missing.length ? { missing } : {}),
    });
    const notes = [];
    if (missing.length) {
      notes.push(`${siteName} is no longer on hold, but it stays hidden from visitors until it's complete. Missing: ${missing.join("; ")}. Its curator can publish it once that's done.`);
    }
    if (warnings.length) notes.push(`Also, ${warnings.join(" and ")}.`);
    if (notes.length) alert(notes.join(" "));
  };

  const visitorStatus = onHold
    ? "On hold (hidden from visitors)"
    : isLandmarkPublished(landmark)
      ? "Published"
      : "Not published";

  return (
    <div style={{ margin: "8px 0", padding: "8px 10px", borderRadius: 6, background: onHold ? "#fef2f2" : "#f9fafb", border: `1px solid ${onHold ? "#fca5a5" : "#e5e7eb"}` }}>
      <div style={{ fontSize: "0.9rem", color: onHold ? "#b91c1c" : "#374151", fontWeight: 600 }}>
        Visitors: {visitorStatus}
      </div>
      {onHold && landmark.holdReason && (
        <div style={{ fontSize: "0.85rem", color: "#4b5563", marginTop: 4, overflowWrap: "anywhere" }}>
          Note to curator: {landmark.holdReason}
        </div>
      )}
      {onHold && (
        <div style={{ fontSize: "0.85rem", marginTop: 4, color: landmark.holdReviewRequestedAt ? "#15803d" : "#6b7280" }}>
          {landmark.holdReviewRequestedAt
            ? `Curator marked it ready for review ${formatDateTime(landmark.holdReviewRequestedAt)}.`
            : "Waiting for the curator to make changes and mark it ready."}
        </div>
      )}
      <button
        type="button"
        onClick={onHold ? openReactivate : () => setDialog("hold")}
        style={{
          marginTop: 8,
          width: "100%",
          padding: "7px 10px",
          borderRadius: 4,
          border: "none",
          cursor: "pointer",
          fontWeight: 600,
          color: onHold ? "#fff" : "#000",
          background: onHold ? "#15803d" : "#fbbf24",
        }}
      >
        {onHold ? "Reactivate site" : "Deactivate site"}
      </button>

      <Modal
        isOpen={dialog === "hold"}
        onClose={closeDialog}
        title="Deactivate Site"
        actions={
          <>
            <button type="button" className={commonStyles.btnCancel} onClick={closeDialog}>
              Cancel
            </button>
            <button
              type="button"
              className={commonStyles.btnUpdate}
              disabled={saving || !reason.trim()}
              onClick={confirmHold}
            >
              {saving ? "Saving..." : "Deactivate"}
            </button>
          </>
        }
      >
        {error && <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>{error}</div>}
        <p style={{ margin: "0 0 1rem", color: "#d6d3d1", lineHeight: 1.55 }}>
          <strong style={{ color: "#fff" }}>{siteName}</strong> will be hidden from visitors right away. Its curator
          and Model Creator can still open it on their phones for testing, and the curator can keep editing it, but
          only a System Admin can make it visible again.
        </p>
        <label htmlFor={`site-hold-reason-${landmark.id}`} style={{ display: "block", color: "#d4af37", fontSize: "0.85rem", marginBottom: 6 }}>
          What should the curator change?
        </label>
        <textarea
          id={`site-hold-reason-${landmark.id}`}
          className={commonStyles.formControl}
          rows={4}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="e.g. The site information gives the wrong construction year."
          autoFocus
        />
        <small style={{ display: "block", color: "#a8a29e", marginTop: 6 }}>
          The curator sees this note in Site Details.
        </small>
      </Modal>

      <Modal
        isOpen={dialog === "reactivate"}
        onClose={closeDialog}
        title="Reactivate Site"
        actions={
          <>
            <button type="button" className={commonStyles.btnCancel} onClick={closeDialog}>
              Cancel
            </button>
            <button
              type="button"
              className={commonStyles.btnUpdate}
              disabled={saving || readiness?.loading}
              onClick={confirmReactivate}
            >
              {saving ? "Saving..." : "Reactivate"}
            </button>
          </>
        }
      >
        {error && <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>{error}</div>}
        <p style={{ margin: "0 0 0.75rem", color: "#d6d3d1", lineHeight: 1.55 }}>
          {wasPublishedBeforeHold(landmark)
            ? readiness?.loading
              ? `Checking whether ${siteName} is complete...`
              : readiness?.error
                ? readiness.error
                : readiness && !readiness.canPublish
                  ? `${siteName} will come off hold, but it isn't complete, so it stays hidden from visitors until its curator publishes it. Missing: ${readiness.missing.join("; ")}.`
                  : `${siteName} will be visible to visitors again.`
            : `${siteName} wasn't published before the hold, so it comes off hold as unpublished. Its curator can publish it once it's complete.`}
        </p>
        {landmark.holdReason && (
          <p style={{ margin: "0 0 0.75rem", color: "#a8a29e" }}>Your note to the curator: {landmark.holdReason}</p>
        )}
        <p style={{ margin: 0, color: landmark.holdReviewRequestedAt ? "#4ade80" : "#fbbf24" }}>
          {landmark.holdReviewRequestedAt
            ? `The curator marked it ready for review ${formatDateTime(landmark.holdReviewRequestedAt)}.`
            : "The curator hasn't marked it ready for review yet."}
        </p>
      </Modal>
    </div>
  );
};

LandmarkHoldControls.propTypes = {
  landmark: PropTypes.shape({
    id: PropTypes.string.isRequired,
    institutionId: PropTypes.string,
    landmarkName: PropTypes.string,
    institutionName: PropTypes.string,
    status: PropTypes.string,
    isPublished: PropTypes.bool,
    deactivated: PropTypes.bool,
    holdReason: PropTypes.string,
    statusBeforeHold: PropTypes.string,
    holdReviewRequestedAt: PropTypes.object,
  }).isRequired,
};

export default LandmarkHoldControls;
