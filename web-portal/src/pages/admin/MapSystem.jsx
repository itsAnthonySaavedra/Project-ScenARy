import React, { useCallback, useEffect, useState } from "react";
import PropTypes from "prop-types";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  useMapEvents,
} from "react-leaflet";
import {
  collection,
  onSnapshot,
  addDoc,
  updateDoc,
  doc,
  serverTimestamp,
  query,
  where,
  getDocs,
} from "firebase/firestore";
import { db } from "../../lib/firebase";
import { useAuth } from "../../context/AuthContext";
import { writeAuditLog } from "../../lib/auditLog";
import PageHeader from "../../components/common/PageHeader";
import Modal from "../../components/common/Modal";
import commonStyles from "../../components/common/Common.module.css";
import LandmarkHoldControls from "../../components/common/LandmarkHoldControls";
import { buildGeneratedExperiences } from "../../lib/generatedExperiences";
import { collectLandmarkAttachments, deleteLandmarkWithAttachments } from "../../lib/landmarkDeletion";
import { MODEL_CONTENT_TYPE, normalizeContentType } from "../../lib/contentTypes";
import { syncGeneratedInstitutionTour } from "../../lib/generatedTours";
import { isInstitutionActive } from "../../lib/institutionStatus";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import "leaflet/dist/leaflet.css";
import L from "leaflet";

const mapPinIcon = L.divIcon({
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

const cebuBounds = [
  [9.3826, 123.2324],
  [11.35, 124.1],
];
const cebuLatLngBounds = L.latLngBounds(cebuBounds);

// Landmark details that only System Admins may change after a pin is placed.
const editableLandmarkFields = {
  landmarkName: { label: "title", auditAction: "landmark.renamed" },
  address: { label: "address", auditAction: "landmark.address_updated" },
};

const markerFieldLabelStyle = {
  color: "#d4af37",
  fontSize: "0.8rem",
  display: "block",
  marginBottom: "4px",
};

const popupFieldLabelStyle = {
  display: "block",
  marginTop: 10,
  marginBottom: 4,
  fontSize: "0.75rem",
  fontWeight: 700,
  letterSpacing: "0.04em",
  textTransform: "uppercase",
  color: "#855e2e",
};

const formatDistance = (meters) =>
  meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(2)} km`;

const LandmarkDetailField = ({ id, label, value, savedValue, saving, onChange, onSave }) => {
  const trimmedValue = value.trim();
  const canSave = Boolean(trimmedValue) && trimmedValue !== savedValue.trim() && !saving;
  return (
    <>
      <label htmlFor={id} style={popupFieldLabelStyle}>
        {label}
      </label>
      <div style={{ display: "flex", gap: 6 }}>
        <input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && canSave) onSave(value);
          }}
          style={{
            minWidth: 0,
            flex: 1,
            padding: "7px 10px",
            fontSize: "0.95rem",
            color: "#111827",
            background: "#f9fafb",
            border: "1px solid #d1d5db",
            borderRadius: 6,
            outlineColor: "#c19a4b",
          }}
        />
        <button
          type="button"
          disabled={!canSave}
          onClick={() => onSave(value)}
          style={{
            padding: "7px 14px",
            fontSize: "0.85rem",
            fontWeight: 600,
            borderRadius: 6,
            border: "1px solid",
            borderColor: canSave ? "#a17a2b" : "#e5e7eb",
            background: canSave ? "#d4af37" : "#f3f4f6",
            color: canSave ? "#1f1300" : "#9ca3af",
            cursor: canSave ? "pointer" : "default",
          }}
        >
          {saving ? "Saving..." : "Save"}
        </button>
      </div>
    </>
  );
};

const hasValidCoords = (item) =>
  typeof item?.lat === "number" &&
  Number.isFinite(item.lat) &&
  typeof item?.lng === "number" &&
  Number.isFinite(item.lng);

const MapSystem = () => {
  const { currentUser, currentRole } = useAuth();
  const [markers, setMarkers] = useState([]);
  const [institutions, setInstitutions] = useState([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [tempCoords, setTempCoords] = useState(null);
  const [landmarkName, setLandmarkName] = useState("");
  const [address, setAddress] = useState("");
  const [savingInstitutionId, setSavingInstitutionId] = useState(null);
  const [markerFormError, setMarkerFormError] = useState("");
  const [landmarkNameDrafts, setLandmarkNameDrafts] = useState({});
  const [addressDrafts, setAddressDrafts] = useState({});
  const [savingDetailKey, setSavingDetailKey] = useState("");
  const [pendingMove, setPendingMove] = useState(null);
  const [savingMove, setSavingMove] = useState(false);
  const [moveError, setMoveError] = useState("");
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingLandmark, setDeletingLandmark] = useState(false);
  const [mapLoadErrors, setMapLoadErrors] = useState({ institutions: "", landmarks: "" });

  const [activeExperiences, setActiveExperiences] = useState({});
  const [loadingExperiences, setLoadingExperiences] = useState({});
  const [experienceErrors, setExperienceErrors] = useState({});
  const activeInstitutions = institutions.filter(isInstitutionActive);
  const activeInstitutionIds = new Set(
    activeInstitutions.map((institution) => institution.id),
  );
  const activeMarkers = markers.filter(
    (marker) => activeInstitutionIds.has(marker.institutionId) && hasValidCoords(marker),
  );
  const savingMarker = savingInstitutionId !== null;
  const hasMarkerDetails = Boolean(landmarkName.trim() && address.trim());
  const canSaveMarker = hasMarkerDetails && !savingMarker;

  useEffect(() => {
    const unsubInst = onSnapshot(
      collection(db, "institutions"),
      (snapshot) => {
        setInstitutions(
          snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
        );
        setMapLoadErrors((current) => ({ ...current, institutions: "" }));
      },
      (error) => {
        console.error("Unable to load institutions for the map:", error);
        setMapLoadErrors((current) => ({
          ...current,
          institutions: getFirebaseErrorMessage(
            error,
            "Unable to load institutions. Map pins may be unavailable.",
          ),
        }));
      },
    );

    const unsubMarkers = onSnapshot(
      collection(db, "landmarks"),
      (snapshot) => {
        setMarkers(snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
        setMapLoadErrors((current) => ({ ...current, landmarks: "" }));
      },
      (error) => {
        console.error("Unable to load landmarks for the map:", error);
        setMapLoadErrors((current) => ({
          ...current,
          landmarks: getFirebaseErrorMessage(
            error,
            "Unable to load landmarks. Map pins may be unavailable.",
          ),
        }));
      },
    );

    return () => {
      unsubInst();
      unsubMarkers();
    };
  }, []);

  const handleMarkerClick = async (institutionId) => {
    if (Object.hasOwn(activeExperiences, institutionId)) return;

    setLoadingExperiences((prev) => ({ ...prev, [institutionId]: true }));
    try {
      const [poiSnap, contentSnap] = await Promise.all([
        getDocs(query(collection(db, "pois"), where("institutionId", "==", institutionId.trim()))),
        getDocs(query(collection(db, "content"), where("institutionId", "==", institutionId.trim()))),
      ]);
      const institutionLandmarks = markers.filter(
        (marker) => marker.institutionId === institutionId,
      );
      const experiences = buildGeneratedExperiences(
        institutionLandmarks,
        poiSnap.docs.map((item) => ({ id: item.id, ...item.data() })),
        contentSnap.docs.map((item) => ({ id: item.id, ...item.data() })),
      );
      setActiveExperiences((prev) => ({ ...prev, [institutionId]: experiences }));
      setExperienceErrors((prev) => ({ ...prev, [institutionId]: "" }));
    } catch (err) {
      console.error("Error generating landmark experiences:", err);
      setExperienceErrors((prev) => ({
        ...prev,
        [institutionId]: getFirebaseErrorMessage(
          err,
          "Unable to load available experiences for this institution.",
        ),
      }));
    } finally {
      setLoadingExperiences((prev) => ({ ...prev, [institutionId]: false }));
    }
  };

  const closeMarkerModal = useCallback(() => {
    setIsModalOpen(false);
    setTempCoords(null);
    setLandmarkName("");
    setAddress("");
    setMarkerFormError("");
  }, []);

  const confirmAddMarker = async (instId, instName) => {
    if (!tempCoords || !landmarkName.trim() || !address.trim()) {
      setMarkerFormError("Choose a map location and enter a landmark title and address.");
      return;
    }
    const trimmedLandmarkName = landmarkName.trim();
    const trimmedAddress = address.trim();
    setSavingInstitutionId(instId);
    setMarkerFormError("");
    let warning = "";
    try {
      const createdLandmark = await addDoc(collection(db, "landmarks"), {
        lat: parseFloat(tempCoords.lat),
        lng: parseFloat(tempCoords.lng),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        institutionId: instId,
        institutionName: instName,
        landmarkName: trimmedLandmarkName,
        address: trimmedAddress,
        status: "Unpublished",
        isPublished: false,
        publishedAt: null,
      });
      try {
        await writeAuditLog({
          actorId: currentUser?.uid,
          actorRole: currentRole,
          action: "landmark.pin_placed",
          entityType: "landmark",
          entityId: createdLandmark.id,
          metadata: {
            institutionId: instId,
            landmarkName: trimmedLandmarkName,
            address: trimmedAddress,
            lat: tempCoords.lat,
            lng: tempCoords.lng,
          },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Landmark pin was placed, but its activity record could not be written:", auditError);
        warning = "The landmark was saved, but its activity record could not be written.";
      }
      try {
        await syncGeneratedInstitutionTour(instId);
      } catch (tourError) {
        console.error("Landmark saved, but its generated tour could not be refreshed:", tourError);
        warning = [warning, "The generated tour could not be refreshed."].filter(Boolean).join(" ");
      }
      closeMarkerModal();
      if (warning) alert(warning);
    } catch (err) {
      console.error("Error saving marker:", err);
      setMarkerFormError(
        getFirebaseErrorMessage(err, "Unable to save the landmark. Check your connection and permissions."),
      );
    } finally {
      setSavingInstitutionId(null);
    }
  };

  // Deleting a landmark lists everything stored for it first, then removes all of it for good.
  const requestLandmarkDelete = async (marker) => {
    const request = { marker, attachments: null, loading: true, error: "" };
    setPendingDelete(request);
    setDeleteConfirmText("");
    try {
      const attachments = await collectLandmarkAttachments(marker);
      setPendingDelete((current) =>
        current?.marker.id === marker.id ? { ...current, attachments, loading: false } : current);
    } catch (err) {
      console.error("Unable to list what is attached to this landmark:", err);
      setPendingDelete((current) =>
        current?.marker.id === marker.id
          ? {
              ...current,
              loading: false,
              error: getFirebaseErrorMessage(err, "Unable to list what is attached to this landmark. Try again."),
            }
          : current);
    }
  };

  const cancelLandmarkDelete = useCallback(() => {
    if (deletingLandmark) return;
    setPendingDelete(null);
    setDeleteConfirmText("");
  }, [deletingLandmark]);

  const confirmLandmarkDelete = async () => {
    const request = pendingDelete;
    if (!request?.attachments) return;
    const { marker, attachments } = request;
    const landmarkTitle = marker.landmarkName || marker.institutionName || "";
    if (deleteConfirmText.trim() !== landmarkTitle.trim()) return;

    setDeletingLandmark(true);
    setPendingDelete({ ...request, error: "" });
    let failedFiles = [];
    try {
      failedFiles = await deleteLandmarkWithAttachments(marker, attachments);
    } catch (err) {
      console.error("Unable to delete landmark:", err);
      setPendingDelete({
        ...request,
        error: getFirebaseErrorMessage(
          err,
          "Unable to finish deleting this landmark. Some items may already be gone; delete it again to remove the rest.",
        ),
      });
      setDeletingLandmark(false);
      return;
    }

    const warnings = [];
    if (failedFiles.length) {
      console.error("Landmark deleted, but these Storage files could not be removed:", failedFiles);
      warnings.push(`${failedFiles.length} uploaded file(s) could not be removed from Storage.`);
    }
    try {
      await writeAuditLog({
        actorId: currentUser?.uid,
        actorEmail: currentUser?.email || null,
        actorRole: currentRole,
        action: "landmark.deleted",
        entityType: "landmark",
        entityId: marker.id,
        metadata: {
          institutionId: marker.institutionId || null,
          landmarkName: landmarkTitle,
          address: marker.address || "",
          deletedPoiCount: attachments.pois.length,
          deletedContentCount: attachments.content.length,
          deletedContentTitles: attachments.content.map((item) => item.title || "Untitled").slice(0, 50),
          deletedFloorPlan: Boolean(attachments.floorPlan),
          deletedMessageCount: attachments.messages.length,
          deletedFileCount: attachments.storagePaths.length - failedFiles.length,
          ...(failedFiles.length ? { filesNotDeleted: failedFiles } : {}),
        },
        throwOnFailure: true,
      });
    } catch (auditError) {
      console.error("Landmark was deleted, but its activity record could not be written:", auditError);
      warnings.push("Its activity record could not be written.");
    }
    if (marker.institutionId) {
      try {
        await syncGeneratedInstitutionTour(marker.institutionId);
      } catch (tourError) {
        console.error("Landmark deleted, but its generated tour could not be refreshed:", tourError);
        warnings.push("The generated tour could not be refreshed.");
      }
    }

    setActiveExperiences((current) => {
      const next = { ...current };
      delete next[marker.institutionId];
      return next;
    });
    setDeletingLandmark(false);
    setPendingDelete(null);
    setDeleteConfirmText("");
    if (warnings.length) alert(`The landmark was deleted. ${warnings.join(" ")}`);
  };

  const updateLandmarkDetail = async (marker, field, value) => {
    const { label, auditAction } = editableLandmarkFields[field];
    const trimmedValue = value.trim();
    if (!trimmedValue) return;
    const previousValue =
      field === "landmarkName" ? marker.landmarkName || marker.institutionName || "" : marker[field] || "";
    const setDrafts = field === "landmarkName" ? setLandmarkNameDrafts : setAddressDrafts;
    setSavingDetailKey(`${marker.id}:${field}`);
    try {
      await updateDoc(doc(db, "landmarks", marker.id), {
        [field]: trimmedValue,
        updatedAt: serverTimestamp(),
      });
      setDrafts((current) => {
        const next = { ...current };
        delete next[marker.id];
        return next;
      });
      const warnings = [];
      try {
        await writeAuditLog({
          actorId: currentUser?.uid,
          actorRole: currentRole,
          action: auditAction,
          entityType: "landmark",
          entityId: marker.id,
          metadata: {
            institutionId: marker.institutionId || null,
            landmarkName:
              field === "landmarkName" ? trimmedValue : marker.landmarkName || marker.institutionName || "",
            from: previousValue,
            to: trimmedValue,
          },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error(`Landmark ${label} updated, but its activity record could not be written:`, auditError);
        warnings.push("its activity record could not be written");
      }
      if (marker.institutionId) {
        try {
          await syncGeneratedInstitutionTour(marker.institutionId);
        } catch (tourError) {
          console.error(`Landmark ${label} updated, but its generated tour could not be refreshed:`, tourError);
          warnings.push("its generated tour could not be refreshed");
        }
      }
      if (warnings.length) alert(`The landmark ${label} was updated, but ${warnings.join(" and ")}.`);
    } catch (err) {
      console.error(`Error updating landmark ${label}:`, err);
      alert(getFirebaseErrorMessage(err, `Unable to update the landmark ${label}. Please try again.`));
    } finally {
      setSavingDetailKey("");
    }
  };

  const requestPinMove = (marker, leafletMarker) => {
    const droppedAt = leafletMarker.getLatLng();
    if (!cebuLatLngBounds.contains(droppedAt)) {
      leafletMarker.setLatLng([marker.lat, marker.lng]);
      alert("Landmark pins must stay inside Cebu Province.");
      return;
    }
    setMoveError("");
    setPendingMove({
      markerId: marker.id,
      institutionId: marker.institutionId || null,
      name: marker.landmarkName || marker.institutionName || "this landmark",
      from: { lat: marker.lat, lng: marker.lng },
      to: { lat: Number(droppedAt.lat.toFixed(6)), lng: Number(droppedAt.lng.toFixed(6)) },
    });
  };

  const cancelPinMove = useCallback(() => {
    setPendingMove(null);
    setMoveError("");
  }, []);

  const confirmPinMove = async () => {
    const move = pendingMove;
    if (!move) return;
    setSavingMove(true);
    setMoveError("");
    try {
      await updateDoc(doc(db, "landmarks", move.markerId), {
        lat: move.to.lat,
        lng: move.to.lng,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error("Unable to move the landmark pin:", err);
      setMoveError(getFirebaseErrorMessage(err, "Unable to move the landmark pin. Please try again."));
      setSavingMove(false);
      return;
    }
    setPendingMove(null);
    setSavingMove(false);
    const warnings = [];
    try {
      await writeAuditLog({
        actorId: currentUser?.uid,
        actorRole: currentRole,
        action: "landmark.pin_moved",
        entityType: "landmark",
        entityId: move.markerId,
        metadata: {
          institutionId: move.institutionId,
          landmarkName: move.name,
          from: move.from,
          to: move.to,
        },
        throwOnFailure: true,
      });
    } catch (auditError) {
      console.error("Landmark pin moved, but its activity record could not be written:", auditError);
      warnings.push("its activity record could not be written");
    }
    if (move.institutionId) {
      try {
        await syncGeneratedInstitutionTour(move.institutionId);
      } catch (tourError) {
        console.error("Landmark pin moved, but its generated tour could not be refreshed:", tourError);
        warnings.push("its generated tour could not be refreshed");
      }
    }
    if (warnings.length) alert(`The pin was moved, but ${warnings.join(" and ")}.`);
  };

  function MapEvents() {
    useMapEvents({
      click: (e) => {
        setTempCoords(e.latlng);
        setMarkerFormError("");
        setIsModalOpen(true);
      },
    });
    return null;
  }

  return (
    <div>
      <PageHeader
        eyebrow="System Administration"
        title="Map System"
        description="Place and maintain landmark map pins, then inspect published experiences."
      />
      <div className="chart-card full-width">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
            padding: "1rem",
          }}
        >
          <div>
            <h3 style={{ color: "#d4af37", margin: 0 }}>Cebu Landmark Pins</h3>
            <small style={{ color: "#855e2e" }}>Locked to Cebu Province · Drag a pin to move it</small>
          </div>
        </div>
        <div
          role="note"
          style={{
            margin: "0 1rem 1rem",
            padding: "12px 14px",
            border: "1px solid rgba(212,175,55,.25)",
            borderRadius: 8,
            background: "rgba(212,175,55,.06)",
            color: "#cfc8b8",
            lineHeight: 1.5,
          }}
        >
          <strong>To add another landmark:</strong>
          <ol style={{ margin: "6px 0 0", paddingLeft: 22 }}>
            <li>Click the landmark’s location on the map.</li>
            <li>Enter its title and address. The assigned curator will add the description and image in Site Details.</li>
            <li>Choose the institution that owns it. The new landmark is saved separately as unpublished.</li>
          </ol>
          <p style={{ margin: "8px 0 0" }}>
            Select an existing pin to review its experiences, edit its title or address, or remove it. To move a pin, drag it to the new spot and confirm. Only System Admins can change a landmark’s title, address, or location; curators see them as read-only in Site Details.
          </p>
        </div>
        {Object.entries(mapLoadErrors)
          .filter(([, error]) => error)
          .map(([source, error]) => (
            <div key={source} role="alert" style={{ color: "#fca5a5", padding: "0 1rem 1rem" }}>
              {error}
            </div>
          ))}

        <MapContainer
          center={[10.3157, 123.8854]}
          zoom={12}
          minZoom={9}
          maxBounds={cebuBounds}
          maxBoundsViscosity={1.0}
          style={{ height: "600px", width: "100%" }}
        >
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution="&copy; OpenStreetMap"
          />
          <MapEvents />

          {activeMarkers.map((marker) => (
            <Marker
              key={marker.id}
              position={
                pendingMove?.markerId === marker.id
                  ? [pendingMove.to.lat, pendingMove.to.lng]
                  : [marker.lat, marker.lng]
              }
              icon={mapPinIcon}
              draggable
              eventHandlers={{
                click: () => handleMarkerClick(marker.institutionId),
                dragend: (event) => requestPinMove(marker, event.target),
              }}
            >
              <Popup minWidth={340} maxWidth={460}>
                <div style={{ color: "#000", textAlign: "left", minWidth: "300px" }}>
                  <strong style={{ display: "block", fontSize: "1.25rem", lineHeight: 1.3, overflowWrap: "anywhere" }}>
                    {marker.landmarkName || marker.institutionName}
                  </strong>
                  {marker.address && (
                    <div style={{ fontSize: "1rem", lineHeight: 1.45, color: "#374151", marginTop: 6, overflowWrap: "anywhere" }}>
                      {marker.address}
                    </div>
                  )}
                  <div style={{ fontSize: "0.9rem", color: "#6b7280", marginTop: 6 }}>
                    Pin: {marker.lat.toFixed(5)}, {marker.lng.toFixed(5)} · drag the pin to move it
                  </div>
                  <LandmarkDetailField
                    id={`landmark-title-${marker.id}`}
                    label="Title"
                    value={landmarkNameDrafts[marker.id] ?? marker.landmarkName ?? marker.institutionName ?? ""}
                    savedValue={marker.landmarkName ?? marker.institutionName ?? ""}
                    saving={savingDetailKey === `${marker.id}:landmarkName`}
                    onChange={(value) => setLandmarkNameDrafts((current) => ({ ...current, [marker.id]: value }))}
                    onSave={(value) => updateLandmarkDetail(marker, "landmarkName", value)}
                  />
                  <LandmarkDetailField
                    id={`landmark-address-${marker.id}`}
                    label="Address"
                    value={addressDrafts[marker.id] ?? marker.address ?? ""}
                    savedValue={marker.address ?? ""}
                    saving={savingDetailKey === `${marker.id}:address`}
                    onChange={(value) => setAddressDrafts((current) => ({ ...current, [marker.id]: value }))}
                    onSave={(value) => updateLandmarkDetail(marker, "address", value)}
                  />
                  {(marker.info?.description || marker.description) && (
                    <p style={{ margin: "8px 0", color: "#4b5563", fontSize: "0.9rem" }}>
                      {marker.info?.description || marker.description}
                    </p>
                  )}
                  {marker.imageUrl && (
                    <img
                      src={marker.imageUrl}
                      alt={marker.landmarkName || "Marker"}
                      style={{ width: "100%", maxHeight: "180px", objectFit: "cover", borderRadius: "4px" }}
                    />
                  )}

                  <hr style={{ border: "0.5px solid #e5e7eb", margin: "8px 0" }} />

                  <div style={{ textAlign: "left", marginBottom: "10px" }}>
                    <span
                      style={{
                        fontSize: "1rem",
                        fontWeight: "bold",
                        color: "#855e2e",
                      }}
                    >
                      Available Experiences:
                    </span>
                    {loadingExperiences[marker.institutionId] ? (
                      <div style={{ fontSize: "1rem" }}>Loading experiences...</div>
                    ) : experienceErrors[marker.institutionId] ? (
                      <div role="alert" style={{ fontSize: "1rem", color: "#b91c1c" }}>
                        {experienceErrors[marker.institutionId]}
                      </div>
                    ) : activeExperiences[marker.institutionId]?.length > 0 ? (
                      activeExperiences[marker.institutionId].map((experience) => (
                        <div
                          key={experience.id}
                          style={{
                            fontSize: "1rem",
                            lineHeight: 1.45,
                            padding: "7px 0",
                            borderBottom: "1px dashed #eee",
                            display: "flex",
                            justifyContent: "space-between",
                            flexWrap: "wrap",
                            gap: 4,
                          }}
                        >
                          <span style={{ minWidth: 140, overflowWrap: "anywhere" }}>📍 {experience.title}</span>
                          <span style={{ color: "#C19A4B", overflowWrap: "anywhere" }}>
                            {experience.isReleased
                              ? `${experience.poiCount} points of interest · ${experience.contentItems.length} items`
                              : "AR / VR pair pending"}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div style={{ fontSize: "1rem", color: "#888" }}>
                        No landmarks configured yet.
                      </div>
                    )}
                  </div>

                  <LandmarkHoldControls landmark={marker} />

                  <button
                    type="button"
                    onClick={() => requestLandmarkDelete(marker)}
                    style={{
                      cursor: "pointer",
                      background: "transparent",
                      color: "#b91c1c",
                      border: "1px solid #fca5a5",
                      padding: "6px 10px",
                      borderRadius: "4px",
                      width: "100%",
                      fontSize: "0.85rem",
                      fontWeight: 600,
                      marginTop: 8,
                    }}
                  >
                    <i className="fa-solid fa-trash" style={{ marginRight: 6 }} aria-hidden="true" />
                    Delete Landmark
                  </button>
                </div>
              </Popup>
            </Marker>
          ))}
        </MapContainer>
      </div>

      <Modal
        isOpen={isModalOpen}
        onClose={closeMarkerModal}
        title="Create Landmark"
        actions={
          <button type="button" className={commonStyles.btnCancel} onClick={closeMarkerModal}>
            Cancel
          </button>
        }
      >
        {markerFormError && (
          <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>
            {markerFormError}
          </div>
        )}
        <p style={{ fontSize: "0.85rem", lineHeight: 1.55, color: "#a8a29e", margin: "0 0 1.25rem" }}>
          Clicked coordinates:{" "}
          <strong style={{ color: "#e7e5e4" }}>
            {tempCoords?.lat.toFixed(5)}, {tempCoords?.lng.toFixed(5)}
          </strong>
          . Enter the landmark title and address, then select the owning institution to save it. The curator adds the site description, picture, and day-pass details in Site Details.
        </p>

        <div style={{ marginBottom: "1.2rem" }}>
          <label htmlFor="new-landmark-title" style={markerFieldLabelStyle}>
            Landmark title:
          </label>
          <input
            id="new-landmark-title"
            className={commonStyles.formControl}
            value={landmarkName}
            onChange={(event) => setLandmarkName(event.target.value)}
            placeholder="e.g. Main Gallery"
            required
            autoFocus
          />
        </div>

        <div style={{ marginBottom: "1.2rem" }}>
          <label htmlFor="new-landmark-address" style={markerFieldLabelStyle}>
            Address or location:
          </label>
          <input
            id="new-landmark-address"
            className={commonStyles.formControl}
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="e.g. 123 Main Street, Cebu City"
            required
          />
        </div>

        <div>
          <span id="new-landmark-institution-label" style={markerFieldLabelStyle}>
            Owning institution (click one to save):
          </span>
          {activeInstitutions.length === 0 ? (
            <p style={{ margin: 0, color: "#a8a29e", fontSize: "0.85rem" }}>
              No active institutions are available. Register or reactivate an institution before adding a landmark.
            </p>
          ) : (
            <>
              {!hasMarkerDetails && (
                <p style={{ margin: "0 0 0.6rem", color: "#a8a29e", fontSize: "0.8rem" }}>
                  Enter a landmark title and address to enable these buttons.
                </p>
              )}
              <div
                role="group"
                aria-labelledby="new-landmark-institution-label"
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.6rem",
                  maxHeight: "200px",
                  overflowY: "auto",
                  paddingRight: "5px",
                }}
              >
                {activeInstitutions.map((inst) => (
                  <button
                    type="button"
                    key={inst.id}
                    disabled={!canSaveMarker}
                    onClick={() => confirmAddMarker(inst.id, inst.name)}
                    style={{
                      padding: "12px",
                      backgroundColor: "#262626",
                      color: "white",
                      border: "1px solid #404040",
                      borderRadius: "4px",
                      textAlign: "left",
                      cursor: canSaveMarker ? "pointer" : "not-allowed",
                      opacity: canSaveMarker || savingInstitutionId === inst.id ? 1 : 0.45,
                    }}
                  >
                    {savingInstitutionId === inst.id ? "Saving landmark..." : inst.name}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(pendingMove)}
        onClose={cancelPinMove}
        title="Move Landmark Pin"
        actions={
          <>
            <button type="button" className={commonStyles.btnCancel} onClick={cancelPinMove}>
              Cancel
            </button>
            <button
              type="button"
              className={commonStyles.btnUpdate}
              disabled={savingMove}
              onClick={confirmPinMove}
            >
              {savingMove ? "Saving..." : "Save New Location"}
            </button>
          </>
        }
      >
        {pendingMove && (
          <>
            {moveError && (
              <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>
                {moveError}
              </div>
            )}
            <p style={{ margin: "0 0 1rem", color: "#d6d3d1", lineHeight: 1.55 }}>
              Move <strong style={{ color: "#fff" }}>{pendingMove.name}</strong> to where you dropped the pin?
            </p>
            <dl
              style={{
                display: "grid",
                gridTemplateColumns: "auto 1fr",
                gap: "0.35rem 1rem",
                margin: 0,
                fontSize: "0.9rem",
                color: "#a8a29e",
              }}
            >
              <dt>From</dt>
              <dd style={{ margin: 0, color: "#e7e5e4" }}>
                {pendingMove.from.lat.toFixed(5)}, {pendingMove.from.lng.toFixed(5)}
              </dd>
              <dt>To</dt>
              <dd style={{ margin: 0, color: "#e7e5e4" }}>
                {pendingMove.to.lat.toFixed(5)}, {pendingMove.to.lng.toFixed(5)}
              </dd>
              <dt>Distance</dt>
              <dd style={{ margin: 0, color: "#e7e5e4" }}>
                about{" "}
                {formatDistance(
                  L.latLng(pendingMove.from.lat, pendingMove.from.lng).distanceTo(
                    L.latLng(pendingMove.to.lat, pendingMove.to.lng),
                  ),
                )}
              </dd>
            </dl>
          </>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(pendingDelete)}
        onClose={cancelLandmarkDelete}
        title="Delete Landmark"
        actions={
          <>
            <button
              type="button"
              className={commonStyles.btnCancel}
              onClick={cancelLandmarkDelete}
              disabled={deletingLandmark}
            >
              Cancel
            </button>
            <button
              type="button"
              className={commonStyles.btnUpdate}
              onClick={confirmLandmarkDelete}
              disabled={
                deletingLandmark ||
                !pendingDelete?.attachments ||
                deleteConfirmText.trim() !==
                  (pendingDelete?.marker.landmarkName || pendingDelete?.marker.institutionName || "").trim()
              }
              style={{ background: "#b91c1c", borderColor: "#b91c1c", color: "#fff" }}
            >
              {deletingLandmark ? "Deleting..." : "Delete Forever"}
            </button>
          </>
        }
      >
        {pendingDelete && (
          <LandmarkDeleteSummary
            request={pendingDelete}
            confirmText={deleteConfirmText}
            onConfirmTextChange={setDeleteConfirmText}
            disabled={deletingLandmark}
          />
        )}
      </Modal>
    </div>
  );
};

const deleteListStyle = { margin: "0.25rem 0 0", paddingInlineStart: "1.2rem", color: "#a8a29e", fontSize: "0.85rem" };

const LandmarkDeleteSummary = ({ request, confirmText, onConfirmTextChange, disabled }) => {
  const { marker, attachments, loading, error } = request;
  const title = marker.landmarkName || marker.institutionName || "";
  const vrModels = attachments?.content.filter((item) => normalizeContentType(item.type) === MODEL_CONTENT_TYPE) || [];
  const otherContent = attachments?.content.filter((item) => normalizeContentType(item.type) !== MODEL_CONTENT_TYPE) || [];
  const describeContent = (item) =>
    `${item.title || "Untitled"} (${normalizeContentType(item.type) || item.type || "content"}${item.status ? `, ${item.status}` : ""})`;

  return (
    <div style={{ color: "#d6d3d1", lineHeight: 1.55 }}>
      {error && (
        <div role="alert" style={{ color: "#fca5a5", marginBottom: "1rem" }}>
          {error}
        </div>
      )}
      <p style={{ marginTop: 0 }}>
        Permanently delete <strong style={{ color: "#fff" }}>{title}</strong>
        {marker.address ? <> ({marker.address})</> : null} and everything below from the database?{" "}
        <strong style={{ color: "#fca5a5" }}>This cannot be undone.</strong> To take a site down for now, use
        Deactivate Site instead.
      </p>

      {loading ? (
        <p>Checking what is attached to this landmark...</p>
      ) : attachments ? (
        <ul style={{ margin: "0 0 1rem", paddingInlineStart: "1.2rem" }}>
          <li>
            Points of interest: <strong>{attachments.pois.length}</strong>
            {attachments.pois.length > 0 && (
              <ul style={deleteListStyle}>
                {attachments.pois.map((poi) => <li key={poi.id}>{poi.name || "Unnamed point"}</li>)}
              </ul>
            )}
          </li>
          <li>
            Content items: <strong>{otherContent.length}</strong>
            {otherContent.length > 0 && (
              <ul style={deleteListStyle}>
                {otherContent.map((item) => <li key={item.id}>{describeContent(item)}</li>)}
              </ul>
            )}
          </li>
          <li>
            VR models: <strong>{vrModels.length}</strong>
            {vrModels.length > 0 && (
              <ul style={deleteListStyle}>
                {vrModels.map((item) => <li key={item.id}>{describeContent(item)}</li>)}
              </ul>
            )}
          </li>
          <li>Floor plan: <strong>{attachments.floorPlan ? "1" : "none"}</strong></li>
          <li>Curator and Model Creator discussion messages: <strong>{attachments.messages.length}</strong></li>
          <li>Uploaded files (images, markers, models, attachments): <strong>{attachments.storagePaths.length}</strong></li>
        </ul>
      ) : null}

      {attachments && (
        <div>
          <label htmlFor="landmark-delete-confirm" style={{ display: "block", marginBottom: 6 }}>
            Type <strong style={{ color: "#fff" }}>{title}</strong> to confirm
          </label>
          <input
            id="landmark-delete-confirm"
            className={commonStyles.formControl}
            value={confirmText}
            onChange={(event) => onConfirmTextChange(event.target.value)}
            disabled={disabled}
            autoComplete="off"
            autoFocus
          />
        </div>
      )}
      <p style={{ margin: "1rem 0 0", fontSize: "0.8rem", color: "#78716c" }}>
        Activity logs and visitor analytics are kept as history.
      </p>
    </div>
  );
};

LandmarkDeleteSummary.propTypes = {
  request: PropTypes.shape({
    marker: PropTypes.object.isRequired,
    attachments: PropTypes.object,
    loading: PropTypes.bool,
    error: PropTypes.string,
  }).isRequired,
  confirmText: PropTypes.string.isRequired,
  onConfirmTextChange: PropTypes.func.isRequired,
  disabled: PropTypes.bool,
};

export default MapSystem;