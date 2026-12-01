import React, { useCallback, useEffect, useRef, useState } from "react";
import { collection, addDoc, getDocs, query, where, serverTimestamp, doc, getDoc, updateDoc, deleteDoc, deleteField } from "firebase/firestore";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { QRCodeCanvas } from "qrcode.react";
import { Link } from "react-router-dom";
import commonStyles from "../../components/common/Common.module.css";
import PageHeader from "../../components/common/PageHeader";
import { db } from "../../lib/firebase";
import { getContentScope } from "../../lib/contentScope";
import {
  getContentAssignmentLimitError,
  normalizeContentType,
} from "../../lib/contentTypes";
import { evaluateLandmarkReadiness, evaluatePoiReadiness, isPoiPublished } from "../../lib/contentQuality";
import { writeAuditLog } from "../../lib/auditLog";
import { deleteStorageFile, uploadStorageFile } from "../../lib/storageUpload";
import { createPoiCatalog, downloadPoiCatalog } from "../../lib/poiCatalog";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import { useOptionalActiveLandmark } from "../../context/ActiveLandmarkContext";
import { findOtherPoiAssignment } from "../../lib/poiContentAssignments";
import { getPoiPublishBlockers } from "../../lib/poiPublishing";

const getPoiPublishStatus = (poi) => isPoiPublished(poi) ? "Published" : "Unpublished";

const POIManagement = ({ adminMode = false }) => {
  const activeLandmarkContext = useOptionalActiveLandmark();
  const activeLandmarkId = adminMode ? "" : activeLandmarkContext?.activeLandmarkId || "";
  const [institutionId, setInstitutionId] = useState(null);
  const [institutions, setInstitutions] = useState([]);
  const [landmarks, setLandmarks] = useState([]);
  const [pois, setPois] = useState([]);
  const [contents, setContents] = useState([]);
  const [selectedContentIds, setSelectedContentIds] = useState([]);
  const [selectedPoiId, setSelectedPoiId] = useState(null);
  const [form, setForm] = useState({
    institutionId: "",
    landmarkId: "",
    name: "",
    status: "Unpublished",
    qrCode: "",
    imageUrl: "",
    imageStoragePath: "",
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
  const [markerImageFile, setMarkerImageFile] = useState(null);
  const [markerImagePreviewUrl, setMarkerImagePreviewUrl] = useState("");
  const [removeMarkerImage, setRemoveMarkerImage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [poiLoadError, setPoiLoadError] = useState("");
  const [poiExportError, setPoiExportError] = useState("");
  const poiLoadVersion = useRef(0);
  const qrCanvasRef = useRef(null);
  const imageInputRef = useRef(null);
  const markerImageInputRef = useRef(null);

  useEffect(() => {
    if (!imageFile) {
      setImagePreviewUrl("");
      return undefined;
    }
    const previewUrl = URL.createObjectURL(imageFile);
    setImagePreviewUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [imageFile]);

  useEffect(() => {
    if (!markerImageFile) {
      setMarkerImagePreviewUrl("");
      return undefined;
    }
    const previewUrl = URL.createObjectURL(markerImageFile);
    setMarkerImagePreviewUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [markerImageFile]);

  const loadData = useCallback(async (id) => {
    const version = ++poiLoadVersion.current;
    setPoiLoadError("");
    setPoiExportError("");
    setLoading(true);
    if (!id) {
      setLandmarks([]);
      setPois([]);
      setContents([]);
      setLoading(false);
      return;
    }
    try {
      const [landmarkSnap, poiSnap, contentSnap] = await Promise.all([
        getDocs(query(collection(db, "landmarks"), where("institutionId", "==", id))),
        getDocs(query(collection(db, "pois"), where("institutionId", "==", id))),
        getDocs(query(collection(db, "content"), where("institutionId", "==", id))),
      ]);
      if (version !== poiLoadVersion.current) return;
      setLandmarks(landmarkSnap.docs.map((item) => ({ ...item.data(), id: item.id })));
      setPois(poiSnap.docs.map((item) => ({ ...item.data(), id: item.id })));
      setContents(contentSnap.docs.map((item) => ({ ...item.data(), id: item.id })));
      setFormError("");
    } catch (error) {
      if (version !== poiLoadVersion.current) return;
      console.error("Unable to load POI management data:", error);
      setPoiLoadError(
        getFirebaseErrorMessage(error, "Unable to load POI data. Check your connection and try again."),
      );
    } finally {
      if (version === poiLoadVersion.current) setLoading(false);
    }
  }, []);

  const exportPoiList = (catalog) => {
    if (poiLoadError || !catalog?.pois.length) return;
    setPoiExportError("");
    try {
      downloadPoiCatalog(catalog);
    } catch (error) {
      console.error("Unable to start POI export:", error);
      setPoiExportError("Couldn't start the POI download. Check browser downloads and try Export POIs for Unity again.");
    }
  };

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
        setFormError("Your account is not linked to an institution. Contact an administrator.");
        setLoading(false);
      }
    } catch (error) {
      console.error("Unable to initialize POI management:", error);
      setFormError(
        getFirebaseErrorMessage(error, "Unable to load POI management. Refresh and try again."),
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
      markerImageUrl: "",
      markerStoragePath: "",
      markerFileName: "",
      markerWidthMeters: "",
    });
    setImageFile(null);
    setRemoveImage(false);
    if (imageInputRef.current) imageInputRef.current.value = "";
    setMarkerImageFile(null);
    setRemoveMarkerImage(false);
    if (markerImageInputRef.current) markerImageInputRef.current.value = "";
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
      markerImageUrl: "",
      markerStoragePath: "",
      markerFileName: "",
      markerWidthMeters: "",
    });
    setImageFile(null);
    setRemoveImage(false);
    if (imageInputRef.current) imageInputRef.current.value = "";
    setMarkerImageFile(null);
    setRemoveMarkerImage(false);
    if (markerImageInputRef.current) markerImageInputRef.current.value = "";
    setFormError("");
    setLandmarks([]);
    setPois([]);
    setContents([]);
    await loadData(id);
  };

  const generateLandmarkPoiQr = async (landmarkId = form.landmarkId) => {
    if (adminMode) return;
    if (!landmarkId) {
      setFormError("Select a landmark before generating the shared POI QR.");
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
        getFirebaseErrorMessage(error, "Unable to save the landmark POI QR."),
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

  const editPoi = (poi) => {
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
      imageUrl: poi.imageUrl || "",
      imageStoragePath: poi.imageStoragePath || "",
      markerImageUrl: poi.markerImageUrl || "",
      markerStoragePath: poi.markerStoragePath || "",
      markerFileName: poi.markerFileName || "",
      markerWidthMeters: poi.markerWidthMeters == null ? "" : String(poi.markerWidthMeters),
    });
    setImageFile(null);
    setRemoveImage(false);
    if (imageInputRef.current) imageInputRef.current.value = "";
    setMarkerImageFile(null);
    setRemoveMarkerImage(false);
    if (markerImageInputRef.current) markerImageInputRef.current.value = "";
    setFormError("");
  };

  const removePoi = async (poi) => {
    if (adminMode) return;
    if (!window.confirm(`Remove ${poi.name}?`)) return;
    try {
      await deleteDoc(doc(db, "pois", poi.id));
    } catch (error) {
      console.error("Unable to remove POI:", error);
      setFormError(
        getFirebaseErrorMessage(error, "Unable to remove the POI. Please try again."),
      );
      return;
    }
    const warnings = [];
    if (poi.imageStoragePath) {
      try {
        await deleteStorageFile(poi.imageStoragePath);
      } catch (error) {
        console.error("POI was removed but its image could not be deleted:", error);
        warnings.push("Its location image could not be deleted from storage.");
      }
    }
    if (poi.markerStoragePath) {
      try {
        await deleteStorageFile(poi.markerStoragePath);
      } catch (error) {
        console.error("POI was removed but its plaque image could not be deleted:", error);
        warnings.push("Its plaque image could not be deleted from storage.");
      }
    }
    try {
      await writeAuditLog({
        actorId: getAuth().currentUser?.uid,
        actorRole: "institution",
        action: "poi.deleted",
        entityType: "poi",
        entityId: poi.id,
        metadata: { institutionId: poi.institutionId || institutionId, name: poi.name || "" },
        throwOnFailure: true,
      });
    } catch (error) {
      console.error("POI was removed, but its audit record could not be written:", error);
      warnings.push("Its activity record could not be written.");
    }
    if (selectedPoiId === poi.id) resetForm();
    await loadData(institutionId);
    if (warnings.length) {
      setFormError(`Visitor stop removed. ${warnings.join(" ")}`);
    }
  };

  const savePoi = async (event) => {
    event.preventDefault();
    if (adminMode) return;
    const ownerId = institutionId;
    const sharedLandmarkQr = landmarks.find((landmark) => landmark.id === form.landmarkId)?.poiQrCode || form.qrCode.trim();
    if (!ownerId || !form.landmarkId || !form.name.trim()) {
      setFormError("Select a landmark and enter a POI name.");
      return;
    }
    if (!sharedLandmarkQr) {
      setFormError("Generate the site QR code before saving a visitor stop.");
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
        `"${assignedElsewhere.item.title || assignedElsewhere.item.type}" is already added to ${assignedElsewhere.poi.name || "another visitor stop"} and cannot be reused.`,
      );
      return;
    }

    const poiReadiness = evaluatePoiReadiness(selectedContentIds, contents);
    const wantsPublished = form.status === "Published";
    const hasMarkerWidth = form.markerWidthMeters.trim() !== "";
    const markerWidthMeters = hasMarkerWidth ? Number(form.markerWidthMeters) : null;
    const hasLocationImage = Boolean(imageFile || (form.imageUrl && !removeImage));
    const hasMarkerImage = Boolean(markerImageFile || (form.markerImageUrl && !removeMarkerImage));
    const publicationBlockers = getPoiPublishBlockers({
      readiness: poiReadiness,
      contentIds: selectedContentIds,
      contents,
      hasLocationImage,
      hasPlaqueImage: hasMarkerImage,
      hasSiteQr: Boolean(sharedLandmarkQr),
      markerWidthMeters: form.markerWidthMeters,
    });
    if (wantsPublished && publicationBlockers.length > 0) {
      setFormError(`This visitor stop is not ready to publish: ${publicationBlockers.join(" ")}`);
      return;
    }
    if ((hasMarkerWidth || hasMarkerImage) && (!hasMarkerImage || !Number.isFinite(markerWidthMeters) || markerWidthMeters <= 0)) {
      setFormError("A plaque image and a real width greater than 0 metres are both required.");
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
    let uploadedMarkerImage = null;
    let poiSaved = false;
    try {
      if (imageFile) uploadedImage = await uploadStorageFile(imageFile, `poi-images/${ownerId}`);
      if (markerImageFile) uploadedMarkerImage = await uploadStorageFile(markerImageFile, `markers/${ownerId}`);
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
      const imageFields = uploadedImage
        ? {
          imageUrl: uploadedImage.url,
          imageStoragePath: uploadedImage.storagePath,
          imageFileName: uploadedImage.fileName,
          imageFileType: uploadedImage.fileType,
        }
        : {};
      const markerImageFields = uploadedMarkerImage
        ? {
          markerImageUrl: uploadedMarkerImage.url,
          markerStoragePath: uploadedMarkerImage.storagePath,
          markerFileName: uploadedMarkerImage.fileName,
          markerFileType: uploadedMarkerImage.fileType,
        }
        : {};
      let savedPoiId = selectedPoiId;
      if (selectedPoiId) {
        await updateDoc(doc(db, "pois", selectedPoiId), {
          ...poiData,
          ...imageFields,
          ...markerImageFields,
          ...(markerWidthMeters !== null ? { markerWidthMeters } : {}),
          ...(removeImage ? {
            imageUrl: deleteField(),
            imageStoragePath: deleteField(),
            imageFileName: deleteField(),
            imageFileType: deleteField(),
          } : {}),
          ...(removeMarkerImage ? {
            markerImageUrl: deleteField(),
            markerStoragePath: deleteField(),
            markerFileName: deleteField(),
            markerFileType: deleteField(),
            markerWidthMeters: deleteField(),
          } : {}),
        });
      } else {
        const createdPoi = await addDoc(collection(db, "pois"), {
          ...poiData,
          ...imageFields,
          ...markerImageFields,
          ...(markerWidthMeters !== null ? { markerWidthMeters } : {}),
          createdAt: serverTimestamp(),
        });
        savedPoiId = createdPoi.id;
      }
      poiSaved = true;
      const warnings = [];
      if (form.imageStoragePath && (uploadedImage || removeImage)) {
        try {
          await deleteStorageFile(form.imageStoragePath);
        } catch (error) {
          console.error("POI image was updated but the previous image could not be deleted:", error);
          warnings.push("The previous location image could not be deleted from storage.");
        }
      }
      if (form.markerStoragePath && (uploadedMarkerImage || removeMarkerImage)) {
        try {
          await deleteStorageFile(form.markerStoragePath);
        } catch (error) {
          console.error("POI plaque image was updated but the previous image could not be deleted:", error);
          warnings.push("The previous plaque image could not be deleted from storage.");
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
      if (warnings.length) setFormError(`Visitor stop saved. ${warnings.join(" ")}`);
    } catch (error) {
      console.error("Unable to save POI:", error);
      if (uploadedImage && !poiSaved) {
        try {
          await deleteStorageFile(uploadedImage.storagePath);
        } catch (cleanupError) {
          console.error("Unable to clean up the uploaded POI image after save failed:", cleanupError);
        }
      }
      if (uploadedMarkerImage && !poiSaved) {
        try {
          await deleteStorageFile(uploadedMarkerImage.storagePath);
        } catch (cleanupError) {
          console.error("Unable to clean up the uploaded plaque image after POI save failed:", cleanupError);
        }
      }
      setFormError(
        getFirebaseErrorMessage(error, "Unable to save the POI. Check your connection and try again."),
      );
    } finally { setSaving(false); }
  };

  if (loading) return <div style={{ padding: 20, color: "#fff" }}>Loading POIs...</div>;

  const poiReadiness = evaluatePoiReadiness(selectedContentIds, contents);
  const hasLocationImage = Boolean(imageFile || (form.imageUrl && !removeImage));
  const hasPlaqueImage = Boolean(markerImageFile || (form.markerImageUrl && !removeMarkerImage));
  const hasSiteQr = Boolean(
    landmarks.find((landmark) => landmark.id === form.landmarkId)?.poiQrCode || form.qrCode.trim(),
  );
  const publicationBlockers = getPoiPublishBlockers({
    readiness: poiReadiness,
    contentIds: selectedContentIds,
    contents,
    hasLocationImage,
    hasPlaqueImage,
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
      title={adminMode ? "POI Management" : "Visitor Stops"}
      description={
        adminMode
          ? "View visitor destinations, publish statuses, QR markers, and AR tracking images across institutions."
          : "Create visitor stops, add the photos and information visitors need, and connect each stop to its site."
      }
    />
    {!adminMode && (
      <section
        aria-label="How to add a visitor stop"
        style={{
          marginBottom: 20,
          padding: 16,
          borderRadius: 10,
          color: "#eee",
          background: "rgba(212,175,55,.08)",
          border: "1px solid rgba(212,175,55,.35)",
        }}
      >
        <strong style={{ color: "#f3d16f" }}>To publish a visitor stop</strong>
        <ol style={{ margin: "8px 0 0", paddingLeft: 22, color: "#ccc" }}>
          <li>Create and publish an Information item, a Fun Fact, and a Quiz in <Link to="/institution/content" style={{ color: "#f3d16f" }}>Visitor Information</Link>.</li>
          <li>Add a location photo and a clear photo of the plaque or sign, then enter its real width.</li>
          <li>Generate the site QR code once if it has not been set up, then add the three published items and publish the stop.</li>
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
            {landmarkReadiness.hasLandmarkVR ? "✓ Designer 3D experience" : "✕ Designer 3D experience"}
          </span>
          <span style={{ color: landmarkReadiness.hasCompletePoi ? "#4ade80" : "#f87171" }}>
            {landmarkReadiness.hasCompletePoi ? "✓ Published visitor stop with its information" : "✕ Published visitor stop with its information"}
          </span>
        </div>

        {!landmarkReadiness.canPublish && (
          <small style={{ color: "#fbbf24", fontSize: 12.5 }}>
            Publishing this site requires its details, whole-site Information + Quiz + Fun Fact, a Designer 3D experience, and at least one complete visitor stop. Still needed:{" "}
            {landmarkReadiness.missing.join("; ")}.
          </small>
        )}
      </section>
    )}

    {formError && <div role="alert" style={{ color: "#fbbf24", margin: "0 0 16px" }}>{formError}</div>}
    {poiLoadError && <div role="alert" style={{ color: "#fbbf24", marginBottom: 16 }}>
      {poiLoadError}{" "}
      <button type="button" className={commonStyles.btnOutline} onClick={() => loadData(institutionId)}>Retry loading POIs</button>
    </div>}
    {poiExportError && <div role="alert" style={{ color: "#fbbf24", marginBottom: 16 }}>{poiExportError}</div>}
    <p style={{ color: "#999", margin: "0 0 18px" }}>Visitor stops belong to the selected site. The same site QR code can open all of its stops.</p>
    {adminMode && <div style={{ maxWidth: 420, marginBottom: 20 }}>
      <label htmlFor="poi-institution-select" style={{ display: "block", color: "#fff", marginBottom: 8 }}>Select institution</label>
      <select id="poi-institution-select" className={commonStyles.formControl} value={institutionId || ""} onChange={(event) => selectInstitution(event.target.value)}>
        <option value="">Choose an institution</option>
        {institutions.map((institution) => <option key={institution.id} value={institution.id}>{institution.name || institution.id}</option>)}
      </select>
    </div>}
    {adminMode && !institutionId ? (
      <div style={{ color: "#888" }}>Choose an institution to view its POIs.</div>
    ) : visibleLandmarks.length === 0 ? (
      !poiLoadError && (
        <div style={{ color: "#fbbf24" }}>
          {adminMode ? "No landmarks found for this institution." : "Create a landmark before adding a POI."}
        </div>
      )
    ) : (
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,360px),1fr))", gap: 20, alignItems: "start" }}>
        {!adminMode && (
          <form onSubmit={savePoi} className={commonStyles.contentCard} style={{ display: "flex", flexDirection: "column", gap: 12, padding: 22, border: "1px solid #39352c", borderRadius: 14 }}>
            <h2 style={{ color: "#f3d16f", fontSize: 19, margin: 0 }}>{selectedPoiId ? "Edit visitor stop" : "Add visitor stop"}</h2>
            <select
              className={commonStyles.formControl}
              value={form.landmarkId}
              onChange={(e) => {
                const selectedLandmark = landmarks.find((landmark) => landmark.id === e.target.value);
                updateField("landmarkId", e.target.value);
                updateField("qrCode", selectedLandmark?.poiQrCode || "");
              }}
              required
            >
              <option value="">Choose site</option>
              {visibleLandmarks.map((landmark) => (
                <option key={landmark.id} value={landmark.id}>
                  {landmark.landmarkName || landmark.institutionName}
                </option>
              ))}
            </select>
            <input
              className={commonStyles.formControl}
              placeholder="Visitor stop name, e.g. Fort entrance"
              value={form.name}
              onChange={(e) => updateField("name", e.target.value)}
              required
            />
            <div>
              <label htmlFor="poi-publish-status" style={{ display: "block", color: "#fff", marginBottom: 6 }}>
                Visitor visibility
              </label>
              <select
                id="poi-publish-status"
                className={commonStyles.formControl}
                value={form.status}
                onChange={(e) => {
                  const next = e.target.value;
                  if (next === "Published" && !canPublishPoi) {
                    setFormError(`This visitor stop is not ready to publish: ${publicationBlockers.join(" ")}`);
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
                A stop can be published after its two photos, plaque width, and three published information items are ready.
              </small>
            </div>
            <label htmlFor="poi-image" style={{ color: "#fff" }}>Photo to help visitors find this stop (required to publish)</label>
            <input
              ref={imageInputRef}
              id="poi-image"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const selected = event.target.files?.[0] || null;
                if (selected && !["image/png", "image/jpeg", "image/webp"].includes(selected.type)) {
                  setImageFile(null);
                  setFormError("Choose a PNG, JPG, or WEBP image.");
                  event.target.value = "";
                  return;
                }
                if (selected && selected.size > 10 * 1024 * 1024) {
                  setImageFile(null);
                  setFormError("POI images must be 10 MB or smaller.");
                  event.target.value = "";
                  return;
                }
                setImageFile(selected);
                setRemoveImage(false);
                setFormError("");
              }}
              style={{ color: "#ccc" }}
            />
            <small style={{ color: "#888" }}>Show the stop in its real surroundings so visitors know where to go. PNG, JPG, or WEBP, maximum 10 MB.</small>
            {(imagePreviewUrl || (form.imageUrl && !removeImage)) && (
              <div>
                <img src={imagePreviewUrl || form.imageUrl} alt={`Preview of ${form.name || "POI location"}`} style={{ display: "block", maxWidth: "100%", maxHeight: 220, objectFit: "contain", borderRadius: 6 }} />
                <button type="button" className={commonStyles.btnCancel} onClick={() => {
                  setImageFile(null);
                  setRemoveImage(true);
                  if (imageInputRef.current) imageInputRef.current.value = "";
                }}>Remove image</button>
              </div>
            )}
            <label htmlFor="poi-marker-image" style={{ color: "#fff" }}>Clear photo of the plaque or sign (required to publish)</label>
            <input
              ref={markerImageInputRef}
              id="poi-marker-image"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const selected = event.target.files?.[0] || null;
                if (selected && !["image/png", "image/jpeg", "image/webp"].includes(selected.type)) {
                  setMarkerImageFile(null);
                  setFormError("Choose a PNG, JPG, or WEBP plaque image.");
                  event.target.value = "";
                  return;
                }
                if (selected && selected.size > 10 * 1024 * 1024) {
                  setMarkerImageFile(null);
                  setFormError("Plaque images must be 10 MB or smaller.");
                  event.target.value = "";
                  return;
                }
                setMarkerImageFile(selected);
                setRemoveMarkerImage(false);
                setFormError("");
              }}
              style={{ color: "#ccc" }}
            />
            <small style={{ color: "#888" }}>Take the photo straight-on, with the whole plaque or sign in view. Visitors point their phone at this image. PNG, JPG, or WEBP, maximum 10 MB.</small>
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
            <small style={{ color: "#888" }}>For example, enter 0.30 for a plaque that is 30 cm wide. An image and width are saved together.</small>
            {(markerImagePreviewUrl || (form.markerImageUrl && !removeMarkerImage)) && (
              <div>
                <img src={markerImagePreviewUrl || form.markerImageUrl} alt={`Plaque preview for ${form.name || "visitor stop"}`} style={{ display: "block", maxWidth: "100%", maxHeight: 220, objectFit: "contain", borderRadius: 6, background: "#111" }} />
                {!markerImageFile && form.markerFileName && <small style={{ display: "block", color: "#888", marginTop: 6 }}>Current plaque image: {form.markerFileName}</small>}
                <button type="button" className={commonStyles.btnCancel} onClick={() => {
                  setMarkerImageFile(null);
                  setRemoveMarkerImage(true);
                  updateField("markerWidthMeters", "");
                  if (markerImageInputRef.current) markerImageInputRef.current.value = "";
                }}>Remove plaque image</button>
              </div>
            )}
            <label style={{ color: "#fff" }}>Site visitor QR code</label>
            <small style={{ color: "#888" }}>Generate this once for the site. The same code can open any visitor stop at this site, and it is needed before you can save a stop.</small>
            <button type="button" className={commonStyles.btnOutline} onClick={generateQrCode}>Generate site QR code</button>
            {form.qrCode.trim() && <div style={{ background: "#fff", padding: 12, width: "fit-content" }}><QRCodeCanvas ref={qrCanvasRef} value={form.qrCode.trim()} size={140} includeMargin /></div>}
            {!hasSiteQr && <small role="status" style={{ color: "#fbbf24" }}>Generate the site QR code before saving this stop.</small>}
            <div>
              <label style={{ color: "#fff", display: "block", marginBottom: 8 }}>
                Add information to this visitor stop
              </label>
              <small style={{ display: "block", color: "#888", marginBottom: 6 }}>
                Select one published Information item, one published Quiz, and one published Fun Fact created for a visitor stop.
              </small>
              {!canPublishPoi && (
                <small style={{ display: "block", color: "#fbbf24", marginBottom: 6 }}>
                  Still needed to publish: {publicationBlockers.join(" ")}
                </small>
              )}
              {availableContent.length === 0 ? (
                <small style={{ color: "#888" }}>No available stop information found. Create it from Visitor Information first.</small>
              ) : contents.filter((item) =>
                getContentScope(item) === "POI" &&
                (adminMode || ["Information", "Fun Fact", "Quiz"].includes(normalizeContentType(item.type))),
              ).map((item) => {
                const isSelected = selectedContentIds.includes(item.id);
                const assignedPoi = findOtherPoiAssignment(item, pois, selectedPoiId || "");
                if (assignedPoi && !isSelected) {
                  return (
                    <p key={item.id} style={{ margin: "6px 0", color: "#888" }}>
                      {item.title} ({item.type}) · Already assigned to {assignedPoi.name || "another POI"}
                    </p>
                  );
                }
                const limitError = isSelected
                  ? ""
                  : getContentAssignmentLimitError(
                    "POI",
                    [...selectedContentIds, item.id],
                    availableContent,
                  );
                return (
                  <div key={item.id} style={{ padding: "4px 0" }}>
                    <button
                      type="button"
                      className={isSelected ? commonStyles.btnPrimary : commonStyles.btnOutline}
                      aria-pressed={isSelected}
                      disabled={Boolean(limitError)}
                      title={limitError || undefined}
                      onClick={() => {
                        const nextIds = selectedContentIds.includes(item.id)
                          ? selectedContentIds.filter((id) => id !== item.id)
                          : [...selectedContentIds, item.id];
                        setSelectedContentIds(nextIds);
                        const nextReadiness = evaluatePoiReadiness(nextIds, contents);
                        const nextBlockers = getPoiPublishBlockers({
                          readiness: nextReadiness,
                          contentIds: nextIds,
                          contents,
                          hasLocationImage,
                          hasPlaqueImage,
                          hasSiteQr,
                          markerWidthMeters: form.markerWidthMeters,
                        });
                        if (nextBlockers.length > 0 && form.status === "Published") {
                          updateField("status", "Unpublished");
                        }
                      }}
                      style={{ width: "100%", textAlign: "left", display: "flex", justifyContent: "space-between", gap: 10 }}
                    >
                      <span>{item.title} ({item.type})</span>
                      <span>{isSelected ? "Assigned · Remove" : "Add"}</span>
                    </button>
                    {limitError && (
                      <small style={{ display: "block", color: "#fbbf24", marginTop: 4 }}>{limitError}</small>
                    )}
                  </div>
                );
              })}
            </div>
            <button className={commonStyles.btnPrimary} disabled={saving}>{saving ? "Saving..." : selectedPoiId ? "Save visitor stop changes" : "Save visitor stop"}</button>
            {selectedPoiId && <button type="button" className={commonStyles.btnCancel} onClick={resetForm}>Cancel Edit</button>}
          </form>
        )}
        <div>{visibleLandmarks.map((landmark) => {
          const landmarkPois = visiblePois.filter((poi) => poi.landmarkId === landmark.id);
          const catalog = createPoiCatalog(institutionId, landmark, landmarkPois, contents, { includeDrafts: true });
          const sharedQr = landmark.poiQrCode || landmarkPois[0]?.qrCode || "";
          return <div key={landmark.id} style={{ padding: 16, border: "1px solid #333", borderRadius: 10, marginBottom: 16, background: "#111827" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12 }}>
              <div>
                <strong style={{ color: "#d4af37" }}>{landmark.landmarkName || landmark.institutionName}</strong>
                <div style={{ color: "#888", fontSize: 12 }}>Site visitor QR code</div>
              </div>
              {sharedQr ? <QRCodeCanvas id={`landmark-poi-qr-${landmark.id}`} value={sharedQr} size={72} includeMargin /> : null}
            </div>
            {sharedQr ? (
              <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
                <button type="button" className={commonStyles.btnOutline} onClick={() => downloadQrCode(`landmark-poi-qr-${landmark.id}`, `${(landmark.landmarkName || landmark.institutionName || "site").replace(/[^a-z0-9-_]/gi, "-")}-visitor-qr`)}>Download site QR</button>
                <button type="button" className={commonStyles.btnOutline} onClick={() => printQrCode(`landmark-poi-qr-${landmark.id}`, `${landmark.landmarkName || landmark.institutionName || "Site"} visitor QR`, sharedQr)}>Print site QR</button>
              </div>
            ) : !adminMode ? (
              <button type="button" className={commonStyles.btnOutline} onClick={() => generateLandmarkPoiQr(landmark.id)} style={{ marginBottom: 12 }}>Generate site QR code</button>
            ) : null}
            <div style={{ marginBottom: 12 }}>
              <button type="button" className={commonStyles.btnOutline} disabled={!!poiLoadError || !catalog?.pois.length}
                onClick={() => exportPoiList(catalog)}>
                Export POIs for Unity
              </button>
              {!poiLoadError && !catalog?.pois.length && <div style={{ color: "#888", fontSize: 12, marginTop: 4 }}>
                Link a POI to published Information, Fun Fact, or Quiz content to export it.
              </div>}
            </div>
            {landmarkPois.length === 0 ? (
              <div style={{ color: "#888", paddingTop: 8 }}>No visitor stops at this site yet.</div>
            ) : (
              <div>
                {landmarkPois.map((poi, index) => {
                  const poiContent = (Array.isArray(poi.contentIds) ? poi.contentIds : [])
                    .map((contentId) => availableContent.find((content) => content.id === contentId))
                    .filter(Boolean);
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
                        {poi.markerImageUrl && Number.isFinite(poi.markerWidthMeters) && <div style={{ color: "#4ade80", fontSize: 12, marginTop: 4 }}>Plaque photo and width saved ({poi.markerWidthMeters} m)</div>}
                        {poiContent.length > 0 && <div style={{ color: "#888", fontSize: 12, marginTop: 4 }}>{poiContent.map((content) => `${content.title} (${content.type})`).join(" • ")}</div>}
                        {!poiContent.length && <div style={{ color: "#888", fontSize: 12, marginTop: 4 }}>No content assigned</div>}
                      </div>
                      {!adminMode && (
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <button type="button" className={commonStyles.btnOutline} onClick={() => editPoi(poi)}>Edit stop</button>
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
  </div>;
};

export default POIManagement;
