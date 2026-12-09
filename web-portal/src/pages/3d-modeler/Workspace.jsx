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
} from "../../lib/poiCatalog.js";
import { createPlacedTour, inspectGlbMaterials, inspectTourModel } from "../../lib/tourPackage.js";
import { savePlainModelDraft, saveTourDraft } from "../../lib/tourPackageStore.js";
import ModelSpawnPointEditor from "../../components/common/ModelSpawnPointEditor";
import ContentPreview from "../../components/common/ContentPreview";
import LandmarkDiscussion from "../../components/common/LandmarkDiscussion";
import Modal from "../../components/common/Modal";
import PageHeader from "../../components/common/PageHeader";
import TourPackageUpload from "../../components/common/TourPackageUpload";
import commonStyles from "../../components/common/Common.module.css";
import ModelerWalkthrough from "./ModelerWalkthrough";
import { destinationKey, readWalkthroughPreference, saveWalkthroughPreference, submissionBlockers } from "./workflow.js";
import workspace from "./Workspace.module.css";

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
  const { currentUser, logout } = useAuth();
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
  const [missingBaseColorUv, setMissingBaseColorUv] = useState(false);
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
  const [review, setReview] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [chatDestination, setChatDestination] = useState("");
  const [walkthroughRequested, setWalkthroughRequested] = useState(false);
  const [walkthroughDismissedFor, setWalkthroughDismissedFor] = useState("");
  const modelUploadSectionRef = useRef(null);
  const messagesButtonRef = useRef(null);
  const closeChatRef = useRef(null);
  const submittingRef = useRef(false);

  useEffect(() => () => {
    if (filePreviewUrl) URL.revokeObjectURL(filePreviewUrl);
  }, [filePreviewUrl]);

  // The system has a single Model Creator who works with every active institution,
  // so list them all live instead of only the institutions saved on the account.
  useEffect(() => {
    if (!currentUser) {
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    setError("");
    return onSnapshot(
      collection(db, "institutions"),
      (snapshot) => {
        const institutionDocs = snapshot.docs
          .filter((item) => item.data()?.isActive !== false)
          .map((item) => ({ id: item.id, name: item.data()?.name || "Unnamed institution" }))
          .sort((a, b) => a.name.localeCompare(b.name));
        const ids = institutionDocs.map((inst) => inst.id);

        setAssignedInstitutions(institutionDocs);
        setInstitutionId((prev) => (ids.includes(prev) ? prev : ""));
        setError(institutionDocs.length ? "" : "There are no active institutions yet.");
        setLoading(false);
      },
      (institutionsError) => {
        console.error("Unable to load institutions for the Model Creator workspace:", institutionsError);
        setError(getFirebaseErrorMessage(institutionsError, "Unable to load your Model Creator workspace."));
        setLoading(false);
      },
    );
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
          rows.some((r) => r.id === selected) ? selected : "",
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
    assignedInstitutions.find((inst) => inst.id === institutionId)?.name || "No institution selected";

  const selectedLandmark = landmarks.find((item) => item.id === selectedLandmarkId && item.institutionId === institutionId);
  const destination = destinationKey(institutionId, selectedLandmark?.id);
  const siteName = selectedLandmark?.landmarkName || selectedLandmark?.institutionName || "";
  const chatOpen = Boolean(destination && chatDestination === destination);
  const userId = currentUser?.uid || "";
  const showWalkthrough = walkthroughRequested ||
    Boolean(userId && walkthroughDismissedFor !== userId && !readWalkthroughPreference(userId));
  const closeWalkthrough = (permanent) => {
    if (permanent && userId) saveWalkthroughPreference(userId);
    setWalkthroughDismissedFor(userId);
    setWalkthroughRequested(false);
  };
  const openMessages = () => {
    if (destination) setChatDestination(destination);
  };
  const closeMessages = () => {
    setChatDestination("");
    messagesButtonRef.current?.focus();
  };
  useEffect(() => {
    if (chatOpen) closeChatRef.current?.focus();
  }, [chatOpen]);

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
    () => createPoiCatalog(institutionId, selectedLandmark, pois, contents, { includeDrafts: true, linkedOnly: true }),
    [contents, institutionId, pois, selectedLandmark],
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
        item.id === selectedLandmark.vrPublishedContentId ||
        item.id === selectedLandmark.vrDraftContentId ||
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
      pointedDraft && ![...completedModelReviewStatuses, "Published"].includes(pointedDraft.status)),
  );
  const officialModelId = selectedLandmark?.vrPublishedContentId;
  const publishedModel = vrModels.find((item) => item.status === "Published" &&
    (officialModelId ? item.id === officialModelId : linkedContent.includes(item.id)));
  const modelBeingReplaced = revisionSource || publishedModel;
  const submissionTitle = title.trim() || modelBeingReplaced?.title ||
    siteName + (stops.length ? " virtual tour" : " VR model");
  const missingRevisionPois = (Array.isArray(modelBeingReplaced?.data?.exhibits) ? modelBeingReplaced.data.exhibits : [])
    .filter(({ poiId }) => !stops.some((stop) => stop.poiId === poiId)).length;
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
  const poiOptions = poiCatalog?.pois || [];
  const hasUnavailableStop = stops.some((stop) => !poiOptions.some((poi) => poi.id === stop.poiId));
  const needsTourSpawn = Boolean(file && (spawnPointEnabled ? !spawnPoint.positionChosen : !hasEmbeddedSpawn));
  const modelSource = filePreviewUrl || (previewedUrl === modelUrl.trim() ? previewedUrl : "");
  const previewReady = Boolean(modelSource && previewReview?.source === modelSource &&
    previewReview.destination === destination && previewReview.status === "ready");
  const previewConfirmed = previewReady && previewReview.confirmed;
  const previewFailed = previewReview?.source === modelSource && previewReview?.destination === destination &&
    previewReview?.status === "error";
  const blockers = submissionBlockers({
    destination, hasAR, hasModelSource: Boolean(file || (modelUrl.trim() && previewedUrl)),
    previewReady, previewConfirmed, previewFailed, checkingModel,
    pendingDraft: hasPendingModelDraft,
    missingSpawn: (stops.length > 0 && needsTourSpawn) || (spawnPointEnabled && !spawnPoint.positionChosen),
  });
  if (hasUnavailableStop) blockers.push("Remove markers for points of interest that are no longer available.");
  const reviewMatches = Boolean(review && review.destination === destination && review.source === modelSource);
  const openReview = (event) => {
    event.preventDefault();
    if (!saving && !blockers.length) {
      setFormError("");
      setReview({ destination, source: modelSource });
    }
  };
  const rememberReceipt = (saved, displaySource) => {
    setReceipt({
      id: saved.id,
      institution: activeInstitutionName,
      site: siteName,
      destination,
      source: displaySource || saved.fileName,
    });
  };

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
    setUsesDefaultColor(false);
    setMissingBaseColorUv(false);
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
    setMissingBaseColorUv(false);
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
      setMissingBaseColorUv(model.missingBaseColorUv);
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
    setMissingBaseColorUv(false);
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
    if (selectedLandmarkId !== landmarkId) resetModel();
    setSelectedLandmarkId(landmarkId);
    setRevisionSource(item);
    setTitle((currentTitle) => (selectedLandmarkId === landmarkId && currentTitle) || item.title || "");
    setNotice("");
    setFormError("");
    modelUploadSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    fileInputRef.current?.focus({ preventScroll: true });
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
    if (checkingModel || saving || submittingRef.current) return;
    if (!reviewMatches) {
      setFormError("The destination or model changed. Review the submission again.");
      return;
    }
    setFormError("");
    setNotice("");
    if (!institutionId || !currentUser || !selectedLandmark) {
      setFormError("Choose an institution and site before uploading a model.");
      return;
    }
    if (!hasAR) {
      setFormError("Ask the Curator to add complete AR content to this site before submitting.");
      return;
    }
    if (hasPendingModelDraft) {
      setFormError("A model for this site is already awaiting review.");
      return;
    }
    if (hasUnavailableStop) {
      setFormError("Remove point-of-interest markers linked to unavailable points of interest before submitting.");
      return;
    }
    if ((stops.length && needsTourSpawn) || (spawnPointEnabled && !spawnPoint.positionChosen)) {
      setFormError("Place the visitor’s starting point in the preview before submitting.");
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
    submittingRef.current = true;
    setUploadProgress(null);
    setSaving(true);
    try {
      if (stops.length) {
        const tour = await createPlacedTour(file, selectedLandmark.id, stops,
          spawnPointEnabled ? normalizeModelSpawnPoint(spawnPoint) : null);
        const saved = await saveTourDraft(tour, { landmark: selectedLandmark, institutionId }, submissionTitle, setUploadProgress, {
          modelerUid: currentUser.uid,
          allowedInstitutionId: institutionId,
          revisionOf: modelBeingReplaced?.id || null,
        });
        rememberReceipt(saved);
        setReview(null);
        await reportSavedTour(saved);
        resetModel();
        return;
      }
      const saved = await savePlainModelDraft({
        landmarkId: selectedLandmark.id,
        institutionId,
        file,
        modelUrl: modelUrl.trim(),
        title: submissionTitle,
        spawn: spawnPointEnabled ? serializeModelSpawnPoint(spawnPoint) : undefined,
        modelerUid: currentUser.uid,
        onProgress: setUploadProgress,
        revisionOf: modelBeingReplaced?.id || null,
      });
      rememberReceipt(saved, file?.name || modelUrl.trim());
      setReview(null);
      let auditWarning = false;
      try {
        await writeAuditLog({
          actorId: currentUser.uid,
          actorRole: "3d-modeler",
          action: "content.model-uploaded",
          entityType: "content",
          entityId: saved.id,
          metadata: {
            title: submissionTitle,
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
      submittingRef.current = false;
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
    <div className={workspace.workspace}>
      <PageHeader
        eyebrow="Model Creator"
        title="Model Creator Workspace"
        description={`Active institution: ${activeInstitutionName}. Switch institutions to review AR drafts, upload VR models, and coordinate with Curators.`}
      />

      <div className={workspace.actions}>
        <button type="button" className={commonStyles.btnOutline} onClick={() => setWalkthroughRequested(true)} disabled={saving || Boolean(review) || isTourUploadOpen}>
          Practice walkthrough
        </button>
        <button type="button" ref={messagesButtonRef} className={commonStyles.btnOutline} onClick={openMessages}
          disabled={!destination} aria-expanded={chatOpen} aria-controls="modeler-discussion">
          Curator messages
        </button>
        <a href="#modeler-submissions">Submissions</a>
        <button type="button" className={commonStyles.btnOutline} onClick={() => logout()} disabled={saving}>Sign out</button>
      </div>
      <ol className={workspace.steps} aria-label="Model Creator workflow">
        <li><a href="#modeler-destination">Choose site</a></li>
        <li><a href="#modeler-upload">Upload and preview</a></li>
        <li><a href="#modeler-start">Set starting point</a></li>
        <li><a href="#modeler-pois">Place POIs</a></li>
        <li><a href="#modeler-review">Review and submit</a></li>
      </ol>
      <section id="modeler-destination" className={workspace.context} aria-label="Submission destination">
        <label htmlFor="modeler-institution-select">
          Institution
          <select id="modeler-institution-select" className={commonStyles.formControl}
            value={institutionId} disabled={saving || checkingModel}
            onChange={(event) => {
              setInstitutionId(event.target.value);
              setChatDestination("");
              setSelectedLandmarkId("");
              setStops([]);
              setRevisionSource(null);
              setPreviewReview(null);
              setFormError("");
              setNotice("");
            }}>
            <option value="">Choose an institution</option>
            {assignedInstitutions.map((inst) => <option key={inst.id} value={inst.id}>{inst.name}</option>)}
          </select>
        </label>
        <label>
          Site
          <select className={commonStyles.formControl} value={selectedLandmarkId}
            disabled={!institutionId || saving || checkingModel}
            onChange={(event) => {
              setSelectedLandmarkId(event.target.value);
              setChatDestination("");
              setStops([]);
              setPreviewReview(null);
              setRevisionSource(null);
              setFormError("");
              setNotice("");
            }}>
            <option value="">Choose a site</option>
            {landmarks.filter((site) => site.institutionId === institutionId).map((site) =>
              <option key={site.id} value={site.id}>{site.landmarkName || site.institutionName || site.id}</option>)}
          </select>
        </label>
      </section>
      {error && <p role="alert" className={workspace.error}>{error}</p>}
      {receipt && <section className={workspace.receipt} aria-labelledby="receipt-heading" role="status">
        <h2 id="receipt-heading">{receipt.destination === destination ? "Submitted for Curator review" : "Last submission sent for Curator review"}</h2>
        <dl className={workspace.details}>
          <dt>Institution</dt><dd>{receipt.institution}</dd>
          <dt>Site</dt><dd>{receipt.site}</dd>
          <dt>Model</dt><dd>{receipt.source}</dd>
          <dt>Submission ID</dt><dd>{receipt.id}</dd>
        </dl>
        {receipt.destination === destination
          ? <a href="#modeler-submissions">View submissions for this site</a>
          : <p>Select this institution and site to find the submission again.</p>}
      </section>}
      {notice && <p role="status" style={{ color: "#86efac" }}>{notice}</p>}

      <details className={[workspace.references, workspace.card].join(" ")}>
        <summary>Shared site files</summary>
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
      </details>

      <div className={workspace.stack}>
        <section id="modeler-upload" ref={modelUploadSectionRef} className={workspace.card}>
          <h2>{modelBeingReplaced ? "Update your 3D model" : "Upload your 3D model"}</h2>
          {publishedModel && (
            <div className={workspace.currentModel}>
              <div>
                <strong>Live model · {publishedModel.title || "Untitled VR model"}</strong>
                <p>{hasPendingModelDraft
                  ? "An update is already awaiting curator review."
                  : "Visitors can keep using this version while the curator reviews your update."}</p>
              </div>
              {!revisionSource && <button type="button" className={commonStyles.btnPrimary}
                disabled={saving || checkingModel || hasPendingModelDraft}
                onClick={() => startModelRevision(publishedModel)}>Update model</button>}
            </div>
          )}
          <p>Upload a <strong>glTF Binary (.glb)</strong> with its textures embedded. The preview checks how the exported model will appear in ScenARy.</p>
          <details className={workspace.inlineHelp}>
            <summary>Export a textured GLB from Blender</summary>
            <ol>
              <li>Check that textured meshes in the export copy have UV maps.</li>
              <li>If a material uses procedural shaders or generated coordinates, bake its color to a UV image and connect the image to Principled <strong>Base Color</strong>. Bake a tangent-space normal map for bump details.</li>
              <li>Choose <strong>File → Export → glTF 2.0</strong>. Select <strong>glTF Binary (.glb)</strong> and keep <strong>Data → Mesh → UVs</strong> and <strong>Materials → Export</strong> enabled.</li>
            </ol>
            <p><a href="https://docs.blender.org/manual/en/latest/render/cycles/baking.html" target="_blank" rel="noreferrer">Blender baking guide</a></p>
          </details>
          <form onSubmit={openReview} className={workspace.stack}>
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
              {modelBeingReplaced ? "Choose the updated GLB file" : "Choose a GLB file"}
              <input className={workspace.file}
                ref={fileInputRef}
                type="file"
                accept=".glb,model/gltf-binary"
                disabled={saving || checkingModel}
                onChange={chooseModel}
                style={{ display: "block", marginTop: 6 }}
              />
            </label>
            {checkingModel && <p role="status">Checking the GLB…</p>}
            {modelBeingReplaced && file && <p className={workspace.muted}>
              Place the starting point and any POIs on the updated GLB before you send it for review.
            </p>}
            <details className={workspace.inlineHelp}>
              <summary>Use a model link</summary>
            <label>
              Direct link to a GLB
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
            </details>
            {modelSource && missingBaseColorUv && <p role="status" className={workspace.textureWarning}>
              Some textures in this GLB are missing the coordinates needed to display them. The preview may show those surfaces as plain or incorrectly colored. Open the export guide above for the texture settings.
            </p>}
            {modelSource && usesDefaultColor && !missingBaseColorUv && <p role="status" className={workspace.textureWarning}>
              Some surfaces have a plain white material. If they look different in Blender, open the export guide for how to carry their colors into the GLB.
            </p>}
            <section id="modeler-start" aria-label="Preview and visitor starting point">
            <ModelSpawnPointEditor
              key={`${institutionId}/${selectedLandmarkId}/${modelSource}/${previewAttempt}`}
              modelerMode
              enabled={spawnPointEnabled}
              onEnabledChange={setSpawnPointEnabled}
              value={spawnPoint}
              onChange={setSpawnPoint}
              modelUrl={modelSource}
              poiOptions={poiOptions}
              poiSectionId="modeler-place-poi"
              stops={stops}
              onStopsChange={file && destination ? setStops : undefined}
              onPreviewStatus={(status, scene) => {
                setPreviewReview({ destination, source: modelSource, status, confirmed: false });
                if (!file && scene) {
                  const issues = inspectGlbMaterials(scene);
                  setUsesDefaultColor(issues.usesDefaultColor);
                  setMissingBaseColorUv(issues.missingBaseColorUv);
                }
              }}
              showMaterialNotice={false}
              disabled={saving}
            />
            {previewFailed && <div>
              <p>If the preview still fails, re-export the GLB. For a model URL, upload the file directly if the host blocks browser access.</p>
              <button type="button" onClick={retryPreview} disabled={saving}>Retry preview</button>
            </div>}
            {previewReady && <label style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
              <input type="checkbox" checked={previewConfirmed} disabled={saving}
                onChange={(event) => setPreviewReview({ destination, source: modelSource, status: "ready", confirmed: event.target.checked })} />
              I checked that this model’s geometry, colors, and textures look as intended.
            </label>}
            </section>
            <section id="modeler-pois" aria-labelledby="modeler-poi-title">
              <h3 id="modeler-poi-title">Points of Interest (POIs)</h3>
              {!destination ? <p>Choose a site to see its POIs.</p> : <>
                {poiOptions.length > 0
                  ? file
                    ? <p><a href="#modeler-place-poi">Place POIs in the model preview</a>. Add a visitor starting point before submitting a tour with POI markers.</p>
                    : <p>Choose a local GLB file to place POIs in the preview.</p>
                  : <p>Waiting for the Curator to link ready content to a POI at this site. You can still preview the model and place a starting point.</p>}
                {stops.length > 0 && <p>{stops.length === 1 ? "1 POI marker placed." : `${stops.length} POI markers placed.`}</p>}
                <div className={workspace.actions}>
                  <button type="button" className={commonStyles.btnOutline} onClick={() => setIsTourUploadOpen(true)}
                    disabled={saving || checkingModel}>Import a tour from Unity</button>
                  <button type="button" className={commonStyles.btnOutline} onClick={openMessages}>Ask the Curator</button>
                </div>
                <p className={workspace.muted}>A Unity tour ZIP is useful if you already placed POIs in Unity. The package includes the GLB and its saved POI links.</p>
              </>}
            </section>
            <section id="modeler-review" aria-labelledby="modeler-review-title">
              <h3 id="modeler-review-title">Review and submit</h3>
              <p>{destination ? activeInstitutionName + " · " + siteName : "Choose a destination above."}</p>
              {blockers.length > 0 && <div className={workspace.blockers} id="modeler-submission-blockers">
                <strong>Before you can submit</strong>
                <ul>{blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul>
                {destination && !hasAR && <button type="button" className={commonStyles.btnOutline} onClick={openMessages}>
                  Open Curator messages
                </button>}
              </div>}
              {formError && !review && <p role="alert" className={workspace.error}>{formError}</p>}
              <button type="submit" className={commonStyles.btnPrimary} disabled={saving || blockers.length > 0}
                aria-describedby={blockers.length ? "modeler-submission-blockers" : undefined}>Review submission</button>
            </section>
          </form>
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

      <section id="modeler-submissions" className={workspace.card}>
          <h2>Submissions</h2>
          {vrModels.length === 0 && <p>{destination ? "This site has no model submissions yet." : "Choose a site to view its submissions."}</p>}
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
                      disabled={saving || checkingModel || hasPendingModelDraft}
                    >
                      {item.revisionRequestedAt ? "Make requested update" : "Update model"}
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

      <aside id="modeler-discussion" hidden={!chatOpen} className={workspace.discussionPanel}
        aria-label="Curator messages" onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            closeMessages();
          }
        }}>
        <div className={workspace.discussionHeader}>
          <strong>Curator messages</strong>
          <button type="button" ref={closeChatRef} className={commonStyles.btnOutline} onClick={closeMessages}>Close</button>
        </div>
        {selectedLandmark && <LandmarkDiscussion institutionId={institutionId} landmarkId={selectedLandmark.id}
          landmarkName={siteName} expanded={chatOpen}
          suspended={Boolean(previewContent) || isTourUploadOpen || Boolean(review) || showWalkthrough} />}
      </aside>

      {showWalkthrough && <ModelerWalkthrough onClose={closeWalkthrough} onFinish={() => closeWalkthrough(true)} />}

      {review && <Modal isOpen title="Confirm model submission" onClose={() => { if (!saving) setReview(null); }}
        actions={<div className={workspace.actions}>
          <button type="button" className={commonStyles.btnOutline} disabled={saving} onClick={() => setReview(null)}>Back to editing</button>
          <button type="button" className={commonStyles.btnPrimary}
            disabled={saving || !reviewMatches || blockers.length > 0} onClick={handleUpload}>
            {saving ? "Submitting…" : "Send to Curator for review"}
          </button>
        </div>}
      >
        {!reviewMatches && <p role="alert">The destination or model changed. Go back and review the new selection.</p>}
        {reviewMatches && <>
          <dl className={workspace.details}>
            <dt>Institution</dt><dd>{activeInstitutionName}</dd>
            <dt>Site</dt><dd>{siteName}</dd>
            <dt>Title</dt><dd>{submissionTitle}</dd>
            <dt>Model</dt><dd>{file?.name || modelUrl.trim()}</dd>
            <dt>Starting point</dt><dd>{spawnPointEnabled ? "Custom position and direction" : hasEmbeddedSpawn ? "From the exported model" : "Default visitor position"}</dd>
            <dt>POI links</dt><dd>{stops.length ? stops.map((marker) => poiOptions.find((poi) => poi.id === marker.poiId)?.name || marker.poiId).join(", ") : "None in this model submission"}</dd>
          </dl>
          {publishedModel && <p>The current live model stays available during curator review.</p>}
          {missingRevisionPois > 0 && <p className={workspace.textureWarning} role="status">
            {missingRevisionPois === 1
              ? "One POI from the previous model is missing a marker in this update."
              : `${missingRevisionPois} POIs from the previous model are missing markers in this update.`}
          </p>}
          {blockers.length > 0 && <ul>{blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul>}
        </>}
        {formError && <p role="alert" className={workspace.error}>{formError}</p>}
        {saving && <div role="status">
          <p>{uploadProgress === null ? "Checking the model…" : uploadProgress >= 100 ? "Saving for Curator review…" : "Uploading model… " + Math.floor(uploadProgress) + "%"}</p>
          <progress max="100" value={uploadProgress ?? undefined} aria-label="Model upload progress" />
        </div>}
      </Modal>}

      {isTourUploadOpen && destination && (
        <TourPackageUpload key={destination} modelerImport
          institutions={assignedInstitutions}
          allowedInstitutionId={institutionId}
          allowedLandmarkId={selectedLandmark?.id || null}
          modelerUid={currentUser?.uid || null}
          revisionSource={modelBeingReplaced}
          onClose={() => setIsTourUploadOpen(false)}
          onSaved={async (saved) => {
            setIsTourUploadOpen(false);
            rememberReceipt(saved);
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
