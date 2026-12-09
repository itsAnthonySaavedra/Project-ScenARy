import { isContentReady } from "./contentQuality.js";

const exhibitContentTypes = ["Information", "Fun Fact", "Quiz"];
const text = (value) => typeof value === "string" ? value.trim() : "";

const normalizePoiCatalog = (catalog) => {
  if (
    !catalog ||
    catalog.version !== 1 ||
    typeof catalog.landmarkId !== "string" ||
    typeof catalog.landmarkName !== "string" ||
    !Array.isArray(catalog.pois)
  ) return null;

  const pois = catalog.pois.map((poi) => {
    if (
      !poi ||
      typeof poi.id !== "string" ||
      typeof poi.name !== "string" ||
      !Array.isArray(poi.contentTypes) ||
      poi.contentTypes.some((type) => !exhibitContentTypes.includes(type))
    ) return null;
    return {
      id: poi.id,
      name: poi.name,
      contentTypes: [...poi.contentTypes].sort(),
    };
  });
  if (pois.some((poi) => !poi)) return null;

  return {
    version: catalog.version,
    landmarkId: catalog.landmarkId,
    landmarkName: catalog.landmarkName,
    pois: pois.sort((left, right) => left.id.localeCompare(right.id)),
  };
};

export function getPoiCatalogSignature(catalog) {
  const normalized = normalizePoiCatalog(catalog);
  if (!normalized) return "";

  const value = JSON.stringify(normalized);
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x85ebca6b);
  }
  return `${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}`;
}

export function isMatchingPoiCatalog(candidate, expected) {
  const expectedSignature = getPoiCatalogSignature(expected);
  return Boolean(expectedSignature && getPoiCatalogSignature(candidate) === expectedSignature);
}

export function hasCompletePoiCatalogCoverage(catalog, pois, landmarkId) {
  if (!catalog || catalog.landmarkId !== landmarkId) return false;
  const expectedPoiIds = pois
    .filter((poi) => poi.landmarkId === landmarkId)
    .map((poi) => poi.id)
    .sort();
  const catalogPoiIds = catalog.pois.map((poi) => poi.id).sort();
  return expectedPoiIds.length > 0 &&
    expectedPoiIds.length === catalogPoiIds.length &&
    expectedPoiIds.every((id, index) => id === catalogPoiIds[index]);
}

export function createPoiCatalog(institutionId, landmark, pois, contents, { includeDrafts = false, linkedOnly = false } = {}) {
  if (!institutionId || landmark?.institutionId !== institutionId) return null;

  const publishedTypes = new Map();
  for (const item of contents) {
    const status = text(item.status).toLowerCase();
    const allowedStatus = status === "published" ||
      (includeDrafts && status === "awaiting content" && isContentReady(item));
    if (item.institutionId !== institutionId || !allowedStatus) continue;
    const type = exhibitContentTypes.find((allowed) => allowed.toLowerCase() === text(item.type).toLowerCase());
    if (type) publishedTypes.set(item.id, type);
  }

  const entries = pois
    .filter((poi) => poi.institutionId === institutionId && poi.landmarkId === landmark.id)
    .flatMap((poi) => {
      const linkedTypes = new Set([
        ...(Array.isArray(poi.contentIds)
          ? poi.contentIds.map((id) => publishedTypes.get(id))
          : []),
        ...(linkedOnly ? [] : contents
          .filter((item) => item.targetId === poi.id)
          .map((item) => publishedTypes.get(item.id))),
      ]);
      const contentTypes = exhibitContentTypes.filter((type) => linkedTypes.has(type));
      return contentTypes.length ? [{ id: poi.id, name: text(poi.name) || "Unnamed point of interest", contentTypes }] : [];
    })
    .sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));

  return {
    version: 1,
    landmarkId: landmark.id,
    landmarkName: text(landmark.landmarkName) || text(landmark.institutionName) || "Landmark",
    pois: entries,
  };
}

export function getPoiCatalogFileName(catalog) {
  const name = catalog.landmarkName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return (name || "landmark") + "-pois.json";
}

const poiCatalogJson = (catalog) => JSON.stringify(catalog, null, 2) + "\n";

export function downloadPoiCatalog(catalog) {
  const blob = new Blob([poiCatalogJson(catalog)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = getPoiCatalogFileName(catalog);
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
