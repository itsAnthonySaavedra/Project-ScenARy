import test from "node:test";
import assert from "node:assert/strict";
import { facingYawFromTarget } from "../../lib/modelSpawnPoint.js";
import { destinationKey, submissionBlockers } from "./workflow.js";

const ready = {
  destination: destinationKey("inst-a", "site-a"),
  hasAR: true,
  hasModelSource: true,
  previewReady: true,
  previewConfirmed: true,
};

test("review becomes available for a ready model with a confirmed preview", () => {
  assert.deepEqual(submissionBlockers(ready), []);
});

test("curator readiness, failed preview and a pending submission have visible blockers", () => {
  const blockers = submissionBlockers({
    ...ready, hasAR: false, previewFailed: true, previewReady: false, pendingDraft: true,
  });
  assert.match(blockers[0], /Curator/);
  assert.match(blockers[1], /Retry/);
  assert.match(blockers[2], /Submissions/);
});

test("destination review distinguishes both institution and site", () => {
  assert.notEqual(destinationKey("a", "site"), destinationKey("b", "site"));
  assert.notEqual(destinationKey("a", "site"), destinationKey("a", "another"));
  assert.equal(destinationKey("a", ""), "");
});

test("modeler facing points Unity forward toward the selected glTF target", () => {
  const spawn = { x: 3, z: 2 };
  assert.equal(facingYawFromTarget(spawn, { x: 3, z: 3 }), 0);
  assert.equal(facingYawFromTarget(spawn, { x: 3, z: 1 }), 180);
  assert.equal(facingYawFromTarget(spawn, { x: 4, z: 2 }), 90);
  assert.equal(facingYawFromTarget(spawn, { x: 2, z: 2 }), -90);
  assert.equal(facingYawFromTarget(spawn, { x: 3.02, z: 2 }), null);
});
