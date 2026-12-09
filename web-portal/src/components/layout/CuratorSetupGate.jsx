import React from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useActiveLandmark } from "../../context/ActiveLandmarkContext";
import { useCuratorSetup } from "../../context/CuratorSetupContext";
import { isLandmarkOnHold } from "../../lib/landmarkHold";

const ALLOWED_CURATOR_PATHS = new Set([
  "/institution/landmarks",
  "/institution/content",
  "/institution/pois",
  "/institution/floor-plan",
]);

const GateMessage = ({ children }) => (
  <section
    role="status"
    style={{
      maxWidth: 760,
      margin: "2rem auto",
      padding: "1.5rem",
      borderRadius: 12,
      color: "#eee",
      background: "#171412",
      border: "1px solid rgba(212,175,55,.35)",
    }}
  >
    {children}
  </section>
);

const CuratorSetupGate = ({ children }) => {
  const location = useLocation();
  const { error: landmarkError, landmarks, loading: landmarksLoading } = useActiveLandmark();
  const {
    blocked,
    error,
    loading,
    locked,
    lockedLandmarkProgress,
    retry,
  } = useCuratorSetup();

  if (landmarksLoading || loading) {
    return <GateMessage>Checking the required setup steps…</GateMessage>;
  }

  if (landmarkError) {
    return (
      <GateMessage>
        <h2 style={{ marginTop: 0, color: "#f3d16f" }}>Curator workspace unavailable</h2>
        <p>{landmarkError}</p>
        <button type="button" onClick={() => window.location.reload()}>Reload workspace</button>
        <p style={{ marginBottom: 0 }}>You can sign out or contact your System Admin for help.</p>
      </GateMessage>
    );
  }

  if (error) {
    return (
      <GateMessage>
        <h2 style={{ marginTop: 0, color: "#f3d16f" }}>Setup could not be checked</h2>
        <p>{error}</p>
        <button type="button" onClick={retry}>Retry setup check</button>
        <p style={{ marginBottom: 0 }}>You can sign out or contact your System Admin for help.</p>
      </GateMessage>
    );
  }

  if (blocked || landmarks.length === 0) {
    return (
      <GateMessage>
        <h2 style={{ marginTop: 0, color: "#f3d16f" }}>No site is assigned yet</h2>
        <p>Ask your System Admin to add a site to your institution. The setup guide will start once one is available.</p>
        <p style={{ marginBottom: 0 }}>You can sign out or contact your System Admin for help.</p>
      </GateMessage>
    );
  }

  if (!locked || !lockedLandmarkProgress) return children;

  const { landmark, steps, stepIndex } = lockedLandmarkProgress;
  const currentStep = steps[stepIndex];
  const isPoiContentSupportRoute =
    currentStep.key === "poi" && location.pathname === "/institution/content";
  const canVisitPath =
    location.pathname === currentStep.path ||
    isPoiContentSupportRoute ||
    ALLOWED_CURATOR_PATHS.has(location.pathname);

  if (!canVisitPath) {
    return <Navigate to={currentStep.path} replace />;
  }

  return (
    <>
      <section
        aria-label="Required Curator setup"
        style={{
          margin: "0 0 1.5rem",
          padding: "1.25rem 1.5rem",
          borderRadius: 12,
          color: "#eee",
          background: "rgba(212,175,55,.08)",
          border: "1px solid rgba(212,175,55,.4)",
        }}
      >
        <p style={{ margin: "0 0 .4rem", color: "#f3d16f", fontSize: ".8rem", textTransform: "uppercase", letterSpacing: ".08em" }}>
          Your setup guide · {landmark.landmarkName || landmark.institutionName || "Site"}
        </p>
        <h2 style={{ margin: "0 0 .5rem", fontSize: "1.25rem" }}>
          Step {stepIndex + 1} of {steps.length}: {currentStep.title}
        </h2>
        <p style={{ margin: 0, color: "#ccc" }}>
          {isPoiContentSupportRoute
            ? "Create and publish Information, then a Fun Fact, then a Quiz for this point of interest. The items will be attached automatically. Return to Points of Interest to add one combined location/plaque photo, enter its measured width, and publish it."
            : currentStep.key === "basics"
              ? "Your System Admin sets the site title and address. Add the site description, upload a landmark picture, and enter the day-pass price (enter 0 if it is free), then save. Setup cannot continue until all required details are saved."
              : currentStep.key === "landmarkContent"
                ? "Create and publish Information, then a Fun Fact, then a Quiz for the whole site. Each item will be attached to this site automatically."
                : currentStep.key === "poi"
                  ? "Create and publish Information, then a Fun Fact, then a Quiz for each point of interest. Generate the site QR before creating one, then add one combined location/plaque photo and its measured width before publishing."
                  : currentStep.key === "floorPlan"
                    ? "Upload a map or floor plan for this site, then place a marker for every published point of interest before continuing."
                    : currentStep.key === "vrModel"
                      ? "A Model Creator prepares the 3D experience. Accept it, request edits with feedback, or reject it. The site cannot be published until the experience is accepted."
                      : currentStep.key === "published" && isLandmarkOnHold(landmark)
                        ? `A System Admin put this site on hold${landmark.holdReason ? `: ${landmark.holdReason}` : "."} Make the requested changes, then mark it ready for review in Site Details. Only a System Admin can make it visible to visitors.`
                        : "Complete and save each required item, then publish the site from its readiness panel. Setup stays locked until this site is ready and published."}
        </p>
        {isPoiContentSupportRoute && (
          <Link
            to="/institution/pois"
            style={{ display: "inline-block", marginTop: 12, color: "#f3d16f", fontWeight: 700 }}
          >
            Return to Points of Interest
          </Link>
        )}
        <p style={{ margin: ".75rem 0 0", color: "#a8a29e", fontSize: ".85rem" }}>
          Logout remains available. Need help? Contact your System Admin.
        </p>
      </section>
      {children}
    </>
  );
};

export default CuratorSetupGate;