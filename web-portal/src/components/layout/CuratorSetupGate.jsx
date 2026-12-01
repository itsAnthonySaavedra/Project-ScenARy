import React from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useActiveLandmark } from "../../context/ActiveLandmarkContext";
import { useCuratorSetup } from "../../context/CuratorSetupContext";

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
        <p style={{ marginBottom: 0 }}>You can sign out or contact your administrator for help.</p>
      </GateMessage>
    );
  }

  if (error) {
    return (
      <GateMessage>
        <h2 style={{ marginTop: 0, color: "#f3d16f" }}>Setup could not be checked</h2>
        <p>{error}</p>
        <button type="button" onClick={retry}>Retry setup check</button>
        <p style={{ marginBottom: 0 }}>You can sign out or contact your administrator for help.</p>
      </GateMessage>
    );
  }

  if (blocked || landmarks.length === 0) {
    return (
      <GateMessage>
        <h2 style={{ marginTop: 0, color: "#f3d16f" }}>No site is assigned yet</h2>
        <p>Ask your administrator to add a site to your institution. The setup guide will start once one is available.</p>
        <p style={{ marginBottom: 0 }}>You can sign out or contact your administrator for help.</p>
      </GateMessage>
    );
  }

  if (!locked || !lockedLandmarkProgress) return children;

  const { landmark, steps, stepIndex } = lockedLandmarkProgress;
  const currentStep = steps[stepIndex];
  const isPoiContentSupportRoute =
    currentStep.key === "poi" && location.pathname === "/institution/content";
  if (location.pathname !== currentStep.path && !isPoiContentSupportRoute) {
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
            ? "Create and publish one Information item, one Fun Fact, and one Quiz for your visitor stop here. Then return to Visitor Stops to add the two photos, connect the information, generate the site QR code if needed, and publish the stop."
            : currentStep.key === "basics"
              ? "Your Admin may already have added these details. Review them here; if any information is missing or incorrect, update it if you can or ask your Admin for help."
              : currentStep.key === "landmarkContent"
                ? "Add and publish an overview, a Fun Fact, and a Quiz that visitors can use anywhere at this site. Save each item, then add it to this site from the content list."
                : currentStep.key === "poi"
                  ? "First create information for this visitor stop in Visitor Information. Then add the stop’s location photo, a clear plaque/sign photo and its measured width, generate the site QR code if it has not been set up, link the published information, and publish the stop."
                  : currentStep.key === "floorPlan"
                    ? "Upload a map or floor plan for this site, then choose the visitor stop and place its marker on the map."
                    : currentStep.key === "vrModel"
                      ? "A ScenARy Designer prepares the 3D experience. When it is submitted, review it here and approve it to continue. Use the discussion below to coordinate while you wait."
                      : "Complete the items shown on this page and save to continue. Other setup pages stay locked until this site is ready."}
        </p>
        {isPoiContentSupportRoute && (
          <Link
            to="/institution/pois"
            style={{ display: "inline-block", marginTop: 12, color: "#f3d16f", fontWeight: 700 }}
          >
            Return to Visitor Stops
          </Link>
        )}
        <p style={{ margin: ".75rem 0 0", color: "#a8a29e", fontSize: ".85rem" }}>
          Logout remains available. Need help? Contact your administrator.
        </p>
      </section>
      {children}
    </>
  );
};

export default CuratorSetupGate;
