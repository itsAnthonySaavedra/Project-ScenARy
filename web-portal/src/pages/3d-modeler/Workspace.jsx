import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";
import { db } from "../../lib/firebase";
import { useAuth } from "../../context/AuthContext";
import { writeAuditLog } from "../../lib/auditLog";
import { MODEL_CONTENT_TYPE, normalizeContentType } from "../../lib/contentTypes";
import { hasReadyLandmarkARContent, isContentReady } from "../../lib/contentQuality";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import { createDefaultModelSpawnPoint, normalizeModelSpawnPoint, serializeModelSpawnPoint } from "../../lib/modelSpawnPoint";
import {
  createPoiCatalog,
  downloadPoiCatalog,
  getPoiCatalogSignature,
  hasCompletePoiCatalogCoverage,
} from "../../lib/poiCatalog.js";
import { createPlacedTour, inspectTourModel } from "../../lib/tourPackage.js";
import { savePlainModelDraft, saveTourDraft } from "../../lib/tourPackageStore.js";
import ModelSpawnPointEditor from "../../components/common/ModelSpawnPointEditor";
import ContentPreview from "../../components/common/ContentPreview";
import LandmarkDiscussion from "../../components/common/LandmarkDiscussion";
import Modal from "../../components/common/Modal";
import PageHeader from "../../components/common/PageHeader";
import TourPackageUpload from "../../components/common/TourPackageUpload";
import commonStyles from "../../components/common/Common.module.css";

const hasReadyARForLandmark = (landmark, pois, contentItems) => {
  if (!landmark) return false;
  const contentIds = new Set([
    ...(Array.isArray(landmark.contentIds) ? landmark.contentIds : []),
    ...pois
      .filter((poi) => poi.landmarkId === landmark.id)
      .flatMap((poi) => (Array.isArray(poi.contentIds) ? poi.contentIds : [])),
  ]);
  return hasReadyLandmarkARContent(
    { ...landmark, contentIds: [...contentIds] },
    contentItems,
  );
};

const getAssignedInstitutionIds = (profileData) => {
  if (!profileData) return [];
  const list = Array.isArray(profileData.institutionIds)
    ? profileData.institutionIds.map((id) => String(id).trim()).filter(Boolean)
    : [];
  const single = profileData.institutionId ? [String(profileData.institutionId).trim()] : [];
  return [...new Set([...list, ...single])];
};

const getSafeAssetUrl = (value) => {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
};

const ModelerWorkspace = () => {
  const { currentUser } = useAuth();
  const [assignedInstitutions, setAssignedInstitutions] = useState([]);
  const [institutionId, setInstitutionId] = useState("");
  const [contents, setContents] = useState([]);
  const [landmarks, setLandmarks] = useState([]);
  const [pois, setPois] = useState([]);
  const [floorPlan, setFloorPlan] = useState(null);
  const [selectedLandmarkId, setSelectedLandmarkId] = useState("");
  const [title, setTitle] = useState("");
  const [revisionSource, setRevisionSource] = useState(null);
  const [file, setFile] = useState(null);
  const [filePreviewUrl, setFilePreviewUrl] = useState("");
  const [hasEmbeddedSpawn, setHasEmbeddedSpawn] = useState(false);
  const [usesDefaultColor, setUsesDefaultColor] = useState(false);
  const [stops, setStops] = useState([]);
  const fileInputRef = useRef(null);
  const [modelUrl, setModelUrl] = useState("");
  const [previewedUrl, setPreviewedUrl] = useState("");
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [previewReview, setPreviewReview] = useState(null);
  const [spawnPoint, setSpawnPoint] = useState(createDefaultModelSpawnPoint);
  const [spawnPointEnabled, setSpawnPointEnabled] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [checkingModel, setCheckingModel] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [previewContent, setPreviewContent] = useState(null);
  const [approvingModelId, setApprovingModelId] = useState("");
  const [isTourUploadOpen, setIsTourUploadOpen] = useState(false);
  const modelUploadSectionRef = useRef(null);

  useEffect(() => () => {
    if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl);
  }, [filePreviewUrl]);

  // Load institutions assigned to this Model Creator
  useEffect(() => {
    if (!currentUser) {
      setLoading(false);
      return undefined;
    }
    let disposed = false;

    const loadProfile = async () => {
      setLoading(true);
      setError("");
      try {
        const profile = await getDoc(doc(db, "users", currentUser.uid));
        if (disposed) return;
        const ids = getAssignedInstitutionIds(profile.data());
        if (!profile.exists() || ids.length === 0) {
          setError("Your Model Creator account must be assigned to at least one institution.");
          setAssignedInstitutions([]);
          setInstitutionId("");
          setLoading(false);
          return;
        }

        const institutionDocs = await Promise.all(
          ids.map(async (id) => {
            const snap = await getDoc(doc(db, "institutions", id));
            return {
              id,
              name: snap.exists() ? snap.data()?.name || "Assigned institution" : "Assigned institution",
            };
          }),
        );
        if (disposed) return;

        setAssignedInstitutions(institutionDocs);
        setInstitutionId((prev) => (ids.includes(prev) ? prev : ids[0]));
        setLoading(false);
      } catch (profileError) {
        if (disposed) return;
        console.error("Unable to load Model Creator workspace profile:", profileError);
        setError(getFirebaseErrorMessage(profileError, "Unable to load your Model Creator workspace."));
        setLoading(false);
      }
    };

    loadProfile();
    return () => {
      disposed = true;
    };
  }, [currentUser]);

  // Subscribe to selected institution's data
  useEffect(() => {
    if (!institutionId) {
      setContents([]);
      setLandmarks([]);
      setPois([]);
      setFloorPlan(null);
      setSelectedLandmarkId("");
      return undefined;
    }

    setSelectedLandmarkId("");
    setFloorPlan(null);
    setError("");

    const stopContents = onSnapshot(
      query(collection(db, "content"), where("institutionId", "==", institutionId)),
      (snapshot) => {
        setContents(
          snapshot.docs.map((item) => ({
            id: item.id,
            ...item.data(),
            type: normalizeContentType(item.data().type),
          })),
        );
      },
      (snapshotError) => {
        console.error("Unable to load Model Creator content:", snapshotError);
        setError(getFirebaseErrorMessage(snapshotError, "Unable to load content for this institution."));
      },
    );

    const stopLandmarks = onSnapshot(
      query(collection(db, "landmarks"), where("institutionId", "==", institutionId)),
      (snapshot) => {
        const rows = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
        setLandmarks(rows);
        setSelectedLandmarkId((selected) =>
          rows.some((r) => r.id === selected) ? selected : rows[0]?.id || "",
        );
      },
      (snapshotError) => {
        console.error("Unable to load Model Creator landmarks:", snapshotError);
        setError(getFirebaseErrorMessage(snapshotError, "Unable to load landmarks."));
      },
    );

    const stopPois = onSnapshot(
      query(collection(db, "pois"), where("institutionId", "==", institutionId)),
      (snapshot) => setPois(snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))),
      (snapshotError) => {
        console.error("Unable to load Model Creator POIs:", snapshotError);
        setError(getFirebaseErrorMessage(snapshotError, "Unable to load points of interest."));
      },
    );

    return () => {
      stopContents();
      stopLandmarks();
      stopPois();
    };
  }, [institutionId]);

  useEffect(() => {
    if (!institutionId || !selectedLandmarkId) {
      setFloorPlan(null);
      return undefined;
    }

    let disposed = false;
    const stopFloorPlan = onSnapshot(
      doc(db, "landmarkFloorPlans", selectedLandmarkId),
      async (snapshot) => {
        const data = snapshot.data();
        if (
          snapshot.exists() &&
          data?.institutionId === institutionId &&
          data?.landmarkId === selectedLandmarkId
        ) {
          setFloorPlan({ id: snapshot.id, ...data });
          return;
        }

        try {
          const legacySnapshot = await getDoc(doc(db, "floorPlans", institutionId));
          if (disposed) return;
          const legacyData = legacySnapshot.data();
          setFloorPlan(
            legacySnapshot.exists() && legacyData?.institutionId === institutionId
              ? { id: legacySnapshot.id, ...legacyData, isLegacy: true }
              : null,
          );
        } catch (snapshotError) {
          if (disposed) return;
          console.error("Unable to load shared floor-plan references for Model Creator:", snapshotError);
          setError(getFirebaseErrorMessage(snapshotError, "Unable to load shared site files."));
        }
      },
      (snapshotError) => {
        console.error("Unable to load shared floor-plan references for Model Creator:", snapshotError);
        setError(getFirebaseErrorMessage(snapshotError, "Unable to load shared site files."));
      },
    );

    return () => {
      disposed = true;
      stopFloorPlan();
    };
  }, [institutionId, selectedLandmarkId]);

  const activeInstitutionName =
    assignedInstitutions.find((inst) => inst.id === institutionId)?.name || "Assigned institution";

  const selectedLandmark = landmarks.find((item) => item.id === selectedLandmarkId && item.institutionId === institutionId);
  const previewTarget = previewContent?.targetId;
  const previewLandmarkId = previewContent?.data?.landmarkId ||
    pois.find((poi) => poi.id === previewTarget)?.landmarkId || previewTarget;
  const previewLandmark = landmarks.find((item) => item.id === previewLandmarkId && item.institutionId === institutionId);
  const arContent = useMemo(
    () => {
      if (!selectedLandmark) return [];
      const landmarkPois = pois.filter((poi) =>
        poi.institutionId === institutionId && poi.landmarkId === selectedLandmark.id,
      );
      const targetIds = new Set([selectedLandmark.id, ...landmarkPois.map((poi) => poi.id)]);
      const linkedContentIds = new Set([
        ...(Array.isArray(selectedLandmark.contentIds) ? selectedLandmark.contentIds : []),
        ...landmarkPois.flatMap((poi) => Array.isArray(poi.contentIds) ? poi.contentIds : []),
      ]);
      return contents.filter((item) =>
        normalizeContentType(item.type) !== MODEL_CONTENT_TYPE &&
        (
          targetIds.has(item.targetId) ||
          item.data?.landmarkId === selectedLandmark.id ||
          linkedContentIds.has(item.id)
        ),
      );
    },
    [contents, institutionId, pois, selectedLandmark],
  );
  const linkedContent = Array.isArray(selectedLandmark?.contentIds)
    ? selectedLandmark.contentIds
    : [];
  const poiCatalog = useMemo(
    () => createPoiCatalog(institutionId, selectedLandmark, pois, contents, { includeDrafts: true }),
    [contents, institutionId, pois, selectedLandmark],
  );
  const hasCompletePoiCatalog = hasCompletePoiCatalogCoverage(
    poiCatalog,
    pois.filter((poi) => poi.institutionId === institutionId),
    selectedLandmark?.id,
  );
  const expectedPoiCatalogSignature = getPoiCatalogSignature(poiCatalog);
  const hasPoiCatalogHandoff = Boolean(
    hasCompletePoiCatalog && expectedPoiCatalogSignature,
  );

  const handleDownloadPoiCatalog = () => {
    if (!poiCatalog?.pois?.length) {
      setFormError("No ready POI catalog is available to download for this site yet.");
      return;
    }
    setFormError("");
    try {
      downloadPoiCatalog(poiCatalog);
    } catch (downloadError) {
      console.error("Unable to download POI catalog:", downloadError);
      setFormError("Couldn't start the POI JSON download. Check your browser download settings and try again.");
    }
  };

  const vrModels = contents.filter(
    (item) =>
      normalizeContentType(item.type) === MODEL_CONTENT_TYPE &&
      selectedLandmark &&
      (
        item.targetId === selectedLandmark.id ||
        item.data?.landmarkId === selectedLandmark.id ||
        linkedContent.includes(item.id)
      ),
  );
  const completedModelReviewStatuses = ["Rejected", "Changes Requested", "Archived"];
  const linkedModelBlocksUpload = contents.some(
    (item) =>
      linkedContent.includes(item.id) &&
      normalizeContentType(item.type) === MODEL_CONTENT_TYPE &&
      ![...completedModelReviewStatuses, "Published"].includes(item.status),
  );
  const pointedDraft = contents.find((item) => item.id === selectedLandmark?.vrDraftContentId);
  const hasPendingModelDraft = Boolean(
    linkedModelBlocksUpload ||
    (selectedLandmark?.vrDraftContentId &&
      (!pointedDraft || ![...completedModelReviewStatuses, "Published"].includes(pointedDraft.status))),
  );
  const hasPublishedModel = Boolean(
    selectedLandmark?.vrPublishedContentId ||
    contents.some((item) => linkedContent.includes(item.id) &&
      normalizeContentType(item.type) === MODEL_CONTENT_TYPE && item.status === "Published"),
  );
  const hasAR = hasReadyARForLandmark(selectedLandmark, pois, contents);
  const referenceAssets = [
    ...(getSafeAssetUrl(floorPlan?.url)
      ? [{
          id: `floor-plan-${floorPlan.id}`,
          label: floorPlan.isLegacy ? "Institution legacy floor plan" : "Landmark floor plan",
          name: floorPlan.name,
          url: floorPlan.url,
        }]
      : []),
    ...(selectedLandmark?.institutionId === institutionId && getSafeAssetUrl(selectedLandmark.imageUrl)
      ? [{
          id: `landmark-image-${selectedLandmark.id}`,
          label: `${selectedLandmark.landmarkName || selectedLandmark.institutionName || "Landmark"} photo`,
          name: selectedLandmark.imageFileName,
          url: selectedLandmark.imageUrl,
        }]
      : []),
    ...pois
      .filter((poi) => poi.institutionId === institutionId && poi.landmarkId === selectedLandmark?.id)
      .flatMap((poi) => [
        ...(getSafeAssetUrl(poi.imageUrl)
          ? [{ id: `poi-image-${poi.id}`, label: `${poi.name || "Point of Interest"} photo`, name: poi.imageFileName, url: poi.imageUrl }]
          : []),
        ...(getSafeAssetUrl(poi.markerImageUrl)
          ? [{ id: `poi-marker-${poi.id}`, label: `${poi.name || "Point of Interest"} plaque marker`, name: poi.markerFileName, url: poi.markerImageUrl }]
          : []),
      ]),
  ];
  const poiOptions = useMemo(
    () => createPoiCatalog(institutionId, selectedLandmark, pois, contents, { includeDrafts: true })?.pois || [],
    [institutionId, selectedLandmark, pois, contents],
  );
  const hasUnavailableStop = stops.some((stop) => !poiOptions.some((poi) => poi.id === stop.poiId));
  const needsTourSpawn = Boolean(file && (spawnPointEnabled ? !spawnPoint.positionChosen : !hasEmbeddedSpawn));
  const modelSource = filePreviewUrl || (previewedUrl === modelUrl.trim() ? previewedUrl : "");
  const previewReady = Boolean(modelSource && previewReview?.source === modelSource && previewReview.status === "ready");
  const previewConfirmed = previewReady && previewReview.confirmed;
  const previewFailed = previewReview?.source === modelSource && previewReview?.status === "error";

  const retryPreview = () => {
    setPreviewReview(null);
    setPreviewAttempt((attempt) => attempt + 1);
  };

  const loadModelUrl = () => {
    const candidate = modelUrl.trim();
    try {
      const url = new URL(candidate);
      if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error();
    } catch {
      setFormError("Enter a direct HTTP or HTTPS link to the GLB.");
      return;
    }
    setFormError("");
    setPreviewedUrl(candidate);
    retryPreview();
  };

  const chooseModel = async (event) => {
    const input = event.currentTarget;
    const selected = input.files?.[0];
    setFormError("");
    setFile(null);
    setFilePreviewUrl("");
    setPreviewReview(null);
    setPreviewedUrl("");
    setHasEmbeddedSpawn(false);
    setUsesDefaultColor(false);
    setStops([]);
    setSpawnPoint(createDefaultModelSpawnPoint());
    setSpawnPointEnabled(false);
    if (!selected) return;
    setCheckingModel(true);
    try {
      const model = await inspectTourModel(selected);
      setFile(selected);
      setFilePreviewUrl(URL.createObjectURL(selected));
      setHasEmbeddedSpawn(model.hasSpawn);
      setUsesDefaultColor(model.usesDefaultColor);
    } catch (error) {
      input.value = "";
      setFormError(error.message || "This GLB could not be opened. Export it again and retry.");
    } finally {
      setCheckingModel(false);
    }
  };

  const resetModel = () => {
    setTitle("");
    setRevisionSource(null);
    setFile(null);
    setFilePreviewUrl("");
    setHasEmbeddedSpawn(false);
    setUsesDefaultColor(false);
    setModelUrl("");
    setPreviewedUrl("");
    setPreviewReview(null);
    setStops([]);
    setSpawnPoint(createDefaultModelSpawnPoint());
    setSpawnPointEnabled(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const startModelRevision = (item) => {
    const landmarkId = item.data?.landmarkId || item.targetId;
    if (!landmarks.some((landmark) => landmark.id === landmarkId && landmark.institutionId === institutionId)) {
      setError("This model's site is no longer assigned to the active institution.");
      return;
    }
    resetModel();
    setSelectedLandmarkId(landmarkId);
    setRevisionSource(item);
    setTitle(item.title ? `${item.title} (revision)` : "");
    setNotice("Upload the revised model below. The current published version, if any, stays live until the Curator approves this revision.");
    setFormError("");
    modelUploadSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const reportSavedTour = async (saved) => {
    try {
      await writeAuditLog({
        actorId: currentUser?.uid || null,
        actorRole: "3d-modeler",
        action: "content.model-uploaded",
        entityType: "content",
        entityId: saved.id,
        metadata: {
          institutionId: saved.institutionId,
          landmarkId: saved.landmarkId,
          fileName: saved.fileName,
          tourPackage: true,
        },
        throwOnFailure: true,
      });
      setNotice("Interactive tour submitted for Curator verification.");
    } catch (auditError) {
      console.error("Interactive tour was uploaded, but its audit record could not be written:", auditError);
      setNotice("Interactive tour uploaded; its activity record could not be saved.");
    }
  };

  const handleUpload = async (event) => {
    event.preventDefault();
    if (checkingModel || saving) return;
    setFormError("");
    setNotice("");
    if (!institutionId || !currentUser || !selectedLandmark) {
      setFormError("Choose an institution and site before uploading a model.");
      return;
    }
    if (!hasPoiCatalogHandoff) {
      setFormError("The Curator must finish and link exportable content for every POI on this site before uploading.");
      return;
    }
    if (!hasAR) {
      setFormError("Ask the Curator to add complete AR content to this site before submitting.");
      return;
    }
    if (!stops.length && hasPendingModelDraft) {
      setFormError("A model for this site is already awaiting review.");
      return;
    }
    if (hasUnavailableStop) {
      setFormError("Remove point-of-interest markers linked to unavailable points of interest before submitting.");
      return;
    }
    if ((stops.length && needsTourSpawn) || (spawnPointEnabled && !spawnPoint.positionChosen)) {
      setFormError("Place the player spawn in the preview or enter its position before submitting.");
      return;
    }
    if (!file && !modelUrl.trim()) {
      setFormError("Upload a GLB model or provide a model URL.");
      return;
    }
    if (!previewConfirmed) {
      setFormError("Load the model preview and confirm its appearance before submitting.");
      return;
    }
    setUploadProgress(null);
    setSaving(true);
    try {
      if (stops.length) {
        const tour = await createPlacedTour(file, selectedLandmark.id, stops,
          spawnPointEnabled ? normalizeModelSpawnPoint(spawnPoint) : null);
        const tourTitle = title.trim() || `${selectedLandmark.landmarkName || selectedLandmark.institutionName || "Site"} virtual tour`;
        const saved = await saveTourDraft(tour, { landmark: selectedLandmark, institutionId }, tourTitle, setUploadProgress, {
          modelerUid: currentUser.uid,
          allowedInstitutionId: institutionId,
          revisionOf: revisionSource?.id || null,
          poiCatalogSignature: expectedPoiCatalogSignature,
        });
        await reportSavedTour(saved);
        resetModel();
        return;
      }
      const modelTitle = title.trim() ||
        `${selectedLandmark.landmarkName || selectedLandmark.institutionName || "Site"} VR model`;
      const saved = await savePlainModelDraft({
        landmarkId: selectedLandmark.id,
        institutionId,
        file,
        modelUrl: modelUrl.trim(),
        title: modelTitle,
        spawn: spawnPointEnabled ? serializeModelSpawnPoint(spawnPoint) : undefined,
        modelerUid: currentUser.uid,
        onProgress: setUploadProgress,
        revisionOf: revisionSource?.id || null,
        poiCatalogSignature: expectedPoiCatalogSignature,
      });
      let auditWarning = false;
      try {
        await writeAuditLog({
          actorId: currentUser.uid,
          actorRole: "3d-modeler",
          action: "content.model-uploaded",
          entityType: "content",
          entityId: saved.id,
          metadata: {
            title: modelTitle,
            institutionId,
            landmarkId: selectedLandmark.id,
            fileName: saved.fileName,
          },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Model was uploaded, but its audit record could not be written:", auditError);
        setNotice("Model uploaded; its activity record could not be saved.");
        auditWarning = true;
      }
      if (!auditWarning) setNotice("Model uploaded and sent to the Curator for verification.");
      resetModel();
    } catch (uploadError) {
      console.error("Unable to upload Model Creator VR model:", uploadError);
      setFormError(getFirebaseErrorMessage(uploadError, uploadError.message || "Unable to upload the VR model."));
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  };

  const handleApproveExistingModel = async (item) => {
    const targetLandmark = landmarks.find((landmark) => landmark.id === item.targetId);
    if (
      !currentUser ||
      !hasReadyARForLandmark(targetLandmark, pois, contents) ||
      !isContentReady(item)
    ) {
      setError("Complete AR content and model details are required before Model Creator approval.");
      return;
    }
    setApprovingModelId(item.id);
    setError("");
    setNotice("");
    try {
      await updateDoc(doc(db, "content", item.id), {
        developerApproved: true,
        developerApprovedAt: serverTimestamp(),
        developerApprovedBy: currentUser.uid,
        curatorApproved: false,
        curatorApprovedAt: null,
        curatorApprovedBy: null,
        status: "Awaiting Curator Approval",
        updatedAt: serverTimestamp(),
      });
      try {
        await writeAuditLog({
          actorId: currentUser.uid,
          actorRole: "3d-modeler",
          action: "content.developer-approved",
          entityType: "content",
          entityId: item.id,
          metadata: { institutionId, title: item.title },
          throwOnFailure: true,
        });
        setNotice("Model Creator review recorded. The model is ready for Curator verification.");
      } catch (auditError) {
        console.error("Model Creator approval was saved, but its audit record could not be written:", auditError);
        setNotice("Model Creator review was saved, but its activity record could not be written.");
      }
    } catch (approvalError) {
      console.error("Unable to record Model Creator model approval:", approvalError);
      setError(getFirebaseErrorMessage(approvalError, "Unable to approve this model."));
    } finally {
      setApprovingModelId("");
    }
  };

  if (loading) return <div style={{ padding: 24, color: "#ddd" }}>Loading Design Workspace...</div>;

  return (
    <div style={{ maxWidth: 1200, margin: "0 auto", padding: "24px 20px", color: "#ddd" }}>
      <PageHeader
        eyebrow="Model Creator"
        title="Model Creator Workspace"
        description={`Active institution: ${activeInstitutionName}. Switch institutions to review AR drafts, upload VR models, and coordinate with Curators.`}
      />

      {assignedInstitutions.length > 0 && (
        <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <label htmlFor="modeler-institution-select" style={{ color: "#f3d16f", fontWeight: 600 }}>
            Institution ({assignedInstitutions.length} assigned):
          </label>
          <select
            id="modeler-institution-select"
            className={commonStyles.formControl}
            value={institutionId}
            disabled={saving}
            onChange={(event) => {
              setInstitutionId(event.target.value);
              setStops([]);
              setPreviewReview(null);
              setFormError("");
              setNotice("");
            }}
            style={{ maxWidth: 360 }}
          >
            {assignedInstitutions.map((inst) => (
              <option key={inst.id} value={inst.id}>
                {inst.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {error && <div role="alert" style={{ marginTop: 16, color: "#fecaca" }}>{error}</div>}
      {notice && <div role="status" style={{ marginTop: 16, color: "#86efac" }}>{notice}</div>}

      <section aria-labelledby="modeler-guide-title" style={{ marginTop: 20, padding: 20, borderRadius: 14, background: "#1d1a14", border: "1px solid #645326" }}>
        <h2 id="modeler-guide-title" style={{ marginTop: 0, color: "#f3d16f" }}>From Blender to a VR tour</h2>
        <ol style={{ marginBottom: 0, paddingInlineStart: 22, lineHeight: 1.6 }}>
          <li>
            The <strong>Model Creator</strong> exports a textured <strong>glTF Binary (.glb)</strong> from Blender
            with the default settings, checks the preview, and selects the matching site.
          </li>
          <li>
            The Model Creator selects the institution and site, uploads the GLB, and checks the preview.
            Use <strong>Place spawn</strong> to choose where visitors start. Point-of-interest positions are managed separately
            and are no longer placed inside the model designer.
          </li>
          <li>
            Submit the tour for the <strong>Curator</strong> to review and publish. In ScenARy Mobile, walk up
            to a point-of-interest marker to check that its linked content opens.
          </li>
        </ol>
      </section>

      <section aria-labelledby="designer-reference-files-title" style={{ marginTop: 20, padding: 20, borderRadius: 14, background: "#151515", border: "1px solid #34312a" }}>
        <h2 id="designer-reference-files-title" style={{ marginTop: 0, color: "#f3d16f" }}>Shared site files</h2>
        <p style={{ color: "#aaa", fontSize: 14 }}>
          Reference files already uploaded by the Curator are available for the active institution and selected site.
        </p>
        {!selectedLandmark ? (
            <p style={{ color: "#888" }}>Choose a site to view its reference files.</p>
        ) : referenceAssets.length === 0 ? (
          <p style={{ color: "#888" }}>No floor plan or site photos have been shared yet.</p>
        ) : (
          <ul style={{ display: "grid", gap: 8, paddingLeft: 20 }}>
            {referenceAssets.map((asset) => (
              <li key={asset.id}>
                <a href={getSafeAssetUrl(asset.url)} target="_blank" rel="noopener noreferrer">
                  {asset.label}{asset.name ? ` — ${asset.name}` : ""}
                </a>
              </li>
            ))}
          </ul>
        )}
        {selectedLandmark && (
          <div style={{ marginTop: 14, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={handleDownloadPoiCatalog}
              disabled={!poiCatalog?.pois?.length}
              style={{
                border: "1px solid #645326",
                background: "transparent",
                color: "#f3d16f",
                borderRadius: 8,
                padding: "8px 14px",
                cursor: poiCatalog?.pois?.length ? "pointer" : "not-allowed",
              }}
            >
              Download POI catalog (JSON)
            </button>
            <small style={{ color: "#999" }}>
              {poiCatalog?.pois?.length
                ? `Generated automatically from ${poiCatalog.pois.length} ready POI(s) at this site.`
                : "Available once POIs have ready or published content."}
            </small>
          </div>
        )}
      </section>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 400px), 1fr))", gap: 20, marginTop: 20 }}>
        <section ref={modelUploadSectionRef} style={{ padding: 20, borderRadius: 14, background: "#151515", border: "1px solid #34312a" }}>
          <h2 style={{ marginTop: 0, color: "#f3d16f" }}>Prepare VR tour</h2>
          <details id="modeler-export-guide" style={{ marginBottom: 16, lineHeight: 1.6 }}>
            <summary style={{ cursor: "pointer", color: "#f3d16f", fontWeight: 600 }}>Blender export and missing textures</summary>
            <p>
              In Blender, choose <strong>File → Export → glTF 2.0</strong> and set the format to <strong>glTF Binary (.glb)</strong>.
              Orbit the exported model in the preview and check the main surfaces, colors, and textures.
            </p>
            <strong>White surfaces or missing textures?</strong>
            <p style={{ marginBlock: 6 }}>
              Blender’s procedural nodes, such as Noise Texture, Color Ramp, and Bump, may look correct in Blender
              but leave their colors or surface detail out of the GLB. Use Cycles baking to turn those materials
              into image textures.
            </p>
            <ol style={{ paddingInlineStart: 22 }}>
              <li>UV unwrap the surfaces. Create an image and select its Image Texture node as the bake target.</li>
              <li>
                Bake the color with <strong>Diffuse</strong> and only <strong>Color</strong> enabled. For surface detail,
                bake a separate tangent-space <strong>Normal</strong> map.
              </li>
              <li>
                Save the images. Connect the color image to the Principled BSDF’s <strong>Base Color</strong>.
                Set the normal image to <strong>Non-Color</strong> and connect it through a <strong>Normal Map</strong> node.
                Export the GLB again and preview the new file here.
              </li>
            </ol>
            <p>
              <a href="https://docs.blender.org/manual/en/latest/render/cycles/baking.html" target="_blank" rel="noreferrer">Blender baking guide</a>
              {" · "}
              <a href="https://docs.blender.org/manual/en/latest/addons/scene_gltf2.html" target="_blank" rel="noreferrer">Blender glTF export guide</a>
            </p>
          </details>
          <p style={{ color: "#aaa", fontSize: 14 }}>
            {hasAR
              ? "Complete AR references are available for this site."
              : "Ask the Curator to add complete AR content to this site before submitting a VR model."}
          </p>
          {!hasPoiCatalogHandoff && (
            <p role="status" style={{ color: "#fbbf24" }}>
              The Curator must finish and link exportable content for every POI before model uploads are available.
            </p>
          )}
          {hasPublishedModel && (
            <p role="status" style={{ color: "#f3d16f" }}>
              A published model is already live. Submitting a revision will not replace it until Curator approval.
            </p>
          )}
          {revisionSource && (
            <p style={{ color: "#aaa" }}>
              Revising <strong>{revisionSource.title || "the selected model"}</strong>. Upload the updated GLB or interactive tour package below.
            </p>
          )}
          <form onSubmit={handleUpload} style={{ display: "grid", gap: 12 }}>
            <label>
              Site
              <select
                className={commonStyles.formControl}
                value={selectedLandmarkId}
                onChange={(event) => {
                  setSelectedLandmarkId(event.target.value);
                  setStops([]);
                  setPreviewReview(null);
                  setRevisionSource(null);
                  setFormError("");
                }}
                disabled={saving}
                required
                style={{ display: "block", width: "100%", marginTop: 6 }}
              >
                <option value="">Choose a site</option>
                {landmarks.map((landmark) => (
                  <option key={landmark.id} value={landmark.id}>
                    {landmark.landmarkName || landmark.institutionName || landmark.id}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Model title (optional)
              <input
                value={title}
                disabled={saving}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="Site VR model"
                className={commonStyles.formControl}
                style={{ display: "block", width: "100%", marginTop: 6 }}
              />
            </label>
            <label>
              Upload GLB
              <input
                ref={fileInputRef}
                type="file"
                accept=".glb,model/gltf-binary"
                disabled={saving || checkingModel}
                onChange={chooseModel}
                style={{ display: "block", marginTop: 6 }}
              />
            </label>
            {checkingModel && <p role="status">Checking the GLB…</p>}
            <label>
              Or use an existing model URL
              <input
                value={modelUrl}
                disabled={saving || Boolean(file)}
                onChange={(event) => {
                  setModelUrl(event.target.value);
                  setPreviewedUrl("");
                  setPreviewReview(null);
                  setFormError("");
                }}
                placeholder="https://.../model.glb"
                className={commonStyles.formControl}
                style={{ display: "block", width: "100%", marginTop: 6 }}
              />
            </label>
            {!file && <button type="button" onClick={loadModelUrl} disabled={saving || checkingModel || !modelUrl.trim()}>
              Load URL preview
            </button>}
            {(!file || !selectedLandmark) && (
              <div style={{ padding: 12, borderRadius: 8, background: "#1d1a14" }}>
                <strong style={{ color: "#f3d16f" }}>Link points of interest to the model</strong>
                <p style={{ margin: "4px 0 0" }}>
                  Choose a site and upload a GLB to place stops in its preview. Each stop opens content
                  from an existing point of interest for that site.
                </p>
              </div>
            )}
            <ModelSpawnPointEditor
              key={`${institutionId}/${selectedLandmarkId}/${modelSource}/${previewAttempt}`}
              enabled={spawnPointEnabled}
              onEnabledChange={setSpawnPointEnabled}
              value={spawnPoint}
              onChange={setSpawnPoint}
              modelUrl={modelSource}
              poiOptions={poiOptions}
              stops={stops}
              onStopsChange={file && selectedLandmark ? setStops : undefined}
              onPreviewStatus={(status) => setPreviewReview({ source: modelSource, status, confirmed: false })}
              showMaterialNotice={!usesDefaultColor}
              disabled={saving}
            />
            {file && usesDefaultColor && <p role="status" style={{ color: "#f3d16f" }}>
              This GLB has no image textures, and some surfaces use the default white material color.
              Check whether that is intended. If colors or detail are missing, follow the baking steps in the guide above.
            </p>}
            {previewFailed && <div>
              <p>If the preview still fails, re-export the GLB. For a model URL, upload the file directly if the host blocks browser access.</p>
              <button type="button" onClick={retryPreview} disabled={saving}>Retry preview</button>
            </div>}
            {previewReady && <label style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
              <input type="checkbox" checked={previewConfirmed} disabled={saving}
                onChange={(event) => setPreviewReview({ source: modelSource, status: "ready", confirmed: event.target.checked })} />
              I checked that this model’s geometry, colors, and textures look as intended.
            </label>}
            {((stops.length > 0 && needsTourSpawn) || (spawnPointEnabled && !spawnPoint.positionChosen)) && <p>
              Use <strong>Set a spawn point</strong> and <strong>Place spawn</strong> to mark where visitors start before submitting an interactive tour.
            </p>}
            {formError && <p role="alert" style={{ color: "#fecaca" }}>{formError}</p>}
            {saving && (
              <div role="status">
                <p>{uploadProgress === null ? "Checking the model and linked points of interest…"
                  : uploadProgress >= 100 ? "Saving for Curator review…"
                    : `Uploading model… ${Math.floor(uploadProgress)}%`}</p>
                <progress max="100" value={uploadProgress ?? undefined} aria-label="Model upload progress" style={{ width: "100%" }} />
              </div>
            )}
            <button
              type="submit"
              disabled={saving || checkingModel || !hasAR || !hasPoiCatalogHandoff || hasUnavailableStop || !previewConfirmed ||
                (needsTourSpawn && stops.length > 0) || (spawnPointEnabled && !spawnPoint.positionChosen) ||
                (!stops.length && hasPendingModelDraft)}
              style={{
                border: 0,
                borderRadius: 8,
                padding: "11px 16px",
                background: "#d4af37",
                color: "#16130b",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {saving
                ? "Uploading..."
                : stops.length ? "Submit interactive tour for review"
                  : hasPendingModelDraft ? "A model is already awaiting review"
                    : revisionSource ? "Submit model revision for review"
                      : hasPublishedModel ? "Submit replacement model for review"
                    : "Submit model without stops"}
            </button>
          </form>

          <hr style={{ border: 0, borderTop: "1px solid #34312a", margin: "18px 0" }} />

          <details>
            <summary style={{ cursor: "pointer", color: "#f3d16f", marginBottom: 10 }}>Already have a tour ZIP?</summary>
            <button
              type="button"
              onClick={() => setIsTourUploadOpen(true)}
              disabled={!institutionId || !hasPoiCatalogHandoff || saving}
              style={{
                width: "100%",
                border: "1px solid #645326",
                background: "transparent",
                color: "#f3d16f",
                borderColor: hasPendingModelDraft ? "#645326" : "#34312a",
                borderRadius: 8,
                padding: "10px 14px",
                cursor: institutionId && hasPoiCatalogHandoff && !saving ? "pointer" : "not-allowed",
              }}
            >
              Import tour ZIP
            </button>
          </details>
        </section>

        <section style={{ padding: 20, borderRadius: 14, background: "#151515", border: "1px solid #34312a" }}>
          <h2 style={{ marginTop: 0, color: "#f3d16f" }}>AR references and drafts</h2>
          <p style={{ color: "#aaa", fontSize: 14 }}>
            {selectedLandmark
              ? `Showing content and references for ${selectedLandmark.landmarkName || selectedLandmark.institutionName || "the selected site"} only.`
              : "Choose a site to view its content and references."}
          </p>
          {arContent.length === 0 ? (
            <p style={{ color: "#888" }}>No AR content is available yet.</p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {arContent.map((item) => (
                <article
                  key={item.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    padding: 12,
                    borderRadius: 9,
                    background: "#1d1d1d",
                  }}
                >
                  <div>
                    <strong style={{ color: "#eee" }}>{item.title || "Untitled AR content"}</strong>
                    <div style={{ color: "#999", fontSize: 12 }}>
                      {item.type} · {item.status || "Draft"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewContent(item)}
                    style={{
                      border: "1px solid #645326",
                      background: "transparent",
                      color: "#f3d16f",
                      borderRadius: 7,
                      padding: "8px 12px",
                    }}
                  >
                    View
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>

      {vrModels.length > 0 && (
        <section style={{ marginTop: 22, padding: 20, borderRadius: 14, background: "#151515", border: "1px solid #34312a" }}>
          <h2 style={{ marginTop: 0, color: "#f3d16f" }}>VR model versions</h2>
          <div style={{ display: "grid", gap: 10 }}>
            {vrModels.map((item) => (
              <article
                key={item.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  padding: 12,
                  borderRadius: 9,
                  background: "#1d1d1d",
                }}
              >
                <div>
                  <strong style={{ color: "#eee" }}>{item.title || "Untitled VR model"}</strong>
                  <div style={{ color: "#999", fontSize: 12 }}>
                    {item.status || "Draft"} · {item.developerApproved ? "Model Creator approved" : "Model Creator review required"}
                  </div>
                  {item.curatorFeedback && (
                    <div
                      role="status"
                      style={{
                        marginTop: 8,
                        padding: 8,
                        borderRadius: 6,
                        color: "#fde68a",
                        background: "rgba(251,191,36,.08)",
                        border: "1px solid rgba(251,191,36,.25)",
                      }}
                    >
                      Curator feedback ({item.curatorReviewStatus || item.status}): {item.curatorFeedback}
                    </div>
                  )}
                  {item.revisionRequestedAt && item.status === "Published" && (
                    <div role="status" style={{ color: "#fbbf24", marginTop: 6, fontSize: 13 }}>
                      The Curator requested a revision. This published model stays live until a replacement is approved.
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => setPreviewContent(item)}
                    style={{
                      border: "1px solid #645326",
                      background: "transparent",
                      color: "#f3d16f",
                      borderRadius: 7,
                      padding: "8px 12px",
                    }}
                  >
                    View
                  </button>
                  {["Published", "Archived"].includes(item.status) && (
                    <button
                      type="button"
                      onClick={() => startModelRevision(item)}
                      style={{
                        border: "1px solid #645326",
                        background: "transparent",
                        color: "#f3d16f",
                        borderRadius: 7,
                        padding: "8px 12px",
                      }}
                      disabled={!hasPoiCatalogHandoff}
                      title={!hasPoiCatalogHandoff
                        ? "The Curator must finish and link exportable content for every POI first."
                        : "Upload a replacement model for Curator review."}
                    >
                      {item.revisionRequestedAt ? "Start requested revision" : "Start revision"}
                    </button>
                  )}
                  {!item.developerApproved && ["Rejected", "Changes Requested"].includes(item.status) && (
                    <button
                      type="button"
                      onClick={() => handleApproveExistingModel(item)}
                      disabled={approvingModelId === item.id}
                      style={{
                        border: 0,
                        background: "#d4af37",
                        color: "#16130b",
                        borderRadius: 7,
                        padding: "8px 12px",
                        fontWeight: 700,
                      }}
                    >
                      {approvingModelId === item.id
                        ? "Saving..."
                        : item.curatorFeedback
                          ? "Resubmit same model"
                          : "Approve technical review"}
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {selectedLandmark && (
        <LandmarkDiscussion
          institutionId={institutionId}
          landmarkId={selectedLandmark.id}
          landmarkName={selectedLandmark.landmarkName || selectedLandmark.institutionName}
          suspended={Boolean(previewContent) || isTourUploadOpen}
        />
      )}

      {isTourUploadOpen && (
        <TourPackageUpload
          institutions={assignedInstitutions}
          allowedInstitutionId={institutionId}
          allowedLandmarkId={selectedLandmark?.id || null}
          poiCatalogSignature={expectedPoiCatalogSignature}
          modelerUid={currentUser?.uid || null}
          revisionSource={revisionSource}
          onClose={() => setIsTourUploadOpen(false)}
          onSaved={async (saved) => {
            setIsTourUploadOpen(false);
            await reportSavedTour(saved);
          }}
        />
      )}

      <Modal
        isOpen={Boolean(previewContent)}
        onClose={() => setPreviewContent(null)}
        title={previewContent?.title || "AR content preview"}
        size="wide"
      >
        {previewContent && (
          <>
            <p style={{ color: "#aaa" }}>
              {previewContent.status || "Draft"} · {isContentReady(previewContent) ? "Ready" : "Needs attention"}
            </p>
            <ContentPreview content={previewContent} />
            {previewLandmark && (
              <LandmarkDiscussion institutionId={institutionId} landmarkId={previewLandmark.id}
                landmarkName={previewLandmark.landmarkName || previewLandmark.institutionName} />
            )}
          </>
        )}
      </Modal>
    </div>
  );
};

export default ModelerWorkspace;