import React, { useCallback, useEffect, useState } from "react";
import { addDoc, collection, doc, getDoc, getDocs, query, runTransaction, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { db } from "../../lib/firebase";
import { deleteStorageFile, uploadStorageFile } from "../../lib/storageUpload";
import { MapContainer, Marker, TileLayer, useMapEvents } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import commonStyles from "../../components/common/Common.module.css";
import PageHeader from "../../components/common/PageHeader";
import LandmarkDiscussion from "../../components/common/LandmarkDiscussion";
import { getContentScope } from "../../lib/contentScope";
import { evaluateLandmarkReadiness, evaluatePoiReadiness, hasValidCoords, isPoiPublished } from "../../lib/contentQuality";
import { writeAuditLog } from "../../lib/auditLog";
import { syncGeneratedInstitutionTour } from "../../lib/generatedTours";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import { useActiveLandmark } from "../../context/ActiveLandmarkContext";
import { useAuth } from "../../context/AuthContext";
import { HELD_LANDMARK_STATUS, isLandmarkOnHold } from "../../lib/landmarkHold";

const formatHoldDate = (value) => {
  const date = typeof value?.toDate === "function" ? value.toDate() : value instanceof Date ? value : null;
  return date ? date.toLocaleString() : "";
};

const landmarkPinIcon = L.divIcon({
  className: "",
  html: `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="52" viewBox="0 0 44 52" style="filter: drop-shadow(0 3px 4px rgba(0,0,0,.45))">
    <path d="M22 2C10.95 2 2 10.72 2 21.48 2 35.1 22 50 22 50s20-14.9 20-28.52C42 10.72 33.05 2 22 2Z" fill="#f4c542" stroke="#755300" stroke-width="2"/>
    <circle cx="22" cy="21" r="11" fill="#fffaf0"/>
    <path d="M14.5 25.5V18l7.5-4 7.5 4v7.5h-5v-5h-5v5h-5Z" fill="#755300" stroke="#755300" stroke-linejoin="round"/>
    <path d="M20 17.5h4" stroke="#fffaf0" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`,
  iconSize: [44, 52],
  iconAnchor: [22, 50],
  popupAnchor: [0, -46],
});

// Site name, address, and map location are managed by System Admins in Map System.
const adminManagedFieldStyle = { color: "#a8a29e", borderStyle: "dashed", cursor: "default" };

const DEFAULT_CENTER = [10.3157, 123.8854];
const CEBU_BOUNDS = [
  [9.3826, 123.2324],
  [11.35, 124.1],
];

const formatErrorDetail = (error, fallback) => {
  const base = getFirebaseErrorMessage(error, fallback);
  const code = error?.code ? `[${error.code}] ` : "";
  const detail = error?.message && !base.includes(error.message) ? ` (${error.message})` : "";
  return `${code}${base}${detail}`;
};

const PinPlacementEvents = ({ enabled, onPickCoords }) => {
  useMapEvents({
    click: (event) => {
      if (!enabled) return;
      onPickCoords({
        lat: Number(event.latlng.lat.toFixed(6)),
        lng: Number(event.latlng.lng.toFixed(6)),
      });
    },
  });
  return null;
};

const LandmarkManagement = () => {
  const { currentRole } = useAuth();
  const { activeLandmarkId, landmarks: contextLandmarks, setActiveLandmarkId } = useActiveLandmark();
  const [institutionId, setInstitutionId] = useState(null);
  const [landmarks, setLandmarks] = useState([]);
  const [isCreatingLandmark, setIsCreatingLandmark] = useState(false);
  const [pendingCreatedLandmarkId, setPendingCreatedLandmarkId] = useState("");
  const [pois, setPois] = useState([]);
  const [allContent, setAllContent] = useState([]);
  const [selectedLandmarkId, setSelectedLandmarkId] = useState("");
  const [draftCoords, setDraftCoords] = useState(null);
  const [savingPinLocation, setSavingPinLocation] = useState(false);
  const [formStatus, setFormStatus] = useState("Unpublished");
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [requestingHoldReview, setRequestingHoldReview] = useState(false);
  const [form, setForm] = useState({
    name: "",
    description: "",
    address: "",
    dayPassPriceCentavos: "",
    imageUrl: "",
    imageStoragePath: "",
    imageFileName: "",
    imageFileType: "",
  });
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pageError, setPageError] = useState("");
  const [pageNotice, setPageNotice] = useState("");

  useEffect(() => {
    if (!imageFile) {
      setImagePreview("");
      return;
    }

    const previewUrl = URL.createObjectURL(imageFile);
    setImagePreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [imageFile]);

  const loadData = useCallback(async (id) => {
    setLoading(true);
    try {
      const [landmarkSnap, poiSnap, contentSnap] = await Promise.all([
        getDocs(query(collection(db, "landmarks"), where("institutionId", "==", id))),
        getDocs(query(collection(db, "pois"), where("institutionId", "==", id))),
        getDocs(query(collection(db, "content"), where("institutionId", "==", id))),
      ]);
      const landmarkItems = landmarkSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      const poiItems = poiSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      const contentItems = contentSnap.docs.map((item) => ({ id: item.id, ...item.data() }));
      setLandmarks(landmarkItems);
      setPois(poiItems);
      setAllContent(contentItems);
      setPageError("");
    } catch (error) {
      console.error("Unable to load landmark management data:", error);
      setPageError(
        formatErrorDetail(error, "Unable to load landmark data. Check your connection and try again."),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      getAuth(),
      (user) => {
        if (!user) {
          setLoading(false);
          return;
        }
        (async () => {
          try {
            const profile = await getDoc(doc(db, "users", user.uid));
            if (profile.exists() && profile.data().institutionId) {
              const id = profile.data().institutionId;
              setInstitutionId(id);
              await loadData(id);
            } else {
              setPageError("Your account is not linked to an institution. Contact a System Admin.");
              setLoading(false);
            }
          } catch (error) {
            console.error("Unable to initialize landmark management:", error);
            setPageError(
              formatErrorDetail(error, "Unable to load landmark management. Refresh and try again."),
            );
            setLoading(false);
          }
        })();
      },
      (error) => {
        console.error("Unable to check the signed-in user for landmark management:", error);
        setPageError(formatErrorDetail(error, "Unable to verify your sign-in."));
        setLoading(false);
      },
    );
    return unsubscribe;
  }, [loadData]);

  const updateField = (name, value) => setForm((current) => ({ ...current, [name]: value }));

  const selectLandmark = useCallback(
    (landmark) => {
      if (!landmark) return;
      setIsCreatingLandmark(false);
      setSelectedLandmarkId(landmark.id);
      setActiveLandmarkId(landmark.id);
      setFormStatus(landmark.status === "Published" ? "Published" : "Unpublished");
      setDraftCoords(
        hasValidCoords(landmark)
          ? { lat: landmark.lat, lng: landmark.lng }
          : null,
      );
      setPageNotice("");
      setPageError("");
      setForm({
        name: landmark.landmarkName || landmark.institutionName || "",
        description: landmark.info?.description ?? landmark.description ?? "",
        address: landmark.address || "",
        dayPassPriceCentavos:
          Number.isSafeInteger(landmark.dayPassPriceCentavos) && landmark.dayPassPriceCentavos >= 0
            ? String(landmark.dayPassPriceCentavos / 100)
            : "",
        imageUrl: landmark.imageUrl || "",
        imageStoragePath: landmark.imageStoragePath || "",
        imageFileName: landmark.imageFileName || "",
        imageFileType: landmark.imageFileType || "",
      });
      setImageFile(null);
    },
    [setActiveLandmarkId],
  );

  useEffect(() => {
    if (isCreatingLandmark || pendingCreatedLandmarkId ||
      !activeLandmarkId || selectedLandmarkId === activeLandmarkId) return;
    const activeLandmark = landmarks.find((item) => item.id === activeLandmarkId);
    if (activeLandmark) selectLandmark(activeLandmark);
  }, [activeLandmarkId, isCreatingLandmark, landmarks, pendingCreatedLandmarkId, selectLandmark, selectedLandmarkId]);

  // The sidebar's active site decides which site this page shows (effect above). Only fall back
  // to the first site when no active site is known: doing it otherwise raced the effect above on
  // first render and switched the curator's active site whenever they opened Site Details.
  useEffect(() => {
    if (!isCreatingLandmark && !pendingCreatedLandmarkId && !selectedLandmarkId &&
      !activeLandmarkId && landmarks.length > 0) {
      selectLandmark(landmarks[0]);
    }
  }, [activeLandmarkId, isCreatingLandmark, landmarks, pendingCreatedLandmarkId, selectedLandmarkId, selectLandmark]);

  useEffect(() => {
    if (!pendingCreatedLandmarkId ||
      !contextLandmarks.some((landmark) => landmark.id === pendingCreatedLandmarkId)) return;
    setActiveLandmarkId(pendingCreatedLandmarkId);
    setPendingCreatedLandmarkId("");
  }, [contextLandmarks, pendingCreatedLandmarkId, setActiveLandmarkId]);

  const selectedLandmark = landmarks.find((item) => item.id === selectedLandmarkId);
  const targetLandmark =
    isCreatingLandmark ? null : selectedLandmark || landmarks.find((item) => item.id === activeLandmarkId) || null;
  const visibleLandmarks = landmarks.filter((item) => item.id === activeLandmarkId);
  const curatorCannotEditAdminFields =
    currentRole === "institution" && !isCreatingLandmark;

  const beginLandmarkCreation = () => {
    setIsCreatingLandmark(true);
    setSelectedLandmarkId("");
    setDraftCoords(null);
    setFormStatus("Unpublished");
    setImageFile(null);
    setForm({
      name: "",
      description: "",
      address: "",
      dayPassPriceCentavos: "",
      imageUrl: "",
      imageStoragePath: "",
      imageFileName: "",
      imageFileType: "",
    });
    setPageError("");
    setPageNotice("");
  };

  const siteOnHold = isLandmarkOnHold(targetLandmark);

  const requestHoldReview = async () => {
    if (!institutionId || !selectedLandmark || !isLandmarkOnHold(selectedLandmark)) return;
    setRequestingHoldReview(true);
    setPageError("");
    setPageNotice("");
    const landmarkRef = doc(db, "landmarks", selectedLandmark.id);
    const requestedBy = getAuth().currentUser?.uid || null;
    try {
      await runTransaction(db, async (transaction) => {
        const current = await transaction.get(landmarkRef);
        if (!current.exists() || current.data().institutionId !== institutionId || !isLandmarkOnHold(current.data())) {
          throw new Error("This site is no longer on hold. Refresh the page to see its current status.");
        }
        transaction.update(landmarkRef, {
          holdReviewRequestedAt: serverTimestamp(),
          holdReviewRequestedBy: requestedBy,
        });
      });
      setLandmarks((current) =>
        current.map((item) =>
          item.id === selectedLandmark.id
            ? { ...item, holdReviewRequestedAt: new Date(), holdReviewRequestedBy: requestedBy }
            : item,
        ),
      );
      try {
        await writeAuditLog({
          actorId: requestedBy,
          actorRole: "institution",
          action: "landmark.hold_review_requested",
          entityType: "landmark",
          entityId: selectedLandmark.id,
          metadata: { institutionId, landmarkName: selectedLandmark.landmarkName || "" },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Site marked ready for review, but its activity record could not be written:", auditError);
      }
      setPageNotice("Marked ready for review. A System Admin will check the site and reactivate it.");
    } catch (error) {
      console.error("Unable to mark the site ready for review:", error);
      setPageError(formatErrorDetail(error, "Unable to mark this site ready for review."));
    } finally {
      setRequestingHoldReview(false);
    }
  };

  const savedReadiness = evaluateLandmarkReadiness(targetLandmark, { contents: allContent, pois });
  const applyLandmarkPublishStatus = async (nextStatus) => {
    if (!institutionId || !selectedLandmark) {
      setPageError("Select a landmark first.");
      return;
    }

    const normalizedNext = nextStatus === "Published" ? "Published" : "Unpublished";

    if (normalizedNext === "Published" && !savedReadiness.canPublish) {
      setPageError(
        `Cannot publish landmark yet. Missing: ${savedReadiness.missing.join("; ")}.`,
      );
      return;
    }

    setUpdatingStatus(true);
    setPageError("");
    setPageNotice("");
    try {
      const isPublished = normalizedNext === "Published";
      const landmarkRef = doc(db, "landmarks", selectedLandmark.id);
      await runTransaction(db, async (transaction) => {
        const current = await transaction.get(landmarkRef);
        if (!current.exists() || current.data().institutionId !== institutionId) {
          throw new Error("This landmark changed. Refresh before updating its status.");
        }
        if (isPublished && isLandmarkOnHold(current.data())) {
          throw new Error("A System Admin put this site on hold. Only a System Admin can make it visible again.");
        }
        if (isPublished) {
          const landmark = { ...current.data(), id: current.id };
          const readRecords = async (collectionName, ids) => (await Promise.all(
            [...new Set(ids)].map((id) => transaction.get(doc(db, collectionName, id))),
          )).filter((snapshot) => snapshot.exists()).map((snapshot) => ({ ...snapshot.data(), id: snapshot.id }));
          const freshPois = (await readRecords("pois", pois.filter((poi) => poi.landmarkId === landmark.id)
            .map(({ id }) => id))).filter((poi) => poi.institutionId === institutionId);
          const contentIds = [
            ...[landmark, ...freshPois].flatMap(({ contentIds }) => Array.isArray(contentIds) ? contentIds : []),
            ...allContent.filter((item) => item.targetId === landmark.id).map(({ id }) => id),
          ].filter((id) => typeof id === "string" && id && !id.includes("/"));
          const contents = (await readRecords("content", contentIds)).filter((item) => item.institutionId === institutionId);
          const currentReadiness = evaluateLandmarkReadiness(landmark, { contents, pois: freshPois });
          if (!currentReadiness.canPublish) {
            throw new Error(`Cannot publish landmark yet. Missing: ${currentReadiness.missing.join("; ")}.`);
          }
        }
        transaction.update(landmarkRef, {
          status: normalizedNext,
          isPublished,
          publishedAt: isPublished ? serverTimestamp() : null,
          updatedAt: serverTimestamp(),
        });
      });

      setFormStatus(normalizedNext);
      setLandmarks((current) =>
        current.map((item) =>
          item.id === selectedLandmark.id
            ? { ...item, status: normalizedNext, isPublished }
            : item,
        ),
      );

      let tourWarning = "";
      try {
        await syncGeneratedInstitutionTour(institutionId);
      } catch (tourError) {
        console.error("Landmark status updated, but generated tour refresh failed:", tourError);
        tourWarning = " Status updated, but its generated tour could not be refreshed.";
      }

      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: isPublished ? "landmark.published" : "landmark.unpublished",
          entityType: "landmark",
          entityId: selectedLandmark.id,
          metadata: { institutionId, status: normalizedNext, isPublished },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Landmark status updated, but audit log failed:", auditError);
      }

      setPageNotice(
        isPublished
          ? `Landmark "${form.name || selectedLandmark.landmarkName || selectedLandmark.institutionName || "Landmark"}" is now Published.${tourWarning}`
          : `Landmark hidden (Unpublished).${tourWarning}`,
      );
    } catch (error) {
      console.error("Unable to update landmark publish status:", error);
      setPageError(formatErrorDetail(error, "Unable to update landmark status."));
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleSavePinLocation = async () => {
    if (curatorCannotEditAdminFields) {
      setPageError("Only System Admins can move a site's map pin.");
      return;
    }
    if (!institutionId || !selectedLandmarkId || !draftCoords) {
      setPageError("Select a landmark and choose a pin position first.");
      return;
    }
    const lat = Number(draftCoords.lat);
    const lng = Number(draftCoords.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setPageError("Enter valid latitude and longitude coordinates.");
      return;
    }

    setSavingPinLocation(true);
    setPageError("");
    setPageNotice("");
    try {
      await updateDoc(doc(db, "landmarks", selectedLandmarkId), {
        lat,
        lng,
        updatedAt: serverTimestamp(),
      });
      setLandmarks((current) =>
        current.map((item) => (item.id === selectedLandmarkId ? { ...item, lat, lng } : item)),
      );
      let tourWarning = "";
      try {
        await syncGeneratedInstitutionTour(institutionId);
      } catch (tourError) {
        console.error("Pin location saved, but generated tour refresh failed:", tourError);
        tourWarning = " Pin saved, but its generated tour could not be refreshed.";
      }
      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: "landmark.location-updated",
          entityType: "landmark",
          entityId: selectedLandmarkId,
          metadata: { institutionId, lat, lng },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Pin location saved, but audit log failed:", auditError);
      }
      setPageNotice(`Pin position updated to ${lat.toFixed(6)}, ${lng.toFixed(6)}.${tourWarning}`);
    } catch (error) {
      console.error("Unable to update landmark pin position:", error);
      setPageError(formatErrorDetail(error, "Unable to save the new pin location."));
    } finally {
      setSavingPinLocation(false);
    }
  };

  const saveLandmark = async (event) => {
    event.preventDefault();
    const creating = isCreatingLandmark;
    if (!institutionId || (!creating && !selectedLandmarkId)) {
      setPageError("Select a site before saving.");
      return;
    }
    if (creating && (!draftCoords || !hasValidCoords(draftCoords))) {
      setPageError("Choose a map location before creating the site.");
      return;
    }
    const name = form.name.trim();
    const description = form.description.trim();
    const address = form.address.trim();
    if (!description || (!name && !curatorCannotEditAdminFields)) {
      setPageError(
        curatorCannotEditAdminFields ? "Enter a site description." : "Enter both a landmark name and description.",
      );
      return;
    }
    if (
      currentRole === "institution" &&
      !imageFile &&
      !form.imageUrl
    ) {
      setPageError("Upload a landmark picture before continuing setup.");
      return;
    }
    if (currentRole === "institution" && form.dayPassPriceCentavos === "") {
      setPageError("Enter a day-pass price before continuing setup. Enter 0 if the site is free.");
      return;
    }
    if (
      form.dayPassPriceCentavos !== "" &&
      (!Number.isFinite(Number(form.dayPassPriceCentavos)) || Number(form.dayPassPriceCentavos) < 0)
    ) {
      setPageError("Enter a valid day-pass price in pesos.");
      return;
    }

    // Content is linked to the site automatically when it is created in Information Management,
    // so Site Details only reads the site's saved links and never rewrites them.
    const nextReadiness = creating ? null : evaluateLandmarkReadiness(selectedLandmark, {
      contents: allContent,
      pois,
      overrideName: name,
      overrideDescription: description,
      overrideCoords: draftCoords,
    });

    if (!creating && formStatus === "Published" && !nextReadiness.canPublish) {
      setPageError(
        `Cannot save as Published yet. Missing: ${nextReadiness.missing.join("; ")}.`,
      );
      return;
    }

    if (!creating && formStatus === "Published") {
      // A System Admin may have put the site on hold since this page loaded. Saving the old
      // "Published" status would make it visible again, so check before writing.
      let latest;
      try {
        latest = await getDoc(doc(db, "landmarks", selectedLandmarkId));
      } catch (holdCheckError) {
        console.error("Unable to check the site's hold status before saving:", holdCheckError);
        setPageError(formatErrorDetail(holdCheckError, "Unable to check this site's status. Try saving again."));
        return;
      }
      if (isLandmarkOnHold(latest.data())) {
        setFormStatus(HELD_LANDMARK_STATUS);
        setLandmarks((current) =>
          current.map((item) => (item.id === selectedLandmarkId ? { ...item, ...latest.data(), id: item.id } : item)),
        );
        setPageError(
          "A System Admin put this site on hold, so it stays hidden from visitors. Your changes aren't saved yet; save again to keep them.",
        );
        return;
      }
    }

    setSaving(true);
    setPageError("");
    setPageNotice("");
    const previousStoragePath = creating ? "" : form.imageStoragePath;
    let uploadedImage = null;
    let savedLandmarkId = selectedLandmarkId;
    let landmarkSaved = false;
    try {
      uploadedImage = imageFile
        ? await uploadStorageFile(imageFile, `markers/${institutionId}`)
        : null;
      const coordUpdates =
        draftCoords && Number.isFinite(Number(draftCoords.lat)) && Number.isFinite(Number(draftCoords.lng))
          ? { lat: Number(draftCoords.lat), lng: Number(draftCoords.lng) }
          : {};
      if (creating) {
        const institutionSnapshot = await getDoc(doc(db, "institutions", institutionId));
        if (!institutionSnapshot.exists()) {
          throw new Error("The institution record could not be found. Refresh and try again.");
        }
        const institutionName = institutionSnapshot.data().name || institutionSnapshot.data().institutionName || "";
        const createdLandmark = await addDoc(collection(db, "landmarks"), {
          ...coordUpdates,
          institutionId,
          institutionName,
          landmarkName: name,
          description,
          info: { description },
          address,
          dayPassPriceCentavos: form.dayPassPriceCentavos === ""
            ? null
            : Math.round(Number(form.dayPassPriceCentavos) * 100),
          status: "Unpublished",
          isPublished: false,
          publishedAt: null,
          ...(uploadedImage ? {
            imageUrl: uploadedImage.url,
            imageStoragePath: uploadedImage.storagePath,
            imageFileName: uploadedImage.fileName,
            imageFileType: uploadedImage.fileType,
          } : {}),
          contentIds: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        savedLandmarkId = createdLandmark.id;
        landmarkSaved = true;
        setPendingCreatedLandmarkId(createdLandmark.id);
        setSelectedLandmarkId(createdLandmark.id);
      } else {
        const isPublished = formStatus === "Published";
        // Curators never write the admin-managed fields, so a stale form can't undo a System Admin's
        // rename, address change, or pin move.
        const adminManagedUpdates = curatorCannotEditAdminFields
          ? {}
          : { landmarkName: name, address, ...coordUpdates };
        await updateDoc(doc(db, "landmarks", selectedLandmarkId), {
          ...adminManagedUpdates,
          description,
          info: { description },
          dayPassPriceCentavos: form.dayPassPriceCentavos === ""
            ? null
            : Math.round(Number(form.dayPassPriceCentavos) * 100),
          status: formStatus,
          isPublished,
          ...(isPublished ? { publishedAt: serverTimestamp() } : { publishedAt: null }),
          imageUrl: uploadedImage?.url || form.imageUrl,
          imageStoragePath: uploadedImage?.storagePath || form.imageStoragePath,
          imageFileName: uploadedImage?.fileName || form.imageFileName,
          imageFileType: uploadedImage?.fileType || form.imageFileType,
          updatedAt: serverTimestamp(),
        });
        landmarkSaved = true;
      }
      if (uploadedImage && previousStoragePath && previousStoragePath !== uploadedImage.storagePath) {
        try {
          await deleteStorageFile(previousStoragePath);
        } catch (oldFileError) {
          console.error("Unable to delete previous landmark picture:", oldFileError);
        }
      }
    } catch (error) {
      console.error(`Unable to ${creating ? "create" : "save"} site:`, error);
      if (uploadedImage?.storagePath && !landmarkSaved) {
        try {
          await deleteStorageFile(uploadedImage.storagePath);
        } catch (cleanupError) {
          console.error("Unable to clean up the uploaded image after the landmark save failed:", cleanupError);
        }
      }
      setPageError(
        formatErrorDetail(error, "Unable to save the landmark. Check your connection and try again."),
      );
      setSaving(false);
      return;
    }

    const warnings = [];
    try {
      await syncGeneratedInstitutionTour(institutionId);
    } catch (tourError) {
      console.error("Landmark saved, but its generated tour could not be refreshed:", tourError);
      warnings.push("The landmark was saved, but its generated tour could not be refreshed.");
    }
    try {
      await writeAuditLog({
        actorId: getAuth().currentUser?.uid,
        actorRole: "institution",
        action: creating ? "landmark.created" : "landmark.updated",
        entityType: "landmark",
        entityId: savedLandmarkId,
        metadata: {
          institutionId,
          name,
          status: creating ? "Unpublished" : formStatus,
          ...(uploadedImage ? { imageFileName: uploadedImage.fileName } : {}),
        },
        throwOnFailure: true,
      });
    } catch (error) {
      console.error("Landmark saved, but its audit record could not be written:", error);
      warnings.push("Its activity record could not be written.");
    }
    try {
      setForm((current) => ({
        ...current,
        name,
        description,
        address,
        ...(uploadedImage
          ? {
              imageUrl: uploadedImage.url,
              imageStoragePath: uploadedImage.storagePath,
              imageFileName: uploadedImage.fileName,
              imageFileType: uploadedImage.fileType,
            }
          : {}),
      }));
      setImageFile(null);
      await loadData(institutionId);
      if (creating) setIsCreatingLandmark(false);
    } finally {
      setSaving(false);
    }
    if (warnings.length) setPageError(warnings.join(" "));
    else setPageNotice(creating ? "Site created as Unpublished." : "Landmark saved.");
  };

  const activePinCoords =
    draftCoords && Number.isFinite(Number(draftCoords.lat)) && Number.isFinite(Number(draftCoords.lng))
      ? [Number(draftCoords.lat), Number(draftCoords.lng)]
      : hasValidCoords(selectedLandmark)
        ? [selectedLandmark.lat, selectedLandmark.lng]
        : DEFAULT_CENTER;

  const landmarkPois = targetLandmark
    ? pois.filter((poi) => poi.landmarkId === targetLandmark.id)
    : [];
  const activeContentIds = Array.isArray(targetLandmark?.contentIds) ? targetLandmark.contentIds : [];
  const linkedContentItems = activeContentIds
    .map((id) => allContent.find((item) => item.id === id))
    .filter(Boolean);
  const publishedContentCount = linkedContentItems.filter(
    (item) => item.status === "Published",
  ).length;

  const currentEffectiveStatus = targetLandmark?.status === "Published" ? "Published" : "Unpublished";

  if (loading) return <div style={{ padding: 20, color: "#fff" }}>Loading landmarks...</div>;

  return (
    <div style={{ maxWidth: 1400, margin: "0 auto", padding: "28px 24px", color: "#ccc" }}>
      <PageHeader
        eyebrow="Experience design"
        title="Site Details"
        description="Review your site’s name, visitor overview, map location, and publishing status."
      />
      {institutionId && currentRole !== "institution" && (
        <div style={{ display: "flex", justifyContent: "flex-end", margin: "14px 0" }}>
          {isCreatingLandmark ? (
            <button
              type="button"
              className={commonStyles.btnOutline}
              disabled={saving}
              onClick={() => {
                setIsCreatingLandmark(false);
                const activeLandmark = landmarks.find((item) => item.id === activeLandmarkId);
                if (activeLandmark) selectLandmark(activeLandmark);
              }}
            >
              Cancel new site
            </button>
          ) : (
            <button
              type="button"
              className={commonStyles.btnPrimary}
              disabled={saving || savingPinLocation || updatingStatus}
              onClick={beginLandmarkCreation}
            >
              Add site
            </button>
          )}
        </div>
      )}
      {pageError && (
        <div role="alert" style={{ color: "#fbbf24", marginBottom: 16 }}>
          {pageError}
        </div>
      )}
      {pageNotice && (
        <div role="status" style={{ color: "#4ade80", marginBottom: 16 }}>
          {pageNotice}
        </div>
      )}

      {/* PROMINENT LANDMARK PUBLISH / UNPUBLISH CONTROL */}
      {targetLandmark && (
        <section
          aria-label="Landmark publish status"
          style={{
            marginBottom: 22,
            padding: "18px 22px",
            borderRadius: 14,
            background:
              currentEffectiveStatus === "Published"
                ? "rgba(74, 222, 128, 0.07)"
                : "rgba(251, 191, 36, 0.07)",
            border:
              currentEffectiveStatus === "Published"
                ? "1px solid rgba(74, 222, 128, 0.35)"
                : "1px solid rgba(251, 191, 36, 0.35)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxWidth: 820 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: "0.06em", color: "#a8a29e" }}>
                Site visibility
              </span>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  padding: "3px 10px",
                  borderRadius: 999,
                  background: siteOnHold
                    ? "rgba(248,113,113,0.18)"
                    : currentEffectiveStatus === "Published" ? "rgba(74,222,128,0.18)" : "rgba(251,191,36,0.18)",
                  color: siteOnHold ? "#f87171" : currentEffectiveStatus === "Published" ? "#4ade80" : "#fbbf24",
                  border: `1px solid ${siteOnHold ? "#f87171" : currentEffectiveStatus === "Published" ? "#4ade80" : "#fbbf24"}`,
                }}
              >
                {siteOnHold ? "ON HOLD" : currentEffectiveStatus === "Published" ? "PUBLISHED" : "NOT PUBLISHED"}
              </span>
            </div>

            <div style={{ fontSize: 16, fontWeight: 600, color: "#fff" }}>
              {targetLandmark.landmarkName || targetLandmark.institutionName || "Selected Landmark"}
            </div>

            {siteOnHold && (
              <div
                role="note"
                style={{
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid rgba(248, 113, 113, 0.45)",
                  background: "rgba(248, 113, 113, 0.08)",
                  color: "#fecaca",
                  fontSize: 13.5,
                  lineHeight: 1.5,
                }}
              >
                <strong>A System Admin put this site on hold.</strong>
                {targetLandmark.holdReason && (
                  <span style={{ display: "block", marginTop: 4 }}>Their note: {targetLandmark.holdReason}</span>
                )}
                <span style={{ display: "block", marginTop: 4 }}>
                  Visitors can&apos;t see it, but you and your Model Creator can still open it on your phones for
                  testing. Make the changes, then mark it ready for review. Only a System Admin can make it visible again.
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 8 }}>
                  <button
                    type="button"
                    className={commonStyles.btnOutline}
                    disabled={requestingHoldReview || !selectedLandmarkId}
                    onClick={requestHoldReview}
                  >
                    {requestingHoldReview
                      ? "Sending..."
                      : targetLandmark.holdReviewRequestedAt ? "Mark ready again" : "Mark ready for review"}
                  </button>
                  {targetLandmark.holdReviewRequestedAt && (
                    <small style={{ color: "#86efac" }}>
                      Marked ready {formatHoldDate(targetLandmark.holdReviewRequestedAt)}. Waiting for a System Admin.
                    </small>
                  )}
                </div>
              </div>
            )}

            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 13 }}>
              <span style={{ color: savedReadiness.hasInfo ? "#4ade80" : "#f87171" }}>
                {savedReadiness.hasInfo ? "✓ Site name, overview, and map location" : "✕ Site name, overview, or map location missing"}
              </span>
              <span style={{ color: savedReadiness.hasLandmarkInformation ? "#4ade80" : "#f87171" }}>
                {savedReadiness.hasLandmarkInformation ? "✓ Whole-site information" : "✕ Whole-site information missing"}
              </span>
              <span style={{ color: savedReadiness.hasLandmarkQuiz ? "#4ade80" : "#f87171" }}>
                {savedReadiness.hasLandmarkQuiz ? "✓ Whole-site quiz" : "✕ Whole-site quiz missing"}
              </span>
              <span style={{ color: savedReadiness.hasLandmarkFunFact ? "#4ade80" : "#f87171" }}>
                {savedReadiness.hasLandmarkFunFact ? "✓ Whole-site Fun Fact" : "✕ Whole-site Fun Fact missing"}
              </span>
              <span style={{ color: savedReadiness.hasLandmarkVR ? "#4ade80" : "#f87171" }}>
                {savedReadiness.hasLandmarkVR ? "✓ Model Creator 3D experience" : "✕ Model Creator 3D experience missing"}
              </span>
              <span style={{ color: savedReadiness.hasCompletePoi ? "#4ade80" : "#f87171" }}>
                {savedReadiness.hasCompletePoi ? "✓ All points of interest published and complete" : "✕ Unpublished or incomplete points of interest"}
              </span>
            </div>

            {!savedReadiness.canPublish && (
              <small style={{ color: "#fbbf24", fontSize: 12.5 }}>
                Publishing this site requires its details, whole-site Information + Quiz + Fun Fact, an approved Model Creator 3D experience, and every point of interest to be published and complete. Still needed:{" "}
                {savedReadiness.missing.join("; ")}.
              </small>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {currentEffectiveStatus === "Published" ? (
              <button
                type="button"
                className={commonStyles.btnOutline}
                disabled={!selectedLandmarkId || updatingStatus || saving || currentRole === "institution"}
                onClick={() => applyLandmarkPublishStatus("Unpublished")}
              >
                {updatingStatus ? "Updating..." : "Unpublish / Hide"}
              </button>
            ) : (
              <button
                type="button"
                className={commonStyles.btnPrimary}
                disabled={!selectedLandmarkId || updatingStatus || saving || !savedReadiness.canPublish || siteOnHold}
                onClick={() => applyLandmarkPublishStatus("Published")}
                title={
                  siteOnHold
                    ? "On hold: only a System Admin can make this site visible again."
                    : savedReadiness.canPublish
                      ? "Publish this landmark to Firestore"
                      : `Missing: ${savedReadiness.missing.join("; ")}`
                }
              >
                {updatingStatus ? "Validating..." : "Validate and publish site"}
              </button>
            )}
          </div>
        </section>
      )}

      <p style={{ color: "#999", margin: "0 0 20px", fontSize: 14 }}>
        {curatorCannotEditAdminFields
          ? "Review this site’s details, attach published visitor information, and set its day-pass price."
          : "Review this site’s details, attach published visitor information, set its day-pass price, and adjust its map location."}
      </p>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 460px), 1fr))",
          gap: 20,
          alignItems: "start",
        }}
      >
        <form
          onSubmit={saveLandmark}
          className={commonStyles.contentCard}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 14,
            padding: 22,
            borderRadius: 14,
            border: "1px solid #39352c",
          }}
        >
          <h2 style={{ color: "#f3d16f", fontSize: 19, margin: 0 }}>
            {isCreatingLandmark ? "Create site" : "Site details"}
          </h2>
          {isCreatingLandmark && (
            <p style={{ color: "#aaa", margin: 0, fontSize: 13 }}>
              New sites are saved as Unpublished. Choose their map location before saving.
            </p>
          )}
          {landmarks.length > 1 && (
            <small style={{ color: "#aaa" }}>
              Active site: {selectedLandmark?.landmarkName || selectedLandmark?.institutionName || "None"}.
            </small>
          )}

          {curatorCannotEditAdminFields && (
            <p style={{ color: "#a8a29e", margin: 0, fontSize: 13 }}>
              The site name, address, and map location are set by your System Admin. Contact them if any of
              these need to change.
            </p>
          )}
          <input
            className={commonStyles.formControl}
            placeholder="Site name"
            value={form.name}
            onChange={(e) => updateField("name", e.target.value)}
            readOnly={curatorCannotEditAdminFields}
            style={curatorCannotEditAdminFields ? adminManagedFieldStyle : undefined}
            aria-label="Site name"
            required
          />
          <label htmlFor="landmark-description" style={{ color: "#fff", display: "grid", gap: 6 }}>
            Site description {currentRole === "institution" && <span style={{ color: "#f3d16f" }}>Required for setup</span>}
            <textarea
              id="landmark-description"
              className={commonStyles.formControl}
              placeholder="Short overview for visitors"
              rows={3}
              value={form.description}
              onChange={(e) => updateField("description", e.target.value)}
              aria-label="Short overview for visitors"
            />
          </label>
          <label htmlFor="landmark-address" style={{ color: "#fff", display: "grid", gap: 6 }}>
            {curatorCannotEditAdminFields ? "Address or location" : "Address or location (optional)"}
            <input
              id="landmark-address"
              className={commonStyles.formControl}
              type="text"
              placeholder={curatorCannotEditAdminFields ? "No address set" : "e.g. 123 Main Street, Cebu City"}
              value={form.address}
              onChange={(event) => updateField("address", event.target.value)}
              readOnly={curatorCannotEditAdminFields}
              style={curatorCannotEditAdminFields ? adminManagedFieldStyle : undefined}
            />
          </label>
          <label htmlFor="landmark-day-pass-price" style={{ color: "#fff", display: "grid", gap: 6 }}>
            Day-pass price (₱) {currentRole === "institution" && <span style={{ color: "#f3d16f" }}>Required for setup</span>}
            <input
              id="landmark-day-pass-price"
              className={commonStyles.formControl}
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              placeholder="e.g. 150.00"
              value={form.dayPassPriceCentavos}
              onChange={(e) => updateField("dayPassPriceCentavos", e.target.value)}
            />
            <small style={{ color: "#888", fontWeight: 400 }}>
              Enter the full price for one day in Philippine pesos. Enter 0 if the site is free.
            </small>
          </label>

          <div style={{ padding: 12, borderRadius: 10, background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.07)" }}>
            <label htmlFor="landmark-image" style={{ color: "#fff", display: "block", marginBottom: 6 }}>
              Landmark picture {currentRole === "institution" && <span style={{ color: "#f3d16f" }}>Required for setup</span>}
            </label>
            <input
              id="landmark-image"
              key={selectedLandmarkId}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
                  setPageError("Choose a PNG, JPG, or WEBP landmark picture.");
                  event.target.value = "";
                  return;
                }
                if (file.size > 10 * 1024 * 1024) {
                  setPageError("Landmark pictures must be 10 MB or smaller.");
                  event.target.value = "";
                  return;
                }
                setImageFile(file);
                setPageError("");
              }}
              style={{ color: "#ccc" }}
            />
            <small style={{ display: "block", color: "#888", marginTop: 6 }}>
              PNG, JPG, or WEBP, max 10 MB. Uploads when you click Save Landmark.
            </small>
            {imageFile && (
              <small style={{ display: "block", color: "#4ade80", marginTop: 4 }}>
                Selected: {imageFile.name}
              </small>
            )}
            {!imageFile && form.imageFileName && (
              <small style={{ display: "block", color: "#888", marginTop: 4 }}>
                Current picture: {form.imageFileName}
              </small>
            )}
            {(imagePreview || form.imageUrl) && (
              <img
                src={imagePreview || form.imageUrl}
                alt="Landmark picture preview"
                style={{
                  display: "block",
                  width: "100%",
                  maxHeight: 150,
                  objectFit: "contain",
                  marginTop: 10,
                  borderRadius: 6,
                  background: "#111",
                }}
              />
            )}
          </div>

          <div style={{ padding: 12, borderRadius: 10, background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.07)" }}>
            <label style={{ color: "#fff", display: "block", marginBottom: 6 }}>
              {isCreatingLandmark
                ? "Pin Location (click the map to place the new site)"
                : currentRole === "institution"
                  ? "Map location (set by your System Admin)"
                  : "Pin Location (drag pin or click map anytime)"}
            </label>
            <MapContainer
              key={selectedLandmarkId ? `pin-${selectedLandmarkId}` : "pin-unselected"}
              center={activePinCoords}
              zoom={15}
              maxBounds={CEBU_BOUNDS}
              style={{ height: 220, width: "100%", borderRadius: 8 }}
            >
              <TileLayer
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                attribution="&copy; OpenStreetMap"
              />
              <PinPlacementEvents
                enabled={currentRole !== "institution" && Boolean(selectedLandmarkId || isCreatingLandmark)}
                onPickCoords={(coords) => setDraftCoords(coords)}
              />
              {(selectedLandmarkId || (isCreatingLandmark && draftCoords)) && (
                <Marker
                  position={activePinCoords}
                  icon={landmarkPinIcon}
                  draggable={currentRole !== "institution"}
                  eventHandlers={{
                    dragend: (event) => {
                      const latlng = event.target.getLatLng();
                      setDraftCoords({
                        lat: Number(latlng.lat.toFixed(6)),
                        lng: Number(latlng.lng.toFixed(6)),
                      });
                    },
                  }}
                />
              )}
            </MapContainer>
            {(selectedLandmarkId || isCreatingLandmark) && draftCoords && (
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                  marginTop: 8,
                }}
              >
                <small style={{ color: "#aaa" }}>
                  {Number(draftCoords.lat).toFixed(6)}, {Number(draftCoords.lng).toFixed(6)}
                </small>
                {currentRole === "institution" ? (
                  <small style={{ color: "#a8a29e" }}>Location set by your System Admin.</small>
                ) : isCreatingLandmark ? (
                  <small style={{ color: "#f3d16f" }}>Location will be saved with the new site.</small>
                ) : (
                  <button
                    type="button"
                    className={commonStyles.btnOutline}
                    disabled={saving || savingPinLocation}
                    onClick={handleSavePinLocation}
                  >
                    {savingPinLocation ? "Saving pin..." : "Save Pin Position"}
                  </button>
                )}
              </div>
            )}
            {currentRole === "institution" && selectedLandmarkId && !draftCoords && (
              <small role="alert" style={{ display: "block", marginTop: 8, color: "#fbbf24" }}>
                No map location is set. Ask your System Admin to add the landmark location before continuing setup.
              </small>
            )}
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 10,
              paddingTop: 6,
            }}
          >
            <small style={{ color: "#888" }}>
              {isCreatingLandmark
                ? "Creates an Unpublished site record in landmarks."
                : "Saves landmark status, info, image, and content links."}
            </small>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {selectedLandmarkId && !isCreatingLandmark && (
                <button
                  type="button"
                  className={commonStyles.btnOutline}
                  disabled={saving || savingPinLocation || updatingStatus}
                  onClick={() => selectLandmark(selectedLandmark)}
                >
                  Reload Landmark
                </button>
              )}
              <button
                type="submit"
                className={commonStyles.btnPrimary}
                disabled={saving || savingPinLocation || updatingStatus ||
                  (isCreatingLandmark ? !draftCoords : !selectedLandmarkId)}
              >
                {saving ? "Saving..." : isCreatingLandmark ? "Create Unpublished Site" : "Save Landmark"}
              </button>
            </div>
          </div>
        </form>

        <div
          className={commonStyles.contentCard}
          style={{
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            width: "100%",
            boxSizing: "border-box",
            padding: 20,
            borderRadius: 14,
            border: "1px solid #39352c",
          }}
        >
          <h2 style={{ color: "#f3d16f", fontSize: 19, marginTop: 0, marginBottom: 6 }}>
            Site and point-of-interest summary
          </h2>
          <p style={{ color: "#999", fontSize: 13, marginTop: 0, marginBottom: 16 }}>
            See which points of interest and whole-site information are currently linked to{" "}
            <strong style={{ color: "#fff" }}>
              {targetLandmark?.landmarkName || targetLandmark?.institutionName || "your site"}
            </strong>
            .
          </p>

          {!targetLandmark ? (
            <p style={{ color: "#888", fontSize: 13 }}>No site available yet.</p>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                  gap: 8,
                }}
              >
                <div style={{ padding: 9, borderRadius: 8, background: "#141210", border: "1px solid #2e2a24" }}>
                  <div style={{ fontSize: 11, color: "#a8a29e" }}>Points of Interest</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: "#f3d16f", marginTop: 4 }}>
                    {landmarkPois.length}
                  </div>
                </div>
                <div style={{ padding: 12, borderRadius: 10, background: "#141210", border: "1px solid #2e2a24" }}>
                  <div style={{ fontSize: 11, color: "#a8a29e" }}>Assigned Content</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: "#fff", marginTop: 4 }}>
                    {linkedContentItems.length}
                  </div>
                </div>
                <div style={{ padding: 12, borderRadius: 10, background: "#141210", border: "1px solid #2e2a24" }}>
                  <div style={{ fontSize: 11, color: "#a8a29e" }}>Published Items</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: "#4ade80", marginTop: 4 }}>
                    {publishedContentCount}
                  </div>
                </div>
              </div>

              <div style={{ padding: 10, borderRadius: 8, background: "#141210", border: "1px solid #2e2a24" }}>
                <h3 style={{ color: "#fff", fontSize: 14, margin: "0 0 8px" }}>
                  Points of Interest at this site ({landmarkPois.length})
                </h3>
                {landmarkPois.length === 0 ? (
                  <p style={{ color: "#888", fontSize: 13, margin: 0 }}>
                    No points of interest yet. Add and publish one in <strong>Points of Interest</strong>.
                  </p>
                ) : (
                  <ul style={{ margin: 0, paddingLeft: 18, color: "#d6d3d1", fontSize: 13, lineHeight: 1.6 }}>
                    {landmarkPois.map((poi) => {
                      const poiComplete = evaluatePoiReadiness(poi.contentIds, allContent).canPublish;
                      return (
                        <li key={poi.id}>
                          <strong style={{ color: "#fff" }}>{poi.name || "Unnamed point of interest"}</strong>
                          <span style={{ color: isPoiPublished(poi) ? "#4ade80" : "#fbbf24", fontSize: 12, marginLeft: 6 }}>
                            · {isPoiPublished(poi) ? "Published" : "Unpublished"}
                          </span>
                          <span style={{ color: poiComplete ? "#4ade80" : "#fbbf24", fontSize: 12, marginLeft: 6 }}>
                            · {poiComplete ? "Information complete" : "Needs Information, Quiz & Fun Fact"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div style={{ padding: 10, borderRadius: 8, background: "#141210", border: "1px solid #2e2a24" }}>
                <h3 style={{ color: "#fff", fontSize: 14, margin: "0 0 8px" }}>
                  Whole-site information ({linkedContentItems.length})
                </h3>
                {linkedContentItems.length === 0 ? (
                  <p style={{ color: "#888", fontSize: 13, margin: 0 }}>
                    No information is linked to this site yet. Choose the whole-site items above and save.
                  </p>
                ) : (
                  <ul style={{ margin: 0, paddingLeft: 18, color: "#d6d3d1", fontSize: 13, lineHeight: 1.6 }}>
                    {linkedContentItems.map((item) => {
                      const isPub = item.status === "Published";
                      return (
                        <li key={item.id}>
                          <strong style={{ color: "#fff" }}>{item.title}</strong>{" "}
                          <span style={{ color: "#a8a29e" }}>({item.type} · {getContentScope(item)})</span>{" "}
                          <span
                            style={{
                              color: isPub ? "#4ade80" : "#fbbf24",
                              fontSize: 12,
                              marginLeft: 4,
                            }}
                          >
                            · {isPub ? "Published" : item.status || "Unpublished"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div
        style={{
          marginTop: 24,
          padding: 20,
          background: "#1a1714",
          borderRadius: 12,
          border: "1px solid #39352c",
        }}
      >
        <h3 style={{ color: "#f3d16f", marginTop: 0, marginBottom: 12 }}>Sites for this institution</h3>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 16 }}>
          {visibleLandmarks.map((landmark) => {
            const isPub = landmark.status === "Published";
            return (
              <div
                key={landmark.id}
                style={{
                  padding: 16,
                  borderRadius: 12,
                  border: "1px solid #39352c",
                  background: "#141210",
                  transition: "all 0.2s ease",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 8 }}>
                  <h4 style={{ color: "#fff", margin: 0, fontSize: 16 }}>
                    {landmark.landmarkName || landmark.institutionName}
                  </h4>
                  <span
                    style={{
                      color: isPub ? "#4ade80" : "#fbbf24",
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {isPub ? "Published" : "Unpublished"}
                  </span>
                </div>
                {(landmark.info?.description || landmark.description) && (
                  <p style={{ color: "#a8a29e", fontSize: 13, margin: "0 0 10px", lineHeight: 1.45 }}>
                    {landmark.info?.description || landmark.description}
                  </p>
                )}
                {landmark.address && (
                  <p style={{ color: "#d4c6a2", fontSize: 13, margin: "0 0 10px", overflowWrap: "anywhere" }}>
                    <strong>Address:</strong> {landmark.address}
                  </p>
                )}
                <div style={{ color: "#888", fontSize: 12, marginBottom: 10 }}>
                  {landmark.contentIds?.length || 0} content items linked
                </div>
                <div style={{ marginTop: 12, width: "100%" }}>
                  <LandmarkDiscussion
                    institutionId={institutionId}
                    landmarkId={landmark.id}
                    landmarkName={landmark.landmarkName || landmark.institutionName}
                  />
                </div>
              </div>
            );
          })}
          {landmarks.length === 0 && (
            <div style={{ gridColumn: "1 / -1", textAlign: "center", color: "#888", padding: 32 }}>
              No landmarks created yet.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default LandmarkManagement;
