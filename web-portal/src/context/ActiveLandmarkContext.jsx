/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, query, where } from "firebase/firestore";
import { useAuth } from "./AuthContext";
import { db } from "../lib/firebase";
import { getFirebaseErrorMessage } from "../lib/firebaseErrorMessage";

const ActiveLandmarkContext = createContext(null);

const readStoredLandmarkId = (userId, institutionId) => {
  try {
    return window.localStorage.getItem(`scenary-active-landmark:${userId}:${institutionId}`) || "";
  } catch {
    return "";
  }
};

const storeLandmarkId = (userId, institutionId, landmarkId) => {
  try {
    window.localStorage.setItem(
      `scenary-active-landmark:${userId}:${institutionId}`,
      landmarkId,
    );
  } catch {
    // Keep the in-memory selection when browser storage is unavailable.
  }
};

export function ActiveLandmarkProvider({ children }) {
  const { currentUser } = useAuth();
  const [institutionId, setInstitutionId] = useState("");
  const [landmarks, setLandmarks] = useState([]);
  const [activeLandmarkId, setActiveLandmarkIdState] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadedUserId, setLoadedUserId] = useState("");

  useEffect(() => {
    if (!currentUser) {
      return undefined;
    }

    let activeInstitutionId = "";
    let unsubscribeLandmarks;
    const unsubscribeProfile = onSnapshot(
      doc(db, "users", currentUser.uid),
      (profileSnapshot) => {
        if (!profileSnapshot.exists()) {
          setLoadedUserId(currentUser.uid);
          setInstitutionId("");
          setLandmarks([]);
          setActiveLandmarkIdState("");
          setError("Your Curator profile could not be found.");
          setLoading(false);
          return;
        }

        const nextInstitutionId = String(profileSnapshot.data().institutionId || "").trim();
        if (!nextInstitutionId) {
          setLoadedUserId(currentUser.uid);
          setInstitutionId("");
          setLandmarks([]);
          setActiveLandmarkIdState("");
          setError("Your account is not linked to an institution. Contact an administrator.");
          setLoading(false);
          return;
        }
        if (nextInstitutionId === activeInstitutionId) return;

        activeInstitutionId = nextInstitutionId;
        setLoadedUserId(currentUser.uid);
        setInstitutionId(nextInstitutionId);
        setLandmarks([]);
        setActiveLandmarkIdState("");
        setLoading(true);
        unsubscribeLandmarks?.();
        unsubscribeLandmarks = onSnapshot(
          query(
            collection(db, "landmarks"),
            where("institutionId", "==", nextInstitutionId),
          ),
          (snapshot) => {
            const rows = snapshot.docs
              .map((item) => ({ id: item.id, ...item.data() }))
              .sort((left, right) =>
                String(left.landmarkName || left.institutionName || left.id).localeCompare(
                  String(right.landmarkName || right.institutionName || right.id),
                ),
              );
            setLandmarks(rows);
            setActiveLandmarkIdState((currentId) => {
              if (rows.some((landmark) => landmark.id === currentId)) return currentId;
              const storedId = readStoredLandmarkId(currentUser.uid, nextInstitutionId);
              return rows.some((landmark) => landmark.id === storedId)
                ? storedId
                : rows[0]?.id || "";
            });
            setError("");
            setLoading(false);
          },
          (snapshotError) => {
            console.error("Unable to load the Curator's landmarks:", snapshotError);
            setError(
              getFirebaseErrorMessage(snapshotError, "Unable to load your landmarks."),
            );
            setLoading(false);
          },
        );
      },
      (snapshotError) => {
        console.error("Unable to load the Curator profile:", snapshotError);
        setLoadedUserId(currentUser.uid);
        setError(getFirebaseErrorMessage(snapshotError, "Unable to load your Curator profile."));
        setLoading(false);
      },
    );

    return () => {
      unsubscribeProfile();
      unsubscribeLandmarks?.();
    };
  }, [currentUser]);

  useEffect(() => {
    if (
      currentUser &&
      loadedUserId === currentUser.uid &&
      institutionId &&
      landmarks.some((landmark) => landmark.id === activeLandmarkId)
    ) {
      storeLandmarkId(currentUser.uid, institutionId, activeLandmarkId);
    }
  }, [activeLandmarkId, currentUser, institutionId, landmarks, loadedUserId]);

  const setActiveLandmarkId = useCallback((nextId) => {
    if (landmarks.some((landmark) => landmark.id === nextId)) {
      setActiveLandmarkIdState(nextId);
    }
  }, [landmarks]);

  const hasCurrentUserData = Boolean(currentUser && loadedUserId === currentUser.uid);
  const visibleLandmarks = useMemo(
    () => hasCurrentUserData ? landmarks : [],
    [hasCurrentUserData, landmarks],
  );
  const visibleInstitutionId = hasCurrentUserData ? institutionId : "";
  const visibleActiveLandmarkId = hasCurrentUserData ? activeLandmarkId : "";
  const activeLandmark =
    visibleLandmarks.find((landmark) => landmark.id === visibleActiveLandmarkId) || null;
  const value = useMemo(() => ({
    institutionId: visibleInstitutionId,
    landmarks: visibleLandmarks,
    activeLandmark,
    activeLandmarkId: visibleActiveLandmarkId,
    setActiveLandmarkId,
    loading: currentUser ? !hasCurrentUserData || loading : false,
    error: hasCurrentUserData ? error : "",
  }), [
    activeLandmark,
    currentUser,
    error,
    hasCurrentUserData,
    loading,
    setActiveLandmarkId,
    visibleActiveLandmarkId,
    visibleInstitutionId,
    visibleLandmarks,
  ]);

  return (
    <ActiveLandmarkContext.Provider value={value}>
      {children}
    </ActiveLandmarkContext.Provider>
  );
}

export function useActiveLandmark() {
  const context = useContext(ActiveLandmarkContext);
  if (!context) {
    throw new Error("useActiveLandmark must be used within an ActiveLandmarkProvider.");
  }
  return context;
}

export function useOptionalActiveLandmark() {
  return useContext(ActiveLandmarkContext);
}
