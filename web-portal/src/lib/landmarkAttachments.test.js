import assert from "node:assert/strict";
import test from "node:test";
import { findStoragePaths, getFeedbackLandmarkId, isContentForLandmark } from "./landmarkAttachments.js";

test("getFeedbackLandmarkId traces feedback to its landmark by landmark, POI, or content", () => {
  const sites = {
    landmarks: [
      { id: "fort", contentIds: ["fort-info"] },
      { id: "cross", contentIds: [] },
    ],
    pois: [{ id: "poi-1", landmarkId: "cross", contentIds: ["poi-quiz"] }],
    contents: [
      { id: "fort-info" },
      { id: "model", data: { landmarkId: "fort" } },
      { id: "poi-fact", targetId: "poi-1" },
      { id: "poi-quiz" },
    ],
  };
  const site = (feedback) => getFeedbackLandmarkId(feedback, sites);

  assert.equal(site({ landmarkId: "cross" }), "cross");
  assert.equal(site({ poiId: "poi-1" }), "cross");
  assert.equal(site({ contentId: "model" }), "fort");
  assert.equal(site({ contentId: "poi-fact" }), "cross");
  assert.equal(site({ contentId: "fort-info" }), "fort");
  assert.equal(site({ contentId: "poi-quiz" }), "cross");
});

test("getFeedbackLandmarkId returns empty when the site can't be traced", () => {
  const sites = { landmarks: [{ id: "fort" }], pois: [], contents: [] };

  assert.equal(getFeedbackLandmarkId({ rating: 5 }, sites), "");
  assert.equal(getFeedbackLandmarkId({ landmarkId: "deleted-site" }, sites), "");
  assert.equal(getFeedbackLandmarkId({ contentId: "missing" }, sites), "");
  assert.equal(getFeedbackLandmarkId(null, sites), "");
});

test("findStoragePaths collects every *StoragePath value at any depth, once each", () => {
  const paths = findStoragePaths([
    { imageStoragePath: "landmark-images/a.jpg", info: { description: "x" } },
    { imageStoragePath: "poi-images/p.jpg", markerStoragePath: "poi-images/p.jpg" },
    { data: { modelStoragePath: " models/m.glb ", customData: { previousStoragePath: "models/old.glb" } } },
    { attachment: { storagePath: "collaboration-files/i/l/f.json", url: "https://example.com/f" } },
    { storagePath: "floor-plans/i/l-1.png" },
  ]);
  assert.deepEqual([...paths].sort(), [
    "collaboration-files/i/l/f.json",
    "floor-plans/i/l-1.png",
    "landmark-images/a.jpg",
    "models/m.glb",
    "models/old.glb",
    "poi-images/p.jpg",
  ]);
});

test("findStoragePaths ignores empty values, non-string values and timestamps", () => {
  const timestamp = { toDate: () => new Date(), storagePath: "should-not-be-read" };
  const paths = findStoragePaths({ imageStoragePath: "", markerStoragePath: null, modelStoragePath: 4, updatedAt: timestamp });
  assert.equal(paths.size, 0);
});

test("isContentForLandmark matches every way content links to a landmark", () => {
  const poiIds = new Set(["poi-1"]);
  const linked = new Set(["listed-on-landmark"]);
  const belongs = (content) => isContentForLandmark(content, "landmark-1", poiIds, linked);

  assert.equal(belongs({ id: "listed-on-landmark" }), true);
  assert.equal(belongs({ id: "c1", targetId: "landmark-1" }), true);
  assert.equal(belongs({ id: "c2", targetId: "poi-1" }), true);
  assert.equal(belongs({ id: "c3", data: { landmarkId: "landmark-1" } }), true);
  assert.equal(belongs({ id: "c4", data: { customData: { landmarkId: "landmark-1" } } }), true);
});

test("isContentForLandmark leaves other landmarks' and unassigned content alone", () => {
  const belongs = (content) => isContentForLandmark(content, "landmark-1", new Set(["poi-1"]), new Set());

  assert.equal(belongs({ id: "c1", targetId: "landmark-2" }), false);
  assert.equal(belongs({ id: "c2", targetId: "poi-9" }), false);
  assert.equal(belongs({ id: "c3", data: { landmarkId: "landmark-2" } }), false);
  assert.equal(belongs({ id: "c4" }), false);
});
