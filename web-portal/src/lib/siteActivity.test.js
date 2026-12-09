import assert from "node:assert/strict";
import test from "node:test";
import { getSiteActivity } from "./siteActivity.js";

// Shaped like the rows the phone app saved on 2026-12-09, plus a second visitor.
const visitors = [
  {
    buttonClickRows: [
      { landmarkId: "cross", institutionId: "cebu", arClicks: 2, vrClicks: 2, quizClicks: 1 },
      { institutionId: "cebu", vrClicks: 1 }, // older row from before sites were recorded
    ],
    quizStatRows: [{ landmarkId: "cross", institutionId: "cebu", quizzesTaken: 1, totalQuestions: 2, totalScore: 2, score: 2 }],
    landmarkSessionRows: [
      { landmarkId: "fort", institutionId: "cebu", sessionCount: 1, totalSessionSeconds: 3 },
      { landmarkId: "cross", institutionId: "cebu", sessionCount: 2, totalSessionSeconds: 64.4 },
    ],
  },
  {
    buttonClickRows: [{ landmarkId: "cross", arClicks: 1 }],
    quizStatRows: [{ landmarkId: "cross", quizzesTaken: 2, totalQuestions: 4, totalScore: 1 }],
  },
];

test("getSiteActivity adds up one site's clicks, quizzes and sessions across visitors", () => {
  const cross = getSiteActivity(visitors, "cross");
  assert.equal(cross.visitors, 2);
  assert.equal(cross.arClicks, 3);
  assert.equal(cross.vrClicks, 2); // the older row without a site isn't counted
  assert.equal(cross.quizClicks, 1);
  assert.equal(cross.taps, 6);
  assert.equal(cross.quizAttempts, 3);
  assert.equal(cross.quizQuestions, 6);
  assert.equal(cross.quizCorrect, 3);
  assert.equal(cross.quizAccuracy, 50);
  assert.equal(cross.sessions, 2);
  assert.equal(cross.sessionSeconds, 64.4);
});

test("getSiteActivity only counts visitors with activity at that site", () => {
  const fort = getSiteActivity(visitors, "fort");
  assert.equal(fort.visitors, 1);
  assert.equal(fort.sessions, 1);
  assert.equal(fort.taps, 0);
  assert.equal(fort.quizAccuracy, null);
});

test("getSiteActivity returns zeros without a site or rows, and ignores bad numbers", () => {
  assert.equal(getSiteActivity(visitors, "").visitors, 0);
  assert.equal(getSiteActivity(undefined, "cross").taps, 0);
  const messy = getSiteActivity([{ buttonClickRows: [{ landmarkId: "x", arClicks: "3", vrClicks: -2, quizClicks: "n/a" }] }], "x");
  assert.deepEqual([messy.arClicks, messy.vrClicks, messy.quizClicks], [3, 0, 0]);
});

test("getSiteActivity falls back to the single-attempt score when totalScore is missing", () => {
  const site = getSiteActivity([{ quizStatRows: [{ landmarkId: "x", quizzesTaken: 1, totalQuestions: 4, score: 3 }] }], "x");
  assert.equal(site.quizAccuracy, 75);
});
