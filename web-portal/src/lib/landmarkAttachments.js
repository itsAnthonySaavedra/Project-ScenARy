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
 * Content belongs to a landmark when the landmark or one of its points of interest
 * lists it, or when the content itself points at the landmark or one of those points.
 */
export const isContentForLandmark = (content, landmarkId, poiIds, linkedContentIds) =>
  linkedContentIds.has(content.id) ||
  content.targetId === landmarkId ||
  poiIds.has(content.targetId) ||
  content.data?.landmarkId === landmarkId ||
  content.data?.customData?.landmarkId === landmarkId;
