// Organization rules for the Organizations page, which only platform admins see. Pure functions, no
// page code, so they're tested on their own (tests/organizations-model.test.mjs). The `people`
// server function (supabase/functions/people in FieldReadyApp) has the final say.

import { isEmail, LEVELS, levelInfo, levelLabel } from "./people-model.js";

export { LEVELS, levelInfo, levelLabel };

const clean = (text) => String(text ?? "").trim();

/** A new organization's form: text fields, and its level as text ("1" to "5"). */
export const blankOrganization = () => ({ name: "", storeName: "", ownerName: "", ownerEmail: "", level: "1" });

/** Whether anything has been typed into a new organization's form (its level always has a value). */
export const formStarted = (form) => ["name", "storeName", "ownerName", "ownerEmail"].some((field) => clean(form[field]));

/** What stops a new organization from being created, in plain words. Empty when it can be. */
export function newOrganizationProblems(form, organizations = []) {
  const found = [];
  const name = clean(form.name);
  const email = clean(form.ownerEmail).toLowerCase();
  if (!name) found.push("Enter the dealer's name.");
  else if (organizations.some((o) => clean(o.name).toLowerCase() === name.toLowerCase())) found.push("An organization with that name already exists.");
  if (!clean(form.storeName)) found.push("Enter the first store's name.");
  if (!clean(form.ownerName)) found.push("Enter the owner's name.");
  if (!LEVELS.some((l) => String(l.level) === String(form.level ?? "1"))) found.push("Choose a level.");
  if (!isEmail(email)) found.push("Enter a valid email address for the owner.");
  else if (organizations.some((o) => o.owners.some((owner) => owner.email === email))) {
    found.push("That email already owns an organization. Each login belongs to one organization.");
  }
  return found;
}

/**
 * What stops renaming `organization` to `name` (the people function's renameOrganization checks the
 * same): empty when it can be saved. Its own name, even in other capitals, is fine.
 */
export function renameProblems(name, organization, organizations = []) {
  const wanted = clean(name);
  if (!wanted) return ["Enter the organization's name."];
  const taken = organizations.some((o) => o.id !== organization.id && clean(o.name).toLowerCase() === wanted.toLowerCase());
  return taken ? ["Another organization already has that name."] : [];
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/** "5 of 50 staff", "250 staff" (no limit), or "63 of 50 staff, over its level". */
export function staffLine(staff, limit) {
  if (limit === null || limit === undefined) return `${staff} staff`;
  return `${staff} of ${limit} staff${staff > limit ? ", over its level" : ""}`;
}

/** "Level 1 · 2 stores · 5 of 50 staff · 1 customer login": its level, stores in use, and people who can sign in. */
export function summary(organization) {
  const stores = organization.stores.filter((store) => store.active).length;
  const level = levelInfo(organization.level);
  return [
    `Level ${level.level}`,
    plural(stores, "store", "stores"),
    staffLine(organization.staff, organization.staffLimit === undefined ? level.limit : organization.staffLimit),
    plural(organization.customerLogins, "customer login", "customer logins"),
  ].join(" · ");
}

/** "3 staff logins and 1 customer login" ("3 staff logins" with none), for what deactivating or reactivating changes. */
export const loginCounts = (staff, customerLogins) => [
  plural(Number(staff ?? 0), "staff login", "staff logins"),
  Number(customerLogins ?? 0) ? plural(Number(customerLogins), "customer login", "customer logins") : "",
].filter(Boolean).join(" and ");

/** The list's order: organizations in use as they come, then deactivated ones. */
export const inListOrder = (organizations) =>
  [...organizations.filter((o) => !o.deactivatedAt), ...organizations.filter((o) => o.deactivatedAt)];

/** The smallest level that holds this many staff logins. */
export const levelFor = (staff) => LEVELS.find((l) => l.limit === null || staff <= l.limit).level;

/** Where an owner's sign-in stands. */
export function ownerStatus(owner) {
  if (!owner.active) return "Access off";
  if (owner.waiting) return "Hasn't chosen a password yet";
  return "Signed in";
}

/**
 * The message to send a new owner (or one sent a new password link) by hand, when the email didn't
 * go, with the website's address and guides worked out from `base`, the page's own address.
 */
export function handoverMessage({ kind, organizationName, ownerName, email, link }, base) {
  // The folder the page is in: drop any #page or ?query, then the file name.
  const site = String(base).replace(/[?#].*$/, "").replace(/[^/]*$/, "");
  const firstName = clean(ownerName).split(/\s+/)[0] || clean(ownerName);
  if (kind === "reset") {
    return [
      `Hi ${firstName},`,
      "",
      `Here's a link to choose a new password for your Field Status login (${email}, ${organizationName}). It works once:`,
      link,
    ].join("\n");
  }
  return [
    `Hi ${firstName},`,
    "",
    `Your Field Status organization, ${organizationName}, is ready, and you're its owner. Your login is ${email}.`,
    "",
    "1. Choose your password with this link (it works once):",
    `   ${link}`,
    `2. Sign in at ${site} with your email and that password.`,
    "3. Add your stores, people, and customers. Your option lists and forms are already loaded; change them to suit your shop.",
    "",
    "You can also sign in to the Field Status app with the same email and password.",
    "",
    `Admin Website Guide: ${site}admin-guide.html`,
    `Field Status Field Guide: ${site}guide.html`,
  ].join("\n");
}
