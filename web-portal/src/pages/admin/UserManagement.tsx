// src/pages/admin/UserManagement.tsx
import React, { useState, useEffect, useCallback, FormEvent } from "react";
import tableStyles from "../../components/common/Tables.module.css";
import commonStyles from "../../components/common/Common.module.css";
import Modal from "../../components/common/Modal";
import PageHeader from "../../components/common/PageHeader";
import { auth, db } from "../../lib/firebase";
import {
  collection,
  getDocs,
  setDoc,
  doc,
  updateDoc,
  addDoc,
  serverTimestamp,
  onSnapshot,
  deleteField,
} from "firebase/firestore";
import { initializeApp } from "firebase/app";
import {
  getAuth,
  createUserWithEmailAndPassword,
  deleteUser,
  sendPasswordResetEmail,
} from "firebase/auth";
import { useAuth } from "../../context/AuthContext";
import { writeAuditLog } from "../../lib/auditLog";
import { isInstitutionActive, setInstitutionActive } from "../../lib/institutionStatus";
import { syncGeneratedInstitutionTour } from "../../lib/generatedTours";
import { getInstitutionContentReadiness } from "../../lib/contentQuality";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";

interface UserType {
  id: string;
  name: string;
  email: string;
  role: "admin" | "superadmin" | "institution" | "curator" | "3d-modeler" | "user";
  status: "Active" | "Deactivated" | "Inactive" | "Banned";
  institutionId?: string | null;
  institutionIds?: string[];
  firstName?: string;
  lastName?: string;
  canPreviewUnpublishedSite?: boolean;
  createdAt?: unknown;
  mustChangePassword?: boolean;
}

type UserAssignmentRole = "admin" | "superadmin" | "curator" | "3d-modeler";

interface Institution {
  id: string;
  name: string;
  location?: string;
  curator?: string;
  joined?: string;
  isActive?: boolean;
}

const getUserDisplayName = (user: Pick<UserType, "firstName" | "lastName" | "name">) =>
  [user.firstName, user.lastName].map((part) => part?.trim()).filter(Boolean).join(" ") ||
  user.name?.trim() ||
  "";

const getLegacyNameParts = (user: Pick<UserType, "firstName" | "lastName" | "name">) => {
  const legacyParts = (user.name || "").trim().split(/\s+/).filter(Boolean);
  const legacyFirstName = legacyParts.shift() || "";
  return {
    firstName: user.firstName || legacyFirstName,
    lastName: user.lastName || legacyParts.join(" "),
  };
};

const generateTemporaryPassword = () => {
  const characters =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const values = crypto.getRandomValues(new Uint32Array(24));
  return Array.from(values, (value) => characters[value % characters.length]).join("");
};

const getPasswordSetupActionSettings = (role: UserType["role"]) => {
  const portalType =
    role === "admin" || role === "superadmin"
      ? "admin"
      : role === "3d-modeler"
        ? "3d-modeler"
        : "institution";
  return {
    url: `${window.location.origin}/login?type=${portalType}`,
  };
};

const formatUserDate = (value: unknown) => {
  if (!value) return "Not recorded";
  const timestamp = value as { toDate?: () => Date };
  const date = timestamp.toDate ? timestamp.toDate() : new Date(String(value));
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString();
};

const getUserStatusLabel = (status: UserType["status"]) =>
  status === "Active" ? "Active" : "Deactivated";

const getUserRoleLabel = (role: UserType["role"]) =>
  role === "admin" ? "System Admin"
    : role === "superadmin" ? "Super System Admin"
      : ["institution", "curator"].includes(role) ? "Curator"
        : role === "3d-modeler" ? "Model Creator"
          : role;

// Match Super System Admin accounts loosely ("superadmin", "Super Admin", "super_admin", ...)
// so a role typed by hand in Firestore is still hidden from System Admins.
const isSuperAdminAccount = (user: Pick<UserType, "role"> | null | undefined) =>
  String(user?.role || "").toLowerCase().replace(/[\s_-]/g, "") === "superadmin";

const getUserInstitutionIds = (user: Pick<UserType, "institutionId" | "institutionIds"> | null | undefined): string[] => {
  if (!user) return [];
  const fromArray = Array.isArray(user.institutionIds)
    ? user.institutionIds.map((id) => String(id).trim()).filter(Boolean)
    : [];
  const fromSingle = user.institutionId ? [String(user.institutionId).trim()] : [];
  return [...new Set([...fromArray, ...fromSingle])];
};

const hasUnpublishedSitePreview = (user: UserType) =>
  user.canPreviewUnpublishedSite === true ||
  (user.canPreviewUnpublishedSite === undefined &&
    ["institution", "curator", "3d-modeler"].includes(user.role) &&
    getUserInstitutionIds(user).length > 0);

const getUnpublishedPreviewLabel = (user: UserType, emptyLabel: string) =>
  user.role === "3d-modeler"
    ? "Enabled for all sites"
    : hasUnpublishedSitePreview(user) ? "Enabled for assigned site" : emptyLabel;

// Secondary Firebase app for user creation (won't affect your current session)
const secondaryApp = initializeApp(
  {
    apiKey: "AIzaSyAsKAbgKf5xx7dmEVX82yvleRUW6_n1JEs",
    authDomain: "scenary-4f022.firebaseapp.com",
    projectId: "scenary-4f022",
    storageBucket: "scenary-4f022.firebasestorage.app",
    messagingSenderId: "1053511640232",
    appId: "1:1053511640232:web:c9919ebc339ca0f03a0e9d",
    measurementId: "G-9BL059HZEH",
  },
  "Secondary",
);

const secondaryAuth = getAuth(secondaryApp);

const UserManagement: React.FC = () => {
  const { currentUser: authUser, currentRole } = useAuth();
  const [users, setUsers] = useState<UserType[]>([]);
  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [contentItems, setContentItems] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserType | null>(null);
  const [selectedRole, setSelectedRole] = useState<UserAssignmentRole>("curator");
  const [detailsUser, setDetailsUser] = useState<UserType | null>(null);
  const [statusChangeUser, setStatusChangeUser] = useState<UserType | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const [statusChangeError, setStatusChangeError] = useState("");
  const [statusChangeSaving, setStatusChangeSaving] = useState(false);
  const [resendingSetupLinkFor, setResendingSetupLinkFor] = useState("");
  const [loading, setLoading] = useState(false);
  const [userFormError, setUserFormError] = useState("");
  const [activeTab, setActiveTab] = useState<"users" | "institutions">("users");
  const [instSearchTerm, setInstSearchTerm] = useState("");
  const [isInstModalOpen, setIsInstModalOpen] = useState(false);
  const [currentInst, setCurrentInst] = useState<Institution | null>(null);
  const [institutionFormError, setInstitutionFormError] = useState("");
  const [savingInstitution, setSavingInstitution] = useState(false);
  const [pageLoadError, setPageLoadError] = useState("");
  const [readinessLoadError, setReadinessLoadError] = useState("");

  /* =====================
     LOAD DATA
  ===================== */
  const fetchUsers = async () => {
    const snap = await getDocs(collection(db, "users"));
    setUsers(
      snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<UserType, "id">),
      })),
    );
  };

  const fetchInstitutions = async () => {
    const snap = await getDocs(collection(db, "institutions"));
    setInstitutions(
      snap.docs.map((d) => ({
        id: d.id,
        name: d.data().name || "",
        location: d.data().location || "",
        curator: d.data().curator || "",
        joined: d.data().joined || "",
        isActive: d.data().isActive !== false,
      })),
    );
  };

  useEffect(() => {
    Promise.all([fetchUsers(), fetchInstitutions()]).catch((error) => {
      console.error("Unable to load user management data:", error);
      setPageLoadError(
        getFirebaseErrorMessage(error, "Unable to load management data. Refresh and try again."),
      );
    });

    return onSnapshot(
      collection(db, "content"),
      (snapshot) => {
        setContentItems(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        setReadinessLoadError("");
      },
      (error) => {
        console.error("Unable to load site readiness content:", error);
        setReadinessLoadError(
          getFirebaseErrorMessage(error, "Unable to load site readiness data."),
        );
      },
    );
  }, []);

  /* =====================
     ACTIONS
  ===================== */
  // There is only one Model Creator, so a System Admin who deactivates it must say why.
  // The reason is saved in the activity log for the Super System Admin to review.
  const statusChangeNeedsReason = (user: UserType | null) =>
    Boolean(user && user.status === "Active" && user.role === "3d-modeler" && currentRole !== "superadmin");

  const handleUserActiveToggle = (user: UserType) => {
    if (isSuperAdminAccount(user) && currentRole !== "superadmin") {
      alert("Only a Super System Admin can change a Super System Admin account's status.");
      return;
    }
    setStatusReason("");
    setStatusChangeError("");
    setStatusChangeUser(user);
  };

  const closeStatusChange = useCallback(() => {
    if (statusChangeSaving) return;
    setStatusChangeUser(null);
    setStatusReason("");
    setStatusChangeError("");
  }, [statusChangeSaving]);

  const confirmStatusChange = async () => {
    const user = statusChangeUser;
    if (!user) return;
    const isActive = user.status === "Active";
    const nextStatus = isActive ? "Deactivated" : "Active";
    const reason = statusReason.trim();
    if (statusChangeNeedsReason(user) && !reason) {
      setStatusChangeError("Enter a reason to deactivate the Model Creator.");
      return;
    }
    setStatusChangeSaving(true);
    setStatusChangeError("");
    try {
      await updateDoc(doc(db, "users", user.id), { status: nextStatus });
    } catch (error) {
      console.error("Unable to update user status:", error);
      setStatusChangeError(getFirebaseErrorMessage(error, "Unable to update this user's status. Try again."));
      setStatusChangeSaving(false);
      return;
    }
    setUsers((prev) => prev.map((item) => item.id === user.id ? { ...item, status: nextStatus } : item));
    setStatusChangeSaving(false);
    setStatusChangeUser(null);
    setStatusReason("");
    try {
      await writeAuditLog({
        actorId: authUser?.uid,
        actorEmail: authUser?.email || null,
        actorRole: currentRole,
        action: `user.${isActive ? "deactivated" : "reactivated"}`,
        entityType: "user",
        entityId: user.id,
        metadata: {
          email: user.email,
          name: getUserDisplayName(user),
          role: user.role,
          // A Model Creator works across institutions, so its log entry belongs to none of them.
          institutionId: user.role === "3d-modeler" ? null : user.institutionId || null,
          ...(reason ? { reason } : {}),
        },
        throwOnFailure: true,
      });
    } catch (error) {
      console.error("User status was updated, but its audit record could not be written:", error);
      alert("User status was updated, but its activity record could not be written.");
    }
  };

  const handleResendSetupLink = async (user: UserType) => {
    setResendingSetupLinkFor(user.id);
    try {
      await sendPasswordResetEmail(auth, user.email, getPasswordSetupActionSettings(user.role));
      alert(`A password setup link was sent to ${user.email}.`);
    } catch (error) {
      console.error("Unable to send account setup email:", error);
      alert(getFirebaseErrorMessage(error, "Unable to send the setup email. Please try again."));
    } finally {
      setResendingSetupLinkFor("");
    }
  };

  const handleToggleInstitutionActive = async (institution: Institution) => {
    const isActive = !isInstitutionActive(institution);
    const action = isActive ? "reactivate" : "deactivate";
    if (!window.confirm(`${isActive ? "Reactivate" : "Deactivate"} ${institution.name}? Its content and analytics will be preserved, but deactivated institutions will no longer be available in the live map or institution portal.`)) return;
    try {
      await setInstitutionActive(institution.id, isActive);
      setInstitutions((prev) => prev.map((item) =>
        item.id === institution.id ? { ...item, isActive } : item,
      ));
    } catch (error) {
      console.error(`Unable to ${action} institution:`, error);
      alert(
        getFirebaseErrorMessage(error, `Unable to ${action} this institution. Please try again.`),
      );
      return;
    }

    try {
      await writeAuditLog({
        actorId: authUser?.uid,
        actorRole: currentRole,
        action: `institution.${isActive ? "reactivated" : "deactivated"}`,
        entityType: "institution",
        entityId: institution.id,
        throwOnFailure: true,
      });
    } catch (error) {
      console.error(`Institution ${action} succeeded, but its audit record could not be written:`, error);
      alert(`Institution ${action} succeeded, but its activity record could not be written.`);
    }
  };

  const handleInstEdit = (inst: Institution) => {
    setCurrentInst(inst);
    setIsInstModalOpen(true);
  };

  const handleInstAdd = () => {
    setCurrentInst(null);
    setIsInstModalOpen(true);
  };

  const handleInstCloseModal = () => {
    setIsInstModalOpen(false);
    setCurrentInst(null);
    setInstitutionFormError("");
  };

  const handleInstSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.target as any;

    const data = {
      name: form.name.value.trim(),
      location: form.location.value.trim(),
      curator: form.curator.value.trim(),
      joined: currentInst?.joined || new Date().toISOString().split("T")[0],
    };

    if (!data.name || !data.location || !data.curator) {
      setInstitutionFormError(
        `Enter the institution name, location, and ${currentInst ? "head curator" : "display name"}.`,
      );
      return;
    }

    const isNewInstitution = !currentInst;
    const accountEmail = isNewInstitution ? String(form.accountEmail?.value || "").trim() : "";
    if (isNewInstitution && !accountEmail) {
      setInstitutionFormError("Enter a curator account email so a password setup link can be sent.");
      return;
    }

    setSavingInstitution(true);
    setInstitutionFormError("");
    let institutionId = currentInst?.id;

    try {
      if (currentInst) {
        await updateDoc(doc(db, "institutions", currentInst.id), data);
        setInstitutions((prev) =>
          prev.map((item) => (item.id === currentInst.id ? { ...item, ...data } : item)),
        );
      } else {
        const ref = await addDoc(collection(db, "institutions"), data);
        institutionId = ref.id;
        setInstitutions((prev) => [...prev, { id: ref.id, ...data, isActive: true }]);
      }
    } catch (error) {
      console.error("Unable to save institution:", error);
      setInstitutionFormError(
        getFirebaseErrorMessage(error, "Unable to save the institution. Check your connection and try again."),
      );
      setSavingInstitution(false);
      return;
    }

    const warnings: string[] = [];
    let createdAccountEmail = "";

    if (isNewInstitution && institutionId && accountEmail) {
      const curatorName = getLegacyNameParts({ name: data.curator });
      let createdAuthUser: Awaited<ReturnType<typeof createUserWithEmailAndPassword>>["user"] | null = null;
      try {
        const tempPassword = generateTemporaryPassword();
        const cred = await createUserWithEmailAndPassword(
          secondaryAuth,
          accountEmail,
          tempPassword,
        );
        createdAuthUser = cred.user;

        try {
          await setDoc(doc(db, "users", cred.user.uid), {
            name: data.curator,
            firstName: curatorName.firstName,
            lastName: curatorName.lastName,
            email: accountEmail,
            role: "curator",
            institutionId,
            institutionIds: [institutionId],
            canPreviewUnpublishedSite: true,
            status: "Active",
            mustChangePassword: false,
            createdAt: serverTimestamp(),
          });
        } catch (profileError) {
          try {
            await deleteUser(cred.user);
          } catch (cleanupError) {
            console.error(
              "Institution account profile failed and Auth user cleanup failed:",
              cleanupError,
            );
          }
          throw profileError;
        }

        createdAccountEmail = accountEmail;
        setUsers((prev) => [
          ...prev,
          {
            id: cred.user.uid,
            name: data.curator,
            firstName: curatorName.firstName,
            lastName: curatorName.lastName,
            email: accountEmail,
            role: "curator",
            institutionId,
            institutionIds: [institutionId],
            canPreviewUnpublishedSite: true,
            status: "Active",
            mustChangePassword: false,
            createdAt: new Date().toISOString(),
          },
        ]);

        try {
          await secondaryAuth.signOut();
        } catch (signOutError) {
          console.error("Secondary auth sign-out failed after creating institution account:", signOutError);
        }

        try {
          await writeAuditLog({
            actorId: authUser?.uid,
            actorRole: currentRole,
            action: "user.created",
            entityType: "user",
            entityId: cred.user.uid,
            metadata: {
              email: accountEmail,
              role: "curator",
              institutionId,
              institutionIds: [institutionId],
              canPreviewUnpublishedSite: true,
              provisionedWithInstitution: true,
            },
            throwOnFailure: true,
          });
        } catch (userAuditError) {
          console.error("Institution account created, but user audit record failed:", userAuditError);
          warnings.push("The curator account was created, but its activity record could not be written.");
        }

        try {
          await sendPasswordResetEmail(
            auth,
            accountEmail,
            getPasswordSetupActionSettings("curator"),
          );
        } catch (emailError) {
          console.error("Institution account created, but password email could not be sent:", emailError);
          warnings.push(
            `The curator account was created, but the password email could not be sent to ${accountEmail}. Use Resend password setup link in Users.`,
          );
        }
      } catch (accountError: any) {
        if (createdAuthUser) {
          try {
            await secondaryAuth.signOut();
          } catch {
            // Ignore sign-out cleanup error
          }
        }
        console.error("Institution saved, but automatic account creation failed:", accountError);
        warnings.push(
          `The institution was saved, but the account for ${accountEmail} could not be created: ${getFirebaseErrorMessage(accountError, "Create the user manually under Users.")}`,
        );
      }
    }

    setSavingInstitution(false);
    handleInstCloseModal();

    if (isNewInstitution && institutionId) {
      try {
        await syncGeneratedInstitutionTour(institutionId, authUser?.uid);
      } catch (error) {
        console.error("Institution was created, but its generated tour could not be created:", error);
        warnings.push("The institution was saved, but its tour could not be generated. Retry from User Management > Institutions.");
      }
    }

    try {
      await writeAuditLog({
        actorId: authUser?.uid,
        actorRole: currentRole,
        action: isNewInstitution ? "institution.created" : "institution.updated",
        entityType: "institution",
        entityId: institutionId || "",
        metadata: {
          ...data,
          ...(createdAccountEmail ? { accountEmail: createdAccountEmail } : {}),
        },
        throwOnFailure: true,
      });
    } catch (error) {
      console.error("Institution was saved, but its audit record could not be written:", error);
      warnings.push("The institution was saved, but its activity record could not be written.");
    }

    if (isNewInstitution && createdAccountEmail && warnings.length === 0) {
      alert(`Institution registered and curator account created. A password setup link was sent to ${createdAccountEmail}.`);
    } else if (warnings.length) {
      alert(warnings.join("\n"));
    }
  };

  const handleAdd = () => {
    setUserFormError("");
    setCurrentUser(null);
    setSelectedRole("3d-modeler");
    setIsModalOpen(true);
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setCurrentUser(null);
    setSelectedRole("curator");
    setUserFormError("");
  };

  /* =====================
     SAVE USER
  ===================== */
  const handleSave = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setUserFormError("");
    const form = e.target as typeof e.target & {
      firstName: { value: string };
      lastName: { value: string };
      email: { value: string };
      role: { value: UserAssignmentRole };
      institutionId?: { value: string };
    };

    const firstName = form.firstName.value.trim();
    const lastName = form.lastName.value.trim();
    const name = [firstName, lastName].filter(Boolean).join(" ");
    const email = form.email.value.trim();
    const role = form.role.value as UserAssignmentRole;
    const isSuperAdmin = currentRole === "superadmin";
    const isAdminOrSuperAdmin = ["admin", "superadmin"].includes(currentRole || "");

    // Model Creators work with every institution, so they are never tied to specific ones.
    const normalizedInstitutionIds =
      role === "curator"
          ? (form.institutionId?.value ? [String(form.institutionId.value).trim()] : [])
          : [];
    const primaryInstitutionId = normalizedInstitutionIds[0] || null;
    const canPreviewUnpublishedSite = role === "curator" || role === "3d-modeler";

    if (!firstName || !lastName) {
      setUserFormError("Enter both a first name and a last name.");
      return;
    }
    if (role === "superadmin" && !isSuperAdmin) {
      setUserFormError("Only a Super System Admin can assign or modify the Super System Admin role.");
      return;
    }
    if (isSuperAdminAccount(currentUser) && !isSuperAdmin) {
      setUserFormError("Only a Super System Admin can edit a Super System Admin account.");
      return;
    }
    if (!isAdminOrSuperAdmin && currentUser && role !== currentUser.role) {
      setUserFormError("You do not have permission to change account roles.");
      return;
    }
    // Only a Super System Admin adds accounts here. System Admins add curators by registering an institution.
    if (!currentUser && !isSuperAdmin) {
      setUserFormError("Only a Super System Admin can add accounts. Register an institution to create its curator account.");
      return;
    }
    if (role === "3d-modeler" && !isSuperAdmin && currentUser?.role !== "3d-modeler") {
      setUserFormError("Only a Super System Admin can create a Model Creator account.");
      return;
    }
    if (role === "curator" && !primaryInstitutionId) {
      setUserFormError("Select an institution for this curator account.");
      return;
    }
    setLoading(true);

    try {
      if (currentUser) {
        const updatePayload: Record<string, unknown> = {
          name,
          firstName,
          lastName,
          email,
          role,
          institutionId: primaryInstitutionId,
          canPreviewUnpublishedSite,
          additionalRoles: deleteField(),
        };
        if (role === "curator") {
          updatePayload.institutionIds = normalizedInstitutionIds;
        } else {
          updatePayload.institutionIds = deleteField();
        }

        await updateDoc(doc(db, "users", currentUser.id), updatePayload);

        setUsers((prev) =>
          prev.map((u) =>
            u.id === currentUser.id
              ? {
                  ...u,
                  name,
                  firstName,
                  lastName,
                  email,
                  role,
                  institutionId: primaryInstitutionId,
                  institutionIds: role === "curator" ? normalizedInstitutionIds : undefined,
                  canPreviewUnpublishedSite,
                }
              : u,
          ),
        );
        const warnings: string[] = [];
        try {
          await writeAuditLog({
            actorId: authUser?.uid,
            actorRole: currentRole,
            action: "user.updated",
            entityType: "user",
            entityId: currentUser.id,
            metadata: {
              email,
              role,
              institutionId: primaryInstitutionId,
              institutionIds: normalizedInstitutionIds,
              canPreviewUnpublishedSite,
            },
            throwOnFailure: true,
          });
        } catch (auditError) {
          console.error("User was updated, but its audit record could not be saved:", auditError);
          warnings.push("The user was updated, but its activity record could not be saved.");
        }
        handleCloseModal();
        if (warnings.length) window.alert(warnings.join("\n"));
      } else {
        const tempPassword = generateTemporaryPassword();
        const cred = await createUserWithEmailAndPassword(
          secondaryAuth,
          email,
          tempPassword,
        );

        const newUserDoc: Record<string, unknown> = {
          name,
          firstName,
          lastName,
          email,
          role,
          institutionId: primaryInstitutionId,
          canPreviewUnpublishedSite,
          status: "Active",
          mustChangePassword: false,
          createdAt: serverTimestamp(),
        };
        if (role === "curator") {
          newUserDoc.institutionIds = normalizedInstitutionIds;
        }

        try {
          await setDoc(doc(db, "users", cred.user.uid), newUserDoc);
        } catch (profileError) {
          try {
            await deleteUser(cred.user);
          } catch (cleanupError) {
            console.error(
              "User profile creation failed and the new Firebase Auth account could not be removed:",
              cleanupError,
            );
            setUserFormError(
              `The Firebase account was created, but its profile could not be saved and automatic cleanup failed. Contact a System Admin with user ID ${cred.user.uid}.`,
            );
            return;
          }
          throw profileError;
        }

        setUsers((prev) => [
          ...prev,
          {
            id: cred.user.uid,
            name,
            email,
            role,
            institutionId: primaryInstitutionId,
            institutionIds: role === "curator" ? normalizedInstitutionIds : undefined,
            canPreviewUnpublishedSite,
            status: "Active",
            mustChangePassword: false,
            createdAt: new Date().toISOString(),
          },
        ]);

        const warnings: string[] = [];
        try {
          await secondaryAuth.signOut();
        } catch (signOutError) {
          console.error("The new account was saved, but secondary authentication could not sign out:", signOutError);
          warnings.push("The new account was saved, but the account-creation session could not be cleared.");
        }
        try {
          await writeAuditLog({
            actorId: authUser?.uid,
            actorRole: currentRole,
            action: "user.created",
            entityType: "user",
            entityId: cred.user.uid,
            metadata: {
              email,
              role,
              institutionId: primaryInstitutionId,
              institutionIds: normalizedInstitutionIds,
              canPreviewUnpublishedSite,
            },
            throwOnFailure: true,
          });
        } catch (auditError) {
          console.error("User was created, but its audit record could not be saved:", auditError);
          warnings.push("The user was created, but its activity record could not be saved.");
        }
        let setupEmailSent = true;
        try {
          await sendPasswordResetEmail(auth, email, getPasswordSetupActionSettings(role));
        } catch (setupEmailError) {
          console.error("User was created, but the password setup email could not be sent:", setupEmailError);
          setupEmailSent = false;
          warnings.push("The account was created, but its setup email could not be sent. Use the resend setup link action.");
        }

        handleCloseModal();
        alert(
          `User created successfully.${setupEmailSent ? ` A password setup link was sent to ${email}.` : ""}${warnings.length ? `\n\nWarnings:\n${warnings.join("\n")}` : ""}`,
        );
      }
    } catch (err: any) {
      console.error("Save error:", err);
      setUserFormError(
        getFirebaseErrorMessage(err, "Unable to save the user. Check the form and try again."),
      );
    } finally {
      setLoading(false);
    }
  };

  /* =====================
     FILTER
  ===================== */
  // Only a Super System Admin may see Super System Admin accounts; System Admins never list them.
  const filteredUsers = users.filter(
    (u) =>
      (currentRole === "superadmin" || !isSuperAdminAccount(u)) &&
      (
        getUserDisplayName(u).toLowerCase().includes(searchTerm.toLowerCase()) ||
        (u.email || "").toLowerCase().includes(searchTerm.toLowerCase())
      ),
  );

  const filteredInstitutions = institutions.filter((inst) =>
    inst.name.toLowerCase().includes(instSearchTerm.toLowerCase()),
  );

  const availableRoles: UserAssignmentRole[] =
    currentRole === "superadmin"
      ? isSuperAdminAccount(currentUser)
        ? ["superadmin"]
        : ["admin", "curator", "3d-modeler"]
      : isSuperAdminAccount(currentUser)
        ? ["superadmin"]
        : currentUser?.role === "3d-modeler"
          ? ["3d-modeler"]
          : ["admin", "curator"];

  /* =====================
     UI
  ===================== */
  return (
    <>
      <PageHeader
        eyebrow="System Administration"
        title="User Management"
        description="Manage user accounts, role assignments, and institution access."
      />
      <div className={tableStyles.tableContainer}>
      {pageLoadError && (
        <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>
          {pageLoadError}
        </div>
      )}
      {readinessLoadError && activeTab === "institutions" && (
        <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>
          {readinessLoadError}
        </div>
      )}
      <div style={{ display: "flex", gap: "1rem", marginBottom: "1.5rem", flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={() => setActiveTab("users")}
          className={`${tableStyles.tabBtn} ${activeTab === "users" ? tableStyles.active : ""}`}
        >
          Users
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("institutions")}
          className={`${tableStyles.tabBtn} ${activeTab === "institutions" ? tableStyles.active : ""}`}
        >
          Institutions
        </button>
      </div>

      {activeTab === "users" ? (
        <>
          <div className={tableStyles.controls}>
            <input
              type="text"
              className={tableStyles.searchBar}
              placeholder="Search users by name or email..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            {/* System Admins add curators through Register Institution; only a Super System Admin adds accounts here. */}
            {currentRole === "superadmin" && (
              <button className={tableStyles.btnAdd} onClick={handleAdd}>
                <i className="fa-solid fa-plus" style={{ marginRight: "0.5rem" }}></i>
                Add User
              </button>
            )}
          </div>

          <table className={tableStyles.adminTable}>
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Institution</th>
                <th>Unpublished Preview</th>
                <th>Email</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.length ? (
                filteredUsers.map((user) => {
                  const userInstIds = getUserInstitutionIds(user);
                  const assignedInstitutionNames = userInstIds
                    .map((id) => institutions.find((i) => i.id === id)?.name)
                    .filter(Boolean);
                  return (
                    <tr key={user.id}>
                      <td style={{ fontWeight: 500, color: "#fff" }}>{getUserDisplayName(user)}</td>
                      <td>
                        {getUserRoleLabel(user.role)}
                      </td>
                      <td>
                        {user.role === "3d-modeler"
                          ? "All active institutions"
                          : ["institution", "curator"].includes(user.role)
                          ? assignedInstitutionNames.length > 0
                            ? assignedInstitutionNames.join(", ")
                            : "—"
                          : "—"}
                      </td>
                      <td>{getUnpublishedPreviewLabel(user, "—")}</td>
                      <td>{user.email}</td>
                      <td>
                        <span
                          style={{
                            color: user.status === "Active" ? "#4ade80" : "#ef4444",
                          }}
                        >
                          {getUserStatusLabel(user.status)}
                        </span>
                      </td>
                      <td>
                        <button
                          className={tableStyles.btnAction}
                          title="View details"
                          onClick={() => setDetailsUser(user)}
                        >
                          <i className="fa-solid fa-eye"></i>
                        </button>
                        <button
                          className={tableStyles.btnAction}
                          title="Resend password setup link"
                          aria-label={`Resend password setup link to ${user.email}`}
                          disabled={resendingSetupLinkFor === user.id}
                          onClick={() => handleResendSetupLink(user)}
                        >
                          <i className={`fa-solid ${resendingSetupLinkFor === user.id ? "fa-spinner fa-spin" : "fa-envelope"}`}></i>
                        </button>
                        <button
                          className={tableStyles.btnAction}
                          title={user.status === "Active" ? "Deactivate account" : "Reactivate account"}
                          style={{ borderColor: user.status === "Active" ? "#ef4444" : "#4ade80", color: user.status === "Active" ? "#ef4444" : "#4ade80" }}
                          disabled={isSuperAdminAccount(user) && currentRole !== "superadmin"}
                          onClick={() => handleUserActiveToggle(user)}
                        >
                          <i className={`fa-solid ${user.status === "Active" ? "fa-user-slash" : "fa-user-check"}`}></i>
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: "2rem" }}>
                    No users found
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <Modal
            isOpen={Boolean(statusChangeUser)}
            onClose={closeStatusChange}
            title={statusChangeUser?.status === "Active" ? "Deactivate Account" : "Reactivate Account"}
            actions={
              <>
                <button type="button" className={commonStyles.btnCancel} onClick={closeStatusChange} disabled={statusChangeSaving}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={commonStyles.btnUpdate}
                  onClick={confirmStatusChange}
                  disabled={statusChangeSaving || (statusChangeNeedsReason(statusChangeUser) && !statusReason.trim())}
                  style={statusChangeUser?.status === "Active" ? { background: "#b91c1c", borderColor: "#b91c1c", color: "#fff" } : undefined}
                >
                  {statusChangeSaving
                    ? "Saving..."
                    : statusChangeUser?.status === "Active" ? "Deactivate" : "Reactivate"}
                </button>
              </>
            }
          >
            {statusChangeUser && (
              <div style={{ color: "#ddd", lineHeight: 1.5 }}>
                {statusChangeError && (
                  <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>
                    {statusChangeError}
                  </div>
                )}
                <p style={{ marginTop: 0 }}>
                  {statusChangeUser.status === "Active" ? "Deactivate" : "Reactivate"}{" "}
                  <strong>{getUserDisplayName(statusChangeUser) || statusChangeUser.email}</strong>
                  {" "}({getUserRoleLabel(statusChangeUser.role)}, {statusChangeUser.email})?
                </p>
                {statusChangeUser.status === "Active" && (
                  <p style={{ color: "#bbb" }}>
                    {statusChangeUser.role === "3d-modeler"
                      ? "They will be signed out and can't upload VR models or message curators until reactivated. VR models already published stay live for visitors."
                      : "They will be signed out and can't sign in until the account is reactivated."}
                  </p>
                )}
                {statusChangeNeedsReason(statusChangeUser) && (
                  <div className={commonStyles.formGroup}>
                    <label htmlFor="status-change-reason">
                      Reason (required, saved in the activity log with your email)
                    </label>
                    <textarea
                      id="status-change-reason"
                      className={commonStyles.formControl}
                      rows={3}
                      value={statusReason}
                      onChange={(event) => setStatusReason(event.target.value)}
                      placeholder="Why are you deactivating the Model Creator?"
                      autoFocus
                    />
                  </div>
                )}
              </div>
            )}
          </Modal>

          <Modal
            isOpen={Boolean(detailsUser)}
            onClose={() => setDetailsUser(null)}
            title="User Details"
          >
            {detailsUser && (
              <div style={{ color: "#ddd" }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "1rem" }}>
                  <div><small style={{ color: "#999" }}>First name</small><p>{getLegacyNameParts(detailsUser).firstName || "-"}</p></div>
                  <div><small style={{ color: "#999" }}>Last name</small><p>{getLegacyNameParts(detailsUser).lastName || "-"}</p></div>
                  <div><small style={{ color: "#999" }}>Email</small><p>{detailsUser.email || "-"}</p></div>
                  <div>
                    <small style={{ color: "#999" }}>Role</small>
                    <p>
                      {getUserRoleLabel(detailsUser.role)}
                    </p>
                  </div>
                  <div>
                    <small style={{ color: "#999" }}>Unpublished site preview</small>
                    <p>{getUnpublishedPreviewLabel(detailsUser, "Not enabled")}</p>
                  </div>
                  <div><small style={{ color: "#999" }}>Status</small><p>{getUserStatusLabel(detailsUser.status)}</p></div>
                  <div>
                    <small style={{ color: "#999" }}>Institution(s)</small>
                    <p>
                      {detailsUser.role === "3d-modeler"
                        ? "All active institutions"
                        : getUserInstitutionIds(detailsUser)
                            .map((id) => institutions.find((item) => item.id === id)?.name)
                            .filter(Boolean)
                            .join(", ") || "-"}
                    </p>
                  </div>
                  <div><small style={{ color: "#999" }}>Date joined</small><p>{formatUserDate(detailsUser.createdAt)}</p></div>
                </div>
                <small style={{ color: "#999" }}>Firebase user ID</small>
                <p style={{ wordBreak: "break-all" }}>{detailsUser.id}</p>
              </div>
            )}
          </Modal>

          <Modal
            isOpen={isModalOpen}
            onClose={handleCloseModal}
            title={currentUser ? "Edit User" : "Add New User"}
            actions={
              <>
                <button className={commonStyles.btnCancel} onClick={handleCloseModal} disabled={loading}>Cancel</button>
                <button type="submit" form="userForm" className={commonStyles.btnUpdate} disabled={loading}>
                  {currentUser ? "Update User" : "Add User"}
                </button>
              </>
            }
          >
            <form id="userForm" onSubmit={handleSave}>
              {userFormError && (
                <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>
                  {userFormError}
                </div>
              )}
              <div className={commonStyles.formGroup}>
                <label htmlFor="user-first-name">First name</label>
                <input
                  id="user-first-name"
                  type="text"
                  name="firstName"
                  className={commonStyles.formControl}
                  defaultValue={currentUser ? getLegacyNameParts(currentUser).firstName : ""}
                  required
                />
              </div>
              <div className={commonStyles.formGroup}>
                <label htmlFor="user-last-name">Last name</label>
                <input
                  id="user-last-name"
                  type="text"
                  name="lastName"
                  className={commonStyles.formControl}
                  defaultValue={currentUser ? getLegacyNameParts(currentUser).lastName : ""}
                  required
                />
              </div>

              <div className={commonStyles.formGroup}>
                <label>Email Address</label>
                <input type="email" name="email" className={commonStyles.formControl} defaultValue={currentUser?.email} required />
              </div>

              <div className={commonStyles.formGroup}>
                <label>Role</label>
                <select
                  name="role"
                  className={commonStyles.formControl}
                  value={selectedRole}
                  disabled={
                    Boolean(authUser && currentUser && authUser.uid === currentUser.id) ||
                    currentUser?.role === "admin" ||
                    isSuperAdminAccount(currentUser)
                  }
                  onChange={(event) => setSelectedRole(event.target.value as UserAssignmentRole)}
                >
                  {availableRoles.map((r) => (
                    <option key={r} value={r}>
                      {getUserRoleLabel(r)}
                    </option>
                  ))}
                </select>
              </div>

              {selectedRole === "curator" && (
                <div className={commonStyles.formGroup}>
                  <label>Institution</label>
                  <select
                    name="institutionId"
                    className={commonStyles.formControl}
                    defaultValue={currentUser?.institutionId || ""}
                  >
                    <option value="">Select institution</option>
                    {institutions.map((i) => (
                      <option key={i.id} value={i.id}>{i.name}</option>
                    ))}
                  </select>
                </div>
              )}

              {selectedRole === "3d-modeler" && (
                <p style={{ color: "#bbb", margin: "0 0 1rem" }}>
                  A Model Creator works with every active institution: they can message curators and upload VR
                  models (.glb) for any site. No institution needs to be selected.
                </p>
              )}
            </form>
          </Modal>
        </>
      ) : (
        <>
          <div className={tableStyles.controls}>
            <input
              type="text"
              className={tableStyles.searchBar}
              placeholder="Search institutions..."
              value={instSearchTerm}
              onChange={(e) => setInstSearchTerm(e.target.value)}
            />
            <button className={tableStyles.btnAdd} onClick={handleInstAdd}>
              <i className="fa-solid fa-plus" style={{ marginRight: "0.5rem" }}></i>
              Register Institution
            </button>
          </div>

          <table className={tableStyles.adminTable}>
            <thead>
              <tr>
                <th>Institution Name</th>
                <th>Location</th>
                <th>Head Curator</th>
                <th>Date Joined</th>
                <th>Status</th>
                <th>Site readiness</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredInstitutions.length > 0 ? (
                filteredInstitutions.map((inst) => {
                  const readiness = getInstitutionContentReadiness(
                    contentItems.filter((item) => item.institutionId === inst.id),
                  );
                  return (
                    <tr key={inst.id}>
                      <td style={{ fontWeight: 500, color: "#fff" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "0.8rem" }}>
                          <div style={{ width: "30px", height: "30px", background: "#333", borderRadius: "4px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                            <i className="fa-solid fa-landmark" style={{ fontSize: "0.7rem", color: "#d4af37" }}></i>
                          </div>
                          {inst.name}
                        </div>
                      </td>
                      <td>{inst.location || "—"}</td>
                      <td>{inst.curator || "—"}</td>
                      <td>{inst.joined || "—"}</td>
                      <td>{isInstitutionActive(inst) ? "Active" : "Inactive"}</td>
                      <td>
                        <strong style={{ color: readiness.isReady ? "#4ade80" : "#fbbf24" }}>
                          {readiness.isReady ? "Ready" : "Setup incomplete"}
                        </strong>
                        {!readiness.isReady && (
                          <small style={{ display: "block", color: "#a8a29e", marginTop: 4 }}>
                            Needs {readiness.missing.join(" and ")}
                          </small>
                        )}
                      </td>
                      <td>
                        <button className={tableStyles.btnAction} title="Edit" onClick={() => handleInstEdit(inst)}>
                          <i className="fa-solid fa-pen"></i>
                        </button>
                        <button className={tableStyles.btnAction} title={isInstitutionActive(inst) ? "Deactivate" : "Reactivate"} style={{ borderColor: isInstitutionActive(inst) ? "#ef4444" : "#4ade80", color: isInstitutionActive(inst) ? "#ef4444" : "#4ade80" }} onClick={() => handleToggleInstitutionActive(inst)}>
                          <i className={`fa-solid ${isInstitutionActive(inst) ? "fa-ban" : "fa-circle-check"}`}></i>
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: "2rem" }}>No institutions found</td>
                </tr>
              )}
            </tbody>
          </table>

          <Modal
            isOpen={isInstModalOpen}
            onClose={handleInstCloseModal}
            title={currentInst ? "Institution Details" : "Register Institution"}
            actions={
              <>
                <button className={commonStyles.btnCancel} onClick={handleInstCloseModal} disabled={savingInstitution}>Cancel</button>
                <button type="submit" form="instForm" className={commonStyles.btnUpdate} disabled={savingInstitution}>{savingInstitution ? "Saving..." : currentInst ? "Update" : "Register"}</button>
              </>
            }
          >
            <form id="instForm" onSubmit={handleInstSave}>
              {institutionFormError && (
                <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>
                  {institutionFormError}
                </div>
              )}
              {!currentInst && (
                <p style={{ color: "#a8a29e", marginTop: 0 }}>
                  After registration, the site is marked incomplete until it has one quality-ready, Published Information item and one quality-ready, Published VR model. Staff can sign in and complete setup meanwhile.
                </p>
              )}
              <div className={commonStyles.formGroup}>
                <label>Institution Name</label>
                <input name="name" className={commonStyles.formControl} defaultValue={currentInst?.name} required />
              </div>

              <div className={commonStyles.formGroup}>
                <label>Location</label>
                <input name="location" className={commonStyles.formControl} defaultValue={currentInst?.location} required />
              </div>

              <div className={commonStyles.formGroup}>
                {/* When registering, this name also becomes the new curator account's display name.
                    When editing, it only changes the institution's head curator, not any account. */}
                <label htmlFor="institution-curator">{currentInst ? "Head Curator" : "Display Name"}</label>
                <input id="institution-curator" name="curator" className={commonStyles.formControl} defaultValue={currentInst?.curator} required />
                {!currentInst && (
                  <small style={{ color: "#a8a29e" }}>
                    The curator account's name, shown in the portal sidebar and on their Profile page. It's also listed as this institution's head curator.
                  </small>
                )}
              </div>

              {!currentInst && (
                <div className={commonStyles.formGroup}>
                  <label htmlFor="institution-account-email">Curator Account Email</label>
                  <input
                    id="institution-account-email"
                    name="accountEmail"
                    type="email"
                    className={commonStyles.formControl}
                    placeholder="curator@institution.org"
                    required
                  />
                  <small style={{ color: "#a8a29e" }}>
                    A curator account linked to this institution will be created automatically and a password setup link will be sent to this email.
                  </small>
                </div>
              )}

            </form>
          </Modal>
        </>
      )}
      </div>
    </>
  );
};

export default UserManagement;