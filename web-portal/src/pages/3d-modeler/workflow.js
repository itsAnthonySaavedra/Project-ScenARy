export const destinationKey = (institutionId, siteId) =>
  institutionId && siteId ? JSON.stringify([institutionId, siteId]) : "";

export function readWalkthroughPreference(uid) {
  try {
    return localStorage.getItem("scenary:modeler-walkthrough:" + uid) === "done";
  } catch {
    return false;
  }
}

export function saveWalkthroughPreference(uid) {
  try {
    localStorage.setItem("scenary:modeler-walkthrough:" + uid, "done");
  } catch {
    // The walkthrough still closes for this visit when storage is unavailable.
  }
}

export function submissionBlockers({
  destination, hasAR, hasModelSource, previewReady, previewConfirmed, previewFailed,
  checkingModel, pendingDraft, missingSpawn,
}) {
  if (!destination) return ["Choose the institution and site receiving this model."];
  const messages = [];
  if (!hasAR) messages.push("Waiting for the Curator to link ready AR content to this site.");
  if (checkingModel) messages.push("Wait for the model file check to finish.");
  else if (!hasModelSource) messages.push("Choose a GLB file or load a model link.");
  else if (previewFailed) messages.push("Retry the preview or choose a new GLB.");
  else if (!previewReady) messages.push("Wait for the model preview to load.");
  else if (!previewConfirmed) messages.push("Confirm the model’s appearance in the preview.");
  if (missingSpawn) messages.push("Place the visitor’s starting point in the preview.");
  if (pendingDraft) messages.push("A model is already awaiting review. Check Submissions for its status.");
  return messages;
}
