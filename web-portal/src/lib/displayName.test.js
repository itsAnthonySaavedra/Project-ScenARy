import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_DISPLAY_NAME_LENGTH,
  getDisplayNameError,
  getProfileDisplayName,
  normalizeDisplayName,
  splitDisplayName,
} from "./displayName.js";

test("normalizeDisplayName trims and collapses whitespace", () => {
  assert.equal(normalizeDisplayName("  Juan \t Dela\nCruz  "), "Juan Dela Cruz");
  assert.equal(normalizeDisplayName(undefined), "");
  assert.equal(normalizeDisplayName(null), "");
});

test("getProfileDisplayName prefers the saved name, then first and last name", () => {
  assert.equal(getProfileDisplayName({ name: " scenaryqa ", firstName: "Ana", lastName: "Reyes" }), "scenaryqa");
  assert.equal(getProfileDisplayName({ firstName: "Ana", lastName: "Reyes" }), "Ana Reyes");
  assert.equal(getProfileDisplayName({ firstName: "Ana" }), "Ana");
  assert.equal(getProfileDisplayName({}), "");
  assert.equal(getProfileDisplayName(undefined), "");
});

test("getDisplayNameError rejects empty and overly long names", () => {
  assert.equal(getDisplayNameError("   "), "Enter a display name.");
  assert.match(getDisplayNameError("a".repeat(MAX_DISPLAY_NAME_LENGTH + 1)), /characters or fewer/);
  assert.equal(getDisplayNameError("a".repeat(MAX_DISPLAY_NAME_LENGTH)), "");
  assert.equal(getDisplayNameError("Ana Reyes"), "");
});

test("splitDisplayName keeps an unchanged first or last name", () => {
  const current = { firstName: "Juan Miguel", lastName: "Cruz" };
  assert.deepEqual(splitDisplayName("Juan Miguel Santos", current), { firstName: "Juan Miguel", lastName: "Santos" });
  assert.deepEqual(splitDisplayName("Jose Maria Cruz", current), { firstName: "Jose Maria", lastName: "Cruz" });
  assert.deepEqual(splitDisplayName("Juan Miguel", current), { firstName: "Juan Miguel", lastName: "" });
});

test("splitDisplayName otherwise splits at the first word, like curator registration", () => {
  assert.deepEqual(splitDisplayName("Ana Dela Reyes", { firstName: "Juan", lastName: "Cruz" }), {
    firstName: "Ana",
    lastName: "Dela Reyes",
  });
  assert.deepEqual(splitDisplayName("scenaryqa", {}), { firstName: "scenaryqa", lastName: "" });
  assert.deepEqual(splitDisplayName("  Ana   Reyes ", undefined), { firstName: "Ana", lastName: "Reyes" });
  // A first name that is only the start of a longer word is not kept.
  assert.deepEqual(splitDisplayName("Juanita Santos", { firstName: "Juan", lastName: "Cruz" }), {
    firstName: "Juanita",
    lastName: "Santos",
  });
});
