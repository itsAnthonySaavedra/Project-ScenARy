/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { collection, onSnapshot, query, where } from "firebase/firestore";
import { db } from "../lib/firebase";
import { getFirebaseErrorMessage } from "../lib/firebaseErrorMessage";
import { getLandmarkOnboardingStatus } from "../lib/curatorOnboarding";
import { useActiveLandmark } from "./ActiveLandmarkContext";

const CuratorSetupContext = createContext(null);

export function CuratorSetupProvider({ children }) {
  const { institutionId, landmarks, activeLandmarkId, setActiveLandmarkId } = useActiveLandmark();
  const [contents, setContents] = useState([]);
  const [pois, setPois] = useState([]);
  const [floorPlans, setFloorPlans] = useState([]);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [readyKey, setReadyKey] = useState("");
  const [errorState, setErrorState] = useState({ key: "", message: "" });

  useEffect(() => {
    if (!institutionId) return undefined;

    const subscriptionKey = `${institutionId}:${reloadVersion}`;
    const initialSnapshots = new Set();
    const markReady = (key) => {
      initialSnapshots.add(key);
      if (initialSnapshots.size === 3) {
        setReadyKey(subscriptionKey);
        setErrorState({ key: subscriptionKey, message: "" });
      }
    };
    const handleError = (label, snapshotError) => {
      console.error(`Unable to load Curator setup ${label}:`, snapshotError);
      setErrorState({
        key: subscriptionKey,
        message: getFirebaseErrorMessage(snapshotError, `Unable to load setup ${label}.`),
      });
    };

    const unsubscribeContents = onSnapshot(
      query(collection(db, "content"), where("institutionId", "==", institutionId)),
      (snapshot) => {
        setContents(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        markReady("contents");
      },
      (snapshotError) => handleError("content", snapshotError),
    );
    const unsubscribePois = onSnapshot(
      query(collection(db, "pois"), where("institutionId", "==", institutionId)),
      (snapshot) => {
        setPois(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        markReady("pois");
      },
      (snapshotError) => handleError("Points of Interest", snapshotError),
    );
    const unsubscribeFloorPlans = onSnapshot(
      query(
        collection(db, "landmarkFloorPlans"),
        where("institutionId", "==", institutionId),
      ),
      (snapshot) => {
        setFloorPlans(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        markReady("floor plans");
      },
      (snapshotError) => handleError("floor plans", snapshotError),
    );

    return () => {
      unsubscribeContents();
      unsubscribePois();
      unsubscribeFloorPlans();
    };
  }, [institutionId, reloadVersion]);

  const subscriptionKey = institutionId ? `${institutionId}:${reloadVersion}` : "";
  const isLoadedForCurrentInstitution = Boolean(subscriptionKey && readyKey === subscriptionKey);
  const error = errorState.key === subscriptionKey ? errorState.message : "";
  const loading = Boolean(subscriptionKey && !isLoadedForCurrentInstitution && !error);
  const currentContents = useMemo(
    () => isLoadedForCurrentInstitution ? contents : [],
    [contents, isLoadedForCurrentInstitution],
  );
  const currentPois = useMemo(
    () => isLoadedForCurrentInstitution ? pois : [],
    [isLoadedForCurrentInstitution, pois],
  );
  const currentFloorPlans = useMemo(
    () => isLoadedForCurrentInstitution ? floorPlans : [],
    [floorPlans, isLoadedForCurrentInstitution],
  );
  const progress = useMemo(
    () => landmarks.map((landmark) => ({
      landmark,
      ...getLandmarkOnboardingStatus({
        landmark,
        contents: currentContents,
        pois: currentPois,
        floorPlan: currentFloorPlans.find((item) => item.landmarkId === landmark.id) || null,
      }),
    })),
    [currentContents, currentFloorPlans, currentPois, landmarks],
  );
  const incompleteProgress = progress.filter((item) => !item.complete);
  const lockedLandmarkProgress =
    incompleteProgress.find((item) => item.landmark.id === activeLandmarkId) ||
    incompleteProgress[0] ||
    null;

  useEffect(() => {
    if (lockedLandmarkProgress && lockedLandmarkProgress.landmark.id !== activeLandmarkId) {
      setActiveLandmarkId(lockedLandmarkProgress.landmark.id);
    }
  }, [activeLandmarkId, lockedLandmarkProgress, setActiveLandmarkId]);

  const retry = useCallback(() => {
    setReloadVersion((version) => version + 1);
  }, []);
  const value = useMemo(() => ({
    contents: currentContents,
    pois: currentPois,
    floorPlans: currentFloorPlans,
    progress,
    locked: incompleteProgress.length > 0,
    blocked: !loading && !error && landmarks.length === 0,
    loading,
    error,
    retry,
    lockedLandmarkProgress,
  }), [
    currentContents,
    currentFloorPlans,
    currentPois,
    error,
    incompleteProgress.length,
    landmarks.length,
    loading,
    lockedLandmarkProgress,
    progress,
    retry,
  ]);

  return (
    <CuratorSetupContext.Provider value={value}>
      {children}
    </CuratorSetupContext.Provider>
  );
}

export function useCuratorSetup() {
  const context = useContext(CuratorSetupContext);
  if (!context) {
    throw new Error("useCuratorSetup must be used within a CuratorSetupProvider.");
  }
  return context;
}
