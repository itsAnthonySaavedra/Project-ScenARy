import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateLandmarkReadiness,
  evaluatePoiReadiness,
  getTargetContentTypeItem,
  getNextRequiredContentType,
  hasPublishedInstitutionARContent,
  hasPublishedLandmarkARContent,
  hasReadyLandmarkARContent,
  isPoiReadyForFloorPlan,
} from "./contentQuality.js";

const readyInformation = {
  title: "Gallery information",
  type: "Information",
  scope: "Landmark",
  status: "Published",
  data: { description: "A detailed introduction to the gallery." },
};

test("requires complete POI-area Information, Quiz, and Fun Fact before release", () => {
  const items = [
    { ...readyInformation, id: "info", scope: "POI", status: "Awaiting Content" },
    { id: "quiz", title: "Quiz", scope: "POI", type: "Quiz", status: "Awaiting Content",
      data: { quizzes: [{ question: "Is this a fort?", correctAnswer: "True" }] } },
    { id: "fact", title: "Fact", scope: "POI", type: "Fun Fact", status: "Awaiting Content",
      data: { facts: ["This site had a fort."] } },
  ];
  const ids = items.map(({ id }) => id);
  assert.equal(evaluatePoiReadiness(ids, items).canPublish, true);
  assert.deepEqual(evaluatePoiReadiness(ids, items.slice(0, 1)).missingTypes, ["Quiz", "Fun Fact"]);
  assert.deepEqual(evaluatePoiReadiness(ids, [items[0], items[1], { ...items[2], scope: "Landmark" }]).missingTypes, ["Fun Fact"]);
  assert.equal(evaluatePoiReadiness(ids, [items[0], items[1], { ...items[2], needsAttention: true }]).canPublish, false);
  assert.deepEqual(evaluatePoiReadiness(ids, items, (item) => item.id !== "quiz").missingTypes, ["Quiz"]);
});

test("requires visitor-stop information types in Information, Fun Fact, Quiz order", () => {
  const info = {
    id: "info",
    title: "Information",
    type: "Information",
    scope: "POI",
    status: "Published",
    data: { description: "A short overview." },
  };
  const fact = {
    id: "fact",
    title: "Fact",
    type: "Fun Fact",
    scope: "POI",
    status: "Published",
    data: { facts: ["A fact."] },
  };
  const quiz = {
    id: "quiz",
    title: "Quiz",
    type: "Quiz",
    scope: "POI",
    status: "Published",
    data: { quizzes: [{ question: "True?", correctAnswer: "True" }] },
  };

  assert.equal(getNextRequiredContentType({ contentIds: [] }, [info, fact, quiz]), "Information");
  assert.equal(getNextRequiredContentType({ contentIds: ["info"] }, [info, fact, quiz]), "Fun Fact");
  assert.equal(getNextRequiredContentType({ contentIds: ["info", "fact"] }, [info, fact, quiz]), "Quiz");
  assert.equal(getNextRequiredContentType({ contentIds: ["info", "fact", "quiz"] }, [info, fact, quiz]), "");
  assert.equal(
    getNextRequiredContentType({ contentIds: ["info"] }, [{ ...info, status: "Awaiting Content" }]),
    "Information",
  );
  assert.equal(
    getNextRequiredContentType(
      { id: "stop-1", institutionId: "site-1", scope: "POI", contentIds: [] },
      [{ ...info, id: "linked-info", institutionId: "site-1", scope: "POI", targetId: "stop-1" }],
    ),
    "Fun Fact",
  );
});

test("finds unpublished target content so it cannot be duplicated", () => {
  const target = {
    id: "stop-1",
    institutionId: "site-1",
    scope: "POI",
    contentIds: [],
  };
  const existing = {
    id: "info-1",
    institutionId: "site-1",
    targetId: "stop-1",
    type: "Information",
    scope: "POI",
    status: "Awaiting Content",
  };

  assert.equal(getTargetContentTypeItem(target, "Information", [existing]), existing);
  assert.equal(getTargetContentTypeItem(target, "Information", [existing], "info-1"), null);
});

test("floor plans only include published stops with all published content and one complete image reference", () => {
  const contents = [
    { ...readyInformation, id: "info", type: "Information", scope: "POI", institutionId: "site-1" },
    { ...readyInformation, id: "fact", type: "Fun Fact", scope: "POI", institutionId: "site-1",
      data: { facts: ["A published fact."] } },
    { ...readyInformation, id: "quiz", type: "Quiz", scope: "POI", institutionId: "site-1",
      data: { quizzes: [{ question: "True?", correctAnswer: "True" }] } },
  ];
  const poi = {
    institutionId: "site-1",
    status: "Published",
    imageUrl: "https://scenary.test/stop.jpg",
    markerImageUrl: "https://scenary.test/stop.jpg",
    markerWidthMeters: 0.3,
    contentIds: contents.map(({ id }) => id),
  };

  assert.equal(isPoiReadyForFloorPlan(poi, contents), true);
  assert.equal(isPoiReadyForFloorPlan({ ...poi, status: "Unpublished" }, contents), false);
  assert.equal(isPoiReadyForFloorPlan(poi, contents.map((item) =>
    item.id === "quiz" ? { ...item, status: "Awaiting Content" } : item,
  )), false);
  assert.equal(isPoiReadyForFloorPlan({ ...poi, markerImageUrl: "" }, contents), false);
});

test("landmark publication requires saved coordinates and a published POI", () => {
  const landmark = { id: "fort", landmarkName: "Fort", description: "Landmark history", contentIds: ["info", "quiz", "fact", "vr"] };
  const contents = [
    { ...readyInformation, id: "info" },
    { ...readyInformation, id: "quiz", type: "Quiz", data: { quizzes: [{ question: "Is this a fort?", correctAnswer: "True" }] } },
    { ...readyInformation, id: "fact", type: "Fun Fact", data: { facts: ["This site had a fort."] } },
    { ...readyInformation, id: "vr", type: "VR Model", data: { modelUrl: "https://scenary.test/fort.glb" } },
  ];
  const poiContent = contents.slice(0, 3).map((item) => ({
    ...item,
    id: `poi-${item.id}`,
    scope: "POI",
    status: "Published",
  }));
  const poi = {
    landmarkId: "fort",
    contentIds: poiContent.map(({ id }) => id),
    status: "Published",
    imageUrl: "https://scenary.test/fort-stop.jpg",
    markerImageUrl: "https://scenary.test/fort-plaque.jpg",
    markerWidthMeters: 0.3,
  };
  const options = { contents: [...contents, ...poiContent], pois: [poi] };
  const coords = { lat: 10.3, lng: 123.9 };
  assert.equal(evaluateLandmarkReadiness(landmark, options).canPublish, false);
  assert.equal(evaluateLandmarkReadiness(landmark, { ...options, overrideCoords: coords }).canPublish, true);
  assert.equal(evaluateLandmarkReadiness({ ...landmark, ...coords }, options).canPublish, true);
  assert.equal(
    evaluateLandmarkReadiness({ ...landmark, ...coords }, {
      ...options,
      pois: [{ ...poi, markerImageUrl: "" }],
    }).canPublish,
    false,
  );
  assert.equal(
    evaluateLandmarkReadiness({ ...landmark, ...coords }, {
      ...options,
      contents: options.contents.map((item) =>
        item.id === "poi-info" ? { ...item, status: "Awaiting Content" } : item,
      ),
    }).canPublish,
    false,
  );
  assert.equal(evaluateLandmarkReadiness({ ...landmark, ...coords }, { ...options, pois: [{ ...poi, status: "Unpublished" }] }).canPublish, false);
});

test("landmark publication is blocked while any additional POI is unpublished or incomplete", () => {
  const landmark = { id: "fort", landmarkName: "Fort", description: "Landmark history", contentIds: ["info", "quiz", "fact", "vr"] };
  const contents = [
    { ...readyInformation, id: "info" },
    { ...readyInformation, id: "quiz", type: "Quiz", data: { quizzes: [{ question: "Is this a fort?", correctAnswer: "True" }] } },
    { ...readyInformation, id: "fact", type: "Fun Fact", data: { facts: ["This site had a fort."] } },
    { ...readyInformation, id: "vr", type: "VR Model", data: { modelUrl: "https://scenary.test/fort.glb" } },
  ];
  const poiContent = contents.slice(0, 3).map((item) => ({
    ...item,
    id: `poi-${item.id}`,
    scope: "POI",
    status: "Published",
  }));
  const publishedPoi = {
    landmarkId: "fort",
    contentIds: poiContent.map(({ id }) => id),
    status: "Published",
    imageUrl: "https://scenary.test/stop.jpg",
    markerImageUrl: "https://scenary.test/plaque.jpg",
    markerWidthMeters: 0.3,
  };
  const publishedLandmark = { ...landmark, lat: 10.3, lng: 123.9 };
  const options = { contents: [...contents, ...poiContent], pois: [publishedPoi] };

  assert.equal(evaluateLandmarkReadiness(publishedLandmark, options).canPublish, true);
  assert.equal(
    evaluateLandmarkReadiness(publishedLandmark, {
      ...options,
      pois: [publishedPoi, { ...publishedPoi, status: "Unpublished" }],
    }).canPublish,
    false,
  );
  assert.equal(
    evaluateLandmarkReadiness(publishedLandmark, {
      ...options,
      pois: [publishedPoi, { ...publishedPoi, contentIds: [] }],
    }).canPublish,
    false,
  );
});

test("requires complete published AR content, not a model or draft", () => {
  assert.equal(hasPublishedInstitutionARContent([]), false);
  assert.equal(
    hasPublishedInstitutionARContent([
      { ...readyInformation, status: "Awaiting Content" },
    ]),
    false,
  );
  assert.equal(
    hasPublishedInstitutionARContent([
      { ...readyInformation, data: { description: " " } },
    ]),
    false,
  );
  assert.equal(
    hasPublishedInstitutionARContent([
      { ...readyInformation, type: "VR Model" },
    ]),
    false,
  );
  assert.equal(hasPublishedInstitutionARContent([readyInformation]), true);
});

test("requires published AR content to be assigned to the landmark", () => {
  const landmark = { id: "landmark-1", contentIds: ["ar-1"] };
  assert.equal(hasPublishedLandmarkARContent(landmark, [readyInformation]), false);
  assert.equal(
    hasPublishedLandmarkARContent(landmark, [{ ...readyInformation, id: "ar-1" }]),
    true,
  );
  assert.equal(
    hasPublishedLandmarkARContent(
      { ...landmark, contentIds: [] },
      [{ ...readyInformation, id: "ar-1" }],
    ),
    false,
  );
});

test("allows a complete AR draft to be used as a model reference before paired release", () => {
  const landmark = { id: "landmark-1", contentIds: ["ar-1"] };
  assert.equal(
    hasReadyLandmarkARContent(
      landmark,
      [{ ...readyInformation, id: "ar-1", status: "Awaiting Content" }],
    ),
    true,
  );
  assert.equal(
    hasReadyLandmarkARContent(
      landmark,
      [{ ...readyInformation, id: "ar-1", status: "Rejected" }],
    ),
    false,
  );
});
