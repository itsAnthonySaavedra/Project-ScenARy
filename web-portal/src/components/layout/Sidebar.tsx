import React, { useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import styles from "./Layout.module.css";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../../lib/firebase";
import { useActiveLandmark } from "../../context/ActiveLandmarkContext";
import { useCuratorSetup } from "../../context/CuratorSetupContext";

interface SidebarProps {
  role?: "admin" | "superadmin" | "institution" | "3d-modeler";
}

const ALLOWED_LOCKED_INSTITUTION_PATHS = new Set([
  "/institution/landmarks",
  "/institution/content",
  "/institution/pois",
  "/institution/floor-plan",
]);

const ActiveLandmarkPicker: React.FC = () => {
  const {
    activeLandmarkId,
    error,
    landmarks,
    loading,
    setActiveLandmarkId,
  } = useActiveLandmark();
  const { blocked, error: setupError, loading: setupLoading } = useCuratorSetup();
  const activeLandmark = landmarks.find((landmark) => landmark.id === activeLandmarkId);

  return (
    <div style={{ padding: "0.75rem 1rem 1rem" }}>
      <label
        htmlFor="active-landmark-picker"
        style={{
          display: "block",
          marginBottom: "0.4rem",
          color: "var(--color-text-muted)",
          fontSize: "0.75rem",
          fontWeight: 700,
          textTransform: "uppercase",
        }}
      >
        Active site
      </label>
      {landmarks.length > 1 ? (
        <select
          id="active-landmark-picker"
          value={activeLandmarkId}
          disabled={loading || setupLoading || blocked || Boolean(error || setupError)}
          onChange={(event) => setActiveLandmarkId(event.target.value)}
          style={{
            width: "100%",
            padding: "0.6rem",
            borderRadius: 8,
            color: "var(--color-text)",
            background: "var(--color-surface)",
            border: "1px solid var(--color-border)",
          }}
        >
          {landmarks.map((landmark) => (
            <option key={landmark.id} value={landmark.id}>
              {landmark.landmarkName || landmark.institutionName || landmark.id}
            </option>
          ))}
        </select>
      ) : (
        <div style={{ color: "var(--color-text)", fontWeight: 600 }}>
          {activeLandmark?.landmarkName || activeLandmark?.institutionName || "Loading…"}
        </div>
      )}
      {error && <small role="alert" style={{ color: "#f87171" }}>{error}</small>}
    </div>
  );
};

const InstitutionSidebarNavigation: React.FC<{ links: Array<{ path: string; icon: string; label: string }> }> = ({ links }) => {
  const location = useLocation();
  const {
    blocked,
    error,
    loading,
    locked,
    lockedLandmarkProgress,
  } = useCuratorSetup();
  const currentStep = lockedLandmarkProgress?.steps?.[lockedLandmarkProgress.stepIndex];
  const canOpenPoiContent =
    lockedLandmarkProgress?.steps?.[lockedLandmarkProgress.stepIndex]?.key === "poi";
  const navigationLocked = loading || Boolean(error) || blocked || locked;

  return (
    <>
      {links.map((link) => {
        const isCurrentStep = link.path === currentStep?.path;
        const isPoiContentSupport = link.path === "/institution/content" && canOpenPoiContent;
        const isAllowedDuringSetup =
          !navigationLocked ||
          isCurrentStep ||
          isPoiContentSupport ||
          ALLOWED_LOCKED_INSTITUTION_PATHS.has(link.path);

        if (!isAllowedDuringSetup) {
          return (
            <span
              key={link.path}
              className={styles.navItem}
              aria-disabled="true"
              title="Complete the current required setup step to continue."
            >
              <i className={`fa-solid ${link.icon}`}></i>
              <span>{link.label}</span>
            </span>
          );
        }

        const isActive = location.pathname === link.path;
        return (
          <NavLink
            key={link.path}
            to={link.path}
            className={`${styles.navItem} ${isActive ? styles.navItemActive : ""}`}
          >
            <i className={`fa-solid ${link.icon}`}></i>
            <span>{link.label}</span>
          </NavLink>
        );
      })}
      {navigationLocked && (
        <p style={{ padding: "0 1rem", color: "var(--color-text-muted)", fontSize: "0.8rem" }}>
          Need help? Contact your System Admin. Logout is always available above.
        </p>
      )}
    </>
  );
};

const Sidebar: React.FC<SidebarProps> = ({ role: initialRole }) => {
  const { currentUser, logout } = useAuth();
  const [role, setRole] = useState<"admin" | "superadmin" | "institution" | "3d-modeler">(
    initialRole || "admin",
  );
  const [displayName, setDisplayName] = useState("Loading...");

  // Fetch user info from Firestore if logged in
  useEffect(() => {
    const fetchUserInfo = async () => {
      if (!currentUser) return;

      try {
        const userRef = doc(db, "users", currentUser.uid);
        const snap = await getDoc(userRef);

        if (snap.exists()) {
          const data = snap.data();
          const userRole = String(data.role || "").toLowerCase();
          setRole(
            userRole === "superadmin"
              ? "superadmin"
              : userRole === "admin"
                ? "admin"
                : userRole === "3d-modeler"
                  ? "3d-modeler"
                  : "institution",
          );

          setDisplayName(data.name || "User");
        }
      } catch (err) {
        console.error("Error fetching user info:", err);
        setDisplayName(currentUser.email || "User");
      }
    };

    fetchUserInfo();
  }, [currentUser]);

  const adminLinks = [
    { path: "/admin/dashboard", icon: "fa-chart-line", label: "Dashboard" },
    { path: "/admin/map", icon: "fa-map-location-dot", label: "Map System" },
    { path: "/admin/floor-plan", icon: "fa-map", label: "Floor Plan" },
    { path: "/admin/pois", icon: "fa-location-dot", label: "Points of Interest" },
    { path: "/admin/users", icon: "fa-users", label: "User Management" },
    { path: "/admin/content", icon: "fa-layer-group", label: "View Content" },
    { path: "/admin/activity-logs", icon: "fa-list-check", label: "Activity Logs" },
    { path: "/admin/settings", icon: "fa-cog", label: "Settings" },
  ];
  const superAdminLinks = adminLinks.filter(({ path }) =>
    ![
      "/admin/dashboard",
      "/admin/map",
      "/admin/floor-plan",
      "/admin/pois",
      "/admin/content",
    ].includes(path),
  );

  const institutionLinks = [
    { path: "/institution/dashboard", icon: "fa-home", label: "Dashboard" },
    {
      path: "/institution/content",
      icon: "fa-folder-open",
      label: "Information Management",
    },
    { path: "/institution/landmarks", icon: "fa-landmark", label: "Site Details" },
    { path: "/institution/pois", icon: "fa-location-dot", label: "Points of Interest" },
    { path: "/institution/floor-plan", icon: "fa-map", label: "Site Map" },
    {
      path: "/institution/analytics",
      icon: "fa-chart-bar",
      label: "Analytics",
    },
    { path: "/institution/profile", icon: "fa-user", label: "Profile" },
  ];

  const modelerLinks = [
    { path: "/3d-modeler", icon: "fa-cube", label: "Model Creator Workspace" },
  ];
  const links = role === "3d-modeler"
    ? modelerLinks
    : role === "institution"
      ? institutionLinks
      : role === "superadmin"
        ? superAdminLinks
        : adminLinks;

  return (
    <aside className={styles.sidebar}>
      <div className={styles.userProfileCompact}>
        <div className={styles.userAvatarSmall}>
          <i className="fa-solid fa-user"></i>
        </div>
        <div className={styles.userInfoCompact}>
          <h4>{displayName}</h4>
          <span
            style={{ fontSize: "0.8rem", color: "var(--color-text-muted)" }}
          >
            {role === "superadmin"
              ? "Super System Admin"
              : role === "admin"
                ? "System Admin"
                : role === "3d-modeler"
                  ? "Model Creator"
                  : "Curator"}
          </span>
        </div>
        <button className={styles.btnLogout} title="Logout" onClick={() => logout()}>
          <i className="fa-solid fa-sign-out-alt"></i>
        </button>
      </div>

      {role === "institution" && <ActiveLandmarkPicker />}

      <nav className={styles.sidebarNav}>
        {role === "institution" ? <InstitutionSidebarNavigation links={institutionLinks} /> : links.map((link) => (
          <NavLink
            key={link.path}
            to={link.path}
            className={({ isActive }) =>
              `${styles.navItem} ${isActive ? styles.navItemActive : ""}`
            }
          >
            <i className={`fa-solid ${link.icon}`}></i>
            <span>{link.label}</span>
          </NavLink>
        ))}
      </nav>
    </aside>
  );
};

export default Sidebar;