// A System Admin can put a whole landmark (site) on hold. It is saved as Unpublished, so ScenARy
// Mobile treats it like any unpublished site: hidden from visitors, still previewable by its
// Curators and Model Creators for testing. The hold itself is the `deactivated` flag, which only a
// System Admin clears; Curators can keep editing the site meanwhile.
export const HELD_LANDMARK_STATUS = "Unpublished";

export const isLandmarkOnHold = (landmark) => landmark?.deactivated === true;

export const isLandmarkPublished = (landmark) =>
  landmark?.status === "Published" || landmark?.isPublished === true;

export const wasPublishedBeforeHold = (landmark) => landmark?.statusBeforeHold === "Published";
