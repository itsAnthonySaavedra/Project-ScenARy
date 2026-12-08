import test from "node:test";
import assert from "node:assert/strict";
import {
  HELD_LANDMARK_STATUS,
  isLandmarkOnHold,
  isLandmarkPublished,
  wasPublishedBeforeHold,
} from "./landmarkHold.js";

test("held sites keep the Unpublished status so Curators and Model Creators can still preview them", () => {
  assert.equal(HELD_LANDMARK_STATUS, "Unpublished");
});

test("recognises a held site by its flag", () => {
  assert.equal(isLandmarkOnHold({ status: "Unpublished", deactivated: true }), true);
  assert.equal(isLandmarkOnHold({ status: "Unpublished" }), false);
  assert.equal(isLandmarkOnHold({ status: "Published", deactivated: false }), false);
  assert.equal(isLandmarkOnHold(null), false);
});

test("reads the published state from either field", () => {
  assert.equal(isLandmarkPublished({ status: "Published" }), true);
  assert.equal(isLandmarkPublished({ isPublished: true }), true);
  assert.equal(isLandmarkPublished({ status: "Unpublished", isPublished: false }), false);
});

test("remembers whether the site was published before the hold", () => {
  assert.equal(wasPublishedBeforeHold({ deactivated: true, statusBeforeHold: "Published" }), true);
  assert.equal(wasPublishedBeforeHold({ deactivated: true, statusBeforeHold: "Unpublished" }), false);
  assert.equal(wasPublishedBeforeHold({ deactivated: true }), false);
});
