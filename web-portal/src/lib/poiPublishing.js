export const getPoiPublishBlockers = ({
  readiness,
  contentIds,
  contents,
  hasLocationImage,
  hasPlaqueImage,
  hasSiteQr,
  markerWidthMeters,
}) => {
  const blockers = [];
  if (readiness.missingTypes.length > 0) {
    blockers.push("Add one Information item, one Fun Fact, and one Quiz for this stop.");
  }
  if (readiness.notReadyItems.length > 0) {
    blockers.push(`Finish the content checks for: ${readiness.notReadyItems.map((item) => item.title || item.type).join(", ")}.`);
  }
  const unpublishedItems = contentIds
    .map((id) => contents.find((item) => item.id === id))
    .filter((item) => item && item.status !== "Published");
  if (unpublishedItems.length > 0) {
    blockers.push(`Publish these items first: ${unpublishedItems.map((item) => item.title || item.type).join(", ")}.`);
  }
  if (!hasLocationImage) blockers.push("Add a photo that helps visitors recognize this stop.");
  if (!hasPlaqueImage) blockers.push("Add a clear photo of the plaque or sign visitors will scan.");
  if (!hasSiteQr) blockers.push("Generate the site QR code before saving this stop.");
  if (!Number.isFinite(Number(markerWidthMeters)) || Number(markerWidthMeters) <= 0) {
    blockers.push("Enter the plaque or sign’s real width in metres.");
  }
  return blockers;
};
