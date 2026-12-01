import test from "node:test";
import assert from "node:assert/strict";
import { findOtherPoiAssignment } from "./poiContentAssignments.js";

const poiContent = {
  id: "fort-info",
  institutionId: "institution-a",
  scope: "POI",
};

const fortPoi = {
  id: "fort-poi",
  institutionId: "institution-a",
  name: "Fort San Pedro",
  contentIds: ["fort-info"],
};

test("finds content already assigned to another POI in the institution", () => {
  assert.equal(findOtherPoiAssignment(poiContent, [fortPoi])?.id, "fort-poi");
});

test("allows a POI to keep its own content while editing", () => {
  assert.equal(findOtherPoiAssignment(poiContent, [fortPoi], "fort-poi"), null);
});

test("does not treat a different institution's assignment as a conflict", () => {
  assert.equal(
    findOtherPoiAssignment(poiContent, [{ ...fortPoi, institutionId: "institution-b" }]),
    null,
  );
});
