import test from "node:test";
import assert from "node:assert/strict";
import { getLandmarkOnboardingStatus } from "./curatorOnboarding.js";

const landmark = {
  id: "landmark-a",
  institutionId: "institution-a",
  landmarkName: "Historic Hall",
  description: "A historic building.",
  imageUrl: "https://example.test/landmark.jpg",
  dayPassPriceCentavos: 0,
  lat: 10,
  lng: 20,
  status: "Published",
  contentIds: ["info", "fact", "quiz", "vr"],
  vrPublishedContentId: "vr",
};

const contents = [
  { id: "info", title: "Site information", institutionId: "institution-a", targetId: "landmark-a", type: "Information", scope: "Landmark", status: "Published", data: { description: "About the site." } },
  { id: "fact", title: "A site fact", institutionId: "institution-a", targetId: "landmark-a", type: "Fun Fact", scope: "Landmark", status: "Published", data: { facts: ["Fact"] } },
  { id: "quiz", title: "Site quiz", institutionId: "institution-a", targetId: "landmark-a", type: "Quiz", scope: "Landmark", status: "Published", data: { quizzes: [{ question: "Question?", questionType: "true-false", correctAnswer: "True" }] } },
  { id: "vr", title: "Site VR model", institutionId: "institution-a", targetId: "landmark-a", type: "VR Model", scope: "Landmark", status: "Published", developerApproved: true, curatorApproved: true, data: { modelUrl: "https://example.test/model.glb" } },
  { id: "poi-info", title: "POI information", institutionId: "institution-a", type: "Information", scope: "POI", status: "Published", data: { description: "POI details." } },
  { id: "poi-fact", title: "A POI fact", institutionId: "institution-a", type: "Fun Fact", scope: "POI", status: "Published", data: { facts: ["POI fact"] } },
  { id: "poi-quiz", title: "POI quiz", institutionId: "institution-a", type: "Quiz", scope: "POI", status: "Published", data: { quizzes: [{ question: "POI question?", questionType: "true-false", correctAnswer: "False" }] } },
];

const poi = {
  id: "poi-a",
  institutionId: "institution-a",
  landmarkId: "landmark-a",
  status: "Published",
  imageUrl: "https://example.test/poi.jpg",
  markerImageUrl: "https://example.test/plaque.jpg",
  markerWidthMeters: 0.3,
  contentIds: ["poi-info", "poi-fact", "poi-quiz"],
  floorPlanLandmarkId: "landmark-a",
  floorPlanPosition: { x: 25, y: 40 },
};

test("requires every saved onboarding milestone before unlocking", () => {
  const result = getLandmarkOnboardingStatus({
    landmark,
    contents,
    pois: [poi],
    floorPlan: { institutionId: "institution-a", landmarkId: "landmark-a" },
  });

  test("keeps the first setup step locked until description, image, and day-pass price are saved", () => {
    for (const update of [
      { description: "" },
      { imageUrl: "" },
      { dayPassPriceCentavos: null },
    ]) {
      const result = getLandmarkOnboardingStatus({
        landmark: { ...landmark, ...update },
        contents,
        pois: [poi],
        floorPlan: { institutionId: "institution-a", landmarkId: "landmark-a" },
      });

      assert.equal(result.checks.basics, false);
      assert.equal(result.stepIndex, 0);
    }
  });

  assert.equal(result.complete, true);
  assert.equal(result.stepIndex, result.steps.length);
});

test("keeps onboarding locked when a required photo or VR approval is missing", () => {
  const result = getLandmarkOnboardingStatus({
    landmark,
    contents: contents.map((item) =>
      item.id === "vr" ? { ...item, curatorApproved: false } : item,
    ),
    pois: [{ ...poi, markerImageUrl: "" }],
    floorPlan: { institutionId: "institution-a", landmarkId: "landmark-a" },
  });

  test("keeps the POI setup step locked while any additional POI is unpublished", () => {
    const result = getLandmarkOnboardingStatus({
      landmark,
      contents,
      pois: [poi, { ...poi, id: "poi-b", status: "Unpublished" }],
      floorPlan: { institutionId: "institution-a", landmarkId: "landmark-a" },
    });

    assert.equal(result.checks.poi, false);
    assert.equal(result.stepIndex, 2);
  });

  assert.equal(result.complete, false);
  assert.equal(result.checks.poi, false);
  assert.equal(result.checks.vrModel, false);
  assert.equal(result.stepIndex, 2);
});

test("does not treat an institution-level legacy plan as this landmark's plan", () => {
  const result = getLandmarkOnboardingStatus({
    landmark,
    contents,
    pois: [poi],
    floorPlan: { institutionId: "institution-a", url: "https://example.test/legacy.png" },
  });

  assert.equal(result.checks.floorPlan, false);
  assert.equal(result.stepIndex, 3);
});

test("does not count another landmark's content, POIs, or floor-plan pins", () => {
  const otherLandmark = {
    ...landmark,
    id: "landmark-b",
    landmarkName: "Other Hall",
    contentIds: [],
  };
  const result = getLandmarkOnboardingStatus({
    landmark: otherLandmark,
    contents,
    pois: [poi],
    floorPlan: { institutionId: "institution-a", landmarkId: "landmark-a" },
  });

  assert.equal(result.checks.landmarkContent, false);
  assert.equal(result.checks.poi, false);
  assert.equal(result.checks.floorPlan, false);
});

test("requires a pin associated with the selected landmark floor plan", () => {
  const result = getLandmarkOnboardingStatus({
    landmark,
    contents,
    pois: [{ ...poi, floorPlanLandmarkId: "landmark-b" }],
    floorPlan: { institutionId: "institution-a", landmarkId: "landmark-a" },
  });

  assert.equal(result.checks.floorPlan, false);
  assert.equal(result.stepIndex, 3);
});

test("requires every published POI to have a pin before onboarding can proceed", () => {
  const result = getLandmarkOnboardingStatus({
    landmark,
    contents,
    pois: [
      poi,
      {
        ...poi,
        id: "poi-b",
        floorPlanLandmarkId: null,
        floorPlanPosition: null,
      },
    ],
    floorPlan: { institutionId: "institution-a", landmarkId: "landmark-a" },
  });

  assert.equal(result.checks.poi, true);
  assert.equal(result.checks.floorPlan, false);
  assert.equal(result.stepIndex, 3);
});

test("does not accept an empty or out-of-range floor-plan position as a pin", () => {
  const result = getLandmarkOnboardingStatus({
    landmark,
    contents,
    pois: [{ ...poi, floorPlanPosition: { x: "", y: 120 } }],
    floorPlan: { institutionId: "institution-a", landmarkId: "landmark-a" },
  });

  assert.equal(result.checks.floorPlan, false);
  assert.equal(result.stepIndex, 3);
});

test("keeps a finished site set up while a System Admin has it on hold", () => {
  const result = getLandmarkOnboardingStatus({
    landmark: {
      ...landmark,
      status: "Unpublished",
      isPublished: false,
      deactivated: true,
      statusBeforeHold: "Published",
    },
    contents,
    pois: [poi],
    floorPlan: { institutionId: "institution-a", landmarkId: "landmark-a" },
  });

  assert.equal(result.checks.published, true);
  assert.equal(result.complete, true);
});

test("still asks to publish a site that was held before it was ever published", () => {
  const result = getLandmarkOnboardingStatus({
    landmark: {
      ...landmark,
      status: "Unpublished",
      isPublished: false,
      deactivated: true,
      statusBeforeHold: "Unpublished",
    },
    contents,
    pois: [poi],
    floorPlan: { institutionId: "institution-a", landmarkId: "landmark-a" },
  });

  assert.equal(result.checks.published, false);
  assert.equal(result.steps[result.stepIndex].key, "published");
});
