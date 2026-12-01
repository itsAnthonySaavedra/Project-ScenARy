// src/context/AuthContext.tsx
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  ReactNode,
} from "react";
import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  setPersistence,
  browserSessionPersistence,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider,
  User,
} from "firebase/auth";
import { auth, db } from "../lib/firebase";
import { doc, getDoc, onSnapshot, updateDoc } from "firebase/firestore";
import { useNavigate } from "react-router-dom";
import { writeAuditLog } from "../lib/auditLog";
import { getFirebaseErrorMessage } from "../lib/firebaseErrorMessage";

export type UserRole = "admin" | "superadmin" | "institution" | "3d-modeler";

interface AuthContextType {
  currentUser: User | null;
  currentRole: UserRole | null;
  mustChangePassword: boolean;
  login: (
    email: string,
    password: string,
    expectedRole: "admin" | "institution" | "3d-modeler",
  ) => Promise<{
    success: boolean;
    role?: UserRole;
    mustChangePassword?: boolean;
    message?: string;
    warning?: string;
  }>;
  changePassword: (
    currentPassword: string,
    newPassword: string,
  ) => Promise<{ warning?: string }>;
  logout: (options?: { notice?: string }) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const isUserDeactivated = (status: unknown) => {
  const normalizedStatus = String(status || "Active").toLowerCase();
  return ["deactivated", "inactive", "banned"].includes(normalizedStatus);
};

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
}

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [currentRole, setCurrentRole] = useState<UserRole | null>(null);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  const login = async (
    email: string,
    password: string,
    expectedRole: "admin" | "institution" | "3d-modeler",
  ): Promise<{
    success: boolean;
    role?: UserRole;
    mustChangePassword?: boolean;
    message?: string;
    warning?: string;
  }> => {
    let authenticatedUser: User | null = null;
    try {
      await setPersistence(auth, browserSessionPersistence);
      const cred = await signInWithEmailAndPassword(auth, email, password);
      authenticatedUser = cred.user;

      // Look up the role in Firestore
      const userRef = doc(db, "users", cred.user.uid);
      const snap = await getDoc(userRef);

      if (!snap.exists()) {
        await signOut(auth);
        return {
          success: false,
          message: "User profile not found in Firestore",
        };
      }

      const profile = snap.data();
      if (isUserDeactivated(profile.status)) {
        await signOut(auth);
        return { success: false, message: "This account has been deactivated. Contact an administrator." };
      }

      const storedRole = String(profile.role || "").toLowerCase();
      if (
        expectedRole !== "admin" &&
        ["institute", "institution", "curator", "3d-modeler"].includes(storedRole)
      ) {
        const institutionId = profile.institutionId;
        const institutionSnapshot = institutionId
          ? await getDoc(doc(db, "institutions", institutionId))
          : null;
        if (!institutionSnapshot?.exists() || institutionSnapshot.data().isActive === false) {
          await signOut(auth);
          return {
            success: false,
            message: "This institution is inactive or unavailable. Contact an administrator.",
          };
        }
      }
      const role =
        storedRole === "admin"
          ? "admin"
          : storedRole === "superadmin"
            ? "superadmin"
            : storedRole === "3d-modeler"
              ? "3d-modeler"
              : ["institute", "institution", "curator"].includes(storedRole)
              ? "institution"
              : null;

      const roleMatchesPortal =
        expectedRole === "admin"
          ? role === "admin" || role === "superadmin"
          : role === expectedRole || (expectedRole === "institution" && role === "institution");
      if (!role || !roleMatchesPortal) {
        await signOut(auth);
        return {
          success: false,
          message: "Access denied: wrong portal for this account.",
        };
      }

      // Store the expected role in sessionStorage for this tab
      sessionStorage.setItem("scenaryExpectedRole", expectedRole);
      sessionStorage.setItem("scenaryUserId", cred.user.uid);

      const passwordChangeRequired = profile.mustChangePassword === true;
      let warning: string | undefined;
      try {
        await writeAuditLog({
          actorId: cred.user.uid,
          actorRole: role,
          action: "auth.login",
          entityType: "user",
          entityId: cred.user.uid,
          metadata: { portal: expectedRole },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Login succeeded, but its audit record could not be saved:", auditError);
        warning = "You are signed in, but the login activity could not be recorded.";
      }

      setCurrentUser(cred.user);
      setCurrentRole(role);
      setMustChangePassword(passwordChangeRequired);

      return {
        success: true,
        role,
        mustChangePassword: passwordChangeRequired,
        warning,
      };
    } catch (error: any) {
      console.error("Login error:", error);
      sessionStorage.removeItem("scenaryExpectedRole");
      sessionStorage.removeItem("scenaryUserId");
      setCurrentUser(null);
      setCurrentRole(null);
      setMustChangePassword(false);
      if (authenticatedUser) {
        try {
          await signOut(auth);
        } catch (signOutError) {
          console.error("Unable to clear the incomplete login session:", signOutError);
        }
      }

      return {
        success: false,
        message: getFirebaseErrorMessage(
          error,
          "Unable to complete sign-in. Check your connection and try again.",
        ),
      };
    }
  };

  const changePassword = async (
    currentPassword: string,
    newPassword: string,
  ): Promise<{ warning?: string }> => {
    if (!currentUser?.email) {
      throw new Error("A signed-in email account is required to change the password.");
    }

    const credential = EmailAuthProvider.credential(
      currentUser.email,
      currentPassword,
    );
    await reauthenticateWithCredential(currentUser, credential);
    await updatePassword(currentUser, newPassword);
    try {
      await updateDoc(doc(db, "users", currentUser.uid), {
        mustChangePassword: false,
      });
    } catch (profileError) {
      console.error("Password changed, but the profile update failed:", profileError);
      throw Object.assign(
        new Error("Password changed, but the account profile could not be updated."),
        { code: "auth/profile-update-failed" },
      );
    }
    setMustChangePassword(false);
    try {
      await writeAuditLog({
        actorId: currentUser.uid,
        actorRole: currentRole,
        action: "auth.password_changed",
        entityType: "user",
        entityId: currentUser.uid,
        throwOnFailure: true,
      });
      return {};
    } catch (auditError) {
      console.error("Password changed, but its audit record could not be saved:", auditError);
      return { warning: "Your password changed, but the activity record could not be saved." };
    }
  };

  const logout = async (options?: { notice?: string }): Promise<void> => {
    const userId = currentUser?.uid;
    const role = currentRole;
    let auditFailed = false;
    try {
      await writeAuditLog({
        actorId: userId,
        actorRole: role,
        action: "auth.logout",
        entityType: "user",
        entityId: userId,
        metadata: { portal: role || "unknown" },
        throwOnFailure: true,
      });
    } catch (error) {
      console.error("Signed out, but its audit record could not be saved:", error);
      auditFailed = true;
    }

    try {
      await signOut(auth);
    } catch (error) {
      console.error("Unable to sign out:", error);
      window.alert(getFirebaseErrorMessage(error, "Unable to sign out. Please try again."));
      if (auditFailed) {
        window.alert("The logout activity record could not be saved.");
      }
      return;
    }

    sessionStorage.removeItem("scenaryExpectedRole");
    sessionStorage.removeItem("scenaryUserId");
    setCurrentUser(null);
    setCurrentRole(null);
    setMustChangePassword(false);
    navigate(
      role === "3d-modeler"
        ? "/login?type=3d-modeler"
        : role === "institution"
          ? "/login?type=institution"
          : "/login?type=admin",
      options?.notice ? { state: { notice: options.notice } } : undefined,
    );

    if (auditFailed) {
      window.alert("You are signed out, but the activity record could not be saved.");
    }
  };

  useEffect(() => {
    const restoreSession = async (user: User | null) => {
      // Check if this tab has a stored session
      const expectedRole = sessionStorage.getItem("scenaryExpectedRole") as
        | "admin"
        | "institution"
        | "3d-modeler"
        | null;
      const expectedUserId = sessionStorage.getItem("scenaryUserId");

      // If no stored session for this tab, stay logged out
      if (!expectedRole || !expectedUserId) {
        setCurrentUser(null);
        setCurrentRole(null);
        setMustChangePassword(false);
        setLoading(false);
        return;
      }

      // If Firebase user is null but we have a stored session,
      // the global auth was cleared (by another tab's logout)
      // Clear our session and stay logged out
      if (!user) {
        sessionStorage.removeItem("scenaryExpectedRole");
        sessionStorage.removeItem("scenaryUserId");
        setCurrentUser(null);
        setCurrentRole(null);
        setMustChangePassword(false);
        setLoading(false);
        return;
      }

      // If Firebase user matches this tab's stored session, update state
      if (user.uid === expectedUserId) {
        const profile = await getDoc(doc(db, "users", user.uid));
        const userProfile = profile.data();
        if (
          !profile.exists() ||
          isUserDeactivated(userProfile?.status)
        ) {
          sessionStorage.removeItem("scenaryExpectedRole");
          sessionStorage.removeItem("scenaryUserId");
          await signOut(auth);
          setCurrentUser(null);
          setCurrentRole(null);
          setMustChangePassword(false);
          setLoading(false);
          return;
        }
        const storedRole = String(userProfile.role || "").toLowerCase();
        if (expectedRole !== "admin") {
          const institutionId = userProfile.institutionId;
          const institutionSnapshot = institutionId
            ? await getDoc(doc(db, "institutions", institutionId))
            : null;
          if (!institutionSnapshot?.exists() || institutionSnapshot.data().isActive === false) {
            sessionStorage.removeItem("scenaryExpectedRole");
            sessionStorage.removeItem("scenaryUserId");
            await signOut(auth);
            setCurrentUser(null);
            setCurrentRole(null);
            setMustChangePassword(false);
            setLoading(false);
            return;
          }
        }
        const role: UserRole | null =
          storedRole === "admin" || storedRole === "superadmin"
            ? storedRole
            : storedRole === "3d-modeler"
              ? "3d-modeler"
              : ["institute", "institution", "curator"].includes(storedRole)
              ? "institution"
              : null;
        const roleMatchesPortal =
          expectedRole === "admin"
            ? role === "admin" || role === "superadmin"
            : role === expectedRole || (expectedRole === "institution" && role === "institution");
        if (!role || !roleMatchesPortal) {
          sessionStorage.removeItem("scenaryExpectedRole");
          sessionStorage.removeItem("scenaryUserId");
          await signOut(auth);
          setCurrentUser(null);
          setCurrentRole(null);
          setMustChangePassword(false);
          setLoading(false);
          return;
        }
        setCurrentUser(user);
        setCurrentRole(role);
        setMustChangePassword(userProfile.mustChangePassword === true);
        setLoading(false);
        return;
      }

      // If Firebase user doesn't match this tab's session (another user logged in globally),
      // clear this tab's stored session to prevent stale auth
      console.warn(
        "Auth mismatch detected: different user logged in from another tab. Clearing session.",
      );
      sessionStorage.removeItem("scenaryExpectedRole");
      sessionStorage.removeItem("scenaryUserId");
      setCurrentUser(null);
      setCurrentRole(null);
      setMustChangePassword(false);
      setLoading(false);
    };

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      restoreSession(user).catch(async (error) => {
        console.error("Unable to restore the saved sign-in:", error);
        const expectedRole = sessionStorage.getItem("scenaryExpectedRole");
        sessionStorage.removeItem("scenaryExpectedRole");
        sessionStorage.removeItem("scenaryUserId");
        try {
          if (auth.currentUser) await signOut(auth);
        } catch (signOutError) {
          console.error("Unable to clear the incomplete restored session:", signOutError);
        }
        setCurrentUser(null);
        setCurrentRole(null);
        setMustChangePassword(false);
        setLoading(false);
        window.alert(
          getFirebaseErrorMessage(
            error,
            "Unable to restore your session. Sign in again and retry.",
          ),
        );
        if (expectedRole) navigate(`/login?type=${expectedRole}`);
      });
    }, (error) => {
      console.error("Firebase sign-in state could not be monitored:", error);
      setLoading(false);
      window.alert(
        getFirebaseErrorMessage(error, "Unable to verify your sign-in. Reload the page and retry."),
      );
    });
    return unsubscribe;
  }, [navigate]);

  useEffect(() => {
    if (!currentUser) return undefined;

    return onSnapshot(
      doc(db, "users", currentUser.uid),
      (profile) => {
        if (profile.exists() && !isUserDeactivated(profile.data().status)) return;

        sessionStorage.removeItem("scenaryExpectedRole");
        sessionStorage.removeItem("scenaryUserId");
        signOut(auth).catch((error) =>
          console.error("Unable to sign out deactivated user:", error),
        );
        setCurrentUser(null);
        setCurrentRole(null);
        setMustChangePassword(false);
        navigate(
          `/login?type=${
            currentRole === "3d-modeler"
              ? "3d-modeler"
              : currentRole === "institution"
                ? "institution"
                : "admin"
          }`,
        );
      },
      (error) => console.error("Unable to monitor user status:", error),
    );
  }, [currentRole, currentUser, navigate]);

  useEffect(() => {
    if (!["institution", "3d-modeler"].includes(currentRole || "") || !currentUser) return undefined;

    let disposed = false;
    let unsubscribeInstitution = () => {};
    const watchInstitution = async () => {
      try {
        const profile = await getDoc(doc(db, "users", currentUser.uid));
        const institutionId = profile.data()?.institutionId;
        if (disposed || !institutionId) return;

        unsubscribeInstitution = onSnapshot(
          doc(db, "institutions", institutionId),
          (institution) => {
            if (institution.exists() && institution.data().isActive !== false) return;
            sessionStorage.removeItem("scenaryExpectedRole");
            sessionStorage.removeItem("scenaryUserId");
            signOut(auth).catch((error) => console.error("Unable to sign out deactivated institution:", error));
            setCurrentUser(null);
            setCurrentRole(null);
            setMustChangePassword(false);
            navigate(`/login?type=${currentRole === "3d-modeler" ? "3d-modeler" : "institution"}`);
          },
          (error) => console.error("Unable to monitor institution status:", error),
        );
      } catch (error) {
        console.error("Unable to monitor institution status:", error);
      }
    };

    watchInstitution();
    return () => {
      disposed = true;
      unsubscribeInstitution();
    };
  }, [currentRole, currentUser, navigate]);

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        currentRole,
        mustChangePassword,
        login,
        changePassword,
        logout,
      }}
    >
      {!loading && children}
    </AuthContext.Provider>
  );
}