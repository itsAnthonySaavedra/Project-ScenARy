export const findOtherPoiAssignment = (content, pois, excludedPoiId = "") => {
  if (!content?.id) return null;

  return pois.find((poi) =>
    poi.id !== excludedPoiId &&
    poi.institutionId === content.institutionId &&
    (
      (Array.isArray(poi.contentIds) && poi.contentIds.includes(content.id)) ||
      content.targetId === poi.id
    ),
  ) || null;
};
