// A user's name is stored three ways on users/{uid}: `name` is what the sidebar, the Profile page,
// landmark discussions and activity logs show, and `firstName` / `lastName` are what User Management
// lists and edits. Changing the display name updates all three so they never disagree.

export const MAX_DISPLAY_NAME_LENGTH = 80;

/** Trims a name and collapses runs of spaces, tabs or line breaks to single spaces. */
export const normalizeDisplayName = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

/** The name a profile shows: its saved `name`, else its first and last name, else "". */
export const getProfileDisplayName = (profile) =>
  normalizeDisplayName(profile?.name) ||
  normalizeDisplayName([profile?.firstName, profile?.lastName].filter(Boolean).join(" "));

/** Why a display name can't be saved, or "" when it can. */
export const getDisplayNameError = (displayName) => {
  const name = normalizeDisplayName(displayName);
  if (!name) return "Enter a display name.";
  if (name.length > MAX_DISPLAY_NAME_LENGTH) {
    return `Keep your display name to ${MAX_DISPLAY_NAME_LENGTH} characters or fewer.`;
  }
  return "";
};

/**
 * Splits a new display name into the first and last name User Management shows. A first or last
 * name the new display name still starts or ends with is kept, so renaming "Juan Miguel Cruz" to
 * "Juan Miguel Santos" keeps "Juan Miguel" as the first name. Otherwise the first word becomes the
 * first name and the rest the last name, the same split curator registration uses.
 */
export const splitDisplayName = (displayName, current) => {
  const name = normalizeDisplayName(displayName);
  const firstName = normalizeDisplayName(current?.firstName);
  const lastName = normalizeDisplayName(current?.lastName);

  if (firstName && (name === firstName || name.startsWith(`${firstName} `))) {
    return { firstName, lastName: name.slice(firstName.length).trim() };
  }
  if (lastName && name.endsWith(` ${lastName}`)) {
    return { firstName: name.slice(0, -lastName.length).trim(), lastName };
  }
  const [firstWord = "", ...otherWords] = name.split(" ").filter(Boolean);
  return { firstName: firstWord, lastName: otherWords.join(" ") };
};
