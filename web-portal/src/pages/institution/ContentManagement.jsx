import React, { useState, useEffect, useRef, useCallback } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  collection,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  doc,
  getDoc,
  serverTimestamp,
  arrayUnion,
  runTransaction,
} from "firebase/firestore";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { db } from "../../lib/firebase";
import { deleteStorageFile, inspectGlbTextures, MAX_GLB_FILE_SIZE_BYTES, uploadStorageFile } from "../../lib/storageUpload";
import { writeAuditLog } from "../../lib/auditLog";
import tableStyles from "../../components/common/Tables.module.css";
import commonStyles from "../../components/common/Common.module.css";
import Modal from "../../components/common/Modal";
import ContentPreview from "../../components/common/ContentPreview";
import PageHeader from "../../components/common/PageHeader";
import ModelSpawnPointEditor from "../../components/common/ModelSpawnPointEditor";
import QuizEditor from "../../components/common/QuizEditor";
import FunFactsEditor from "../../components/common/FunFactsEditor";
import { CONTENT_SCOPES, getContentScope } from "../../lib/contentScope";
import {
  CONTENT_TYPES,
  MODEL_CONTENT_TYPE,
  getContentAssignmentLimitError,
  normalizeContentType,
} from "../../lib/contentTypes";
import { createDefaultQuizQuestion, normalizeFunFacts, normalizeQuizQuestions } from "../../lib/contentData";
import {
  getContentQualityIssues,
  getInstitutionContentReadiness,
  hasPublishedInstitutionARContent,
  hasReadyLandmarkARContent,
  isContentReady,
  getNextRequiredContentType,
} from "../../lib/contentQuality";
import { createDefaultModelSpawnPoint, normalizeModelSpawnPoint, serializeModelSpawnPoint } from "../../lib/modelSpawnPoint";
import { getFirebaseErrorMessage } from "../../lib/firebaseErrorMessage";
import { approvePlainModelForInstitution, approveTourForInstitution, isTourPackage } from "../../lib/tourPackageStore.js";
import { useAuth } from "../../context/AuthContext";
import LandmarkDiscussion from "../../components/common/LandmarkDiscussion";
import { useActiveLandmark } from "../../context/ActiveLandmarkContext";
import { useCuratorSetup } from "../../context/CuratorSetupContext";

const getAudienceLabel = (scope) => (
  scope === "Landmark" ? "Whole site" : scope === "POI" ? "One point of interest" : scope
);

const InstituteContentManagement = () => {
  const { currentRole } = useAuth();
  const { activeLandmarkId } = useActiveLandmark();
  const { lockedLandmarkProgress } = useCuratorSetup();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const requestedPoiId = searchParams.get("poiId") || "";
  const requestedContentId = searchParams.get("contentId") || "";
  const requestedType = normalizeContentType(searchParams.get("type") || "");
  const handledPoiContentRoute = useRef("");
  const [contents, setContents] = useState([]);
  const [institutionLandmarks, setInstitutionLandmarks] = useState([]);
  const [assignmentTargets, setAssignmentTargets] = useState([]);
  const [storedSelectedContentIds, setStoredSelectedContentIds] = useState([]);
  const [selectionLandmarkId, setSelectionLandmarkId] = useState("");
  const [selectedTargetId, setSelectedTargetId] = useState("");
  const [formTargetKey, setFormTargetKey] = useState("");
  const [contentLandmarkId, setContentLandmarkId] = useState(activeLandmarkId);
  const [bulkMessage, setBulkMessage] = useState("");
  const [assigningContent, setAssigningContent] = useState(false);
  const [scopeFilter, setScopeFilter] = useState("All");
  const [typeFilter, setTypeFilter] = useState("All");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedType, setSelectedType] = useState("");
  const [formScope, setFormScope] = useState("");
  const [formStatus, setFormStatus] = useState("Awaiting Content");
  const [isEditMode, setIsEditMode] = useState(false);
  const [editDocId, setEditDocId] = useState(null);
  const [deleteDocId, setDeleteDocId] = useState(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [formTitle, setFormTitle] = useState("");
  const [formInfoDesc, setFormInfoDesc] = useState("");
  const [formFacts, setFormFacts] = useState([""]);
  const [formModelUrl, setFormModelUrl] = useState("");
  const [formModelSpawnPoint, setFormModelSpawnPoint] = useState(createDefaultModelSpawnPoint);
  const [modelSpawnPointEnabled, setModelSpawnPointEnabled] = useState(false);
  const [modelFile, setModelFile] = useState(null);
  const [uploadingModel, setUploadingModel] = useState(false);
  const [modelUploadProgress, setModelUploadProgress] = useState(0);
  const [formCustomData, setFormCustomData] = useState("");
  const [userInstitutionId, setUserInstitutionId] = useState(null);
  const [isAuthChecking, setIsAuthChecking] = useState(true);
  const [quizQuestions, setQuizQuestions] = useState([createDefaultQuizQuestion()]);
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [shuffleAnswers, setShuffleAnswers] = useState(false);
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [currentContent, setCurrentContent] = useState(null);
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState("");
  const [contentLoadError, setContentLoadError] = useState("");
  const [contentReadyCheckLoaded, setContentReadyCheckLoaded] = useState(false);
  const [saveWarning, setSaveWarning] = useState("");
  const [approvalError, setApprovalError] = useState("");
  const [approvingContentId, setApprovingContentId] = useState("");
  const [modelReviewItem, setModelReviewItem] = useState(null);
  const [modelReviewDecision, setModelReviewDecision] = useState("");
  const [modelReviewFeedback, setModelReviewFeedback] = useState("");
  const [savingModelReview, setSavingModelReview] = useState(false);
  const selectedContentIds =
    selectionLandmarkId === contentLandmarkId ? storedSelectedContentIds : [];
  const updateSelectedContentIds = (updater) => {
    setSelectionLandmarkId(contentLandmarkId);
    setStoredSelectedContentIds((current) => {
      const currentSelection =
        selectionLandmarkId === contentLandmarkId ? current : [];
      return typeof updater === "function" ? updater(currentSelection) : updater;
    });
  };

  useEffect(() => {
    setContentLandmarkId(activeLandmarkId);
  }, [activeLandmarkId]);

  useEffect(() => {
    const auth = getAuth();
    const unsubscribe = onAuthStateChanged(
      auth,
      async (user) => {
        if (user) {
          try {
            const userDocSnap = await getDoc(doc(db, "users", user.uid));
            if (userDocSnap.exists() && userDocSnap.data().institutionId) {
              setUserInstitutionId(userDocSnap.data().institutionId);
            } else {
              setContentLoadError("Your account is not linked to an institution. Contact a System Admin.");
            }
          } catch (error) {
            console.error("Profile extraction error:", error);
            setContentLoadError(
              getFirebaseErrorMessage(error, "Unable to load your institution profile."),
            );
          }
        } else {
          setUserInstitutionId(null);
        }
        setIsAuthChecking(false);
      },
      (error) => {
        console.error("Unable to verify the signed-in user for content management:", error);
        setContentLoadError(
          getFirebaseErrorMessage(error, "Unable to verify your sign-in. Refresh and try again."),
        );
        setIsAuthChecking(false);
      },
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (isAuthChecking) return undefined;
    if (!userInstitutionId) {
      setContents([]);
      setInstitutionLandmarks([]);
      setAssignmentTargets([]);
      return undefined;
    }

    const institutionId = userInstitutionId.trim();
    const unsubscribeContent = onSnapshot(
      query(collection(db, "content"), where("institutionId", "==", institutionId)),
      (snapshot) => {
        setContents(
          snapshot.docs
            .map((item) => ({ id: item.id, ...item.data(), type: normalizeContentType(item.data().type) }))
            .filter((item) => CONTENT_TYPES.includes(item.type)),
        );
        setContentReadyCheckLoaded(true);
        setContentLoadError("");
      },
      (error) => {
        console.error("Unable to receive institution content updates:", error);
        setContentLoadError(
          getFirebaseErrorMessage(error, "Unable to load content updates. Please try again later."),
        );
      },
    );

    const updateAssignmentTargets = (landmarkDocs, poiDocs) => {
      setAssignmentTargets([
        ...landmarkDocs.map((item) => ({
          id: item.id,
          institutionId: item.data().institutionId,
          targetKey: `landmarks:${item.id}`,
          name: item.data().landmarkName || item.data().institutionName || "Unnamed landmark",
          collectionName: "landmarks",
          scope: "Landmark",
          status: item.data().status,
          isPublished: item.data().isPublished,
          contentIds: item.data().contentIds || [],
        })),
        ...poiDocs.map((item) => ({
          id: item.id,
          institutionId: item.data().institutionId,
          targetKey: `pois:${item.id}`,
          name: item.data().name || "Unnamed point of interest",
          collectionName: "pois",
          scope: "POI",
          landmarkId: item.data().landmarkId,
          status: item.data().status,
          isPublished: item.data().isPublished,
          contentIds: item.data().contentIds || [],
        })),
      ]);
    };

    let landmarks = [];
    let pois = [];

    const unsubscribeLandmarks = onSnapshot(
      query(collection(db, "landmarks"), where("institutionId", "==", institutionId)),
      (snapshot) => {
        landmarks = snapshot.docs;
        const parsedLandmarks = landmarks.map((item) => ({
          id: item.id,
          ...item.data(),
        }));
        setInstitutionLandmarks(parsedLandmarks);
        updateAssignmentTargets(landmarks, pois);
      },
      (error) => {
        console.error("Unable to receive landmark assignment updates:", error);
        setContentLoadError(
          getFirebaseErrorMessage(error, "Unable to load landmark assignment targets."),
        );
      },
    );

    const unsubscribePois = onSnapshot(
      query(collection(db, "pois"), where("institutionId", "==", institutionId)),
      (snapshot) => {
        pois = snapshot.docs;
        updateAssignmentTargets(landmarks, pois);
      },
      (error) => {
        console.error("Unable to receive POI assignment updates:", error);
        setContentLoadError(
          getFirebaseErrorMessage(error, "Unable to load point-of-interest assignment targets."),
        );
      },
    );

    return () => {
      unsubscribeContent();
      unsubscribeLandmarks();
      unsubscribePois();
    };
  }, [userInstitutionId, isAuthChecking]);

  const handleOpenCreateModal = useCallback((initialScope = "", initialTargetKey = "") => {
    setIsEditMode(false);
    setEditDocId(null);
    setFormTitle("");
    setFormScope(initialScope);
    const defaultTargetKey = initialTargetKey || (
      initialScope === "Landmark" && contentLandmarkId
        ? `landmarks:${contentLandmarkId}`
        : ""
    );
    setFormTargetKey(defaultTargetKey);
    const defaultTarget = assignmentTargets.find((target) => target.targetKey === defaultTargetKey);
    setSelectedType(defaultTarget ? getNextRequiredContentType(defaultTarget, contents) : "");
    setFormStatus(initialScope ? "Published" : "Awaiting Content");
    setFormInfoDesc("");
    setFormFacts([""]);
    setFormModelUrl("");
    setFormModelSpawnPoint(createDefaultModelSpawnPoint());
    setModelSpawnPointEnabled(false);
    setModelFile(null);
    setFormCustomData("");
    setQuizQuestions([createDefaultQuizQuestion()]);
    setShuffleQuestions(false);
    setShuffleAnswers(false);
    setFormError("");
    setIsAddModalOpen(true);
  }, [assignmentTargets, contentLandmarkId, contents]);

  const handleEditClick = useCallback((item) => {
    if (isTourPackage(item) || normalizeContentType(item.type) === MODEL_CONTENT_TYPE) return;
    setIsEditMode(true);
    setEditDocId(item.id);
    setFormError("");
    setFormTitle(item.title || "");
    setFormScope(item.scope || item.contentScope || "");
    setFormTargetKey("");
    setFormStatus(item.status === "Published" ? "Published" : "Awaiting Content");
    setSelectedType(normalizeContentType(item.type || ""));
    setFormFacts(normalizeFunFacts(item.data));
    setFormModelUrl(item.data?.modelUrl || item.data?.modelPath || "");
    setFormModelSpawnPoint(normalizeModelSpawnPoint(item.data));
    setModelSpawnPointEnabled(
      item.data?.spawnX !== undefined || item.data?.SpawnZ !== undefined || Boolean(item.data?.spawnPoint),
    );
    setModelFile(null);
    setFormCustomData(
      item.data?.customData ? JSON.stringify(item.data.customData, null, 2) : "",
    );

    if (item.type === "Information") {
      setFormInfoDesc(item.data?.description || "");
    } else if (item.type === "Quiz") {
      setQuizQuestions(normalizeQuizQuestions(item.data?.quizzes));
      setShuffleQuestions(item.data?.shuffleQuestions === true);
      setShuffleAnswers(item.data?.shuffleAnswers === true);
    }

    setIsAddModalOpen(true);
  }, []);

  const handleDuplicateClick = (item) => {
    if (
      isTourPackage(item) ||
      normalizeContentType(item.type) === MODEL_CONTENT_TYPE ||
      getContentScope(item) === "POI"
    ) return;
    const data = item.data || {};
    const targetKey = `landmarks:${contentLandmarkId}`;
    handleOpenCreateModal("Landmark", targetKey);
    setFormTitle(`${item.title || "Untitled content"} (copy)`);
    setFormScope("Landmark");
    setFormTargetKey(targetKey);
    setFormStatus("Awaiting Content");
    setSelectedType(normalizeContentType(item.type || ""));
    setFormInfoDesc(data.description || "");
    setFormFacts(normalizeFunFacts(data));
    setFormModelUrl(data.modelUrl || data.modelPath || "");
    setFormModelSpawnPoint(normalizeModelSpawnPoint(data));
    setModelSpawnPointEnabled(
      data.spawnX !== undefined || data.SpawnZ !== undefined || Boolean(data.spawnPoint),
    );
    setFormCustomData(data.customData ? JSON.stringify(data.customData, null, 2) : "");
    if (item.type === "Quiz") {
      setQuizQuestions(normalizeQuizQuestions(data.quizzes));
      setShuffleQuestions(data.shuffleQuestions === true);
      setShuffleAnswers(data.shuffleAnswers === true);
    }
  };

  useEffect(() => {
    if (!requestedPoiId || !userInstitutionId || isAuthChecking || assignmentTargets.length === 0) return;
    const routeKey = `${requestedPoiId}:${requestedContentId}:${requestedType}`;
    if (handledPoiContentRoute.current === routeKey) return;
    const target = assignmentTargets.find(
      (item) => item.collectionName === "pois" && item.id === requestedPoiId,
    );
    if (!target || target.institutionId !== userInstitutionId.trim()) {
      handledPoiContentRoute.current = routeKey;
      setFormError("That point of interest is not available in your institution.");
      return;
    }

    if (requestedContentId) {
      const item = contents.find((content) => content.id === requestedContentId);
      if (!item) return;
      if (getContentScope(item) !== "POI") {
        handledPoiContentRoute.current = routeKey;
        setFormError("Only point-of-interest content can be edited from a point of interest.");
        return;
      }
      handledPoiContentRoute.current = routeKey;
      handleEditClick(item);
      return;
    }

    const nextType = getNextRequiredContentType(target, contents);
    const initialType = requestedType || nextType || "Information";
    if (nextType && initialType !== nextType) {
      handledPoiContentRoute.current = routeKey;
      setFormError(`Create and publish ${nextType} next for this point of interest.`);
      return;
    }

    handledPoiContentRoute.current = routeKey;
    handleOpenCreateModal("POI", target.targetKey);
    setSelectedType(initialType);
  }, [
    assignmentTargets,
    contents,
    handleEditClick,
    handleOpenCreateModal,
    isAuthChecking,
    requestedContentId,
    requestedPoiId,
    requestedType,
    userInstitutionId,
  ]);

  const handleConfirmDeleteClick = (item) => {
    if (!userInstitutionId || item.institutionId !== userInstitutionId.trim()) {
      setApprovalError("You can only delete content belonging to your own institution.");
      return;
    }
    setDeleteDocId(item.id);
    setIsDeleteModalOpen(true);
  };

  const handleHardDelete = async () => {
    if (!deleteDocId || !userInstitutionId) return;
    const itemToDelete = contents.find((item) => item.id === deleteDocId);
    if (!itemToDelete || itemToDelete.institutionId !== userInstitutionId.trim()) {
      setApprovalError("You can only delete content belonging to your own institution.");
      setIsDeleteModalOpen(false);
      setDeleteDocId(null);
      return;
    }

    setLoading(true);
    setApprovalError("");
    try {
      const storagePath = itemToDelete.data?.modelStoragePath;
      if (storagePath) {
        try {
          await deleteStorageFile(storagePath);
        } catch (storageError) {
          console.warn("Unable to remove attached storage asset before deleting content:", storageError);
        }
      }
      await deleteDoc(doc(db, "content", deleteDocId));
      updateSelectedContentIds((current) => current.filter((id) => id !== deleteDocId));
      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: "content.deleted",
          entityType: "content",
          entityId: deleteDocId,
          metadata: { institutionId: userInstitutionId, title: itemToDelete.title },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Content deleted, but audit log failed:", auditError);
      }
      setIsDeleteModalOpen(false);
      setDeleteDocId(null);
    } catch (error) {
      console.error("Unable to delete institution content:", error);
      setApprovalError(getFirebaseErrorMessage(error, "Unable to delete this content item."));
    } finally {
      setLoading(false);
    }
  };

  const assignSelectedContent = async () => {
    const target = activeAssignmentTargets.find((item) => item.targetKey === selectedTargetId);
    if (!target || selectedContentIds.length === 0) return;
    if (target.scope !== "Landmark") {
      setBulkMessage("Point-of-interest items are created and attached from the Points of Interest page.");
      return;
    }
    const compatibleIds = selectedContentIds.filter((id) => {
      const item = contents.find((content) => content.id === id);
      return item && getContentScope(item) === target.scope;
    });
    if (compatibleIds.length === 0) {
      setBulkMessage(`Select items marked for ${getAudienceLabel(target.scope)} to add them here.`);
      return;
    }
    const requiredType = getNextRequiredContentType(target, contents);
    if (
      requiredType &&
      compatibleIds.some((id) =>
        normalizeContentType(contents.find((item) => item.id === id)?.type) !== requiredType,
      )
    ) {
      setBulkMessage(`Add and publish ${requiredType} for ${target.name} before attaching the next content type.`);
      return;
    }
    const assignedIds = target.contentIds || [];
    const newCompatibleIds = compatibleIds.filter((id) => !assignedIds.includes(id));
    const limitError = getContentAssignmentLimitError(
      target.scope,
      [...assignedIds, ...newCompatibleIds],
      contents,
    );
    if (limitError) {
      setBulkMessage(limitError);
      return;
    }
    setAssigningContent(true);
    setBulkMessage("");
    try {
      await updateDoc(doc(db, target.collectionName, target.id), { contentIds: arrayUnion(...compatibleIds) });
      let auditWarning = "";
      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: "content.bulk_assigned",
          entityType: target.scope.toLowerCase(),
          entityId: target.id,
          metadata: { institutionId: userInstitutionId, contentIds: compatibleIds },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Content was assigned, but its audit record could not be written:", auditError);
        auditWarning = " The content was assigned, but its activity record could not be written.";
      }
      updateSelectedContentIds([]);
      setSelectedTargetId("");
      let successMessage = `${compatibleIds.length} item${compatibleIds.length === 1 ? "" : "s"} assigned to ${target.name}.`;
      if (compatibleIds.length < selectedContentIds.length) {
        successMessage = `${compatibleIds.length} compatible item${compatibleIds.length === 1 ? " was" : "s were"} assigned to ${target.name}; items from other content areas were skipped.`;
      }
      setBulkMessage(`${successMessage}${auditWarning}`);
    } catch (error) {
      console.error("Unable to bulk assign content:", error);
      setBulkMessage(
        getFirebaseErrorMessage(error, "Unable to assign content. Please try again."),
      );
    } finally {
      setAssigningContent(false);
    }
  };

  // --- SUBMIT HANDLING ---
  const handleFormSubmit = async (e) => {
    e.preventDefault();
    if (!userInstitutionId) {
      setFormError("Your account is not linked to an institution. Contact a System Admin.");
      return;
    }
    const existingContent = contents.find((item) => item.id === editDocId);
    const requestedPoiTarget = requestedPoiId
      ? assignmentTargets.find((target) => target.collectionName === "pois" && target.id === requestedPoiId)
      : null;
    const selectedAssignmentTarget = formTargetKey
      ? assignmentTargets.find((target) => target.targetKey === formTargetKey)
      : null;
    const saveTarget = requestedPoiTarget || selectedAssignmentTarget;
    if (!isEditMode && requestedPoiTarget) {
      setFormError("Create point-of-interest content from the Points of Interest page so it is attached to the correct point of interest.");
      return;
    }
    if (!isEditMode && (!saveTarget || saveTarget.scope !== "Landmark" || formScope !== "Landmark")) {
      setFormError("Choose a site in Information Management. Point-of-interest content is created from the Points of Interest page.");
      return;
    }
    if (formTargetKey && !selectedAssignmentTarget) {
      setFormError("Choose an available site or point of interest before saving.");
      return;
    }
    if (saveTarget && saveTarget.scope !== formScope) {
      setFormError(`Choose a ${getAudienceLabel(formScope)} to match this content area.`);
      return;
    }
    if (saveTarget && !isEditMode) {
      const requiredType = getNextRequiredContentType(saveTarget, contents);
      if (requiredType && selectedType !== requiredType) {
        setFormError(`Create and publish ${requiredType} next for ${saveTarget.name}.`);
        return;
      }
    }
    const editingLegacyPoiContent =
      isEditMode &&
      existingContent &&
      getContentScope(existingContent) === "POI" &&
      existingContent.type === selectedType;
    if (
      formScope === "POI" &&
      !["Information", "Fun Fact", "Quiz"].includes(selectedType) &&
      !editingLegacyPoiContent
    ) {
      setFormError("Only Information, Fun Fact, and Quiz content can be added to points of interest.");
      return;
    }
    if (
      !isEditMode &&
      ["Information", MODEL_CONTENT_TYPE, "Quiz"].includes(selectedType) &&
      !contentReadyCheckLoaded
    ) {
      setFormError("Wait for institution content to finish loading before adding this item.");
      return;
    }
    if (
      normalizeContentType(selectedType) === MODEL_CONTENT_TYPE &&
      currentRole !== "3d-modeler"
    ) {
      setFormError("Only a Model Creator can upload a VR model.");
      return;
    }
    if (
      normalizeContentType(selectedType) === MODEL_CONTENT_TYPE &&
      !hasPublishedInstitutionARContent(contents)
    ) {
      setFormError(
        "Publish at least one complete Information, Fun Fact, or Quiz item before uploading a VR model.",
      );
      return;
    }
    setLoading(true);
    setFormError("");
    setSaveWarning("");

    let contentData = {};
    let contentSaved = false;

    try {
      const customData = formCustomData.trim()
        ? JSON.parse(formCustomData)
        : {};

      if (selectedType === "Information") {
        contentData = {
          description: formInfoDesc,
        };
      } else if (selectedType === "Fun Fact") {
        contentData = {
          facts: formFacts,
          fact: formFacts[0] || "",
        };
      } else if (selectedType === "Quiz") {
        contentData = {
          quizzes: quizQuestions.map((question, index) => ({
            id: index + 1,
            question: question.question,
            questionType: question.questionType || "true-false",
            ...(question.questionType === "multiple-choice"
              ? { options: question.options }
              : {}),
            correctAnswer: question.correctAnswer,
          })),
          shuffleQuestions,
          shuffleAnswers,
        };
      } else if (selectedType === MODEL_CONTENT_TYPE) {
        contentData = {
          modelUrl: formModelUrl.trim(),
          ...(modelSpawnPointEnabled ? serializeModelSpawnPoint(formModelSpawnPoint) : {}),
          ...(modelFile
            ? {
                modelFileName: modelFile.fileName,
                modelFileType: modelFile.fileType,
                modelStoragePath: modelFile.storagePath,
              }
            : {}),
        };
      }

      contentData = {
        ...contentData,
        customData,
      };

      const qualityIssues = getContentQualityIssues({
        title: formTitle,
        type: selectedType,
        scope: formScope,
        data: contentData,
      });
      if (qualityIssues.length > 0) {
        setFormError(qualityIssues.join(" | "));
        setLoading(false);
        return;
      }

      const chosenStatus = formStatus === "Published" ? "Published" : "Awaiting Content";

      let savedContentId = editDocId;
      if (isEditMode && editDocId) {
        const docRef = doc(db, "content", editDocId);
        await updateDoc(docRef, {
          title: formTitle,
          scope: formScope,
          data: contentData,
          needsAttention: existingContent?.needsAttention === true,
          status:
            normalizeContentType(selectedType) === MODEL_CONTENT_TYPE
              ? "Awaiting Content"
              : chosenStatus,
          ...(normalizeContentType(selectedType) === MODEL_CONTENT_TYPE
            ? {
                institutionApproved: false,
                institutionApprovedAt: null,
                institutionApprovedBy: null,
                adminApproved: false,
                adminApprovedAt: null,
                adminApprovedBy: null,
              }
            : {}),
          updatedAt: serverTimestamp(),
        });
        contentSaved = true;
      } else {
        const payload = {
          title: formTitle,
          type: selectedType,
          scope: formScope,
          institutionId: userInstitutionId.trim(),
          ...(saveTarget ? {
            targetId: saveTarget.id,
            targetName: saveTarget.name,
          } : {}),
          status:
            normalizeContentType(selectedType) === MODEL_CONTENT_TYPE
              ? "Awaiting Content"
              : chosenStatus,
          ...(normalizeContentType(selectedType) === MODEL_CONTENT_TYPE
            ? {
                institutionApproved: false,
                adminApproved: false,
              }
            : {}),
          needsAttention: false,
          data: contentData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        const createdContent = await addDoc(collection(db, "content"), payload);
        savedContentId = createdContent.id;
        contentSaved = true;
      }

      let targetAssignmentSaved = true;
      if (saveTarget && savedContentId) {
        try {
          await updateDoc(doc(db, saveTarget.collectionName, saveTarget.id), {
            contentIds: arrayUnion(savedContentId),
          });
        } catch (assignmentError) {
          targetAssignmentSaved = false;
          console.error("Content was saved, but its target assignment could not be saved:", assignmentError);
          setSaveWarning(
            getFirebaseErrorMessage(
              assignmentError,
              "Content was saved, but it could not be assigned to the selected site or point of interest. Select it in the list and retry the assignment.",
            ),
          );
        }
      }

      try {
        await writeAuditLog({
          actorId: getAuth().currentUser?.uid,
          actorRole: "institution",
          action: isEditMode ? "content.updated" : "content.created",
          entityType: "content",
          entityId: savedContentId,
          metadata: {
            title: formTitle,
            type: selectedType,
            scope: formScope,
            status: chosenStatus,
            institutionId: userInstitutionId,
            fileName: contentData.modelFileName || null,
          },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Content saved, but its audit record could not be written:", auditError);
        setSaveWarning("Content was saved, but its activity record could not be written.");
      }

      setIsAddModalOpen(false);
      setIsEditMode(false);
      setEditDocId(null);
      setFormTitle("");
      setFormScope("");
      setFormStatus("Awaiting Content");
      setFormInfoDesc("");
      setFormFacts([""]);
      setFormModelUrl("");
      setFormModelSpawnPoint(createDefaultModelSpawnPoint());
      setModelSpawnPointEnabled(false);
      setModelFile(null);
      setFormTargetKey("");
      setFormCustomData("");
      setSelectedType("");
      setQuizQuestions([createDefaultQuizQuestion()]);
      setShuffleQuestions(false);
      setShuffleAnswers(false);
      setFormError("");
      if (requestedPoiId && targetAssignmentSaved) {
        navigate(`/institution/pois?edit=${encodeURIComponent(requestedPoiId)}`, { replace: true });
      }
    } catch (error) {
      console.error("Database Transaction Error:", error);
      if (contentSaved) {
        setSaveWarning("Content was saved, but a follow-up action failed. Check the content list before retrying.");
      } else {
        setFormError(
          error instanceof SyntaxError
            ? "Custom data must contain valid JSON."
            : getFirebaseErrorMessage(error, "Unable to save content. Please try again."),
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleInstitutionApproveModel = async (item) => {
    if (normalizeContentType(item.type) !== MODEL_CONTENT_TYPE) return;
    if (item.developerApproved !== true) {
      setApprovalError("The 3D Modeler must review and approve the model before Curator verification.");
      return;
    }
    const hasARForModel = hasReadyARForModel(item);
    if (!hasARForModel) {
      setApprovalError(
        "Complete AR content must be assigned to this landmark before approving its VR model.",
      );
      return;
    }
    if (!isContentReady(item)) {
      setApprovalError("Complete the model details before approving it.");
      return;
    }

    setApprovalError("");
    setApprovingContentId(item.id);
    try {
      const curatorId = getAuth().currentUser?.uid || null;
      const poiIds = assignmentTargets.filter((target) =>
        target.collectionName === "pois" && target.landmarkId === item.targetId,
      ).map(({ id }) => id);
      const pairedARContentIds = isTourPackage(item)
        ? await approveTourForInstitution(item, curatorId)
        : await approvePlainModelForInstitution(item, curatorId, poiIds);
      try {
        await writeAuditLog({
          actorId: curatorId,
          actorRole: "institution",
          action: "content.curator-approved",
          entityType: "content",
          entityId: item.id,
          metadata: {
            institutionId: userInstitutionId,
            title: item.title,
            developerApproved: true,
            pairedARContentIds,
          },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Model was approved, but its audit record could not be written:", auditError);
        setApprovalError("The model was approved, but its activity record could not be written.");
      }
    } catch (error) {
      console.error("Unable to approve the VR model:", error);
      setApprovalError(
        getFirebaseErrorMessage(
          error,
          error.code ? "Unable to approve the VR model. Please try again." : error.message,
        ),
      );
    } finally {
      setApprovingContentId("");
    }
  };

  const openModelReview = (item, decision) => {
    setModelReviewItem(item);
    setModelReviewDecision(decision);
    setModelReviewFeedback("");
    setApprovalError("");
  };

  const submitModelReview = async () => {
    if (!modelReviewItem || !modelReviewFeedback.trim()) {
      setApprovalError("Add feedback so the Model Creator knows what to do next.");
      return;
    }
    setSavingModelReview(true);
    setApprovalError("");
    const curatorId = getAuth().currentUser?.uid || null;
    const requestPublishedRevision = modelReviewDecision === "Revision Requested";
    const nextStatus = modelReviewDecision === "Rejected" ? "Rejected" : "Changes Requested";
    try {
      await runTransaction(db, async (transaction) => {
        const contentRef = doc(db, "content", modelReviewItem.id);
        const snapshot = await transaction.get(contentRef);
        const current = snapshot.exists() ? snapshot.data() : null;
        if (
          !current ||
          current.institutionId !== userInstitutionId ||
          normalizeContentType(current.type) !== MODEL_CONTENT_TYPE ||
          current.status !== (requestPublishedRevision ? "Published" : "Awaiting Curator Approval") ||
          (!requestPublishedRevision && current.developerApproved !== true)
        ) {
          throw new Error(
            requestPublishedRevision
              ? "This published model is no longer available. Refresh Content Management."
              : "This model is no longer awaiting review. Refresh Content Management.",
          );
        }
        transaction.update(contentRef, {
          ...(requestPublishedRevision ? {} : {
            status: nextStatus,
            curatorApproved: false,
            developerApproved: false,
            developerApprovedAt: null,
            developerApprovedBy: null,
            curatorReviewStatus: nextStatus,
          }),
          curatorFeedback: modelReviewFeedback.trim(),
          ...(requestPublishedRevision ? {
            curatorReviewStatus: "Revision Requested",
            revisionRequestedAt: serverTimestamp(),
            revisionRequestedBy: curatorId,
          } : {}),
          curatorReviewedBy: curatorId,
          curatorReviewedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      try {
        await writeAuditLog({
          actorId: curatorId,
          actorRole: "institution",
          action: requestPublishedRevision
            ? "content.curator-revision-requested"
            : nextStatus === "Rejected"
              ? "content.curator-rejected"
              : "content.curator-changes-requested",
          entityType: "content",
          entityId: modelReviewItem.id,
          metadata: {
            institutionId: userInstitutionId,
            feedback: modelReviewFeedback.trim(),
            revisionRequested: requestPublishedRevision,
          },
          throwOnFailure: true,
        });
      } catch (auditError) {
        console.error("Model review was saved, but its audit record could not be written:", auditError);
        setApprovalError("The review was saved, but its activity record could not be written.");
      }
      setModelReviewItem(null);
    } catch (error) {
      console.error("Unable to save the model review:", error);
      setApprovalError(getFirebaseErrorMessage(error, "Unable to save this model review."));
    } finally {
      setSavingModelReview(false);
    }
  };

  const hasReadyARForModel = (item) => {
    if (!item.targetId) return false;
    const modelLandmark = assignmentTargets.find(
      (target) => target.id === item.targetId && target.collectionName === "landmarks",
    );
    if (!modelLandmark) return false;
    const relatedContentIds = new Set([
      ...(Array.isArray(modelLandmark.contentIds) ? modelLandmark.contentIds : []),
      ...assignmentTargets
        .filter((target) => target.collectionName === "pois" && target.landmarkId === item.targetId)
        .flatMap((target) => (Array.isArray(target.contentIds) ? target.contentIds : [])),
    ]);
    return hasReadyLandmarkARContent(
      { ...modelLandmark, contentIds: [...relatedContentIds] },
      contents,
    );
  };

  const handleView = (item) => {
    setCurrentContent(item);
    setIsViewModalOpen(true);
  };

  const activeAssignmentTargets = assignmentTargets.filter(
    (target) => target.id === contentLandmarkId || target.landmarkId === contentLandmarkId,
  );
  const bulkAssignmentTargets = activeAssignmentTargets.filter((target) => target.scope === "Landmark");
  const activeSelectedTargetId = bulkAssignmentTargets.some(
    (target) => target.targetKey === selectedTargetId,
  ) ? selectedTargetId : "";
  const activeTargetIds = new Set(activeAssignmentTargets.map((target) => target.id));
  const activeAssignedContentIds = new Set(
    activeAssignmentTargets.flatMap((target) => target.contentIds || []),
  );
  const assignedContentIds = new Set(
    assignmentTargets.flatMap((target) => target.contentIds || []),
  );
  const activeContents = contents.filter((item) => {
    const linkedTargetId = item.data?.landmarkId || item.targetId;
    if (linkedTargetId && activeTargetIds.has(linkedTargetId)) return true;
    if (linkedTargetId && assignmentTargets.some((target) => target.id === linkedTargetId)) return false;
    if (activeAssignedContentIds.has(item.id)) return true;
    return !assignedContentIds.has(item.id) && !item.targetId && !item.data?.landmarkId;
  });
  const filteredContents = activeContents
    .filter((c) => scopeFilter === "All" || getContentScope(c) === scopeFilter)
    .filter((c) => typeFilter === "All" || normalizeContentType(c.type) === typeFilter)
    .filter((c) => c.title?.toLowerCase().includes(searchTerm.toLowerCase()));

  const incompleteCount = activeContents.filter((item) => !isContentReady(item)).length;
  const siteReadiness = getInstitutionContentReadiness(activeContents);
  const activeDiscussionLandmark = institutionLandmarks.find((item) => item.id === contentLandmarkId);
  const currentSetupStep = lockedLandmarkProgress?.steps?.[lockedLandmarkProgress.stepIndex];
  const isSiteContentStep = currentSetupStep?.key === "landmarkContent";
  const isVisitorStopContentStep = currentSetupStep?.key === "poi";
  const previewTarget = assignmentTargets.find((item) => item.id === currentContent?.targetId);
  const previewLandmarkId = currentContent?.data?.landmarkId || previewTarget?.landmarkId || currentContent?.targetId;
  const previewLandmark = institutionLandmarks.find((item) => item.id === previewLandmarkId);
  const formAssignmentTarget = assignmentTargets.find((target) => target.targetKey === formTargetKey);
  const existingFormContent = contents.find((item) => item.id === editDocId);
  const requestedPoiFormTarget = requestedPoiId
    ? assignmentTargets.find((target) => target.collectionName === "pois" && target.id === requestedPoiId)
    : null;
  const contentFormTarget = formAssignmentTarget || requestedPoiFormTarget ||
    assignmentTargets.find((target) =>
      target.id === existingFormContent?.targetId || target.contentIds?.includes(editDocId),
    ) ||
    (formScope === "Landmark"
      ? assignmentTargets.find((target) => target.collectionName === "landmarks" && target.id === contentLandmarkId)
      : null);
  const requiredFormType = !isEditMode && formAssignmentTarget
    ? getNextRequiredContentType(formAssignmentTarget, contents)
    : "";

  if (isAuthChecking) {
    return (
      <div style={{ padding: "20px", color: "#fff" }}>
        Loading Dashboard Identity...
      </div>
    );
  }

  return (
    <div style={{ width: "100%", padding: "20px" }}>
      <PageHeader
        eyebrow="Curator workspace"
        title="Information Management"
        description="Create and manage information that visitors can access across your selected site."
      />
      {(isSiteContentStep || isVisitorStopContentStep) && (
        <section
          aria-label="Setup guide"
          style={{
            marginBottom: 16,
            padding: 16,
            borderRadius: 8,
            color: "#eee",
            background: "rgba(212,175,55,.08)",
            border: "1px solid rgba(212,175,55,.35)",
          }}
        >
          <strong style={{ color: "#f3d16f" }}>
            {isSiteContentStep ? "For the whole site" : "For your point of interest"}
          </strong>
          <p style={{ margin: "6px 0 12px", color: "#ccc" }}>
            {isSiteContentStep
              ? "Create and publish Information, then a Fun Fact, then a Quiz. Each item is attached to the selected site automatically."
              : "Create a point of interest first. From it, create and publish Information, then a Fun Fact, then a Quiz; each item will be attached automatically."}
          </p>
          {isSiteContentStep ? (
            <button
              type="button"
              className={commonStyles.btnPrimary}
              onClick={() => handleOpenCreateModal("Landmark")}
              disabled={!userInstitutionId}
            >
              Create site information
            </button>
          ) : (
            <Link
              to="/institution/pois"
              className={commonStyles.btnPrimary}
            >
              Create or select a point of interest
            </Link>
          )}
        </section>
      )}
      <div
        role="status"
        style={{
          color: siteReadiness.isReady ? "#4ade80" : "#fbbf24",
          background: siteReadiness.isReady ? "rgba(74,222,128,.08)" : "rgba(251,191,36,.08)",
          border: `1px solid ${siteReadiness.isReady ? "rgba(74,222,128,.3)" : "rgba(251,191,36,.3)"}`,
          borderRadius: 6,
          padding: 12,
          marginBottom: 16,
        }}
      >
        {contentReadyCheckLoaded
          ? siteReadiness.isReady
            ? "Site setup is ready: it has published Information and AR/VR content."
            : `Site setup is incomplete. Add ${siteReadiness.missing.join(" and ")}. Items must pass content checks and be published together after Curator verification.`
          : "Checking site setup readiness..."}
      </div>
      {contentLoadError && (
        <div role="alert" style={{ color: "#fca5a5", marginBottom: 16 }}>
          {contentLoadError}
        </div>
      )}
      {approvalError && (
        <div role="alert" style={{ color: "#fca5a5", marginBottom: 16 }}>
          {approvalError}
        </div>
      )}
      {saveWarning && (
        <div role="alert" style={{ color: "#fbbf24", marginBottom: 16 }}>
          {saveWarning}
        </div>
      )}

      {userInstitutionId && institutionLandmarks.length > 0 && (
        <section aria-label="Landmark discussion" style={{ marginBottom: "1rem" }}>
          {activeDiscussionLandmark && (
            <LandmarkDiscussion
              institutionId={userInstitutionId}
              landmarkId={activeDiscussionLandmark.id}
              landmarkName={activeDiscussionLandmark.landmarkName || activeDiscussionLandmark.institutionName}
              suspended={isViewModalOpen}
            />
          )}
        </section>
      )}

      {/* CONTROLS */}
      <div className={tableStyles.controls} style={{ marginBottom: "2rem" }}>
        <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", alignItems: "flex-end" }}>
          <div role="group" aria-label="Filter content by area" style={{ display: "grid", gap: 5, color: "#ddd" }}>
            <span>Where it appears</span>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {["All", ...CONTENT_SCOPES].map((scope) => (
              <button
                key={scope}
                type="button"
                aria-pressed={scopeFilter === scope}
                className={scopeFilter === scope ? commonStyles.btnPrimary : commonStyles.btnOutline}
                onClick={() => setScopeFilter(scope)}
              >
                {scope === "All" ? "All areas" : getAudienceLabel(scope)}
              </button>
            ))}
            </div>
          </div>
          <label style={{ display: "grid", gap: 5, color: "#ddd" }}>
            Content type
            <select
              className={commonStyles.formControl}
              aria-label="Filter content by type"
              value={typeFilter}
              onChange={(event) => setTypeFilter(event.target.value)}
              style={{ minWidth: 150 }}
            >
              <option value="All">All types</option>
              {CONTENT_TYPES.map((type) => (
                <option key={type} value={type}>{type}</option>
              ))}
            </select>
          </label>
          <label style={{ display: "grid", gap: 5, color: "#ddd" }}>
            Search
            <input
              type="text"
              className={tableStyles.searchBar}
              placeholder="Search titles..."
              onChange={(e) => setSearchTerm(e.target.value)}
              style={{ width: 220 }}
            />
          </label>
          <button
            className={tableStyles.btnAdd}
            onClick={() => handleOpenCreateModal("Landmark", `landmarks:${contentLandmarkId}`)}
            disabled={!userInstitutionId || !contentLandmarkId}
            style={{ height: 42 }}
          >
            <i className="fa-solid fa-plus"></i> Create site content
          </button>
        </div>
      </div>

      <p style={{ color: "#888", marginBottom: "1.5rem" }}>
        Use the filters to find existing content. New whole-site items are attached to the selected site automatically.
        Create point-of-interest Information, Fun Facts, and Quizzes from the Points of Interest page so each item is attached to the right point of interest.
      </p>

      {selectedContentIds.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", marginBottom: "1rem" }}>
          <span style={{ color: "#ddd" }}>{selectedContentIds.length} item(s) selected</span>
          <strong style={{ color: "#d4af37" }}>Attach selected items to:</strong>
          <select
            className={commonStyles.formControl}
            aria-label="Choose assignment target"
            value={activeSelectedTargetId}
            onChange={(event) => setSelectedTargetId(event.target.value)}
            style={{ maxWidth: 320 }}
          >
            <option value="">Choose a site...</option>
            {bulkAssignmentTargets.map((target) => (
              <option key={target.targetKey} value={target.targetKey}>
                {getAudienceLabel(target.scope)}: {target.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={commonStyles.btnPrimary}
            disabled={!activeSelectedTargetId || assigningContent}
            onClick={assignSelectedContent}
          >
            {assigningContent ? "Adding..." : "Add selected here"}
          </button>
          <button
            type="button"
            className={commonStyles.btnCancel}
            onClick={() => updateSelectedContentIds([])}
          >
            Clear selection
          </button>
        </div>
      )}
      {bulkMessage && (
        <p
          role="status"
          style={{ color: /^(Unable|Select|Each |VR models)/.test(bulkMessage) ? "#fbbf24" : "#86efac" }}
        >
          {bulkMessage}
        </p>
      )}
      <div
        style={{
          color: incompleteCount > 0 ? "#fbbf24" : "#4ade80",
          marginBottom: "1rem",
        }}
      >
        {incompleteCount > 0
          ? `${incompleteCount} content item${incompleteCount === 1 ? "" : "s"} need attention before use.`
          : "All content items are ready for use."}
      </div>

      {/* INVENTORY TABLE BOX */}
      <div className={tableStyles.tableContainer}>
        <table className={tableStyles.adminTable}>
          <thead>
            <tr>
              <th>
                <span>Attach</span>
              </th>
              <th>Title</th>
              <th>Linked to</th>
              <th>Type</th>
              <th>Shown at</th>
              <th>Status</th>
              <th>Quality</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredContents.length > 0 ? (
              filteredContents.map((item) => (
                <tr key={item.id}>
                  <td>
                    {getContentScope(item) === "POI" ? (
                      <span
                        title="Point-of-interest content is created and attached from the Points of Interest page."
                        style={{ color: "#a8a29e", fontSize: ".8rem" }}
                      >
                        Points of Interest
                      </span>
                    ) : (
                    <button
                      type="button"
                      className={selectedContentIds.includes(item.id) ? commonStyles.btnPrimary : commonStyles.btnOutline}
                      aria-label={`${selectedContentIds.includes(item.id) ? "Unselect" : "Select"} ${item.title || "content"} for assignment`}
                      aria-pressed={selectedContentIds.includes(item.id)}
                      onClick={() =>
                        updateSelectedContentIds((current) =>
                          current.includes(item.id)
                            ? current.filter((id) => id !== item.id)
                            : [...current, item.id],
                        )
                      }
                    >
                      {selectedContentIds.includes(item.id) ? "Added to selection" : "Add to selection"}
                    </button>
                    )}
                  </td>
                  <td style={{ color: "#fff", fontWeight: "500" }}>
                    {item.title}
                    {item.revisionOf && (
                      <small style={{ display: "block", maxWidth: 280, color: "#aaa", marginTop: 4 }}>
                        Revision of {contents.find((entry) => entry.id === item.revisionOf)?.title || "a previous model"}.
                        The current published version, if any, stays live until this is approved.
                      </small>
                    )}
                  </td>
                  <td>
                    <span style={{ color: "#4ade80", whiteSpace: "nowrap" }}>
                      <i className="fa-solid fa-link" style={{ marginRight: "0.4rem" }} />
                    {assignmentTargets
                      .filter((target) =>
                        (target.contentIds || []).includes(item.id) || item.targetId === target.id,
                      )
                      .map((target) => target.name)
                      .join(", ") || "Not assigned yet"}
                    </span>
                  </td>
                  <td>{item.type}</td>
                  <td>{getAudienceLabel(item.scope || item.contentScope || "Unclassified")}</td>
                  <td>
                    <span
                      style={{
                        color:
                          item.status === "Published"
                            ? "#4ade80"
                            : item.status === "Deactivated"
                              ? "#f87171"
                              : "#fbbf24",
                        border: `1px solid ${
                          item.status === "Published"
                            ? "#4ade80"
                            : item.status === "Deactivated"
                              ? "#f87171"
                              : "#fbbf24"
                        }`,
                        padding: "0.2rem 0.6rem",
                        borderRadius: "4px",
                        fontSize: "0.7rem",
                        textTransform: "uppercase",
                      }}
                    >
                      {item.status}
                    </span>
                    {item.curatorFeedback && (
                      <small style={{ display: "block", maxWidth: 240, color: "#fbbf24", marginTop: 4 }}>
                        Curator feedback: {item.curatorFeedback}
                      </small>
                    )}
                  </td>
                  <td>
                    <span
                      title={getContentQualityIssues(item).join(", ")}
                      style={{
                        color: isContentReady(item) ? "#4ade80" : "#fbbf24",
                      }}
                    >
                      {isContentReady(item) ? "Ready" : "Needs attention"}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      <button
                        className={tableStyles.btnAction}
                        onClick={() => handleView(item)}
                        title="View Metadata Source"
                      >
                        <i className="fa-solid fa-file-alt"></i>
                      </button>

                      {!isTourPackage(item) && normalizeContentType(item.type) !== MODEL_CONTENT_TYPE && (
                        <button
                          className={tableStyles.btnAction}
                          onClick={() => handleEditClick(item)}
                          title="Modify Content Node Inplace"
                          style={{
                            background: "rgba(193, 154, 75, 0.15)",
                            color: "#C19A4B",
                          }}
                        >
                          <i className="fa-solid fa-edit"></i>
                        </button>
                      )}
                      {!isTourPackage(item) &&
                        normalizeContentType(item.type) !== MODEL_CONTENT_TYPE &&
                        getContentScope(item) !== "POI" && (
                        <button
                          className={tableStyles.btnAction}
                          onClick={() => handleDuplicateClick(item)}
                          title="Duplicate content"
                        >
                          <i className="fa-solid fa-copy"></i>
                        </button>
                      )}

                      <button
                        type="button"
                        className={tableStyles.btnAction}
                        onClick={() => handleConfirmDeleteClick(item)}
                        title="Permanently Delete Content"
                        style={{
                          background: "rgba(239, 68, 68, 0.15)",
                          color: "#ef4444",
                        }}
                      >
                        <i className="fa-solid fa-trash"></i>
                      </button>

                      {item.type === MODEL_CONTENT_TYPE &&
                        item.status === "Awaiting Curator Approval" &&
                        !item.curatorApproved && (
                          <>
                            <button
                              type="button"
                              className={commonStyles.btnPrimary}
                              onClick={() => handleInstitutionApproveModel(item)}
                              disabled={
                                approvingContentId === item.id ||
                                !hasReadyARForModel(item) ||
                                !isContentReady(item)
                              }
                              title={
                                !hasReadyARForModel(item)
                                  ? "Add complete AR content for this landmark before approving its model"
                                  : !isContentReady(item)
                                    ? "Complete the model details before approval"
                                    : "Verify and approve this model"
                              }
                            >
                              {approvingContentId === item.id ? "Publishing..." :
                                isTourPackage(item) ? "Accept and publish" : "Accept and publish"}
                            </button>
                            <button
                              type="button"
                              className={commonStyles.btnOutline}
                              onClick={() => openModelReview(item, "Changes Requested")}
                            >
                              Request edits
                            </button>
                            <button
                              type="button"
                              className={commonStyles.btnCancel}
                              onClick={() => openModelReview(item, "Rejected")}
                            >
                              Reject
                            </button>
                          </>
                        )}
                      {item.type === MODEL_CONTENT_TYPE && item.status === "Awaiting Curator Approval" && (
                        <span style={{ color: "#fbbf24" }}>Awaiting Curator verification</span>
                      )}
                      {normalizeContentType(item.type) === MODEL_CONTENT_TYPE &&
                        item.status === "Published" && (
                          <button
                            type="button"
                            className={commonStyles.btnOutline}
                            onClick={() => openModelReview(item, "Revision Requested")}
                          >
                            {item.curatorReviewStatus === "Revision Requested"
                              ? "Update revision request"
                              : "Request model revision"}
                          </button>
                        )}
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td
                  colSpan={8}
                  style={{
                    textAlign: "center",
                    padding: "2rem",
                    color: "#888",
                  }}
                >
                  No content found for your institution.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* MODAL: INPUT FIELDS CONFIGURATION WORKSPACE CONTAINER */}
      <Modal
        isOpen={isAddModalOpen}
        size="wide"
        onClose={() => {
          setIsAddModalOpen(false);
          setSelectedType("");
          setQuizQuestions([{ question: "", answer: "True" }]);
        }}
        title={isEditMode ? "Edit Content" : "Add New Institution Content"}
        actions={
          <button className={commonStyles.btnCancel} onClick={() => setIsAddModalOpen(false)}>
            Cancel
          </button>
        }
      >
        <form onSubmit={handleFormSubmit}>
          {formError && (
            <div
              role="alert"
              style={{
                color: "#fbbf24",
                background: "rgba(251, 191, 36, 0.1)",
                border: "1px solid rgba(251, 191, 36, 0.35)",
                borderRadius: "4px",
                padding: "0.75rem",
                marginBottom: "1rem",
              }}
            >
              {formError}
            </div>
          )}
          <div
            role="status"
            style={{
              padding: 12,
              marginBottom: 16,
              borderRadius: 8,
              background: "rgba(212,175,55,.07)",
              border: "1px solid rgba(212,175,55,.25)",
              color: "#ddd",
            }}
          >
            <strong>{formScope === "POI" ? "Point-of-interest content" : "Whole-site content"}</strong>
            <p style={{ margin: "4px 0 0", color: "#aaa" }}>
              {formScope === "POI"
                ? `This existing item belongs to ${contentFormTarget?.name || "its point of interest"}. Create new point-of-interest items from Points of Interest.`
                : isEditMode
                  ? `This existing item belongs to ${contentFormTarget?.name || "the active site"}. Its current assignment will be preserved.`
                  : `This item will appear across ${contentFormTarget?.name || "the active site"} and will be attached automatically.`}
            </p>
          </div>
          <div className={commonStyles.formGroup}>
            <label>Title</label>
            <input
              name="title"
              className={commonStyles.formControl}
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              required
            />
          </div>

          <div className={commonStyles.formGroup}>
            <label>Information type</label>
            <select
              name="type"
              className={commonStyles.formControl}
              required
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value)}
              disabled={isEditMode}
              style={{ opacity: isEditMode ? 0.6 : 1 }}
            >
              <option value="">Select Type</option>
              {CONTENT_TYPES.filter(
                (type) =>
                  (currentRole === "3d-modeler" || type !== MODEL_CONTENT_TYPE) &&
                  (formScope !== "POI" ||
                    isEditMode ||
                    ["Information", "Fun Fact", "Quiz"].includes(type)),
              ).map((type) => (
                <option
                  key={type}
                  value={type}
                  disabled={
                    (type === MODEL_CONTENT_TYPE && !hasPublishedInstitutionARContent(contents)) ||
                    Boolean(requiredFormType && type !== requiredFormType)
                  }
                >
                  {type}
                </option>
              ))}
            </select>
            {formScope === "POI" && (
              <small style={{ color: "#888" }}>
                Points of Interest can use Information, Fun Fact, and Quiz content. VR models remain limited to sites.
              </small>
            )}
            {requiredFormType && (
              <small role="status" style={{ display: "block", color: "#fbbf24", marginTop: 6 }}>
                Required order: Information, Fun Fact, then Quiz. Create and publish {requiredFormType} next.
              </small>
            )}
            <small style={{ display: "block", color: "#888", marginTop: 6 }}>
              Information, quizzes, and VR models can be reused across targets; limits apply per site or point-of-interest assignment. Fun Facts are unlimited.
            </small>
            {!hasPublishedInstitutionARContent(contents) && (
              <small role="status" style={{ display: "block", color: "#fbbf24", marginTop: 6 }}>
                Publish one complete Information, Fun Fact, or Quiz item before creating a VR model.
              </small>
            )}
          </div>

          {normalizeContentType(selectedType) !== MODEL_CONTENT_TYPE && (
            <div className={commonStyles.formGroup}>
              <label htmlFor="institution-content-status">Visibility to visitors</label>
              <select
                id="institution-content-status"
                className={commonStyles.formControl}
                value={formStatus}
                onChange={(e) => setFormStatus(e.target.value)}
              >
                <option value="Awaiting Content">Draft (not visible yet)</option>
                <option value="Published">Published for visitors</option>
              </select>
            </div>
          )}

          {selectedType && (
            <div
              style={{
                background: "rgba(255,255,255,0.05)",
                padding: "15px",
                borderRadius: "8px",
                marginTop: "10px",
              }}
            >
              {selectedType === "Information" && (
                <div className={commonStyles.formGroup}>
                  <label>Description</label>
                  <textarea
                    name="description"
                    className={commonStyles.formControl}
                    rows={3}
                    value={formInfoDesc}
                    onChange={(e) => setFormInfoDesc(e.target.value)}
                    required
                  />
                </div>
              )}

              {selectedType === "Fun Fact" && (
                <FunFactsEditor facts={formFacts} setFacts={setFormFacts} />
              )}

              {selectedType === MODEL_CONTENT_TYPE && (
                <div className={commonStyles.formGroup}>
                  <label>Upload VR Model (.glb)</label>
                  <input
                    type="file"
                    accept=".glb,model/gltf-binary,application/octet-stream"
                    disabled={!hasPublishedInstitutionARContent(contents)}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > MAX_GLB_FILE_SIZE_BYTES) {
                        alert("VR models must be 1 GB or smaller.");
                        e.target.value = "";
                        return;
                      }
                      setUploadingModel(true);
                      setModelUploadProgress(0);
                      try {
                        const textureInfo = await inspectGlbTextures(file);
                        if (textureInfo.externalImageUris.length > 0) {
                          throw new Error(
                            "This GLB references external texture files. Export it with textures embedded, then try again.",
                          );
                        }
                        const uploaded = await uploadStorageFile(
                          file,
                          `content-models/${userInstitutionId}`,
                          setModelUploadProgress,
                        );
                        setModelFile(uploaded);
                        setFormModelUrl(uploaded.url);
                      } catch (error) {
                        console.error("Model upload error:", error);
                        setFormError(
                          getFirebaseErrorMessage(error, error.message || "Unable to upload the VR model."),
                        );
                      } finally {
                        setUploadingModel(false);
                      }
                    }}
                    style={{ color: "#ccc", marginBottom: "0.75rem" }}
                  />
                  <small style={{ display: "block", color: "#888", marginBottom: "0.75rem" }}>
                    Upload a GLB file, maximum 1 GB. GLB keeps the model, geometry, and textures together.
                  </small>
                  {modelFile && (
                    <small style={{ display: "block", color: "#4ade80", marginBottom: "0.75rem" }}>
                      Uploaded: {modelFile.fileName}
                    </small>
                  )}
                  {uploadingModel && (
                    <div style={{ marginBottom: "0.75rem" }}>
                      <small style={{ display: "block", color: "#fbbf24" }}>
                        Uploading model... {Math.floor(modelUploadProgress)}%
                      </small>
                      <progress
                        value={modelUploadProgress}
                        max="100"
                        aria-label="GLB upload progress"
                        style={{ width: "100%", marginTop: 6 }}
                      />
                    </div>
                  )}
                  <label>Or use an existing model URL</label>
                  <input
                    className={commonStyles.formControl}
                    placeholder="https://.../model.glb"
                    value={formModelUrl}
                    onChange={(e) => setFormModelUrl(e.target.value)}
                    disabled={!hasPublishedInstitutionARContent(contents)}
                    required
                  />
                  <ModelSpawnPointEditor
                    enabled={modelSpawnPointEnabled}
                    onEnabledChange={setModelSpawnPointEnabled}
                    value={formModelSpawnPoint}
                    onChange={setFormModelSpawnPoint}
                    modelUrl={formModelUrl}
                  />
                </div>
              )}

              {selectedType === "Quiz" && (
                <QuizEditor
                  questions={quizQuestions}
                  setQuestions={setQuizQuestions}
                  shuffleQuestions={shuffleQuestions}
                  setShuffleQuestions={setShuffleQuestions}
                  shuffleAnswers={shuffleAnswers}
                  setShuffleAnswers={setShuffleAnswers}
                />
              )}

            </div>
          )}

          <button
            type="submit"
            className={commonStyles.btnUpdate}
            disabled={loading || !selectedType}
            style={{ width: "100%", marginTop: "1.5rem" }}
          >
            {loading
              ? "Processing..."
              : isEditMode
                ? "Apply Inplace Changes"
                : "Save Content"}
          </button>
        </form>
      </Modal>

      {/* MODAL: HARD DELETE CONFIRMATION */}
      <Modal
        isOpen={isDeleteModalOpen}
        onClose={() => {
          setIsDeleteModalOpen(false);
          setDeleteDocId(null);
        }}
        title="Confirm Permanent Delete"
        actions={
          <>
            <button
              className={commonStyles.btnCancel}
              onClick={() => {
                setIsDeleteModalOpen(false);
                setDeleteDocId(null);
              }}
              disabled={loading}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleHardDelete}
              disabled={loading}
              style={{
                padding: "0.5rem 1rem",
                background: "#ef4444",
                color: "#fff",
                border: "none",
                borderRadius: "4px",
                cursor: "pointer",
              }}
            >
              {loading ? "Deleting..." : "Permanently Delete"}
            </button>
          </>
        }
      >
        <p style={{ color: "#ccc" }}>
          Are you sure you want to permanently delete this content item? This cannot be undone.
        </p>
      </Modal>

      {/* MODAL: INSPECT SUBSECTION ENTRIES */}
      <Modal
        isOpen={isViewModalOpen}
        onClose={() => setIsViewModalOpen(false)}
        title={currentContent?.title}
        size={normalizeContentType(currentContent?.type) === MODEL_CONTENT_TYPE ? "wide" : "default"}
        actions={
          <button className={commonStyles.btnCancel} onClick={() => setIsViewModalOpen(false)}>
            Close
          </button>
        }
      >
        {currentContent && (
          <>
            <ContentPreview content={currentContent} poiNames={Object.fromEntries(
              assignmentTargets.filter((target) => target.collectionName === "pois")
                .map((target) => [target.id, target.name]),
            )} />
            {previewLandmark && (
              <LandmarkDiscussion
                institutionId={userInstitutionId}
                landmarkId={previewLandmark.id}
                landmarkName={previewLandmark.landmarkName || previewLandmark.institutionName}
              />
            )}
          </>
        )}
      </Modal>
      <Modal
        isOpen={Boolean(modelReviewItem)}
        onClose={() => {
          if (savingModelReview) return;
          setModelReviewItem(null);
          setApprovalError("");
        }}
        title={
          modelReviewDecision === "Rejected"
            ? "Reject 3D model"
            : modelReviewDecision === "Revision Requested"
              ? "Request a published model revision"
              : "Request model edits"
        }
        actions={
          <>
            <button
              type="button"
              className={commonStyles.btnCancel}
              onClick={() => setModelReviewItem(null)}
              disabled={savingModelReview}
            >
              Cancel
            </button>
            <button
              type="button"
              className={commonStyles.btnUpdate}
              onClick={submitModelReview}
              disabled={savingModelReview || !modelReviewFeedback.trim()}
            >
              {savingModelReview
                ? "Saving..."
                : modelReviewDecision === "Rejected"
                  ? "Reject model"
                  : modelReviewDecision === "Revision Requested"
                    ? "Send revision request"
                    : "Send edit request"}
            </button>
          </>
        }
      >
        {approvalError && <p role="alert" style={{ color: "#fca5a5" }}>{approvalError}</p>}
        <p style={{ color: "#ccc" }}>
          {modelReviewDecision === "Rejected"
            ? "Explain why this submission is rejected. The Model Creator will see your feedback."
            : modelReviewDecision === "Revision Requested"
              ? "The currently published model stays live. The Model Creator will see your feedback and can submit a replacement for review."
              : "Describe the changes needed. The Model Creator will see your feedback and can resubmit the model."}
        </p>
        <label htmlFor="model-review-feedback">Review feedback</label>
        <textarea
          id="model-review-feedback"
          className={commonStyles.formControl}
          rows={5}
          maxLength={2000}
          value={modelReviewFeedback}
          onChange={(event) => setModelReviewFeedback(event.target.value)}
          placeholder="Describe specific issues or changes required"
        />
      </Modal>
    </div>
  );
};

export default InstituteContentManagement;
