import { getContentScope } from "./contentScope.js";
import { isContentReady, isPoiPublished } from "./contentQuality.js";
import { MODEL_CONTENT_TYPE, normalizeContentType } from "./contentTypes.js";

const REQUIRED_AR_TYPES = ["Information", "Fun Fact", "Quiz"];

const isPublished = (item) => item?.status === "Published";
const hasFloorPlanPosition = (position) => {
  const parseCoordinate = (value) =>
    typeof value === "number" || (typeof value === "string" && value.trim())
      ? Number(value)
      : Number.NaN;
  const x = parseCoordinate(position?.x);
  const y = parseCoordinate(position?.y);
  return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 100 && y >= 0 && y <= 100;
};

const getLandmarkContent = (landmark, contents) => {
  const assignedIds = new Set(Array.isArray(landmark?.contentIds) ? landmark.contentIds : []);
  return contents.filter(
    (item) =>
      item.institutionId === landmark?.institutionId &&
      getContentScope(item) === "Landmark" &&
      (assignedIds.has(item.id) || item.targetId === landmark?.id),
  );
};

const hasRequiredPublishedTypes = (items) => {
  const readyPublishedTypes = new Set(
    items
      .filter((item) => isPublished(item) && isContentReady(item))
      .map((item) => normalizeContentType(item.type)),
  );
  return REQUIRED_AR_TYPES.every((type) => readyPublishedTypes.has(type));
};

const hasCompletePoi = (landmark, pois, contents) =>
  pois.some((poi) => {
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

    const poiContent = (Array.isArray(poi.contentIds) ? poi.contentIds : [])
      .map((id) => contents.find((item) => item.id === id))
      .filter(
        (item) =>
          item &&
          item.institutionId === landmark.institutionId &&
          getContentScope(item) === "POI",
      );
    return hasRequiredPublishedTypes(poiContent);
  });

const hasLandmarkBasics = (landmark) =>
  Boolean(
    String(landmark?.landmarkName || landmark?.institutionName || "").trim() &&
    String(landmark?.info?.description || landmark?.description || "").trim() &&
    Number.isFinite(landmark?.lat) &&
    Number.isFinite(landmark?.lng),
  );

const hasApprovedVrModel = (landmark, contents) => {
  const linkedIds = new Set(Array.isArray(landmark?.contentIds) ? landmark.contentIds : []);
  return contents.some((item) =>
    item.institutionId === landmark.institutionId &&
    normalizeContentType(item.type) === MODEL_CONTENT_TYPE &&
    (item.targetId === landmark.id ||
      item.data?.landmarkId === landmark.id ||
      linkedIds.has(item.id) ||
      item.id === landmark.vrPublishedContentId) &&
    isPublished(item) &&
    item.developerApproved === true &&
    item.curatorApproved === true &&
    isContentReady(item),
  );
};

const hasPublishedLandmark = (landmark) =>
  landmark?.status === "Published" || landmark?.isPublished === true;

export const getLandmarkOnboardingStatus = ({
  landmark,
  contents = [],
  pois = [],
  floorPlan = null,
}) => {
  const landmarkContent = getLandmarkContent(landmark, contents);
  const checks = {
    basics: hasLandmarkBasics(landmark),
    landmarkContent: hasRequiredPublishedTypes(landmarkContent),
    poi: hasCompletePoi(landmark, pois, contents),
    floorPlan:
      floorPlan?.institutionId === landmark?.institutionId &&
      floorPlan?.landmarkId === landmark?.id &&
      pois.some(
        (poi) =>
          poi.institutionId === landmark.institutionId &&
          poi.landmarkId === landmark.id &&
          poi.floorPlanLandmarkId === landmark.id &&
          hasFloorPlanPosition(poi.floorPlanPosition),
      ),
    vrModel: hasApprovedVrModel(landmark, contents),
    published: hasPublishedLandmark(landmark),
  };

  const steps = [
    { key: "basics", title: "Check your site details and map location", path: "/institution/landmarks" },
    { key: "landmarkContent", title: "Publish information for the whole site", path: "/institution/content" },
    { key: "poi", title: "Publish a visitor stop", path: "/institution/pois" },
    { key: "floorPlan", title: "Upload a site map and place a visitor stop", path: "/institution/floor-plan" },
    { key: "vrModel", title: "Review and approve the Designer’s 3D experience", path: "/institution/content" },
    { key: "published", title: "Publish the completed site", path: "/institution/landmarks" },
  ];
  const stepIndex = steps.findIndex((step) => !checks[step.key]);

  return {
    checks,
    steps,
    stepIndex: stepIndex === -1 ? steps.length : stepIndex,
    complete: stepIndex === -1,
  };
};
