/**
 * Every Storage path a record points at, found by key name (imageStoragePath,
 * markerStoragePath, modelStoragePath, attachment.storagePath, ...), at any depth.
 */
export const findStoragePaths = (value, found = new Set()) => {
  if (Array.isArray(value)) {
    value.forEach((item) => findStoragePaths(item, found));
  } else if (value && typeof value === "object" && typeof value.toDate !== "function") {
    Object.entries(value).forEach(([key, nested]) => {
      if (/storagePath$/i.test(key) && typeof nested === "string" && nested.trim()) {
        found.add(nested.trim());
      } else {
        findStoragePaths(nested, found);
      }
    });
  }
  return found;
};

/**
 * Which landmark a piece of visitor feedback is about. The phone app may tag feedback with a
 * landmarkId directly, or only with the point of interest or content item that was rated.
 * Returns "" when the feedback doesn't point at anything that can be traced to a landmark.
 */
export const getFeedbackLandmarkId = (feedback, { landmarks = [], pois = [], contents = [] } = {}) => {
  if (!feedback) return "";
  const landmarkIds = new Set(landmarks.map((item) => item.id));
  if (feedback.landmarkId && landmarkIds.has(feedback.landmarkId)) return feedback.landmarkId;

  const poiById = new Map(pois.map((item) => [item.id, item]));
  const poiLandmark = (poiId) => {
    const landmarkId = poiById.get(poiId)?.landmarkId;
    return landmarkId && landmarkIds.has(landmarkId) ? landmarkId : "";
  };
  if (feedback.poiId && poiLandmark(feedback.poiId)) return poiLandmark(feedback.poiId);

  const contentId = feedback.contentId;
  if (!contentId) return "";
  const content = contents.find((item) => item.id === contentId);
  const candidates = [content?.data?.landmarkId, content?.data?.customData?.landmarkId, content?.targetId];
  for (const id of candidates) {
    if (id && landmarkIds.has(id)) return id;
    if (id && poiLandmark(id)) return poiLandmark(id);
  }
  const listedOnLandmark = landmarks.find((item) => Array.isArray(item.contentIds) && item.contentIds.includes(contentId));
  if (listedOnLandmark) return listedOnLandmark.id;
  const listedOnPoi = pois.find((item) => Array.isArray(item.contentIds) && item.contentIds.includes(contentId));
  return listedOnPoi ? poiLandmark(listedOnPoi.id) : "";
};

/**
 * Content belongs to a landmark when the landmark or one of its points of interest
 * lists it, or when the content itself points at the landmark or one of those points.
 */
export const isContentForLandmark = (content, landmarkId, poiIds, linkedContentIds) =>
  linkedContentIds.has(content.id) ||
  content.targetId === landmarkId ||
  poiIds.has(content.targetId) ||
  content.data?.landmarkId === landmarkId ||
  content.data?.customData?.landmarkId === landmarkId;
