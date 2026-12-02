import { getContentScope } from "./contentScope.js";
import {
  MODEL_CONTENT_TYPE,
  normalizeContentType,
} from "./contentTypes.js";

export const getContentQualityIssues = (item) => {
  const issues = [];
  const title = typeof item?.title === "string" ? item.title.trim() : "";
  const data = item?.data && typeof item.data === "object" ? item.data : {};

  if (!title) issues.push("Add a title");
  if (!item?.type) issues.push("Select a content type");
  if (!item?.scope) issues.push("Select a content area");

  if (
    item?.type === "Information" &&
    !(typeof data.description === "string" && data.description.trim())
  ) {
    issues.push("Add a description");
  }
  if (
    item?.type === "Fun Fact" &&
    !(
      (Array.isArray(data.facts) && data.facts.some((fact) => typeof fact === "string" && fact.trim())) ||
      (typeof data.fact === "string" && data.fact.trim())
    )
  ) {
    issues.push("Add a fun fact");
  }
  if (
    item?.type === "Fun Fact" &&
    Array.isArray(data.facts) &&
    data.facts.some((fact) => !(typeof fact === "string" && fact.trim()))
  ) {
    issues.push("Complete every fun fact");
  }
  if (
    normalizeContentType(item?.type) === MODEL_CONTENT_TYPE &&
    ![data.modelUrl, data.modelPath].some(
      (value) => typeof value === "string" && value.trim(),
    )
  ) {
    issues.push("Add a model URL");
  }
  if (
    item?.type === "Quiz" &&
    (!Array.isArray(data.quizzes) || data.quizzes.length === 0)
  ) {
    issues.push("Add at least one quiz question");
  }
  if (
    item?.type === "Quiz" &&
    Array.isArray(data.quizzes) &&
    data.quizzes.some(
      (quiz) =>
        !quiz ||
        !(typeof quiz.question === "string" && quiz.question.trim()) ||
        (quiz.questionType === "multiple-choice" &&
          (!Array.isArray(quiz.options) ||
            quiz.options.length < 2 ||
            quiz.options.some((option) => !(typeof option === "string" && option.trim())) ||
            !quiz.options.includes(quiz.correctAnswer))) ||
        ((quiz.questionType || "true-false") === "true-false" &&
          !["True", "False"].includes(quiz.correctAnswer || "")),
    )
  ) {
    issues.push("Complete every quiz question");
  }
  return issues;
};

export const isContentReady = (item) =>
  !item?.needsAttention && getContentQualityIssues(item).length === 0;

export const isReadyARContent = (item) =>
  ["Information", "Fun Fact", "Quiz"].includes(normalizeContentType(item?.type)) && isContentReady(item);

export const evaluatePoiReadiness = (contentIds = [], contents = [], isAvailable = () => true) => {
  const assignedItems = (Array.isArray(contentIds) ? contentIds : [])
    .map((id) => contents.find((item) => item.id === id))
    .filter((item) => item && getContentScope(item) === "POI");

  const readyItems = [];
  const notReadyItems = [];
  for (const item of assignedItems) {
    (isContentReady(item) && isAvailable(item) ? readyItems : notReadyItems).push(item);
  }
  const types = new Set(readyItems.map((item) => normalizeContentType(item.type)));

  const missingTypes = ["Information", "Quiz", "Fun Fact"].filter((type) => !types.has(type));
  const reasons = [];
  if (missingTypes.length > 0) {
    reasons.push(`missing visitor-stop information: ${missingTypes.join(", ")}`);
  }
  if (notReadyItems.length > 0) {
    reasons.push(
      `finish these items: ${notReadyItems.map((i) => i.title || i.type).join(", ")}`,
    );
  }

  return { canPublish: reasons.length === 0, missingTypes, notReadyItems, reasons };
};

export const getNextRequiredContentType = (target, contents = []) => {
  const contentIds = new Set(Array.isArray(target?.contentIds) ? target.contentIds : []);
  for (const type of ["Information", "Fun Fact", "Quiz"]) {
    const item = contents.find((content) =>
      (contentIds.has(content.id) || (target?.id && content.targetId === target.id)) &&
      (!target?.institutionId || content.institutionId === target.institutionId) &&
      (!target?.scope || getContentScope(content) === target.scope) &&
      normalizeContentType(content.type) === type,
    );
    if (!item || item.status !== "Published" || !isContentReady(item)) return type;
  }
  return "";
};

export const hasValidCoords = (item) => Number.isFinite(item?.lat) && Number.isFinite(item?.lng);

export const isPoiPublished = (poi) => poi?.status === "Published" || poi?.isPublished === true;

export const isPoiReadyForFloorPlan = (poi, contents = []) => {
  if (
    !isPoiPublished(poi) ||
    !(typeof poi.imageUrl === "string" && poi.imageUrl.trim()) ||
    !(typeof poi.markerImageUrl === "string" && poi.markerImageUrl.trim()) ||
    !Number.isFinite(Number(poi.markerWidthMeters)) ||
    Number(poi.markerWidthMeters) <= 0
  ) {
    return false;
  }

  const assignedContent = (Array.isArray(poi.contentIds) ? poi.contentIds : [])
    .map((id) => contents.find((item) => item.id === id))
    .filter((item) =>
      item &&
      item.institutionId === poi.institutionId &&
      getContentScope(item) === "POI" &&
      item.status === "Published" &&
      isContentReady(item),
    );
  const readyTypes = new Set(assignedContent.map((item) => normalizeContentType(item.type)));
  return ["Information", "Fun Fact", "Quiz"].every((type) => readyTypes.has(type));
};

export function evaluateLandmarkReadiness(landmark, {
  contents = [], pois = [], overrideLandmarkContentIds, overrideName, overrideDescription, overrideCoords,
} = {}) {
  const name = overrideName ?? landmark?.landmarkName ?? landmark?.institutionName;
  const description = overrideDescription ?? landmark?.info?.description ?? landmark?.description;
  const hasInfo = typeof name === "string" && Boolean(name.trim()) &&
    typeof description === "string" && Boolean(description.trim()) &&
    hasValidCoords(overrideCoords ?? landmark);

  const assignedIds = overrideLandmarkContentIds ?? landmark?.contentIds;
  const ids = new Set(Array.isArray(assignedIds) ? assignedIds : []);
  const types = new Set();
  if (landmark) {
    for (const item of contents) {
      if (getContentScope(item) !== "Landmark" ||
        !(ids.has(item.id) || item.targetId === landmark.id) || !isContentReady(item)) continue;
      const type = normalizeContentType(item.type);
      if (type !== MODEL_CONTENT_TYPE || item.status === "Published") types.add(type);
    }
  }

  const hasLandmarkInformation = types.has("Information");
  const hasLandmarkQuiz = types.has("Quiz");
  const hasLandmarkFunFact = types.has("Fun Fact");
  const hasLandmarkVR = types.has(MODEL_CONTENT_TYPE);
  const hasCompletePoi = Boolean(landmark) && pois.some((poi) => {
    if (
      poi.institutionId !== landmark.institutionId ||
      poi.landmarkId !== landmark.id ||
      !isPoiPublished(poi) ||
      !(typeof poi.imageUrl === "string" && poi.imageUrl.trim()) ||
      !(typeof poi.markerImageUrl === "string" && poi.markerImageUrl.trim()) ||
      !Number.isFinite(Number(poi.markerWidthMeters)) ||
      Number(poi.markerWidthMeters) <= 0
    ) {
      return false;
    }

    const assignedPoiContent = (Array.isArray(poi.contentIds) ? poi.contentIds : [])
      .map((id) => contents.find((item) => item.id === id))
      .filter((item) =>
        item &&
        item.institutionId === landmark.institutionId &&
        getContentScope(item) === "POI",
      );
    const publishedTypes = new Set(
      assignedPoiContent
        .filter((item) => item.status === "Published" && isContentReady(item))
        .map((item) => normalizeContentType(item.type)),
    );
    return ["Information", "Quiz", "Fun Fact"].every((type) => publishedTypes.has(type));
  });
  const missingTypes = ["Information", "Quiz", "Fun Fact", MODEL_CONTENT_TYPE].filter((type) => !types.has(type));
  const missing = [];
  if (!hasInfo) missing.push("site name, description, and map location");
  if (missingTypes.length) {
    missing.push(`whole-site content missing: ${missingTypes.map((type) => type === MODEL_CONTENT_TYPE ? "3D experience" : type).join(", ")}`);
  }
  if (!hasCompletePoi) missing.push("at least one published point of interest with Information, Quiz, and Fun Fact");

  return {
    canPublish: missing.length === 0, hasInfo, hasLandmarkInformation, hasLandmarkQuiz,
    hasLandmarkFunFact, hasLandmarkVR, hasCompletePoi, missing,
  };
}

export const hasPublishedInstitutionARContent = (items = []) =>
  items.some((item) => item.status === "Published" && isReadyARContent(item));

export const hasPublishedLandmarkARContent = (landmark, items = []) => {
  const contentIds = new Set(
    Array.isArray(landmark?.contentIds) ? landmark.contentIds : [],
  );
  return items.some(
    (item) =>
      contentIds.has(item.id) &&
      item.status === "Published" &&
      isReadyARContent(item),
  );
};

export const hasReadyLandmarkARContent = (landmark, items = []) => {
  const contentIds = new Set(
    Array.isArray(landmark?.contentIds) ? landmark.contentIds : [],
  );
  return items.some(
    (item) =>
      contentIds.has(item.id) &&
      ["Awaiting Content", "Published"].includes(item.status) &&
      isReadyARContent(item),
  );
};

export const getInstitutionContentReadiness = (items = []) => {
  const publishedReadyItems = items.filter(
    (item) => item.status === "Published" && isContentReady(item),
  );
  const hasInformation = publishedReadyItems.some(
    (item) => normalizeContentType(item.type) === "Information",
  );
  const hasModel = publishedReadyItems.some(
    (item) => normalizeContentType(item.type) === MODEL_CONTENT_TYPE,
  );
  const missing = [];

  if (!hasInformation) missing.push("one published Information item");
  if (!hasModel) missing.push("one published 3D experience");

  return { isReady: missing.length === 0, missing };
};
