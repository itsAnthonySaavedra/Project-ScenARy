import React, { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import styles from "./Layout.module.css";
import pickerStyles from "./ActiveSitePicker.module.css";
import { isLandmarkOnHold, isLandmarkPublished } from "../../lib/landmarkHold";
import { doc, getDoc, onSnapshot } from "firebase/firestore";
import { db } from "../../lib/firebase";
import { getProfileDisplayName } from "../../lib/displayName";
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

type PickerSite = { id: string; landmarkName?: string; institutionName?: string; [key: string]: unknown };
type SiteBadge = { label: string; tone: "published" | "setup" | "hold" | "draft" };

const getSiteName = (site: PickerSite | undefined) =>
  site?.landmarkName || site?.institutionName || site?.id || "";

// A custom listbox instead of a native <select>, so the open list matches the dark theme
// and each site can show where it stands (published, on hold, or which setup step it is on).
const ActiveLandmarkPicker: React.FC = () => {
  const {
    activeLandmarkId,
    error,
    landmarks,
    loading,
    setActiveLandmarkId,
  } = useActiveLandmark();
  const { blocked, error: setupError, loading: setupLoading, progress } = useCuratorSetup();
  const sites = landmarks as PickerSite[];
  const activeSite = sites.find((site) => site.id === activeLandmarkId);
  const disabled = loading || setupLoading || blocked || Boolean(error || setupError);
  const canSwitch = sites.length > 1;

  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const getBadge = (site: PickerSite): SiteBadge => {
    if (isLandmarkOnHold(site)) return { label: "On hold", tone: "hold" };
    const siteProgress = setupLoading
      ? null
      : (progress as Array<{ landmark: PickerSite; complete: boolean; stepIndex: number; steps: unknown[] }>)
          .find((item) => item.landmark.id === site.id);
    if (siteProgress && !siteProgress.complete) {
      return { label: `Setup ${siteProgress.stepIndex + 1} of ${siteProgress.steps.length}`, tone: "setup" };
    }
    return isLandmarkPublished(site)
      ? { label: "Published", tone: "published" }
      : { label: "Unpublished", tone: "draft" };
  };

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    listRef.current?.focus();
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(`active-site-option-${highlightedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [highlightedIndex, open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const openMenu = () => {
    if (disabled || !canSwitch) return;
    setHighlightedIndex(Math.max(0, sites.findIndex((site) => site.id === activeLandmarkId)));
    setOpen(true);
  };

  const closeMenu = (returnFocus = true) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  const chooseSite = (index: number) => {
    const site = sites[index];
    if (site && site.id !== activeLandmarkId) setActiveLandmarkId(site.id);
    closeMenu();
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent) => {
    if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      openMenu();
    }
  };

  const handleListKeyDown = (event: React.KeyboardEvent) => {
    const lastIndex = sites.length - 1;
    const moves: Record<string, () => number> = {
      ArrowDown: () => Math.min(lastIndex, highlightedIndex + 1),
      ArrowUp: () => Math.max(0, highlightedIndex - 1),
      Home: () => 0,
      End: () => lastIndex,
    };
    if (moves[event.key]) {
      event.preventDefault();
      setHighlightedIndex(moves[event.key]());
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      chooseSite(highlightedIndex);
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  };

  const activeBadge = activeSite ? getBadge(activeSite) : null;

  return (
    <div className={pickerStyles.root} ref={rootRef}>
      <span id="active-site-label" className={pickerStyles.label}>Active site</span>
      <button
        ref={triggerRef}
        type="button"
        id="active-site-trigger"
        className={`${pickerStyles.trigger} ${open ? pickerStyles.triggerOpen : ""} ${canSwitch ? "" : pickerStyles.static}`}
        aria-haspopup={canSwitch ? "listbox" : undefined}
        aria-expanded={canSwitch ? open : undefined}
        aria-labelledby="active-site-label active-site-trigger"
        disabled={disabled && canSwitch}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={handleTriggerKeyDown}
      >
        <span className={pickerStyles.text}>
          <span className={pickerStyles.name}>{activeSite ? getSiteName(activeSite) : "Loading…"}</span>
          {activeBadge && (
            <span className={`${pickerStyles.badge} ${pickerStyles[activeBadge.tone]}`}>{activeBadge.label}</span>
          )}
        </span>
        {canSwitch && (
          <i
            className={`fa-solid fa-chevron-down ${pickerStyles.chevron} ${open ? pickerStyles.chevronOpen : ""}`}
            aria-hidden="true"
          />
        )}
      </button>

      {open && (
        <ul
          ref={listRef}
          className={pickerStyles.menu}
          role="listbox"
          tabIndex={-1}
          aria-labelledby="active-site-label"
          aria-activedescendant={`active-site-option-${highlightedIndex}`}
          onKeyDown={handleListKeyDown}
        >
          {sites.map((site, index) => {
            const selected = site.id === activeLandmarkId;
            const badge = getBadge(site);
            return (
              <li
                key={site.id}
                id={`active-site-option-${index}`}
                role="option"
                aria-selected={selected}
                className={[
                  pickerStyles.option,
                  index === highlightedIndex ? pickerStyles.optionHighlighted : "",
                  selected ? pickerStyles.optionSelected : "",
                ].join(" ")}
                onMouseEnter={() => setHighlightedIndex(index)}
                onClick={() => chooseSite(index)}
              >
                <span className={pickerStyles.check} aria-hidden="true">
                  {selected && <i className="fa-solid fa-check" />}
                </span>
                <span className={pickerStyles.text}>
                  <span className={pickerStyles.name} title={getSiteName(site)}>{getSiteName(site)}</span>
                  <span className={`${pickerStyles.badge} ${pickerStyles[badge.tone]}`}>{badge.label}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {error && <small role="alert" className={pickerStyles.error}>{error}</small>}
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

        // Pages a curator can't use yet (Dashboard, Analytics, Profile) stay hidden until
        // every site's setup is finished, so the menu only shows what setup needs.
        if (!isAllowedDuringSetup) return null;

        const isActive = location.pathname === link.path;
        // During setup, a pulsing "!" marks the page where the next required step is done.
        const showSetupHint = locked && !loading && !error && isCurrentStep;
        const siteName =
          lockedLandmarkProgress?.landmark?.landmarkName || lockedLandmarkProgress?.landmark?.institutionName || "this site";
        const hintText = showSetupHint ? `Next setup step for ${siteName}: ${currentStep?.title}` : undefined;
        return (
          <NavLink
            key={link.path}
            to={link.path}
            className={`${styles.navItem} ${isActive ? styles.navItemActive : ""}`}
            title={hintText}
          >
            <i className={`fa-solid ${link.icon}`}></i>
            <span>{link.label}</span>
            {showSetupHint && (
              <>
                <span className={styles.setupHint} aria-hidden="true">!</span>
                <span className={styles.visuallyHidden}>({hintText})</span>
              </>
            )}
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
  const [institutionId, setInstitutionId] = useState("");
  const [institutionName, setInstitutionName] = useState("");

  // Watch the signed-in user's profile so a display name saved on the Profile page shows here at once.
  useEffect(() => {
    if (!currentUser) return undefined;

    return onSnapshot(
      doc(db, "users", currentUser.uid),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        const userRole = String(data.role || "").toLowerCase();
        const nextRole =
          userRole === "superadmin"
            ? "superadmin"
            : userRole === "admin"
              ? "admin"
              : userRole === "3d-modeler"
                ? "3d-modeler"
                : "institution";
        setRole(nextRole);
        setDisplayName(getProfileDisplayName(data) || "User");
        // Curators belong to one institution; show its name under theirs.
        setInstitutionId(nextRole === "institution" ? String(data.institutionId || "").trim() : "");
      },
      (err) => {
        console.error("Error fetching user info:", err);
        setDisplayName(currentUser.email || "User");
      },
    );
  }, [currentUser]);

  useEffect(() => {
    if (!institutionId) {
      setInstitutionName("");
      return undefined;
    }

    let cancelled = false;
    getDoc(doc(db, "institutions", institutionId))
      .then((institution) => {
        if (!cancelled) {
          setInstitutionName(institution.exists() ? String(institution.data().name || "") : "");
        }
      })
      .catch((institutionError) => {
        console.error("Unable to load the curator's institution name:", institutionError);
      });
    return () => {
      cancelled = true;
    };
  }, [institutionId]);

  const adminLinks = [
    { path: "/admin/dashboard", icon: "fa-chart-line", label: "Dashboard" },
    { path: "/admin/map", icon: "fa-map-location-dot", label: "Map System" },
    { path: "/admin/floor-plan", icon: "fa-map", label: "Floor Plan" },
    { path: "/admin/pois", icon: "fa-location-dot", label: "Points of Interest" },
    { path: "/admin/users", icon: "fa-users", label: "User Management" },
    { path: "/admin/content", icon: "fa-layer-group", label: "View Content" },
    { path: "/admin/revenue", icon: "fa-sack-dollar", label: "Revenue" },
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
      "/admin/revenue",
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
          {institutionName && (
            <span
              className={styles.userInstitution}
              title={institutionName}
            >
              {institutionName}
            </span>
          )}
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