import React, { useCallback, useEffect, useRef, useState } from "react";
import { collection, addDoc, getDocs, onSnapshot, query, where, serverTimestamp, doc, getDoc, updateDoc, deleteField, writeBatch } from "firebase/firestore";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { QRCodeCanvas } from "qrcode.react";
import { Link, useSearchParams } from "react-router-dom";
import commonStyles from "../../components/common/Common.module.css";
import tableStyles from "../../components/common/Tables.module.css";
import PageHeader from "../../components/common/PageHeader";
import PoiContentModal from "../../components/common/PoiContentModal";
import ContentPreview from "../../components/common/ContentPreview";
import Modal from "../../components/common/Modal";
import { db } from "../../lib/firebase";
import { getContentScope } from "../../lib/contentScope";
import {
  getContentAssignmentLimitError,
  MODEL_CONTENT_TYPE,
  normalizeContentType,
} from "../../lib/contentTypes";
import {
  evaluateLandmarkReadiness,
  evaluatePoiReadiness,
  isContentReady,
  isPoiReadyForFloorPlan,
  isPoiPublished,
  getNextRequiredContentType,
} from "../../lib/contentQuality";
import { writeAuditLog } from "../../lib/auditLog";
import { deleteStorageFile, uploadStorageFile } from "../../lib/storageUpload";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import { useOptionalActiveLandmark } from "../../context/ActiveLandmarkContext";
import { findOtherPoiAssignment } from "../../lib/poiContentAssignments";
import { getPoiPublishBlockers } from "../../lib/poiPublishing";
import { findStoragePaths } from "../../lib/landmarkAttachments";

const getPoiPublishStatus = (poi) => isPoiPublished(poi) ? "Published" : "Unpublished";

const POIManagement = ({ adminMode = false }) => {
  const activeLandmarkContext = useOptionalActiveLandmark();
  const activeLandmarkId = adminMode ? "" : activeLandmarkContext?.activeLandmarkId || "";
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedEditPoiId = searchParams.get("edit") || "";
  const [institutionId, setInstitutionId] = useState(null);
  const [institutions, setInstitutions] = useState([]);
  const [landmarks, setLandmarks] = useState([]);
  const [pois, setPois] = useState([]);
  const [contents, setContents] = useState([]);
  const [selectedContentIds, setSelectedContentIds] = useState([]);
  const [selectedPoiId, setSelectedPoiId] = useState(null);
  const [poiContentDraft, setPoiContentDraft] = useState(null);
  const [previewContent, setPreviewContent] = useState(null);
  const [form, setForm] = useState({
    institutionId: "",
    landmarkId: "",
    name: "",
    status: "Unpublished",
    qrCode: "",
    imageUrl: "",
    imageStoragePath: "",
    imageFileName: "",
    imageFileType: "",
    markerImageUrl: "",
    markerStoragePath: "",
    markerFileName: "",
    markerWidthMeters: "",
  });
  const availableContent = contents.filter((item) =>
    getContentScope(item) === "POI" &&
    (adminMode || ["Information", "Fun Fact", "Quiz"].includes(normalizeContentType(item.type))) &&
    !findOtherPoiAssignment(item, pois, selectedPoiId || ""),
  );
  const [imageFile, setImageFile] = useState(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState("");
  const [removeImage, setRemoveImage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [poiLoadError, setPoiLoadError] = useState("");
  const [contentLoadError, setContentLoadError] = useState("");
  const [publishingPoiId, setPublishingPoiId] = useState("");
  const [pendingPoiRemoval, setPendingPoiRemoval] = useState(null);
  const [removingPoi, setRemovingPoi] = useState(false);
  const [poiRemovalError, setPoiRemovalError] = useState("");
  const poiLoadVersion = useRef(0);
  const handledEditRoute = useRef("");
  const imageInputRef = useRef(null);

  useEffect(() => {
    if (!imageFile) {
      setImagePreviewUrl("");
      return undefined;
    }
    const previewUrl = URL.createObjectURL(imageFile);
    setImagePreviewUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [imageFile]);

  const loadData = useCallback(async (id) => {
    const version = ++poiLoadVersion.current;
    setPoiLoadError("");
    setLoading(true);
    if (!id) {
      setLandmarks([]);
      setPois([]);
      setContents([]);
      setLoading(false);
      return;
    }
    try {
      const [landmarkSnap, poiSnap] = await Promise.all([
        getDocs(query(collection(db, "landmarks"), where("institutionId", "==", id))),
        getDocs(query(collection(db, "pois"), where("institutionId", "==", id))),
      ]);
      if (version !== poiLoadVersion.current) return;
      setLandmarks(landmarkSnap.docs.map((item) => ({ ...item.data(), id: item.id })));
      setPois(poiSnap.docs.map((item) => ({ ...item.data(), id: item.id })));
      setFormError("");
    } catch (error) {
      if (version !== poiLoadVersion.current) return;
      console.error("Unable to load POI management data:", error);
      setPoiLoadError(
        getFirebaseErrorMessage(error, "Unable to load points of interest. Check your connection and try again."),
      );
    } finally {
      if (version === poiLoadVersion.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!institutionId) {
      setContents([]);
      setContentLoadError("");
      return undefined;
    }

    setContentLoadError("");
    return onSnapshot(
      query(collection(db, "content"), where("institutionId", "==", institutionId)),
      (snapshot) => {
        setContents(snapshot.docs.map((item) => ({ ...item.data(), id: item.id })));
        setContentLoadError("");
      },
      (error) => {
        console.error("Unable to receive live POI content updates:", error);
        setContentLoadError(
          getFirebaseErrorMessage(error, "Unable to refresh point-of-interest content. Retry loading points of interest."),
        );
      },
    );
  }, [institutionId]);

  useEffect(() => onAuthStateChanged(getAuth(), async (user) => {
    if (!user) {
      setInstitutionId(null);
      await loadData(null);
      return;
    }
    try {
      if (adminMode) {
        const institutionSnap = await getDocs(collection(db, "institutions"));
        if (getAuth().currentUser?.uid !== user.uid) return;
        setInstitutions(institutionSnap.docs.map((item) => ({ id: item.id, ...item.data() })));
        setLoading(false);
        return;
      }
      const profile = await getDoc(doc(db, "users", user.uid));
      if (getAuth().currentUser?.uid !== user.uid) return;
      if (profile.exists() && profile.data().institutionId) {
        const id = profile.data().institutionId;
        setInstitutionId(id);
        await loadData(id);
      } else {
        setFormError("Your account is not linked to an institution. Contact a System Admin.");
        setLoading(false);
      }
    } catch (error) {
      console.error("Unable to initialize POI management:", error);
      setFormError(
        getFirebaseErrorMessage(error, "Unable to load Points of Interest. Refresh and try again."),
      );
      setLoading(false);
    }
  }, (error) => {
    console.error("Unable to check the signed-in user for POI management:", error);
    setFormError(getFirebaseErrorMessage(error, "Unable to verify your sign-in."));
    setLoading(false);
  }), [adminMode, loadData]);

  const updateField = (name, value) => setForm((current) => ({ ...current, [name]: value }));

  const resetForm = useCallback(() => {
    setSelectedPoiId(null);
    setSelectedContentIds([]);
    setForm({
      institutionId: adminMode ? institutionId || "" : "",
      landmarkId: adminMode ? "" : activeLandmarkId,
      name: "",
      status: "Unpublished",
      qrCode: "",
      imageUrl: "",
      imageStoragePath: "",
      imageFileName: "",
      imageFileType: "",
      markerImageUrl: "",
      markerStoragePath: "",
      markerFileName: "",
      markerWidthMeters: "",
    });
    setImageFile(null);
    setRemoveImage(false);
    if (imageInputRef.current) imageInputRef.current.value = "";
    setFormError("");
  }, [activeLandmarkId, adminMode, institutionId]);

  useEffect(() => {
    if (adminMode || !activeLandmarkId || loading) return;
    const editingPoi = pois.find((poi) => poi.id === selectedPoiId);
    if (
      (editingPoi && editingPoi.landmarkId !== activeLandmarkId) ||
      (!selectedPoiId && form.landmarkId !== activeLandmarkId)
    ) {
      resetForm();
    }
  }, [activeLandmarkId, adminMode, form.landmarkId, loading, pois, resetForm, selectedPoiId]);

  useEffect(() => {
    if (adminMode || loading) return;
    const activeLandmark = landmarks.find((landmark) => landmark.id === activeLandmarkId)
      || (landmarks.length === 1 ? landmarks[0] : null);
    if (!activeLandmark) return;
    setForm((current) => {
      if (current.landmarkId === activeLandmark.id) return current;
      return {
        ...current,
        landmarkId: activeLandmark.id,
        qrCode: activeLandmark.poiQrCode || "",
      };
    });
  }, [activeLandmarkId, adminMode, landmarks, loading]);

  const selectInstitution = async (id) => {
    setInstitutionId(id);
    setSelectedPoiId(null);
    setSelectedContentIds([]);
    setForm({
      institutionId: id,
      landmarkId: "",
      name: "",
      status: "Unpublished",
      qrCode: "",
      imageUrl: "",
      imageStoragePath: "",
      imageFileName: "",
      imageFileType: "",
      markerImageUrl: "",
      markerStoragePath: "",
      markerFileName: "",
      markerWidthMeters: "",
    });
    setImageFile(null);
    setRemoveImage(false);
    if (imageInputRef.current) imageInputRef.current.value = "";
    setFormError("");
    setLandmarks([]);
    setPois([]);
    setContents([]);
    await loadData(id);
  };

  const generateLandmarkPoiQr = async (landmarkId = form.landmarkId) => {
    if (adminMode) return;
    if (!landmarkId) {
      setFormError("Select a site before generating its shared QR code.");
      return;
    }
    const id = crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const generatedQrCode = `SCENARY|POI_GROUP|${id}`;
    try {
      await updateDoc(doc(db, "landmarks", landmarkId), { poiQrCode: generatedQrCode });
      setForm((current) => ({ ...current, qrCode: generatedQrCode }));
      setFormError("");
      await loadData(institutionId);
      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: "landmark.poi_qr_generated",
          entityType: "landmark",
          entityId: landmarkId,
          metadata: { institutionId, landmarkId },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("POI QR was saved, but its audit record could not be written:", auditError);
        setFormError("The shared QR was saved, but its activity record could not be written.");
      }
    } catch (error) {
      console.error("Unable to save the landmark POI QR:", error);
      setFormError(
        getFirebaseErrorMessage(error, "Unable to save the site QR code."),
      );
    }
  };

  const generateQrCode = () => generateLandmarkPoiQr();

  const downloadQrCode = (canvasId, fileName) => {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const link = document.createElement("a");
    link.download = `${fileName.replace(/[^a-z0-9-_]/gi, "-")}.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  const printQrCode = (canvasId, title, qrCode) => {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const printWindow = window.open("", "_blank", "width=500,height=600");
    if (!printWindow) return;
    printWindow.document.write(`<html><head><title>${title} QR Code</title></head><body style="font-family:sans-serif;text-align:center;padding:32px"><h1>${title}</h1><img src="${canvas.toDataURL("image/png")}" alt="QR code for ${title}" /><p>${qrCode}</p><script>window.onload=()=>{window.print();window.close();};</script></body></html>`);
    printWindow.document.close();
  };

  const editPoi = useCallback((poi) => {
    if (adminMode) return;
    setSelectedPoiId(poi.id);
    setSelectedContentIds(poi.contentIds || []);
    const landmark = landmarks.find((item) => item.id === poi.landmarkId);
    setForm({
      institutionId: poi.institutionId || "",
      landmarkId: poi.landmarkId,
      name: poi.name || "",
      status: getPoiPublishStatus(poi),
      qrCode: poi.qrCode || landmark?.poiQrCode || "",
      imageUrl: poi.imageUrl || poi.markerImageUrl || "",
      imageStoragePath: poi.imageStoragePath || poi.markerStoragePath || "",
      imageFileName: poi.imageFileName || poi.markerFileName || "",
      imageFileType: poi.imageFileType || poi.markerFileType || "",
      markerImageUrl: poi.markerImageUrl || poi.imageUrl || "",
      markerStoragePath: poi.markerStoragePath || poi.imageStoragePath || "",
      markerFileName: poi.markerFileName || "",
      markerWidthMeters: poi.markerWidthMeters == null ? "" : String(poi.markerWidthMeters),
    });
    setImageFile(null);
    setRemoveImage(false);
    if (imageInputRef.current) imageInputRef.current.value = "";
    setFormError("");
  }, [adminMode, landmarks]);

  useEffect(() => {
    if (adminMode || loading || !requestedEditPoiId) return;
    if (handledEditRoute.current === requestedEditPoiId) return;
    const poi = pois.find(
      (item) => item.id === requestedEditPoiId && item.landmarkId === activeLandmarkId,
    );
    handledEditRoute.current = requestedEditPoiId;
    if (poi) {
      editPoi(poi);
    } else {
      setFormError("The point of interest could not be opened. It may have been removed or belong to another site.");
    }
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("edit");
      return next;
    }, { replace: true });
  }, [
    activeLandmarkId,
    adminMode,
    editPoi,
    loading,
    pois,
    requestedEditPoiId,
    setSearchParams,
  ]);

  // Same checklist the edit form uses, applied to a saved point of interest in the list.
  const getListedPoiBlockers = (poi, poiContents = contents) => {
    const contentIds = Array.isArray(poi.contentIds) ? poi.contentIds : [];
    const landmark = landmarks.find((item) => item.id === poi.landmarkId);
    return getPoiPublishBlockers({
      readiness: evaluatePoiReadiness(contentIds, poiContents),
      contentIds,
      contents: poiContents,
      hasReferenceImage: Boolean(poi.imageUrl || poi.markerImageUrl),
      hasSiteQr: Boolean(landmark?.poiQrCode || poi.qrCode),
      markerWidthMeters: poi.markerWidthMeters,
    });
  };

  const publishPoi = async (poi) => {
    if (adminMode || publishingPoiId) return;
    setPublishingPoiId(poi.id);
    setFormError("");
    try {
      // Re-check against the saved point of interest, not what this page loaded earlier.
      const snapshot = await getDoc(doc(db, "pois", poi.id));
      if (!snapshot.exists()) throw new Error("This point of interest no longer exists.");
      const latestPoi = { ...snapshot.data(), id: snapshot.id };
      if (latestPoi.institutionId !== institutionId) {
        throw new Error("You can only publish points of interest at your own institution.");
      }
      const blockers = getListedPoiBlockers(latestPoi);
      if (blockers.length > 0) {
        throw new Error(`${latestPoi.name || "This point of interest"} is not ready to publish: ${blockers.join(" ")}`);
      }
      await updateDoc(doc(db, "pois", poi.id), {
        status: "Published",
        isPublished: true,
        updatedAt: serverTimestamp(),
      });
      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: "poi.updated",
          entityType: "poi",
          entityId: poi.id,
          metadata: {
            institutionId,
            landmarkId: latestPoi.landmarkId,
            name: latestPoi.name || "",
            status: "Published",
          },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Point of interest was published, but its audit record could not be written:", auditError);
        setFormError("Point of interest published, but its activity record could not be written.");
      }
      await loadData(institutionId);
    } catch (error) {
      console.error("Unable to publish point of interest:", error);
      setFormError(getFirebaseErrorMessage(error, "Unable to publish this point of interest. Please try again."));
    } finally {
      setPublishingPoiId("");
    }
  };

  // A point of interest's own Information, Fun Fact and Quiz can't be attached anywhere else,
  // so removing the point removes them too (and every uploaded file they point at).
  const getPoiAttachedContent = (poi) => {
    const linkedIds = new Set(Array.isArray(poi.contentIds) ? poi.contentIds : []);
    return contents.filter((item) =>
      item.institutionId === (poi.institutionId || institutionId) &&
      (linkedIds.has(item.id) || item.targetId === poi.id),
    );
  };

  const removePoi = (poi) => {
    if (adminMode) return;
    setPoiRemovalError("");
    setPendingPoiRemoval({ poi, content: getPoiAttachedContent(poi) });
  };

  const cancelPoiRemoval = useCallback(() => {
    if (removingPoi) return;
    setPendingPoiRemoval(null);
    setPoiRemovalError("");
  }, [removingPoi]);

  const confirmPoiRemoval = async () => {
    if (!pendingPoiRemoval || removingPoi) return;
    const { poi, content } = pendingPoiRemoval;
    setRemovingPoi(true);
    setPoiRemovalError("");
    try {
      const batch = writeBatch(db);
      content.forEach((item) => batch.delete(doc(db, "content", item.id)));
      batch.delete(doc(db, "pois", poi.id));
      await batch.commit();
    } catch (error) {
      console.error("Unable to remove POI:", error);
      setPoiRemovalError(
        getFirebaseErrorMessage(error, "Unable to remove the point of interest. Please try again."),
      );
      setRemovingPoi(false);
      return;
    }

    const warnings = [];
    const storagePaths = [...findStoragePaths([poi, ...content])];
    const results = await Promise.allSettled(storagePaths.map((path) => deleteStorageFile(path)));
    const failedFiles = storagePaths.filter((_, index) => results[index].status === "rejected");
    if (failedFiles.length) {
      console.error("POI was removed but some uploaded files could not be deleted:", failedFiles);
      warnings.push(`${failedFiles.length} uploaded file(s) could not be deleted from storage.`);
    }
    try {
      await writeAuditLog({
        actorId: getAuth().currentUser?.uid,
        actorRole: "institution",
        action: "poi.deleted",
        entityType: "poi",
        entityId: poi.id,
        metadata: {
          institutionId: poi.institutionId || institutionId,
          landmarkId: poi.landmarkId || null,
          name: poi.name || "",
          deletedContentTitles: content.map((item) => item.title || item.type || "Untitled"),
          deletedFileCount: storagePaths.length - failedFiles.length,
        },
        throwOnFailure: true,
      });
    } catch (error) {
      console.error("POI was removed, but its audit record could not be written:", error);
      warnings.push("Its activity record could not be written.");
    }
    if (selectedPoiId === poi.id) resetForm();
    setRemovingPoi(false);
    setPendingPoiRemoval(null);
    await loadData(institutionId);
    if (warnings.length) {
      setFormError(`Point of interest removed. ${warnings.join(" ")}`);
    }
  };

  const savePoi = async (event) => {
    event.preventDefault();
    if (adminMode) return;
    const ownerId = institutionId;
    const sharedLandmarkQr = landmarks.find((landmark) => landmark.id === form.landmarkId)?.poiQrCode || form.qrCode.trim();
    if (!ownerId || !form.landmarkId || !form.name.trim()) {
      setFormError("Select a site and enter a point-of-interest name.");
      return;
    }
    if (!sharedLandmarkQr) {
      setFormError("Generate the site QR code before saving a point of interest.");
      return;
    }

    const assignedElsewhere = selectedContentIds
      .map((contentId) => contents.find((item) => item.id === contentId))
      .filter(Boolean)
      .map((item) => ({
        item,
        poi: findOtherPoiAssignment(item, pois, selectedPoiId || ""),
      }))
      .find((entry) => entry.poi);
    if (assignedElsewhere) {
      setFormError(
        `"${assignedElsewhere.item.title || assignedElsewhere.item.type}" is already added to ${assignedElsewhere.poi.name || "another point of interest"} and cannot be reused.`,
      );
      return;
    }

    const poiReadiness = evaluatePoiReadiness(selectedContentIds, contents);
    const wantsPublished = form.status === "Published";
    const hasMarkerWidth = form.markerWidthMeters.trim() !== "";
    const markerWidthMeters = hasMarkerWidth ? Number(form.markerWidthMeters) : null;
    const hasReferenceImage = Boolean(imageFile || ((form.imageUrl || form.markerImageUrl) && !removeImage));
    const publicationBlockers = getPoiPublishBlockers({
      readiness: poiReadiness,
      contentIds: selectedContentIds,
      contents,
      hasReferenceImage,
      hasSiteQr: Boolean(sharedLandmarkQr),
      markerWidthMeters: form.markerWidthMeters,
    });
    if (wantsPublished && publicationBlockers.length > 0) {
      setFormError(`This point of interest is not ready to publish: ${publicationBlockers.join(" ")}`);
      return;
    }
    if ((hasMarkerWidth || hasReferenceImage) && (!hasReferenceImage || !Number.isFinite(markerWidthMeters) || markerWidthMeters <= 0)) {
      setFormError("The reference photo and measured plaque/sign width are both required.");
      return;
    }
    const assignmentLimitError = getContentAssignmentLimitError(
      "POI",
      selectedContentIds,
      availableContent,
    );
    if (assignmentLimitError) {
      setFormError(assignmentLimitError);
      return;
    }

    const normalizedStatus = wantsPublished && publicationBlockers.length === 0 ? "Published" : "Unpublished";
    setSaving(true);
    setFormError("");
    let uploadedImage = null;
    let poiSaved = false;
    try {
      if (imageFile) uploadedImage = await uploadStorageFile(imageFile, `poi-images/${ownerId}`);
      const poiData = {
        institutionId: ownerId,
        landmarkId: form.landmarkId,
        name: form.name.trim(),
        status: normalizedStatus,
        isPublished: normalizedStatus === "Published",
        qrCode: sharedLandmarkQr,
        contentIds: selectedContentIds.filter((contentId) =>
          availableContent.some((item) => item.id === contentId),
        ),
        updatedAt: serverTimestamp(),
      };
      const savedImageUrl = uploadedImage?.url || (
        removeImage ? "" : form.imageUrl || form.markerImageUrl || ""
      );
      const savedImagePath = uploadedImage?.storagePath || (
        removeImage ? "" : form.imageStoragePath || form.markerStoragePath || ""
      );
      const resolvedImageFields = savedImageUrl
        ? {
          imageUrl: savedImageUrl,
          imageStoragePath: savedImagePath,
          imageFileName: uploadedImage?.fileName || form.imageFileName || form.markerFileName || "",
          imageFileType: uploadedImage?.fileType || form.imageFileType || form.markerFileType || "",
          markerImageUrl: savedImageUrl,
          markerStoragePath: savedImagePath,
          markerFileName: uploadedImage?.fileName || form.imageFileName || form.markerFileName || "",
          markerFileType: uploadedImage?.fileType || form.imageFileType || form.markerFileType || "",
        }
        : {};
      const removeImageFields = removeImage
        ? {
          imageUrl: deleteField(),
          imageStoragePath: deleteField(),
          imageFileName: deleteField(),
          imageFileType: deleteField(),
          markerImageUrl: deleteField(),
          markerStoragePath: deleteField(),
          markerFileName: deleteField(),
          markerFileType: deleteField(),
        }
        : {};
      let savedPoiId = selectedPoiId;
      if (selectedPoiId) {
        await updateDoc(doc(db, "pois", selectedPoiId), {
          ...poiData,
          ...resolvedImageFields,
          ...(markerWidthMeters !== null ? { markerWidthMeters } : {}),
          ...(removeImage ? { markerWidthMeters: deleteField() } : {}),
          ...removeImageFields,
        });
      } else {
        const createdPoi = await addDoc(collection(db, "pois"), {
          ...poiData,
          ...resolvedImageFields,
          ...(markerWidthMeters !== null ? { markerWidthMeters } : {}),
          createdAt: serverTimestamp(),
        });
        savedPoiId = createdPoi.id;
      }
      poiSaved = true;
      const warnings = [];
      const oldImagePaths = [...new Set([form.imageStoragePath, form.markerStoragePath].filter(Boolean))];
      for (const storagePath of oldImagePaths) {
        if (storagePath === savedImagePath) continue;
        try {
          await deleteStorageFile(storagePath);
        } catch (error) {
          console.error("POI reference image was updated but the previous image could not be deleted:", error);
          warnings.push("The previous reference image could not be deleted from storage.");
        }
      }
      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: selectedPoiId ? "poi.updated" : "poi.created",
          entityType: "poi",
          entityId: savedPoiId,
          metadata: {
            institutionId: ownerId,
            landmarkId: form.landmarkId,
            name: form.name.trim(),
            status: normalizedStatus,
          },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("POI was saved, but its audit record could not be written:", auditError);
        warnings.push("The activity record could not be written.");
      }
      resetForm();
      await loadData(institutionId);
      if (warnings.length) setFormError(`Point of interest saved. ${warnings.join(" ")}`);
    } catch (error) {
      console.error("Unable to save POI:", error);
      if (uploadedImage && !poiSaved) {
        try {
          await deleteStorageFile(uploadedImage.storagePath);
        } catch (cleanupError) {
          console.error("Unable to clean up the uploaded POI image after save failed:", cleanupError);
        }
      }
      setFormError(
        getFirebaseErrorMessage(error, "Unable to save the point of interest. Check your connection and try again."),
      );
    } finally { setSaving(false); }
  };

  if (loading) return <div style={{ padding: 20, color: "#fff" }}>Loading points of interest...</div>;

  const poiReadiness = evaluatePoiReadiness(selectedContentIds, contents);
  const requiredPoiContent = ["Information", "Fun Fact", "Quiz"].map((type) => {
    const item = selectedContentIds
      .map((contentId) => contents.find((content) => content.id === contentId))
      .find((content) => normalizeContentType(content?.type) === type);
    return {
      type,
      ready: Boolean(item && item.status === "Published" && isContentReady(item)),
      label: !item ? "Add content" : item.status !== "Published" ? "Publish content" : "Complete content",
    };
  });
  const hasReferenceImage = Boolean(
    imageFile || ((form.imageUrl || form.markerImageUrl) && !removeImage),
  );
  const hasSiteQr = Boolean(
    landmarks.find((landmark) => landmark.id === form.landmarkId)?.poiQrCode || form.qrCode.trim(),
  );
  const publicationBlockers = getPoiPublishBlockers({
    readiness: poiReadiness,
    contentIds: selectedContentIds,
    contents,
    hasReferenceImage,
    hasSiteQr,
    markerWidthMeters: form.markerWidthMeters,
  });
  const canPublishPoi = publicationBlockers.length === 0;
  const visibleLandmarks = adminMode
    ? landmarks
    : landmarks.filter((landmark) => landmark.id === activeLandmarkId);
  const visiblePois = adminMode
    ? pois
    : pois.filter((poi) => poi.landmarkId === activeLandmarkId);
  const activeLandmark =
    visibleLandmarks.find((item) => item.id === form.landmarkId) || visibleLandmarks[0] || null;
  const landmarkStatus = activeLandmark?.status === "Published" ? "Published" : "Unpublished";
  const landmarkReadiness = evaluateLandmarkReadiness(activeLandmark, { contents, pois });

  return <div style={{ maxWidth: 1320, margin: "0 auto", padding: "24px 20px", color: "#ccc" }}>
    <PageHeader
      eyebrow="Experience design"
      title="Points of Interest"
      description={
        adminMode
          ? "View points of interest, publishing status, site QR codes, and AR reference images across institutions."
          : "Create points of interest, add the photos and information visitors need, and connect each one to its site."
      }
    />
    {!adminMode && (
      <section
        aria-label="How to add a point of interest"
        style={{
          marginBottom: 20,
          padding: 16,
          borderRadius: 10,
          color: "#eee",
          background: "rgba(212,175,55,.08)",
          border: "1px solid rgba(212,175,55,.35)",
        }}
      >
        <strong style={{ color: "#f3d16f" }}>To publish a point of interest</strong>
        <ol style={{ margin: "8px 0 0", paddingLeft: 22, color: "#ccc" }}>
          <li>Use the point of interest’s <strong>Create Information</strong>, <strong>Create Fun Fact</strong>, and <strong>Create Quiz</strong> buttons. Each item is attached automatically and must be completed in order.</li>
          <li>Add one photo reference that shows the point-of-interest location and plaque/sign, then enter its measured width.</li>
          <li>Generate the site QR code once if it has not been set up, then publish the completed point of interest.</li>
        </ol>
      </section>
    )}
    {activeLandmark && (
      <section
        aria-label="Landmark publish status"
        style={{
          marginBottom: 20,
          padding: "16px 20px",
          borderRadius: 14,
          background:
            landmarkStatus === "Published"
              ? "rgba(74, 222, 128, 0.07)"
              : "rgba(251, 191, 36, 0.07)",
          border:
            landmarkStatus === "Published"
              ? "1px solid rgba(74, 222, 128, 0.35)"
              : "1px solid rgba(251, 191, 36, 0.35)",
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: "0.06em", color: "#a8a29e" }}>
            Site setup status
          </span>
          <span
            style={{
              fontSize: 12,
              fontWeight: 700,
              padding: "3px 10px",
              borderRadius: 999,
              background: landmarkStatus === "Published" ? "rgba(74,222,128,0.18)" : "rgba(251,191,36,0.18)",
              color: landmarkStatus === "Published" ? "#4ade80" : "#fbbf24",
              border: `1px solid ${landmarkStatus === "Published" ? "#4ade80" : "#fbbf24"}`,
            }}
          >
            {landmarkStatus === "Published" ? "PUBLISHED" : "NOT PUBLISHED"}
          </span>
        </div>

        <div style={{ fontSize: 16, fontWeight: 600, color: "#fff" }}>
          {activeLandmark.landmarkName || activeLandmark.institutionName || "Selected Landmark"}
        </div>

        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 13 }}>
          <span style={{ color: landmarkReadiness.hasInfo ? "#4ade80" : "#f87171" }}>
            {landmarkReadiness.hasInfo ? "✓ Site details and map location" : "✕ Site details and map location"}
          </span>
          <span style={{ color: landmarkReadiness.hasLandmarkInformation ? "#4ade80" : "#f87171" }}>
            {landmarkReadiness.hasLandmarkInformation ? "✓ Whole-site information" : "✕ Whole-site information"}
          </span>
          <span style={{ color: landmarkReadiness.hasLandmarkQuiz ? "#4ade80" : "#f87171" }}>
            {landmarkReadiness.hasLandmarkQuiz ? "✓ Whole-site quiz" : "✕ Whole-site quiz"}
          </span>
          <span style={{ color: landmarkReadiness.hasLandmarkFunFact ? "#4ade80" : "#f87171" }}>
            {landmarkReadiness.hasLandmarkFunFact ? "✓ Whole-site Fun Fact" : "✕ Whole-site Fun Fact"}
          </span>
          <span style={{ color: landmarkReadiness.hasLandmarkVR ? "#4ade80" : "#f87171" }}>
            {landmarkReadiness.hasLandmarkVR ? "✓ Model Creator 3D experience" : "✕ Model Creator 3D experience"}
          </span>
          <span style={{ color: landmarkReadiness.hasCompletePoi ? "#4ade80" : "#f87171" }}>
            {landmarkReadiness.hasCompletePoi ? "✓ All points of interest published and complete" : "✕ Unpublished or incomplete points of interest"}
          </span>
        </div>

        {!landmarkReadiness.canPublish && (
          <small style={{ color: "#fbbf24", fontSize: 12.5 }}>
            Publishing this site requires its details, whole-site Information + Quiz + Fun Fact, a Model Creator 3D experience, and every point of interest to be published and complete. Still needed:{" "}
            {landmarkReadiness.missing.join("; ")}.
          </small>
        )}
      </section>
    )}

    {formError && <div role="alert" style={{ color: "#fbbf24", margin: "0 0 16px" }}>{formError}</div>}
    {poiLoadError && <div role="alert" style={{ color: "#fbbf24", marginBottom: 16 }}>
      {poiLoadError}{" "}
      <button type="button" className={commonStyles.btnOutline} onClick={() => loadData(institutionId)}>Retry loading points of interest</button>
    </div>}
    {contentLoadError && <div role="alert" style={{ color: "#fbbf24", marginBottom: 16 }}>{contentLoadError}</div>}
    <p style={{ color: "#999", margin: "0 0 18px" }}>Points of interest belong to the selected site. The same site QR code can open all of its points of interest.</p>
    {adminMode && <div style={{ maxWidth: 420, marginBottom: 20 }}>
      <label htmlFor="poi-institution-select" style={{ display: "block", color: "#fff", marginBottom: 8 }}>Select institution</label>
      <select id="poi-institution-select" className={commonStyles.formControl} value={institutionId || ""} onChange={(event) => selectInstitution(event.target.value)}>
        <option value="">Choose an institution</option>
        {institutions.map((institution) => <option key={institution.id} value={institution.id}>{institution.name || institution.id}</option>)}
      </select>
    </div>}
    {adminMode && !institutionId ? (
      <div style={{ color: "#888" }}>Choose an institution to view its points of interest.</div>
    ) : visibleLandmarks.length === 0 ? (
      !poiLoadError && (
        <div style={{ color: "#fbbf24" }}>
          {adminMode ? "No landmarks found for this institution." : (
            <>
              Create a site in{" "}
              <Link to="/institution/landmarks" style={{ color: "#f3d16f" }}>Site Details</Link>
              {" "}before adding a point of interest.
            </>
          )}
        </div>
      )
    ) : (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,360px),1fr))", gap: 20, alignItems: "start" }}>
        {!adminMode && (
          <form onSubmit={savePoi} className={commonStyles.contentCard} style={{ display: "flex", flexDirection: "column", gap: 12, padding: 22, border: "1px solid #39352c", borderRadius: 14 }}>
            <h2 style={{ color: "#f3d16f", fontSize: 19, margin: 0 }}>{selectedPoiId ? "Edit point of interest" : "Add point of interest"}</h2>
            <div
              style={{
                padding: "10px 12px",
                borderRadius: 8,
                border: "1px solid rgba(212,175,55,.35)",
                background: "rgba(212,175,55,.07)",
                color: "#eee",
              }}
            >
              <small style={{ display: "block", color: "#aaa", marginBottom: 2 }}>Selected site</small>
              <strong>{activeLandmark?.landmarkName || activeLandmark?.institutionName || "Current site"}</strong>
              <small style={{ display: "block", color: "#aaa", marginTop: 4 }}>
                This point of interest is locked to the active site.
              </small>
            </div>
            <section
              aria-label="Required site QR code"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                flexWrap: "wrap",
                padding: 16,
                borderRadius: 10,
                background: "linear-gradient(135deg, #123b67, #155e75)",
                border: "1px solid #38bdf8",
                color: "#e0f2fe",
              }}
            >
              <div style={{ flex: "1 1 220px" }}>
                <strong style={{ display: "block", fontSize: 16 }}>Step 1: Generate this site’s QR code</strong>
                <small>
                  Generate the site QR before creating or editing points of interest. One QR can open every point of interest at this site.
                </small>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                  {!hasSiteQr && (
                    <button
                      type="button"
                      className={commonStyles.btnPrimary}
                      disabled={!form.landmarkId}
                      onClick={generateQrCode}
                    >
                      Generate site QR
                    </button>
                  )}
                  {hasSiteQr && (
                    <>
                      <button
                        type="button"
                        className={commonStyles.btnOutline}
                        onClick={() => downloadQrCode("poi-form-site-qr", "site-visitor-qr")}
                      >
                        Download QR
                      </button>
                      <button
                        type="button"
                        className={commonStyles.btnOutline}
                        onClick={() => printQrCode(
                          "poi-form-site-qr",
                          `${landmarks.find((landmark) => landmark.id === form.landmarkId)?.landmarkName || "Site"} point-of-interest QR`,
                          landmarks.find((landmark) => landmark.id === form.landmarkId)?.poiQrCode || form.qrCode,
                        )}
                      >
                        Print QR
                      </button>
                    </>
                  )}
                </div>
              </div>
              {hasSiteQr ? (
                <div style={{ padding: 10, borderRadius: 8, background: "#fff" }}>
                  <QRCodeCanvas
                    id="poi-form-site-qr"
                    value={landmarks.find((landmark) => landmark.id === form.landmarkId)?.poiQrCode || form.qrCode.trim()}
                    size={132}
                    includeMargin
                  />
                </div>
              ) : (
                <small role="status" style={{ color: "#fde68a" }}>
                  Select a site, then generate its QR to unlock the point-of-interest form.
                </small>
              )}
            </section>
            {hasSiteQr && (
              <div
                role="status"
                style={{
                  padding: "10px 12px",
                  borderRadius: 8,
                  border: "1px solid rgba(74,222,128,.35)",
                  background: "rgba(74,222,128,.07)",
                  color: "#86efac",
                }}
              >
                <strong>Step 2: Complete the point of interest below</strong>
                <small style={{ display: "block", marginTop: 3, color: "#aaa" }}>
                  The point of interest is attached to this site automatically.
                </small>
              </div>
            )}
            <fieldset
              disabled={!hasSiteQr}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 12,
                padding: 0,
                margin: 0,
                border: 0,
                minWidth: 0,
              }}
            >
            <input
              className={commonStyles.formControl}
              placeholder="Point of interest name, e.g. Fort entrance"
              value={form.name}
              onChange={(e) => updateField("name", e.target.value)}
              required
            />
            <div>
              <label htmlFor="poi-publish-status" style={{ display: "block", color: "#fff", marginBottom: 6 }}>
                Point of Interest visibility
              </label>
              <select
                id="poi-publish-status"
                className={commonStyles.formControl}
                value={form.status}
                onChange={(e) => {
                  const next = e.target.value;
                  if (next === "Published" && !canPublishPoi) {
                    setFormError(`This point of interest is not ready to publish: ${publicationBlockers.join(" ")}`);
                    return;
                  }
                  setFormError("");
                  updateField("status", next);
                }}
              >
                <option value="Unpublished">Keep as draft</option>
                <option value="Published" disabled={!canPublishPoi}>
                  Published {!canPublishPoi ? "(finish the checklist below first)" : ""}
                </option>
              </select>
              <small style={{ display: "block", color: "#888", marginTop: 4 }}>
                Publish only after the combined photo reference, plaque width, and all three published content types are ready.
              </small>
            </div>
            <label htmlFor="poi-image" style={{ color: "#fff" }}>Photo reference for finding this POI and its plaque or AR tracking target (required to publish)</label>
            <input
              ref={imageInputRef}
              id="poi-image"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const selected = event.target.files?.[0] || null;
                if (selected && !["image/png", "image/jpeg", "image/webp"].includes(selected.type)) {
                  setImageFile(null);
                  setFormError("Choose one PNG, JPG, or WEBP reference image.");
                  event.target.value = "";
                  return;
                }
                if (selected && selected.size > 10 * 1024 * 1024) {
                  setImageFile(null);
                  setFormError("The reference image must be 10 MB or smaller.");
                  event.target.value = "";
                  return;
                }
                setImageFile(selected);
                setRemoveImage(false);
                setFormError("");
              }}
              style={{ color: "#ccc" }}
            />
            <small style={{ color: "#888" }}>Use one clear photo that shows the stop and plaque/sign. It is reused as both the visitor reference and AR tracking image. PNG, JPG, or WEBP, maximum 10 MB.</small>
            {(imagePreviewUrl || ((form.imageUrl || form.markerImageUrl) && !removeImage)) && (
              <div>
                <img src={imagePreviewUrl || form.imageUrl || form.markerImageUrl} alt={`Preview of ${form.name || "point-of-interest reference"}`} style={{ display: "block", maxWidth: "100%", maxHeight: 220, objectFit: "contain", borderRadius: 6 }} />
                {!imageFile && (form.imageFileName || form.markerFileName) && (
                  <small style={{ display: "block", color: "#888", marginTop: 6 }}>
                    Current image: {form.imageFileName || form.markerFileName}
                  </small>
                )}
                <button type="button" className={commonStyles.btnCancel} onClick={() => {
                  setImageFile(null);
                  setRemoveImage(true);
                  updateField("markerWidthMeters", "");
                  if (imageInputRef.current) imageInputRef.current.value = "";
                }}>Remove reference image</button>
              </div>
            )}
            <label htmlFor="poi-marker-width" style={{ color: "#fff" }}>Plaque or sign width (metres; required to publish)</label>
            <input
              id="poi-marker-width"
              className={commonStyles.formControl}
              type="number"
              min="0.001"
              step="0.001"
              placeholder="e.g. 0.30"
              value={form.markerWidthMeters}
              onChange={(event) => updateField("markerWidthMeters", event.target.value)}
            />
            <small style={{ color: "#888" }}>Enter the measured plaque/sign width (for example 0.30 for 30 cm). The single photo and width are saved together.</small>
            <div>
              <label style={{ color: "#fff", display: "block", marginBottom: 8 }}>
                Add information to this point of interest
              </label>
              <small style={{ display: "block", color: "#888", marginBottom: 6 }}>
                Assign one published Information item, one published Fun Fact, and one published Quiz created for a point of interest.
              </small>
              <div
                role="list"
                aria-label="Required point-of-interest content"
                style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}
              >
                {requiredPoiContent.map((item) => (
                  <span
                    key={item.type}
                    role="listitem"
                    style={{
                      padding: "5px 9px",
                      borderRadius: 999,
                      border: `1px solid ${item.ready ? "#4ade80" : "#fbbf24"}`,
                      color: item.ready ? "#4ade80" : "#fbbf24",
                      fontSize: 12,
                    }}
                  >
                    {item.ready ? "✓" : "○"} {item.type} · {item.label}
                  </span>
                ))}
              </div>
              {!canPublishPoi && (
                <small style={{ display: "block", color: "#fbbf24", marginBottom: 6 }}>
                  Still needed to publish: {publicationBlockers.join(" ")}
                </small>
              )}
              <small style={{ display: "block", color: "#888" }}>
                Content is created from the Create buttons in the list below and attached to this point of interest automatically.
              </small>
            </div>
            <button className={commonStyles.btnPrimary} disabled={saving || !hasSiteQr}>{saving ? "Saving..." : selectedPoiId ? "Save point-of-interest changes" : "Save point of interest"}</button>
            {selectedPoiId && <button type="button" className={commonStyles.btnCancel} onClick={resetForm}>Cancel Edit</button>}
            </fieldset>
          </form>
        )}
        <div>{visibleLandmarks.map((landmark) => {
          const landmarkPois = visiblePois.filter((poi) => poi.landmarkId === landmark.id);
          const unfinishedPoiCount = landmarkPois.filter(
            (poi) => !isPoiReadyForFloorPlan(poi, contents),
          ).length;
          const sharedQr = landmark.poiQrCode || landmarkPois[0]?.qrCode || "";
          return <div key={landmark.id} style={{ padding: 16, border: "1px solid #333", borderRadius: 10, marginBottom: 16, background: "#111827" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12 }}>
              <div>
                <strong style={{ color: "#d4af37" }}>{landmark.landmarkName || landmark.institutionName}</strong>
                <div style={{ color: "#888", fontSize: 12 }}>Site QR code</div>
              </div>
              {sharedQr ? <QRCodeCanvas id={`landmark-poi-qr-${landmark.id}`} value={sharedQr} size={72} includeMargin /> : null}
            </div>
            {!sharedQr && !adminMode ? (
              <button type="button" className={commonStyles.btnOutline} onClick={() => generateLandmarkPoiQr(landmark.id)} style={{ marginBottom: 12 }}>Generate site QR code</button>
            ) : null}
            {!adminMode && unfinishedPoiCount > 0 && (
              <p role="status" style={{ color: "#fbbf24", margin: "0 0 12px" }}>
                {unfinishedPoiCount} point{unfinishedPoiCount === 1 ? "" : "s"} of interest still need{unfinishedPoiCount === 1 ? "s" : ""} to be completed and published before you can move on to the site map.
              </p>
            )}
            {landmarkPois.length === 0 ? (
              <div style={{ color: "#888", paddingTop: 8 }}>No points of interest at this site yet.</div>
            ) : (
              <div>
                {landmarkPois.map((poi, index) => {
                  const poiImageUrl = poi.imageUrl || poi.markerImageUrl;
                  const poiContentIds = new Set(Array.isArray(poi.contentIds) ? poi.contentIds : []);
                  const poiContent = contents.filter((content) =>
                    (poiContentIds.has(content.id) || content.targetId === poi.id) &&
                    content.institutionId === poi.institutionId &&
                    getContentScope(content) === "POI",
                  );
                  const nextPoiContentType = getNextRequiredContentType(
                    { ...poi, scope: "POI" },
                    contents,
                  );
                  const incompleteNextPoiContent = poiContent.find(
                    (content) => normalizeContentType(content.type) === nextPoiContentType,
                  );
                  const poiStatus = getPoiPublishStatus(poi);
                  const isPublished = poiStatus === "Published";
                  return <div key={poi.id} style={{ paddingTop: index === 0 ? 0 : 12, marginTop: index === 0 ? 0 : 12, borderTop: index === 0 ? "none" : "1px solid #333" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <strong>{poi.name}</strong>
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 600,
                              padding: "2px 8px",
                              borderRadius: 999,
                              background: isPublished ? "rgba(74, 222, 128, 0.14)" : "rgba(251, 191, 36, 0.14)",
                              color: isPublished ? "#4ade80" : "#fbbf24",
                              border: `1px solid ${isPublished ? "rgba(74, 222, 128, 0.35)" : "rgba(251, 191, 36, 0.35)"}`,
                            }}
                          >
                            {poiStatus}
                          </span>
                        </div>
                        {poiImageUrl && (
                          <img
                            src={poiImageUrl}
                            alt={`${poi.name || "Point of interest"} AR reference`}
                            style={{ display: "block", maxWidth: "100%", width: 240, maxHeight: 160, objectFit: "contain", marginTop: 8, borderRadius: 6 }}
                          />
                        )}
                        {poiImageUrl && Number.isFinite(poi.markerWidthMeters) && <div style={{ color: "#4ade80", fontSize: 12, marginTop: 4 }}>Plaque photo and width saved ({poi.markerWidthMeters} m)</div>}
                        {poiContent.length > 0 && (
                          <div className={tableStyles.tableContainer} style={{ marginTop: 10, padding: 8 }}>
                            <table className={tableStyles.adminTable}>
                              <thead>
                                <tr>
                                  <th>Title</th>
                                  <th>Type</th>
                                  <th>Status</th>
                                  <th>Quality</th>
                                  <th>Actions</th>
                                </tr>
                              </thead>
                              <tbody>
                                {poiContent.map((content) => {
                                  const ready = isContentReady(content);
                                  return (
                                    <tr key={content.id}>
                                      <td style={{ color: "#fff", fontWeight: 500 }}>{content.title || "Untitled"}</td>
                                      <td>{normalizeContentType(content.type)}</td>
                                      <td>
                                        <span style={{ color: content.status === "Published" ? "#4ade80" : "#fbbf24" }}>
                                          {content.status || "Draft"}
                                        </span>
                                      </td>
                                      <td>
                                        <span style={{ color: ready ? "#4ade80" : "#fbbf24" }}>
                                          {ready ? "Ready" : "Needs attention"}
                                        </span>
                                      </td>
                                      <td>
                                        {adminMode ? (
                                          <button
                                            type="button"
                                            className={tableStyles.btnAction}
                                            onClick={() => setPreviewContent(content)}
                                            title={`View ${content.title || content.type}`}
                                          >
                                            View
                                          </button>
                                        ) : (
                                          <Link
                                            className={tableStyles.btnAction}
                                            to={`/institution/content?poiId=${encodeURIComponent(poi.id)}&contentId=${encodeURIComponent(content.id)}`}
                                            title={`Edit ${content.title || content.type}`}
                                          >
                                            Edit
                                          </Link>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                        {!poiContent.length && (
                          <div style={{ color: "#888", fontSize: 12, marginTop: 4 }}>
                            No content assigned.{" "}
                          </div>
                        )}
                        {!adminMode && nextPoiContentType && (
                          incompleteNextPoiContent ? (
                            <span style={{ display: "block", marginTop: 4, color: "#fbbf24", fontSize: 12 }}>
                              Complete and publish the existing {nextPoiContentType} item above before continuing.
                            </span>
                          ) : (
                            <button
                              type="button"
                              className={commonStyles.btnOutline}
                              onClick={() => setPoiContentDraft({ poi, type: nextPoiContentType })}
                              style={{
                                display: "inline-block",
                                marginTop: 4,
                                padding: "6px 10px",
                                color: "#f3d16f",
                                fontSize: 12,
                                textTransform: "none",
                                letterSpacing: 0,
                              }}
                            >
                              Create {nextPoiContentType}
                            </button>
                          )
                        )}
                      </div>
                      {!adminMode && (
                        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                          {!isPublished && (() => {
                            const blockers = getListedPoiBlockers(poi);
                            const ready = blockers.length === 0;
                            const busy = publishingPoiId === poi.id;
                            return (
                              <button
                                type="button"
                                className={commonStyles.btnPrimary}
                                onClick={() => publishPoi(poi)}
                                disabled={!ready || Boolean(publishingPoiId)}
                                title={ready ? "Publish this point of interest" : `Still needed: ${blockers.join(" ")}`}
                                style={ready ? undefined : { opacity: 0.5, cursor: "not-allowed" }}
                              >
                                {busy ? "Publishing…" : "Publish"}
                              </button>
                            );
                          })()}
                          <button type="button" className={commonStyles.btnOutline} onClick={() => editPoi(poi)}>Edit point of interest</button>
                          <button type="button" className={commonStyles.btnCancel} onClick={() => removePoi(poi)}>Remove</button>
                        </div>
                      )}
                    </div>
                  </div>;
                })}
              </div>
            )}
          </div>;
        })}</div>
      </div>
    )}
    <Modal
      isOpen={Boolean(pendingPoiRemoval)}
      onClose={cancelPoiRemoval}
      title="Remove Point of Interest"
      actions={
        <>
          <button type="button" className={commonStyles.btnCancel} onClick={cancelPoiRemoval} disabled={removingPoi}>
            Cancel
          </button>
          <button
            type="button"
            className={commonStyles.btnUpdate}
            onClick={confirmPoiRemoval}
            disabled={removingPoi}
            style={{ background: "#b91c1c", borderColor: "#b91c1c", color: "#fff" }}
          >
            {removingPoi ? "Removing…" : "Remove Forever"}
          </button>
        </>
      }
    >
      {pendingPoiRemoval && (
        <div style={{ color: "#d6d3d1", lineHeight: 1.55 }}>
          {poiRemovalError && (
            <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>{poiRemovalError}</div>
          )}
          <p style={{ marginTop: 0 }}>
            Permanently remove <strong style={{ color: "#fff" }}>{pendingPoiRemoval.poi.name || "this point of interest"}</strong>{" "}
            and everything below? <strong style={{ color: "#fca5a5" }}>This cannot be undone.</strong>
          </p>
          <ul style={{ margin: "0 0 1rem", paddingInlineStart: "1.2rem" }}>
            <li>
              Content items: <strong>{pendingPoiRemoval.content.length}</strong>
              {pendingPoiRemoval.content.length > 0 && (
                <ul style={{ margin: "0.25rem 0 0", paddingInlineStart: "1.2rem", color: "#a8a29e", fontSize: "0.85rem" }}>
                  {pendingPoiRemoval.content.map((item) => (
                    <li key={item.id}>
                      {item.title || "Untitled"} ({normalizeContentType(item.type) || "content"}{item.status ? `, ${item.status}` : ""})
                    </li>
                  ))}
                </ul>
              )}
            </li>
            <li>
              Plaque photo:{" "}
              <strong>{pendingPoiRemoval.poi.imageUrl || pendingPoiRemoval.poi.markerImageUrl ? "1" : "none"}</strong>
            </li>
            <li>Its pin on the site map</li>
          </ul>
          <p style={{ margin: 0, fontSize: "0.85rem", color: "#a8a29e" }}>
            If you already shared the POI file with the Model Creator, export and share it again afterwards so it matches.
          </p>
        </div>
      )}
    </Modal>
    {previewContent && (
      <Modal
        isOpen={Boolean(previewContent)}
        onClose={() => setPreviewContent(null)}
        title={previewContent.title || "Content details"}
        size={normalizeContentType(previewContent.type) === MODEL_CONTENT_TYPE ? "wide" : "default"}
        actions={<button type="button" className={commonStyles.btnCancel} onClick={() => setPreviewContent(null)}>Close</button>}
      >
        <ContentPreview content={previewContent} showRawData />
      </Modal>
    )}
    {poiContentDraft && (
      <PoiContentModal
        key={`${poiContentDraft.poi.id}/${poiContentDraft.type}`}
        institutionId={institutionId}
        poi={poiContentDraft.poi}
        type={poiContentDraft.type}
        contents={contents}
        onClose={() => setPoiContentDraft(null)}
        onSaved={() => loadData(institutionId)}
      />
    )}
  </div>;
};

export default POIManagement;
