import React, { useCallback, useEffect, useRef, useState } from "react";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { collection, doc, getDocs, getDoc, query, serverTimestamp, setDoc, updateDoc, where, deleteField } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { QRCodeCanvas } from "qrcode.react";
import commonStyles from "../../components/common/Common.module.css";
import PageHeader from "../../components/common/PageHeader";
import { db, storage } from "../../lib/firebase";
import { writeAuditLog } from "../../lib/auditLog";
import { isInstitutionActive } from "../../lib/institutionStatus";
import { syncGeneratedInstitutionTour } from "../../lib/generatedTours";
import { deleteStorageFile } from "../../lib/storageUpload";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import { useOptionalActiveLandmark } from "../../context/ActiveLandmarkContext";
import { isPoiReadyForFloorPlan } from "../../lib/contentQuality";

const FloorPlan = ({ adminMode = false }) => {
  const activeLandmarkContext = useOptionalActiveLandmark();
  const activeLandmarkId = adminMode ? "" : activeLandmarkContext?.activeLandmarkId || "";
  const setActiveLandmarkId = activeLandmarkContext?.setActiveLandmarkId;
  const [institutionId, setInstitutionId] = useState(null);
  const [institutions, setInstitutions] = useState([]);
  const [institutionName, setInstitutionName] = useState("");
  const [floorPlan, setFloorPlan] = useState(null);
  const [floorPlanIsLegacy, setFloorPlanIsLegacy] = useState(false);
  const [selectedLandmarkId, setSelectedLandmarkId] = useState("");
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState("");
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragStart, setDragStart] = useState(null);
  const [pois, setPois] = useState([]);
  const [contents, setContents] = useState([]);
  const [landmarks, setLandmarks] = useState([]);
  const [qrMessage, setQrMessage] = useState("");
  const [poiSearch, setPoiSearch] = useState("");
  const [selectedPoiId, setSelectedPoiId] = useState("");
  const [placementMode, setPlacementMode] = useState(false);
  const [savingMarker, setSavingMarker] = useState(false);
  const fileInputRef = useRef(null);
  const floorPlanLoadVersion = useRef(0);

  const loadInstitutionFloorPlan = useCallback(async (id, preferredLandmarkId = "") => {
    const version = ++floorPlanLoadVersion.current;
    if (!id) {
      setInstitutionName("");
      setFloorPlan(null);
      setFloorPlanIsLegacy(false);
      setSelectedLandmarkId("");
      setPois([]);
      setContents([]);
      setLandmarks([]);
      setMessage("");
      setLoading(false);
      return;
    }

    setLoading(true);
    setMessage("");
    setSelectedPoiId("");
    setPlacementMode(false);
    try {
      const [institutionSnapshot, legacyFloorPlanSnapshot, poiSnapshot, landmarkSnapshot, contentSnapshot] = await Promise.all([
        getDoc(doc(db, "institutions", id)),
        getDoc(doc(db, "floorPlans", id)),
        getDocs(query(collection(db, "pois"), where("institutionId", "==", id))),
        getDocs(query(collection(db, "landmarks"), where("institutionId", "==", id))),
        getDocs(query(collection(db, "content"), where("institutionId", "==", id))),
      ]);
      if (version !== floorPlanLoadVersion.current) return;
      if (!institutionSnapshot.exists()) {
        setInstitutionName("");
        setFloorPlan(null);
        setFloorPlanIsLegacy(false);
        setSelectedLandmarkId("");
        setPois([]);
        setContents([]);
        setLandmarks([]);
        setMessage("This institution no longer exists.");
        return;
      }

      const institution = institutionSnapshot.data();
      const landmarkItems = landmarkSnapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
      const nextLandmarkId = landmarkItems.some((item) => item.id === preferredLandmarkId)
        ? preferredLandmarkId
        : landmarkItems[0]?.id || "";
      const landmarkFloorPlanSnapshot = nextLandmarkId
        ? await getDoc(doc(db, "landmarkFloorPlans", nextLandmarkId))
        : null;
      if (version !== floorPlanLoadVersion.current) return;
      const hasLandmarkPlan =
        landmarkFloorPlanSnapshot?.exists() &&
        landmarkFloorPlanSnapshot.data()?.institutionId === id &&
        landmarkFloorPlanSnapshot.data()?.landmarkId === nextLandmarkId;
      const hasLegacyPlan = legacyFloorPlanSnapshot.exists();
      setInstitutionName(institution.name || id);
      setSelectedLandmarkId(nextLandmarkId);
      setFloorPlanIsLegacy(!hasLandmarkPlan && hasLegacyPlan);
      setFloorPlan(hasLandmarkPlan
        ? { id: landmarkFloorPlanSnapshot.id, ...landmarkFloorPlanSnapshot.data() }
        : hasLegacyPlan
          ? { id: legacyFloorPlanSnapshot.id, ...legacyFloorPlanSnapshot.data() }
          : null);
      setPois(poiSnapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setContents(contentSnapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      setLandmarks(landmarkItems);
      setMessage(isInstitutionActive(institution)
        ? ""
        : "This institution is inactive. Its saved floor plan is shown for administrative review.");
    } catch (error) {
      if (version !== floorPlanLoadVersion.current) return;
      console.error("Unable to load institution floor plan:", error);
      setMessage(
        getFirebaseErrorMessage(error, "Unable to load this institution's floor plan. Refresh and try again."),
      );
      setFloorPlan(null);
      setFloorPlanIsLegacy(false);
      setPois([]);
      setLandmarks([]);
    } finally {
      if (version === floorPlanLoadVersion.current) setLoading(false);
    }
  }, []);

  useEffect(() => onAuthStateChanged(getAuth(), async (user) => {
    if (!user) {
      setLoading(false);
      return;
    }
    try {
      if (adminMode) {
        const institutionSnapshot = await getDocs(collection(db, "institutions"));
        setInstitutions(institutionSnapshot.docs.map((item) => ({
          id: item.id,
          ...item.data(),
        })));
        setInstitutionId("");
        setInstitutionName("");
        setFloorPlan(null);
        setPois([]);
        setLandmarks([]);
        setLoading(false);
        return;
      }

      const profile = await getDoc(doc(db, "users", user.uid));
      const id = profile.exists() ? profile.data().institutionId : null;
      setInstitutionId(id || "");
      if (!id) setLoading(false);
    } catch (error) {
      console.error("Unable to initialize floor plan:", error);
      setMessage(
        getFirebaseErrorMessage(error, "Unable to load floor plan data. Refresh and try again."),
      );
      setLoading(false);
    }
  }), [adminMode]);

  useEffect(() => {
    if (adminMode || !institutionId || !activeLandmarkId) return;
    loadInstitutionFloorPlan(institutionId, activeLandmarkId);
  }, [activeLandmarkId, adminMode, institutionId, loadInstitutionFloorPlan]);

  const handleLandmarkChange = async (event) => {
    const id = event.target.value;
    setSelectedLandmarkId(id);
    setLoading(true);
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setSelectedPoiId("");
    setPlacementMode(false);
    setQrMessage("");
    if (adminMode) await loadInstitutionFloorPlan(institutionId, id);
    else setActiveLandmarkId?.(id);
  };

  const handleInstitutionChange = async (event) => {
    const id = event.target.value;
    setInstitutionId(id);
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setSelectedPoiId("");
    setSelectedLandmarkId("");
    setQrMessage("");
    await loadInstitutionFloorPlan(id);
  };

  const getQrCanvas = (landmarkId) => document.getElementById(`admin-landmark-qr-${landmarkId}`);

  const downloadLandmarkQr = (landmark) => {
    const canvas = getQrCanvas(landmark.id);
    if (!canvas) {
      setQrMessage("The QR image is not ready yet.");
      return;
    }
    const link = document.createElement("a");
    link.download = `${(landmark.landmarkName || landmark.institutionName || "landmark").replace(/[^a-z0-9-_]/gi, "-")}-poi-qr.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
    setQrMessage("");
  };

  const copyLandmarkQr = async (landmark) => {
    const canvas = getQrCanvas(landmark.id);
    if (!canvas) {
      setQrMessage("The QR image is not ready yet.");
      return;
    }
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
      setQrMessage("Copying QR images is not supported by this browser. Use Download QR instead.");
      return;
    }
    try {
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob((imageBlob) => imageBlob
          ? resolve(imageBlob)
          : reject(new Error("Unable to create the QR image.")), "image/png");
      });
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setQrMessage("QR image copied to clipboard.");
    } catch (error) {
      console.error("Unable to copy landmark QR image:", error);
      setQrMessage("Unable to copy the QR image. Check clipboard permissions or use Download QR.");
    }
  };

  const printLandmarkQr = (landmark, qrCode) => {
    const canvas = getQrCanvas(landmark.id);
    if (!canvas) {
      setQrMessage("The QR image is not ready yet.");
      return;
    }
    const printWindow = window.open("", "_blank", "width=500,height=600");
    if (!printWindow) {
      setQrMessage("Allow pop-ups to print this QR code.");
      return;
    }
    const title = landmark.landmarkName || landmark.institutionName || "Landmark";
    printWindow.document.write(`<html><head><title>${title} Site QR Code</title></head><body style="font-family:sans-serif;text-align:center;padding:32px"><h1>${title}</h1><img src="${canvas.toDataURL("image/png")}" alt="QR code for ${title}" /><p>${qrCode}</p><script>window.onload=()=>{window.print();window.close();};</script></body></html>`);
    printWindow.document.close();
    setQrMessage("");
  };

  const resetViewer = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleFileChange = (event) => {
    const selected = event.target.files?.[0];
    if (!selected) return;
    const validType = ["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(selected.type);
    if (!validType) {
      setFile(null);
      event.target.value = "";
      setMessage("Upload a PNG, JPG, WEBP, or PDF floor plan.");
      return;
    }
    if (selected.size > 15 * 1024 * 1024) {
      setFile(null);
      event.target.value = "";
      setMessage("The floor plan must be 15 MB or smaller.");
      return;
    }
    setFile(selected);
    setMessage("");
  };

  const uploadFloorPlan = async (event) => {
    event.preventDefault();
    if (!institutionId || !selectedLandmarkId || !file) return;
    setUploading(true);
    setMessage("");
    let uploadStage = "uploading the file to Firebase Storage";
    let uploadedStoragePath = "";
    let uploadCompleted = false;
    let floorPlanSaved = false;
    try {
      const storagePath = `floor-plans/${institutionId}/${selectedLandmarkId}-${Date.now()}-${file.name.replace(/[^a-z0-9._-]/gi, "-")}`;
      uploadedStoragePath = storagePath;
      const fileRef = ref(storage, storagePath);
      await uploadBytes(fileRef, file, { contentType: file.type });
      uploadCompleted = true;
      const url = await getDownloadURL(fileRef);
      uploadStage = "saving floor-plan metadata in Firestore";
      const floorPlanData = {
        institutionId,
        landmarkId: selectedLandmarkId,
        name: file.name,
        fileType: file.type,
        storagePath,
        url,
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, "landmarkFloorPlans", selectedLandmarkId), floorPlanData, { merge: true });
      floorPlanSaved = true;
      setFloorPlan({ ...floorPlanData, id: selectedLandmarkId });
      setFloorPlanIsLegacy(false);

      const warnings = [];
      try {
        await syncGeneratedInstitutionTour(institutionId);
      } catch (tourError) {
        console.error("Floor plan uploaded, but the generated tour could not be refreshed:", tourError);
        warnings.push("the generated tour could not be refreshed");
      }
      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: "floorPlan.uploaded",
          entityType: "floorPlan",
          entityId: selectedLandmarkId,
          metadata: { institutionId, landmarkId: selectedLandmarkId, fileName: file.name, fileType: file.type },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Floor plan was saved, but its audit record could not be written:", auditError);
        warnings.push("its activity record could not be saved");
      }

      if (!floorPlanIsLegacy && floorPlan?.storagePath && floorPlan.storagePath !== storagePath) {
        try {
          await deleteStorageFile(floorPlan.storagePath);
        } catch (cleanupError) {
          console.error("New floor plan was saved, but the previous file could not be removed:", cleanupError);
          warnings.push("the previous floor-plan file could not be removed");
        }
      }

      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      resetViewer();
      setMessage(warnings.length
        ? `Floor plan saved successfully, but ${warnings.join(" and ")}.`
        : "Floor plan uploaded successfully.");
    } catch (error) {
      console.error(`Unable to complete floor-plan upload while ${uploadStage}:`, error);
      const code = error?.code || "unknown";
      let failureMessage;
      if (code === "storage/unauthorized") {
        failureMessage = `Upload blocked: your account isn't authorized to upload floor plans for institution (${institutionId}). Confirm your curator profile is assigned to this institution or ask an admin to update your access.`;
      } else if (code === "storage/cors-unsupported-method" || code === "storage/cors-unsupported-origin") {
        failureMessage = "Upload blocked by browser CORS settings on the Storage bucket. Ask an administrator to check bucket CORS rules.";
      } else if (code === "firestore/permission-denied" || code === "permission-denied") {
        failureMessage = "The file uploaded, but saving the floor-plan record was denied by Firestore rules.";
      } else {
        failureMessage = getFirebaseErrorMessage(
          error,
          `Floor-plan upload failed while ${uploadStage}.`,
        );
      }
      if (uploadCompleted && uploadedStoragePath && !floorPlanSaved) {
        try {
          await deleteStorageFile(uploadedStoragePath);
        } catch (cleanupError) {
          console.error("Unable to remove the uncommitted floor-plan upload:", cleanupError);
        }
      }
      setMessage(failureMessage);
    } finally {
      setUploading(false);
    }
  };

  const handlePointerDown = (event) => {
    if (placementMode) return;
    if (floorPlan?.fileType === "application/pdf") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragStart({ x: event.clientX - offset.x, y: event.clientY - offset.y });
  };

  const placeSelectedPoi = async (event) => {
    if (
      !placementMode ||
      !selectedLandmarkId ||
      !visiblePois.some((poi) => poi.id === selectedPoiId) ||
      !floorPlan ||
      floorPlan.fileType === "application/pdf"
    ) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(100, ((event.clientX - bounds.left) / bounds.width) * 100));
    const y = Math.max(0, Math.min(100, ((event.clientY - bounds.top) / bounds.height) * 100));
    setSavingMarker(true);
    try {
      const position = { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) };
      await updateDoc(doc(db, "pois", selectedPoiId), {
        floorPlanPosition: position,
        floorPlanLandmarkId: floorPlanIsLegacy ? deleteField() : selectedLandmarkId,
        updatedAt: serverTimestamp(),
      });
      setPois((current) => current.map((poi) => {
        if (poi.id !== selectedPoiId) return poi;
        const updatedPoi = { ...poi, floorPlanPosition: position };
        if (floorPlanIsLegacy) delete updatedPoi.floorPlanLandmarkId;
        else updatedPoi.floorPlanLandmarkId = selectedLandmarkId;
        return updatedPoi;
      }));
      setPlacementMode(false);
      setMessage("Point-of-interest location saved.");
      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: "floorPlan.poi_placed",
          entityType: "poi",
          entityId: selectedPoiId,
          metadata: { institutionId, landmarkId: selectedLandmarkId, name: pois.find((poi) => poi.id === selectedPoiId)?.name || "" },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("POI location was saved, but its audit record could not be written:", auditError);
        setMessage("Point-of-interest location saved, but its activity record could not be saved.");
      }
    } catch (error) {
      console.error("Unable to place POI on floor plan:", error);
      setMessage(getFirebaseErrorMessage(error, "Unable to save the point-of-interest location. Try again."));
    } finally {
      setSavingMarker(false);
    }
  };

  const removeSelectedPoiPin = async () => {
    if (!selectedPoiId || !placedPois.some((poi) => poi.id === selectedPoiId)) return;
    setSavingMarker(true);
    setMessage("");
    try {
      await updateDoc(doc(db, "pois", selectedPoiId), {
        floorPlanPosition: deleteField(),
        floorPlanLandmarkId: deleteField(),
        updatedAt: serverTimestamp(),
      });
      setPois((current) => current.map((poi) => {
        if (poi.id !== selectedPoiId) return poi;
        const updatedPoi = { ...poi };
        delete updatedPoi.floorPlanPosition;
        delete updatedPoi.floorPlanLandmarkId;
        return updatedPoi;
      }));
      setPlacementMode(false);
      setMessage("Pin removed successfully.");
      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: "floorPlan.poi_pin_removed",
          entityType: "poi",
          entityId: selectedPoiId,
          metadata: { institutionId, landmarkId: selectedLandmarkId, name: pois.find((poi) => poi.id === selectedPoiId)?.name || "" },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("POI pin was removed, but its audit record could not be written:", auditError);
        setMessage("Pin removed, but its activity record could not be saved.");
      }
    } catch (error) {
      console.error("Unable to remove POI pin:", error);
      setMessage(getFirebaseErrorMessage(error, "Unable to remove the point-of-interest pin. Try again."));
    } finally {
      setSavingMarker(false);
    }
  };

  const handlePointerMove = (event) => {
    if (!dragStart) return;
    setOffset({ x: event.clientX - dragStart.x, y: event.clientY - dragStart.y });
  };

  if (
    loading ||
    (!adminMode && activeLandmarkId && selectedLandmarkId !== activeLandmarkId)
  ) {
    return <div style={{ padding: 20, color: "#fff" }}>Loading floor plan...</div>;
  }

  const selectedLandmark = landmarks.find((landmark) => landmark.id === selectedLandmarkId);
  const visiblePois = pois.filter(
    (poi) => poi.landmarkId === selectedLandmarkId && isPoiReadyForFloorPlan(poi, contents),
  );
  const hasCurrentPlanPin = (poi) => Boolean(
    poi.floorPlanPosition &&
    (floorPlanIsLegacy
      ? !poi.floorPlanLandmarkId
      : poi.floorPlanLandmarkId === selectedLandmarkId),
  );
  const placedPois = visiblePois.filter(hasCurrentPlanPin);
  const unplacedPois = visiblePois.filter((poi) => !hasCurrentPlanPin(poi));
  const matchingUnplacedPois = unplacedPois.filter((poi) => poi.name?.toLowerCase().includes(poiSearch.trim().toLowerCase()));

  if (adminMode) {
    const selectedInstitution = institutions.find((institution) => institution.id === institutionId);
    const selectedPoi = pois.find((poi) => poi.id === selectedPoiId);
    const landmarkPoiGroups = landmarks.map((landmark) => {
      const landmarkPois = visiblePois.filter((poi) => poi.landmarkId === landmark.id);
      return {
        landmark,
        pois: landmarkPois,
        qrCode: landmark.poiQrCode || landmarkPois.find((poi) => poi.qrCode)?.qrCode || "",
      };
    });
    const knownPoiIds = new Set(landmarkPoiGroups.flatMap((group) => group.pois.map((poi) => poi.id)));
    const orphanPois = visiblePois.filter((poi) => !knownPoiIds.has(poi.id));
    return (
      <div style={{ padding: 20, color: "#ccc" }}>
        <PageHeader
          eyebrow="Administration"
          title="Floor Plan"
          description="Select an institution to inspect its floor plan and points of interest. This admin view is read-only."
        />
        <div style={{ marginBottom: 20 }}>
          <label htmlFor="admin-floor-plan-institution" style={{ color: "#ddd" }}>
            Institution
            <select
              id="admin-floor-plan-institution"
              value={institutionId || ""}
              onChange={handleInstitutionChange}
              className={commonStyles.formControl}
              style={{ display: "block", marginTop: 6, width: "auto", minWidth: 280, padding: 8, colorScheme: "dark" }}
            >
              <option value="">Select an institution</option>
              {institutions.map((institution) => (
                <option key={institution.id} value={institution.id}>
                  {institution.name || institution.id}{isInstitutionActive(institution) ? "" : " (Inactive)"}
                </option>
              ))}
            </select>
          </label>
          {selectedInstitution && <p style={{ margin: "10px 0 0", color: "#aaa" }}>Viewing: {institutionName}</p>}
          {institutionId && landmarks.length > 0 && (
            <label htmlFor="admin-floor-plan-landmark" style={{ display: "block", marginTop: 12, color: "#ddd" }}>
              Site
              <select
                id="admin-floor-plan-landmark"
                value={selectedLandmarkId}
                onChange={handleLandmarkChange}
                className={commonStyles.formControl}
                style={{ display: "block", marginTop: 6, width: "auto", minWidth: 280, padding: 8, colorScheme: "dark" }}
              >
                {landmarks.map((landmark) => (
                  <option key={landmark.id} value={landmark.id}>
                    {landmark.landmarkName || landmark.institutionName || landmark.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {message && <p role="status" style={{ marginTop: 10, color: "#fbbf24" }}>{message}</p>}
        </div>
        {!institutionId ? (
          <section className={commonStyles.contentCard} style={{ padding: 20, color: "#999" }}>
            Choose an institution to view its floor plan.
          </section>
        ) : !floorPlan ? (
          <section className={commonStyles.contentCard} style={{ padding: 20, color: "#999" }}>
            No floor plan has been uploaded for this landmark.
          </section>
        ) : (
          <section className={commonStyles.contentCard} style={{ padding: 16, display: "flex", flexDirection: "column", alignItems: "stretch", gap: 12, minHeight: 0 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <h3 style={{ color: "#fff", margin: 0 }}>{floorPlan.name || "Floor plan"}</h3>
              <span style={{ color: "#999" }}>{placedPois.length} of {visiblePois.length} points of interest placed · Read-only</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(220px, 300px)", gap: 16, alignItems: "start" }}>
              {floorPlan.fileType === "application/pdf" ? (
                <iframe title={`${institutionName} floor plan`} src={floorPlan.url} style={{ display: "block", width: "100%", height: "min(70vh, 700px)", border: "1px solid #444", background: "#fff" }} />
              ) : (
                <div style={{ position: "relative", display: "flex", justifyContent: "center", alignItems: "center", width: "100%", minHeight: 300, maxHeight: "70vh", overflow: "auto", background: "#111", border: "1px solid #444" }}>
                  <div style={{ position: "relative", display: "inline-block", maxWidth: "100%" }}>
                    <img src={floorPlan.url} alt={`${institutionName} floor plan`} style={{ display: "block", maxWidth: "100%", maxHeight: "70vh", height: "auto", objectFit: "contain" }} />
                    {placedPois.map((poi, index) => (
                      <button
                        key={poi.id}
                        type="button"
                        title={poi.name}
                        aria-label={`Show point of interest ${poi.name}`}
                        onClick={() => setSelectedPoiId(poi.id)}
                        style={{
                          position: "absolute",
                          left: `${poi.floorPlanPosition.x}%`,
                          top: `${poi.floorPlanPosition.y}%`,
                          transform: "translate(-50%, -50%)",
                          width: 34,
                          height: 34,
                          display: "grid",
                          placeItems: "center",
                          borderRadius: "50%",
                          border: "2px solid #fff",
                          background: poi.id === selectedPoiId ? "#ef4444" : "#d4af37",
                          color: "#111",
                          cursor: "pointer",
                          boxShadow: "0 2px 7px #0008",
                          fontWeight: 700,
                        }}
                      >
                        {index + 1}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <aside aria-label="Points of Interest and QR codes" style={{ maxHeight: "min(70vh, 700px)", overflowY: "auto", padding: 12, border: "1px solid #333", borderRadius: 8, background: "#171717" }}>
                <h4 style={{ color: "#fff", margin: "0 0 10px" }}>Sites &amp; Points of Interest ({pois.length})</h4>
                {landmarkPoiGroups.length === 0 && pois.length === 0 ? (
                  <p style={{ color: "#888", margin: 0 }}>No sites or points of interest for this institution.</p>
                ) : (
                  <div style={{ display: "grid", gap: 8 }}>
                    {landmarkPoiGroups.map(({ landmark, pois: landmarkPois, qrCode }) => {
                      const qrId = `admin-landmark-qr-${landmark.id}`;
                      return (
                        <section key={landmark.id} style={{ padding: 10, border: "1px solid #333", borderRadius: 6, background: "#202020" }}>
                          <strong style={{ color: "#d4af37" }}>{landmark.landmarkName || landmark.institutionName || "Unnamed landmark"}</strong>
                          <p style={{ color: "#888", fontSize: 12, margin: "3px 0 8px" }}>Shared site QR</p>
                          {qrCode ? (
                            <>
                              <div style={{ display: "flex", justifyContent: "center", padding: 10, background: "#fff", width: "fit-content", borderRadius: 4 }}>
                                <QRCodeCanvas id={qrId} value={qrCode} size={132} includeMargin />
                              </div>
                              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                                <button type="button" className={commonStyles.btnOutline} style={{ padding: "6px 9px", fontSize: 12 }} onClick={() => downloadLandmarkQr(landmark)}>Download QR</button>
                                <button type="button" className={commonStyles.btnOutline} style={{ padding: "6px 9px", fontSize: 12 }} onClick={() => copyLandmarkQr(landmark)}>Copy image</button>
                                <button type="button" className={commonStyles.btnOutline} style={{ padding: "6px 9px", fontSize: 12 }} onClick={() => printLandmarkQr(landmark, qrCode)}>Print QR</button>
                              </div>
                            </>
                          ) : (
                            <p style={{ color: "#888", fontSize: 12, margin: 0 }}>No shared QR has been generated for this landmark.</p>
                          )}
                          {landmarkPois.length === 0 ? (
                            <p style={{ color: "#888", fontSize: 12, margin: "10px 0 0" }}>No points of interest at this site.</p>
                          ) : (
                            <div style={{ display: "grid", gap: 6, marginTop: 10 }}>
                              {landmarkPois.map((poi) => {
                                const poiNumber = placedPois.findIndex((placedPoi) => placedPoi.id === poi.id) + 1;
                                return (
                                  <button
                                    key={poi.id}
                                    type="button"
                                    onClick={() => setSelectedPoiId(poi.id)}
                                    style={{
                                      display: "flex",
                                      justifyContent: "space-between",
                                      alignItems: "center",
                                      gap: 8,
                                      width: "100%",
                                      padding: "8px 10px",
                                      textAlign: "left",
                                      color: "#eee",
                                      background: poi.id === selectedPoiId ? "rgba(212,175,55,0.18)" : "#292929",
                                      border: `1px solid ${poi.id === selectedPoiId ? "#d4af37" : "#3a3a3a"}`,
                                      borderRadius: 6,
                                      cursor: "pointer",
                                    }}
                                  >
                                    <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                      <span style={{ color: "#d4af37", minWidth: 18 }}>{poiNumber || "–"}</span>
                                      <span>{poi.name || "Unnamed point of interest"}</span>
                                    </span>
                                    <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                      {poi.imageUrl && <img src={poi.imageUrl} alt={`Location reference for ${poi.name || "point of interest"}`} style={{ width: 48, height: 40, objectFit: "cover", borderRadius: 4 }} />}
                                      <small style={{ color: "#999", whiteSpace: "nowrap" }}>{poiNumber ? "On map" : "Not placed"}</small>
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </section>
                      );
                    })}
                    {orphanPois.length > 0 && (
                      <section style={{ padding: 10, border: "1px solid #704b27", borderRadius: 6, background: "#241d16" }}>
                        <strong style={{ color: "#fbbf24" }}>Points of Interest without a site</strong>
                        {orphanPois.map((poi) => (
                          <button key={poi.id} type="button" onClick={() => setSelectedPoiId(poi.id)} style={{ display: "block", width: "100%", marginTop: 6, padding: 8, textAlign: "left", color: "#eee", background: "#292929", border: "1px solid #3a3a3a", borderRadius: 6, cursor: "pointer" }}>
                            <span style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                              <span>{poi.name || "Unnamed point of interest"} · {poi.floorPlanPosition ? "On map" : "Not placed"}</span>
                              {poi.imageUrl && <img src={poi.imageUrl} alt={`Location reference for ${poi.name || "point of interest"}`} style={{ width: 48, height: 40, objectFit: "cover", borderRadius: 4 }} />}
                            </span>
                          </button>
                        ))}
                      </section>
                    )}
                  </div>
                )}
              </aside>
            </div>
            {selectedPoi?.imageUrl && (
              <figure style={{ margin: 0, padding: 12, border: "1px solid #333", borderRadius: 8, background: "#171717" }}>
                <figcaption style={{ color: "#fff", marginBottom: 8 }}>
                  Location image · {selectedPoi.name || "Unnamed point of interest"}
                </figcaption>
                <img
                  src={selectedPoi.imageUrl}
                  alt={`Location reference for ${selectedPoi.name || "point of interest"}`}
                  style={{ display: "block", maxWidth: "100%", maxHeight: 420, objectFit: "contain", borderRadius: 6 }}
                />
              </figure>
            )}
            {qrMessage && <p role="status" style={{ margin: 0, color: "#fbbf24" }}>{qrMessage}</p>}
            {selectedPoiId && pois.some((poi) => poi.id === selectedPoiId) && (
              <p role="status" style={{ margin: 0, color: "#ddd" }}>
                Selected: {pois.find((poi) => poi.id === selectedPoiId)?.name || "Unnamed point of interest"}
                {!pois.find((poi) => poi.id === selectedPoiId)?.floorPlanPosition && " (not placed on the floor plan)"}
              </p>
            )}
          </section>
        )}
      </div>
    );
  }

  return (
    <div style={{ padding: 20, color: "#ccc" }}>
      <PageHeader
        eyebrow="Experience design"
        title="Site Map"
        description="Choose the active site, upload its map or floor plan, then mark where each point of interest is located."
      />
      {landmarks.length > 0 && (
        <label htmlFor="curator-floor-plan-landmark" style={{ display: "block", maxWidth: 420, marginBottom: 16, color: "#fff" }}>
          Active site
          <select
            id="curator-floor-plan-landmark"
            className={commonStyles.formControl}
            value={selectedLandmarkId}
            onChange={handleLandmarkChange}
            style={{ display: "block", marginTop: 6 }}
          >
            {landmarks.map((landmark) => (
              <option key={landmark.id} value={landmark.id}>
                {landmark.landmarkName || landmark.institutionName || landmark.id}
              </option>
            ))}
          </select>
        </label>
      )}
      {floorPlanIsLegacy && (
        <p role="status" style={{ color: "#fbbf24", margin: "0 0 16px" }}>
          Showing the institution’s legacy floor plan. Uploading here creates a separate floor plan for {selectedLandmark?.landmarkName || "this landmark"}.
        </p>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "minmax(280px, 360px) 1fr", gap: 20, alignItems: "start" }}>
        <form onSubmit={uploadFloorPlan} className={commonStyles.contentCard} style={{ display: "flex", flexDirection: "column", gap: 12, padding: 20 }}>
          <h3 style={{ color: "#fff" }}>{selectedLandmark?.landmarkName || "Site"} map or floor plan</h3>
          <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={handleFileChange} style={{ color: "#ccc" }} />
          <small style={{ color: "#888" }}>PNG, JPG, WEBP, or PDF. Maximum 15 MB. Uploading replaces the current floor plan.</small>
          {file && <div style={{ color: "#d4af37" }}>Selected: {file.name}</div>}
          {message && <div role="status" style={{ color: message.includes("successfully") ? "#86efac" : "#fbbf24" }}>{message}</div>}
          <button className={commonStyles.btnPrimary} disabled={!file || !selectedLandmarkId || uploading}>{uploading ? "Uploading..." : "Upload Floor Plan"}</button>
        </form>

        <section className={commonStyles.contentCard} style={{ padding: 16, display: "flex", flexDirection: "column", minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
            <div><h3 style={{ color: "#fff", marginBottom: 2 }}>{floorPlan?.name || "No floor plan uploaded"}</h3><small style={{ color: "#888" }}>{floorPlan ? "Interactive preview" : "Upload a file to begin"}</small></div>
            {floorPlan && floorPlan.fileType !== "application/pdf" && <div style={{ display: "flex", gap: 6 }}><button type="button" className={commonStyles.btnOutline} onClick={() => setScale((value) => Math.min(value + 0.25, 4))}>Zoom in</button><button type="button" className={commonStyles.btnOutline} onClick={() => setScale((value) => Math.max(value - 0.25, 0.5))}>Zoom out</button><button type="button" className={commonStyles.btnOutline} onClick={resetViewer}>Reset</button></div>}
          </div>
          {floorPlan ? floorPlan.fileType === "application/pdf" ? <iframe title="Uploaded floor plan" src={floorPlan.url} style={{ width: "100%", height: 600, border: "1px solid #444", background: "#fff" }} /> : <>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
              <select className={commonStyles.formControl} value={selectedPoiId} onChange={(event) => setSelectedPoiId(event.target.value)} style={{ width: "auto", minWidth: 220, padding: 8, colorScheme: "dark" }}>
                <option value="">Select a point of interest to place or move</option>
                {visiblePois.map((poi) => <option key={poi.id} value={poi.id}>{poi.name}</option>)}
              </select>
              <button type="button" className={commonStyles.btnPrimary} disabled={!selectedPoiId || savingMarker} onClick={() => setPlacementMode((current) => !current)}>
                  {placementMode ? "Click the map..." : placedPois.some((poi) => poi.id === selectedPoiId) ? "Move point-of-interest marker" : "Place point-of-interest marker"}
              </button>
                <button type="button" className={commonStyles.btnOutline} disabled={!selectedPoiId || savingMarker || !placedPois.some((poi) => poi.id === selectedPoiId)} onClick={removeSelectedPoiPin}>
                  Remove pin
                </button>
              {visiblePois.length === 0 && <small style={{ color: "#888" }}>Create points of interest for this site first, then place them here.</small>}
            </div>
            <section aria-label="Points of Interest without a map marker" style={{ marginBottom: 12, padding: 12, border: "1px solid #444", background: "#171717" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
                <strong style={{ color: "#fff" }}>Points of Interest without a map marker <span style={{ color: "#d4af37" }}>({unplacedPois.length})</span></strong>
                <input type="search" aria-label="Search points of interest without a map marker" placeholder="Search points of interest" value={poiSearch} onChange={(event) => setPoiSearch(event.target.value)} style={{ minWidth: 220, padding: 8 }} />
              </div>
              {matchingUnplacedPois.length === 0 ? <small style={{ color: "#888" }}>{unplacedPois.length ? "No unplaced points of interest match this search." : "All points of interest have been placed."}</small> : <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {matchingUnplacedPois.map((poi) => <button key={poi.id} type="button" className={commonStyles.btnOutline} onClick={() => { setSelectedPoiId(poi.id); setPlacementMode(true); }}>{poi.name || "Unnamed point of interest"} · Place</button>)}
              </div>}
            </section>
            <div onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={() => setDragStart(null)} onPointerCancel={() => setDragStart(null)} style={{ display: "flex", justifyContent: "center", alignItems: "center", width: "100%", height: 600, overflow: "hidden", background: "#f5f5f5", border: placementMode ? "2px solid #d4af37" : "1px solid #444", cursor: placementMode ? "crosshair" : dragStart ? "grabbing" : "grab", touchAction: "none" }}>
              <div onClick={placeSelectedPoi} style={{ position: "relative", display: "inline-block", height: "100%", maxWidth: "100%", transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`, transformOrigin: "top left" }}>
                <img src={floorPlan.url} alt={floorPlan.name} draggable="false" style={{ display: "block", width: "auto", height: "100%", maxWidth: "100%", maxHeight: "100%", userSelect: "none" }} />
                {placedPois.map((poi) => <button key={poi.id} type="button" title={poi.name} onClick={(event) => { event.stopPropagation(); setSelectedPoiId(poi.id); }} style={{ position: "absolute", left: `${poi.floorPlanPosition.x}%`, top: `${poi.floorPlanPosition.y}%`, transform: "translate(-50%, -50%)", width: 34, height: 34, borderRadius: "50%", border: "2px solid #fff", background: poi.id === selectedPoiId ? "#ef4444" : "#d4af37", color: "#111", cursor: "pointer", boxShadow: "0 2px 7px #0008", fontWeight: 700 }}>•</button>)}
              </div>
            </div>
          </> : <div style={{ height: 600, display: "grid", placeItems: "center", border: "1px dashed #555", color: "#888" }}>Your floor plan preview will appear here.</div>}
        </section>
      </div>
    </div>
  );
};

export default FloorPlan;