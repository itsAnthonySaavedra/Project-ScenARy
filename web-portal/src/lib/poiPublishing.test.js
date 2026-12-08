import test from "node:test";
import assert from "node:assert/strict";
import { getPoiPublishBlockers } from "./poiPublishing.js";

const readiness = { missingTypes: [], notReadyItems: [] };
const contents = [
  { id: "info", title: "Site details", status: "Published" },
  { id: "fact", title: "Site fact", status: "Published" },
  { id: "quiz", title: "Site quiz", status: "Published" },
];

const completeSubmission = {
  readiness,
  contentIds: ["info", "fact", "quiz"],
  contents,
  hasReferenceImage: true,
  hasSiteQr: true,
  markerWidthMeters: "0.3",
};

test("allows publication when all required content and plaque details are ready", () => {
  assert.deepEqual(getPoiPublishBlockers(completeSubmission), []);
});

test("identifies each missing publication requirement", () => {
  const blockers = getPoiPublishBlockers({
    ...completeSubmission,
    readiness: {
      missingTypes: ["Information"],
      notReadyItems: [{ title: "Incomplete quiz" }],
    },
    contents: contents.map((item) => (
      item.id === "fact" ? { ...item, status: "Unpublished" } : item
    )),
    hasReferenceImage: false,
    hasSiteQr: false,
    markerWidthMeters: "",
  });

  assert.equal(blockers.length, 6);
  assert.ok(blockers.some((message) => message.includes("Information item")));
  assert.ok(blockers.some((message) => message.includes("Incomplete quiz")));
  assert.ok(blockers.some((message) => message.includes("Site fact")));
  assert.ok(blockers.some((message) => message.includes("reference photo") && message.includes("plaque or sign")));
  assert.ok(blockers.some((message) => message.includes("site QR code")));
  assert.ok(blockers.some((message) => message.includes("real width")));
});
