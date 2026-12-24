// Talking to the Field Status database. Every request runs as the signed-in person, so the same
// access rules as the app apply: the website can't do anything their role doesn't allow.

import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";
import { groupFilter } from "./activity-model.js";

// Loaded by index.html from vendor/ (this site's own copy), before this module runs.
const { createClient } = globalThis.supabase;

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

export class SaveConflict extends Error {}

/** Plain words for an error from the database or the network. */
export function describe(error) {
  if (!error) return "Something went wrong.";
  if (error.message === "Invalid login credentials") return "That email and password don't match.";
  // Access rules give a general message; the database's own checks explain themselves.
  if (error.code === "42501") return /row-level security/i.test(error.message ?? "") ? "Your access doesn't allow that." : error.message;
  if (error.code === "23514") return error.message;
  if (error.code === "23505") return "Someone else already started a draft. Reload to see it.";
  if (error instanceof TypeError || /fetch|network/i.test(error.message ?? "")) {
    return "Can't reach the server. Check your connection and try again.";
  }
  return error.message ?? String(error);
}

function unwrap({ data, error }) {
  if (error) throw error;
  return data;
}

export async function signIn(email, password) {
  unwrap(await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password }));
}

export async function signOut() {
  await supabase.auth.signOut();
}

/** The signed-in person's profile, or null if nobody has given this login access. */
export async function loadProfile(userId) {
  return unwrap(await supabase
    .from("profiles")
    .select("id, full_name, email, role, active, location_id, organization_id, customer_id, must_change_password, can_manage_promotions, can_edit_setup, can_manage_leads, can_edit_custom, organizations(name, kind), locations(name), customers!profiles_customer_fkey(name, location_id)")
    .eq("id", userId)
    .maybeSingle());
}

/**
 * Whether a login with its access off lost it because its whole organization is deactivated. False when
 * the check can't be made, such as before that column exists: it only decides what the page says.
 */
export async function organizationDeactivated(userId) {
  const { data, error } = await supabase.from("profiles").select("organization_paused").eq("id", userId).maybeSingle();
  return !error && data?.organization_paused === true;
}

/**
 * Whether this login may set up organizations (public.platform_admins). False when the check can't
 * be made, such as before that table exists, so signing in never depends on it.
 */
export async function isPlatformAdmin(userId) {
  const { data, error } = await supabase.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle();
  return !error && Boolean(data);
}

// ---------------------------------------------------------------- two-step sign-in

/** How this session signed in: { currentLevel, nextLevel } (aal1 = password, aal2 = code too). */
export async function assuranceLevel() {
  return unwrap(await supabase.auth.mfa.getAuthenticatorAssuranceLevel());
}

/** The person's authenticators: { all, totp } (totp lists only the verified ones). */
export async function listFactors() {
  return unwrap(await supabase.auth.mfa.listFactors());
}

/** Checks a code from the authenticator (signing in, or finishing a set-up). */
export async function verifyCode(factorId, code) {
  unwrap(await supabase.auth.mfa.challengeAndVerify({ factorId, code }));
}

/** Starts setting up an authenticator: { id, totp: { qr_code, secret, uri } }. */
export async function enrollAuthenticator() {
  return unwrap(await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Field Status", issuer: "Field Status" }));
}

/** Removes an authenticator (an unfinished set-up, or turning two-step off). */
export async function removeAuthenticator(factorId) {
  unwrap(await supabase.auth.mfa.unenroll({ factorId }));
}

/** Replaces a temporary password with the person's own, as the app does at a first sign-in. */
export async function chooseOwnPassword(profileId, password) {
  unwrap(await supabase.auth.updateUser({ password }));
  unwrap(await supabase.from("profiles").update({ must_change_password: false }).eq("id", profileId));
}

/** Every version of every checklist this person can see (owners and admins see drafts too). */
export async function loadChecklists() {
  return loadAll(() => supabase
    .from("inspection_templates")
    .select("id, organization_id, template_id, version, title, status, content, notes, updated_at, published_at, created_at, created_by")
    .order("created_at", { ascending: true })
    .order("id", { ascending: true }));
}

/** Every option (guidance systems, features, correction services…), hidden ones included. */
export async function loadOptionRows() {
  return loadAll(() => supabase
    .from("catalog_options")
    .select("id, organization_id, list, value, label, parent_value, sort_order, active, details, updated_at")
    .order("sort_order", { ascending: true })
    .order("id", { ascending: true }));
}

/** Option lists grouped by list name, in order. Hidden options are included (marked `active: false`). */
export async function loadOptions() {
  const lists = {};
  for (const row of await loadOptionRows()) (lists[row.list] ??= []).push(row);
  return lists;
}

const OPTION_COLUMNS = ["organization_id", "list", "value", "label", "parent_value", "sort_order", "active", "details"];
const pick = (row, columns) => Object.fromEntries(columns.map((column) => [column, row[column] ?? null]));

/**
 * Adds new options and saves edited ones. An edited option someone else saved since it was loaded
 * is skipped, and SaveConflict names them, so nobody's change is overwritten without them knowing.
 * Each saved row's `updated_at` is set to its new save time, so it can be saved again.
 */
export async function saveOptions(added, updated) {
  if (added.length) {
    const { error } = await supabase.from("catalog_options").insert(added.map((row) => pick(row, OPTION_COLUMNS)));
    if (error?.code === "23505") throw new Error("An option with that value already exists in the list. Reload to see it.");
    if (error) throw error;
  }
  const skipped = [];
  for (const row of updated) {
    const rows = unwrap(await supabase
      .from("catalog_options")
      .update(pick(row, ["label", "sort_order", "active", "details"]))
      .eq("id", row.id)
      .eq("updated_at", row.updated_at)
      .select("id, updated_at"));
    if (rows.length === 0) skipped.push(row.label);
    else row.updated_at = rows[0].updated_at;
  }
  if (skipped.length) {
    throw new SaveConflict(`Someone else changed ${skipped.map((label) => `“${label}”`).join(", ")} since you opened this page, so ${skipped.length === 1 ? "that change wasn't" : "those changes weren't"} saved.`);
  }
}

export async function createDraft(live, version, content) {
  return unwrap(await supabase
    .from("inspection_templates")
    .insert({
      organization_id: live.organization_id,
      template_id: live.template_id,
      version,
      title: content.title ?? live.title,
      status: "draft",
      content,
      notes: `Started from version ${live.version}.`,
    })
    .select()
    .single());
}

/**
 * Saves the draft unless someone else saved it since it was loaded (then throws SaveConflict,
 * so nobody's work is overwritten without them knowing).
 */
export async function saveDraft(draft, content) {
  const rows = unwrap(await supabase
    .from("inspection_templates")
    .update({ content, title: content.title ?? draft.title })
    .eq("id", draft.id)
    .eq("updated_at", draft.updated_at)
    .select());
  if (rows.length === 0) throw new SaveConflict("Someone else saved this draft since you opened it.");
  return rows[0];
}

export async function publishDraft(draft) {
  const rows = unwrap(await supabase
    .from("inspection_templates")
    .update({ status: "published", published_at: new Date().toISOString() })
    .eq("id", draft.id)
    .eq("updated_at", draft.updated_at)
    .select());
  if (rows.length === 0) throw new SaveConflict("The draft changed since you opened it.");
  return rows[0];
}

export async function discardDraft(draft) {
  unwrap(await supabase.from("inspection_templates").delete().eq("id", draft.id));
}

/** Starts a new checklist (Machine or Custom) as a draft of its first version. */
export async function createChecklist(organizationId, content) {
  const { error } = await supabase.from("inspection_templates").insert({
    organization_id: organizationId, template_id: content.id, version: content.version, title: content.title,
    status: "draft", content, notes: "",
  });
  if (error?.code === "23505") throw new Error("A checklist with that name already exists. Choose another name.");
  if (error) throw error;
}

/**
 * Retires a checklist (published → retired: phones stop offering it) or brings it back
 * (retired → published). Every version with the first status changes.
 */
export async function setChecklistStatus(templateId, from, to) {
  const rows = unwrap(await supabase.from("inspection_templates").update({ status: to })
    .eq("template_id", templateId).eq("status", from).select("id"));
  if (rows.length === 0) throw new Error("Nothing changed. Someone may have changed it already, or your access doesn't allow it.");
}

// ---------------------------------------------------------------- people and stores

/** Everyone this person may see (owners: everyone; admins: their store). */
export async function loadPeople() {
  return loadAll(() => supabase
    .from("profiles")
    .select("id, full_name, email, role, active, location_id, customer_id, must_change_password, can_manage_promotions, can_edit_setup, can_manage_leads, can_edit_custom, agri_barn_user, agri_barn_paused, updated_at, created_at")
    .order("full_name", { ascending: true })
    .order("id", { ascending: true }));
}

/** Invitations that haven't become logins (made before the website, or interrupted). */
export async function loadInvitations() {
  return loadAll(() => supabase
    .from("invitations")
    .select("email, full_name, role, location_id, customer_id, created_at")
    .order("created_at", { ascending: true })
    .order("email", { ascending: true }));
}

export async function loadStores() {
  return loadAll(() => supabase
    .from("locations")
    .select("id, name, active, created_at")
    .order("name", { ascending: true })
    .order("id", { ascending: true }));
}

/**
 * Saves changes to a person unless someone else saved them since they were loaded. Nothing changing
 * also means the access rules didn't allow it.
 */
export async function savePerson(person, changes) {
  const rows = unwrap(await supabase
    .from("profiles")
    .update(changes)
    .eq("id", person.id)
    .eq("updated_at", person.updated_at)
    .select("id"));
  if (rows.length === 0) throw new SaveConflict(`Someone else changed ${person.full_name || person.email} since you opened this page, or your access doesn't allow that change.`);
}

/** Requests (made in the app) to delete a login. Owners see everyone's; others only their own. */
export async function loadDeletionRequests() {
  return loadAll(() => supabase
    .from("account_deletion_requests")
    .select("id, profile_id, full_name, email, role, requested_at")
    .order("requested_at", { ascending: true })
    .order("id", { ascending: true }));
}

/** Declines a deletion request: the login stays. */
export async function declineDeletionRequest(id) {
  unwrap(await supabase.from("account_deletion_requests").delete().eq("id", id));
}

export async function cancelInvitation(email) {
  unwrap(await supabase.from("invitations").delete().eq("email", email));
}

/** Stores, which a farm calls locations (`word`, for what's said when the name is taken). */
export async function addStore(organizationId, name, word = "store") {
  const { error } = await supabase.from("locations").insert({ organization_id: organizationId, name: name.trim() });
  if (error?.code === "23505") throw new Error(`There's already a ${word} called “${name.trim()}”.`);
  if (error) throw error;
}

export async function saveStore(store, changes, word = "store") {
  const { error } = await supabase.from("locations").update(changes).eq("id", store.id);
  if (error?.code === "23505") throw new Error(`There's already a ${word} called “${changes.name}”.`);
  if (error) throw error;
}

// ---------------------------------------------------------------- Agri-Barn (…_agri_barn_link.sql)

/** The Agri-Barn company the organization is linked to, or null: not linked. */
export async function loadAgriBarnCompany(organizationId) {
  const row = unwrap(await supabase.from("organizations").select("agri_barn_company").eq("id", organizationId).maybeSingle());
  return row?.agri_barn_company ?? null;
}

/**
 * Agri-Barn's locations and the stores they go with, with names brought up to date from Agri-Barn (the
 * agri-barn server function asks it). Owners only.
 */
export async function loadAgriBarnLocations() {
  const { data, error } = await supabase.functions.invoke("agri-barn", { body: { action: "locations" } });
  if (!error) return data?.locations ?? [];
  const answer = await error.context?.json?.().catch(() => null);
  if (answer?.error) throw new Error(answer.error);
  if (error.context?.status === 404 || error.name === "FunctionsFetchError") {
    throw new Error("Couldn't reach the agri-barn server function. If it hasn't been deployed yet, deploy it in Supabase (see supabase/README.md in the app repository); otherwise check your connection.");
  }
  throw error;
}

/**
 * Pairs an Agri-Barn location with a store, or unpairs it (storeId null), through the agri-barn server
 * function, which moves the people there at once (unpaired, they're paused). Returns { moved, paused }.
 */
export async function pairAgriBarnLocation(key, storeId) {
  const { data, error } = await supabase.functions.invoke("agri-barn", { body: { action: "pair", key, storeId } });
  if (!error) return data ?? { moved: 0, paused: 0 };
  const answer = await error.context?.json?.().catch(() => null);
  if (answer?.error) throw new Error(answer.error);
  throw error;
}

/**
 * The `people` server function: creates logins and resets passwords (they need Supabase's secret
 * key, which only the function has). Returns its answer, or throws its plain-words error.
 */
export async function callPeople(action, payload) {
  const { data, error } = await supabase.functions.invoke("people", { body: { action, ...payload } });
  if (!error) return data;
  const answer = await error.context?.json?.().catch(() => null);
  if (answer?.error) throw new Error(answer.error);
  if (error.context?.status === 404 || error.name === "FunctionsFetchError") {
    throw new Error("Couldn't reach the people server function. If it hasn't been deployed yet, deploy it in Supabase (see supabase/README.md in the app repository); otherwise check your connection.");
  }
  throw error;
}

/**
 * The signed-in person's organization: its level, staff login limit (null: none), and staff logins
 * in use (public.staff_allowance), as { level, staff_limit, used }. Null when it can't be read, such
 * as before the organization levels migration, so People & stores never depends on it.
 */
export async function loadStaffAllowance() {
  const { data, error } = await supabase.rpc("staff_allowance");
  if (error) return null;
  return (Array.isArray(data) ? data[0] : data) ?? null;
}

/** Whether customer logins can do inspections in the app (the organization's switch, on by default). */
export async function loadCustomerInspections(organizationId) {
  const row = unwrap(await supabase.from("organizations").select("customer_inspections").eq("id", organizationId).maybeSingle());
  return row?.customer_inspections !== false;
}

/** Owners turn customer inspections on or off for their organization. */
export async function saveCustomerInspections(organizationId, on) {
  const rows = unwrap(await supabase.from("organizations").update({ customer_inspections: on }).eq("id", organizationId).select("id"));
  if (!rows.length) throw new Error("That wasn't saved. Only owners can change it.");
}

/** The people server function this website expects: its VERSION (supabase/functions/people/index.ts). */
export const EXPECTED_FUNCTION_VERSION = "2026-12-25";

/** The deployed people function's version, or null when it predates the version check. */
export async function functionVersion() {
  try {
    return (await callPeople("version", {}))?.version ?? null;
  } catch (error) {
    if (/unknown action/i.test(error?.message ?? "")) return null;
    throw error;
  }
}

// ---------------------------------------------------------------- promotions

/** The `offers` server function this website expects: its VERSION (supabase/functions/offers/index.ts). */
export const EXPECTED_OFFERS_VERSION = "2026-12-05";

/** The deployed offers function's version, or null when it isn't deployed (or predates the check). */
export async function offersFunctionVersion() {
  const { data, error } = await supabase.functions.invoke("offers", { body: { action: "version" } });
  if (!error) return data?.version ?? null;
  if (error.context?.status === 404 || error.name === "FunctionsFetchError" || error.name === "FunctionsHttpError") return null;
  throw error;
}

/**
 * For a running offer: farms it fits that would get the email now, that had it, that have no email,
 * and that said no to offer emails (owners and promotions managers; offer_email_summary).
 */
export async function offerEmailSummary(promotionId) {
  const rows = unwrap(await supabase.rpc("offer_email_summary", { promotion: promotionId }));
  const row = Array.isArray(rows) ? rows[0] : rows;
  return { ready: row?.ready ?? 0, emailed: row?.emailed ?? 0, noEmail: row?.no_email ?? 0, optedOut: row?.opted_out ?? 0 };
}

/** Emails a running offer to the farms it fits that haven't had it (the offers server function). */
export async function emailOffer(promotionId) {
  const { data, error } = await supabase.functions.invoke("offers", { body: { action: "emailOffer", promotionId } });
  if (!error) return data;
  const answer = await error.context?.json?.().catch(() => null);
  if (answer?.error) throw new Error(answer.error);
  if (error.context?.status === 404 || error.name === "FunctionsFetchError") {
    throw new Error("Couldn't reach the offers server function. Check your connection, or ask Prime Theory Labs to deploy it.");
  }
  throw error;
}

/** The organization's mailing address, printed at the foot of offer emails. */
export async function loadMailingAddress(organizationId) {
  const row = unwrap(await supabase.from("organizations").select("mailing_address").eq("id", organizationId).maybeSingle());
  return row?.mailing_address ?? "";
}

/** Owners set the mailing address. */
export async function saveMailingAddress(organizationId, address) {
  const rows = unwrap(await supabase.from("organizations").update({ mailing_address: address }).eq("id", organizationId).select("id"));
  if (!rows.length) throw new Error("That wasn't saved. Only owners can change it.");
}

/**
 * The organization's own names for its kinds of store contact (organizations.contact_titles), or {}
 * when it has none or they can't be read (before the contact titles migration).
 */
export async function loadContactTitles(organizationId) {
  const { data, error } = await supabase.from("organizations").select("contact_titles").eq("id", organizationId).maybeSingle();
  if (error) return {};
  return data?.contact_titles ?? {};
}

/** Owners name the kinds of store contact: only non-blank names are kept (a blank one goes back to the standard name). */
export async function saveContactTitles(organizationId, titles) {
  const rows = unwrap(await supabase.from("organizations").update({ contact_titles: titles }).eq("id", organizationId).select("id"));
  if (!rows.length) throw new Error("That wasn't saved. Only owners can change it.");
}

/** Every offer in the organization (staff read them all; customers never do). */
export async function loadPromotions() {
  return loadAll(() => supabase.from("promotions").select("*").order("created_at", { ascending: false }).order("id", { ascending: true }));
}

/** Saves a draft (or adds a new one); returns the saved offer. */
export async function savePromotion(organizationId, offer, values) {
  const query = offer.id
    ? supabase.from("promotions").update(values).eq("id", offer.id).select("*")
    : supabase.from("promotions").insert({ ...values, organization_id: organizationId }).select("*");
  const rows = unwrap(await query);
  if (!rows.length) throw new Error("That wasn't saved. Only owners and promotions managers can change offers.");
  return rows[0];
}

/** Publishes a draft ("live") or stops a published offer ("stopped"). */
export async function setPromotionStatus(id, status) {
  const rows = unwrap(await supabase.from("promotions").update({ status }).eq("id", id).select("id"));
  if (!rows.length) throw new Error("That wasn't saved. Only owners and promotions managers can change offers.");
}

export async function deletePromotion(id) {
  const rows = unwrap(await supabase.from("promotions").delete().eq("id", id).select("id"));
  if (!rows.length) throw new Error("Only drafts can be deleted.");
}

/** The customers and machines these conditions reach now ("See who"). */
/** The first `limit` machines conditions reach today (for See who; the count comes from offerAudienceSummary). */
export async function offerAudience(rules, stores, limit = 500) {
  return unwrap(await supabase.rpc("offer_audience", { rules, stores: stores ?? [] }).range(0, limit - 1));
}

/** How many customers and machines conditions reach today, counted on the server: { customers, machines }. */
export async function offerAudienceSummary(rules, stores) {
  const rows = unwrap(await supabase.rpc("offer_audience_summary", { rules, stores: stores ?? [] }));
  return rows?.[0] ?? { customers: 0, machines: 0 };
}

/** Customers the offer editor can choose: every store's for owners and promotions managers, else your store's. */
export async function offerCustomers() {
  return loadAll(() => supabase.rpc("offer_customers"));
}

/** Each offer's results (seen, interested, not now, sold), counted on the server from the responses this person may see. */
export async function loadOfferResults() {
  return loadAll(() => supabase.rpc("offer_results"));
}

/** Leads with the customer's details, newest first (owners and promotions managers: every store). */
export async function loadLeads() {
  return loadAll(() => supabase.rpc("promotion_leads"));
}

export async function saveLead(id, changes) {
  const rows = unwrap(await supabase.from("promotion_responses").update(changes).eq("id", id).select("id"));
  if (!rows.length) throw new Error("That wasn't saved. Your access may not include that store.");
}

// ---------------------------------------------------------------- dashboard (owners, admins, customers)
// The database's dashboard functions (migrations/20261119100000_dashboards.sql) run as the signed-in
// person, so a customer gets their farm, an admin their store, an owner every store (or `stores`).

/** The dashboard's numbers, counted on the server from the person's own date (YYYY-MM-DD). */
export async function loadDashboardSummary(stores, today) {
  const rows = unwrap(await supabase.rpc("dashboard_summary", { stores: stores ?? [], today }));
  return rows?.[0] ?? null;
}

const inspectionArgs = ({ stores, byCustomer = null, machine = null, latestOnly = false, notReady = false } = {}) =>
  ({ stores: stores ?? [], by_customer: byCustomer, machine, latest_only: latestOnly, not_ready: notReady });

/** Finished inspections, newest first: rows `from` to `to` (a page), for these filters. */
export async function loadDashboardInspections(filters, from, to) {
  return unwrap(await supabase.rpc("dashboard_inspections", inspectionArgs(filters)).range(from, to));
}

/** Every finished inspection for these filters (a customer's own, which are few). */
export async function loadAllDashboardInspections(filters) {
  return loadAll(() => supabase.rpc("dashboard_inspections", inspectionArgs(filters)));
}

/** What these inspections found (result, failed and recommended checks, report), by inspection id. */
export async function loadInspectionDetails(ids) {
  const details = new Map();
  for (let start = 0; start < ids.length; start += 100) {
    const rows = unwrap(await supabase.rpc("inspection_details", { inspections: ids.slice(start, start + 100) }));
    for (const row of rows ?? []) details.set(row.inspection_id, row);
  }
  return details;
}

/** Subscriptions on active machines by renewal date: rows `from` to `to`, only those due by `until` when given. */
export async function loadDashboardSubscriptions({ stores, until = null } = {}, from, to) {
  return unwrap(await supabase.rpc("dashboard_subscriptions", { stores: stores ?? [], until }).range(from, to));
}

/** Every subscription on active machines (a customer's own, which are few). */
export async function loadAllDashboardSubscriptions({ stores, until = null } = {}) {
  return loadAll(() => supabase.rpc("dashboard_subscriptions", { stores: stores ?? [], until }));
}

/** A finished inspection's report PDF (a path from inspection_details), as a file to save. */
export async function downloadReport(path) {
  return unwrap(await supabase.storage.from("inspection-files").download(path));
}

// ---------------------------------------------------------------- activity log (owners)

/** The organization's activity, newest first: up to `limit` entries older than entry `before` (an id), for one filter. */
export async function loadActivity({ group = "all", before, limit = 100 } = {}) {
  let query = supabase.from("activity_log").select("id, at, actor_name, action, subject, details")
    .order("id", { ascending: false }).limit(limit);
  const filter = groupFilter(group);
  if (filter) query = query.or(filter);
  if (before) query = query.lt("id", before);
  return unwrap(await query);
}

// ---------------------------------------------------------------- customers and store contacts

/**
 * Every row of a query, page by page until an empty page (the server may cap how many rows one
 * answer holds). `query` builds the query fresh for each page.
 */
async function loadAll(query, pageSize = 500) {
  const rows = [];
  while (true) {
    const page = unwrap(await query().range(rows.length, rows.length + pageSize - 1));
    if (page.length === 0) return rows;
    rows.push(...page);
  }
}

/** Customers this person may see (owners: everyone; staff: their store). */
export async function loadCustomers() {
  return loadAll(() => supabase
    .from("customers")
    .select("id, organization_id, name, email, phone, location_id, archived_at, offer_emails, updated_at")
    .order("name", { ascending: true })
    .order("id", { ascending: true }));
}

/** Every store's contacts for customers. */
export async function loadContacts() {
  return loadAll(() => supabase
    .from("store_contacts")
    .select("id, organization_id, location_id, role, name, phone, email, sort_order, updated_at")
    .order("sort_order", { ascending: true })
    .order("id", { ascending: true }));
}

const CONTACT_COLUMNS = ["organization_id", "location_id", "role", "name", "phone", "email", "sort_order"];

/** Adds a contact (no id yet) or saves changes to one. */
export async function saveContact(contact) {
  const values = Object.fromEntries(CONTACT_COLUMNS.map((column) => [column, contact[column] ?? ""]));
  values.name = String(values.name).trim();
  values.phone = String(values.phone).trim();
  values.email = String(values.email).trim().toLowerCase();
  const query = contact.id
    ? supabase.from("store_contacts").update(values).eq("id", contact.id).select("id")
    : supabase.from("store_contacts").insert(values).select("id");
  const rows = unwrap(await query);
  if (rows.length === 0) throw new Error("Your access doesn't allow changing that store's contacts.");
}

export async function deleteContact(id) {
  unwrap(await supabase.from("store_contacts").delete().eq("id", id));
}

// ---------------------------------------------------------------- customers and machines

const MACHINE_LIST_COLUMNS = "id, organization_id, customer_id, location_id, equipment_type, manufacturer, model_name, model_year, serial_number, details, attached_to, archived_at, customer_changed, updated_at";

/** Every machine this person may see, with how many finalized inspections each has. */
export async function loadMachines() {
  return (await loadAll(() => supabase
    .from("machines")
    .select(`${MACHINE_LIST_COLUMNS}, finalized:inspections(count), weekly:inspections(count)`)
    .eq("finalized.status", "finalized")
    .eq("weekly.status", "finalized")
    .eq("weekly.kind", "weekly")
    .order("manufacturer", { ascending: true })
    .order("id", { ascending: true })))
    .map(withCounts);
}

/** One machine with its components, features, subscriptions, and maintenance. */
export async function loadMachine(id) {
  const machine = unwrap(await supabase
    .from("machines")
    .select("*, finalized:inspections(count), weekly:inspections(count), technology_components(*), installed_features(*), correction_subscriptions(*), maintenance_items(*), maintenance_records(*)")
    .eq("id", id)
    .eq("finalized.status", "finalized")
    .eq("weekly.status", "finalized")
    .eq("weekly.kind", "weekly")
    .maybeSingle());
  if (!machine) throw new Error("That machine isn't there any more, or your access doesn't include it.");
  return withCounts(machine);
}

/** A machine row's embedded counts as numbers: finalized inspections (weekly checks included) and weekly checks. */
function withCounts(machine) {
  return { ...machine, finalized: machine.finalized?.[0]?.count ?? 0, weekly: machine.weekly?.[0]?.count ?? 0 };
}

/** Plain words for a refused delete: finalized inspections are permanent records. */
function explainDelete(error, what) {
  if (error?.code === "23503") return new Error(`This ${what} has finalized inspections, so it can't be deleted. Archive it instead.`);
  return error;
}

/**
 * Adds a record (no id yet) or saves changes to one, unless someone else saved it since it was
 * loaded (SaveConflict). Returns the saved row.
 */
async function saveRecord(table, record, values, label) {
  if (!record.id) {
    const { data, error } = await supabase.from(table).insert({ id: crypto.randomUUID(), organization_id: record.organization_id, ...values }).select().single();
    if (error) throw error;
    return data;
  }
  const rows = unwrap(await supabase.from(table).update(values).eq("id", record.id).eq("updated_at", record.updated_at).select());
  if (rows.length === 0) throw new SaveConflict(`Someone else changed ${label} since you opened it, or your access doesn't allow that change.`);
  return rows[0];
}

export const saveCustomer = (customer, values) => saveRecord("customers", customer, values, customer.name || "this customer");
export const saveMachine = (machine, values) => saveRecord("machines", machine, values, "this machine");

/** Archives (or brings back) a customer or machine. Only owners and admins can; for others the server keeps the date as it was. */
/**
 * Marks a machine the customer added or changed as checked by staff (the server clears the mark
 * for staff; anything else about the machine stays as it is).
 */
/**
 * A machine's service meter readings (machines.meters, …_service_meters.sql), unless someone else saved
 * the machine since it was loaded. They don't count as a change for the Changed by the customer mark.
 */
export async function saveMeters(machine, meters) {
  const rows = unwrap(await supabase.from("machines").update({ meters })
    .eq("id", machine.id).eq("updated_at", machine.updated_at).select("id"));
  if (rows.length === 0) throw new SaveConflict("Someone else changed this machine since you opened it.");
}

/** Puts a header on a machine (taking it off the one it was on), or takes it off with null. */
export async function attachHeader(headerId, machineId) {
  const rows = unwrap(await supabase.from("machines").update({ attached_to: machineId }).eq("id", headerId).select("id, attached_to"));
  if (rows.length === 0) throw new Error("That wasn't saved. Your access may not allow it.");
  if ((rows[0].attached_to ?? null) !== (machineId ?? null)) throw new Error("That header can't go on this machine. Both have to belong to the same customer.");
}

/** Finished inspections of machines this header was inspected with, newest first. */
export async function loadHeaderInspections(headerId) {
  return loadAll(() => supabase
    .from("inspections")
    .select("id, machine_id, finalized_at, technician_name, done_by_customer")
    .contains("header_ids", JSON.stringify([headerId]))
    .eq("status", "finalized")
    .order("finalized_at", { ascending: false })
    .order("id", { ascending: true }));
}

export async function markChecked(machine) {
  const rows = unwrap(await supabase.from("machines").update({ customer_changed: false })
    .eq("id", machine.id).eq("updated_at", machine.updated_at).select("id, customer_changed"));
  if (rows.length === 0) throw new SaveConflict("Someone else changed this machine since you opened it.");
}

export async function setArchived(table, record, archived) {
  const rows = unwrap(await supabase.from(table).update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", record.id).eq("updated_at", record.updated_at).select("id, archived_at"));
  if (rows.length === 0) throw new SaveConflict("Someone else changed this since you opened it.");
  if (Boolean(rows[0].archived_at) !== archived) throw new Error("Only owners, and admins at this store, can archive or bring back.");
}

async function deleteRecord(table, id, what) {
  const { data, error } = await supabase.from(table).delete().eq("id", id).select("id");
  if (error) throw explainDelete(error, what);
  if (!data?.length) throw new Error(`The ${what} wasn't deleted. Your access may not allow it.`);
}

/**
 * Draft inspections go first, as the app does it: the server keeps a machine while any inspection
 * points to it. Finalized ones stay, so the delete that follows is refused if there are any.
 */
async function deleteDrafts(machineIds) {
  if (machineIds.length) unwrap(await supabase.from("inspections").delete().in("machine_id", machineIds).eq("status", "draft"));
}

export async function deleteCustomer(id) {
  const machines = unwrap(await supabase.from("machines").select("id").eq("customer_id", id));
  await deleteDrafts(machines.map((machine) => machine.id));
  await deleteRecord("customers", id, "customer");
}

export async function deleteMachine(id) {
  await deleteDrafts([id]);
  await deleteRecord("machines", id, "machine");
}

const COMPONENT_COLUMNS = ["kind", "model_name", "serial_number", "firmware_version", "correction_level", "verification", "notes"];
const SUBSCRIPTION_COLUMNS = ["provider", "service_name", "correction_type", "account_reference", "expiration_date", "source", "checked_on", "notes", "component_id"];

async function saveChild(table, columns, machineId, row) {
  const values = Object.fromEntries(columns.map((column) => [column, row[column] ?? null]));
  const query = row.id
    ? supabase.from(table).update(values).eq("id", row.id).select("id")
    : supabase.from(table).insert({ id: crypto.randomUUID(), machine_id: machineId, ...values }).select("id");
  const rows = unwrap(await query);
  if (rows.length === 0) throw new Error("That wasn't saved. Your access may not allow it.");
}

export const saveComponent = (machineId, component) => saveChild("technology_components", COMPONENT_COLUMNS, machineId, component);
export const saveSubscription = (machineId, subscription) => saveChild("correction_subscriptions", SUBSCRIPTION_COLUMNS, machineId, subscription);
export const deleteComponent = (id) => deleteRecord("technology_components", id, "component");

/**
 * Moves a GNSS receiver to another of the customer's machines. The database takes its tied
 * subscriptions along, refuses another customer's machine, and records the move in the activity log.
 */
export async function moveComponent(id, machineId) {
  const rows = unwrap(await supabase.from("technology_components").update({ machine_id: machineId }).eq("id", id).select("id"));
  if (rows.length === 0) throw new Error("The receiver wasn't moved. Your access may not allow it.");
}

/** A customer's machines, or with null a farm's own (to move a receiver or attach a header between), oldest first. */
export async function loadCustomerMachines(customerId) {
  const theirs = (query) => (customerId === null ? query.is("customer_id", null) : query.eq("customer_id", customerId));
  return loadAll(() => theirs(supabase
    .from("machines")
    .select("id, customer_id, location_id, manufacturer, model_name, model_year, serial_number, equipment_type, guidance_system, details, attached_to, archived_at"))
    .order("created_at", { ascending: true })
    .order("id", { ascending: true }));
}
export const deleteSubscription = (id) => deleteRecord("correction_subscriptions", id, "subscription");

// ---------------------------------------------------------------- maintenance and weekly checks (2026-12-05)

const MAINTENANCE_ITEM_COLUMNS = ["name", "task", "meter", "every_units", "every_months", "start_on", "start_value", "sort_order"];
/** by_dealer is set by the database from who saved it. */
const MAINTENANCE_RECORD_COLUMNS = ["done_on", "meters", "item_ids", "work", "done_by"];

export const saveMaintenanceItem = (machineId, item) => saveChild("maintenance_items", MAINTENANCE_ITEM_COLUMNS, machineId, item);
export const deleteMaintenanceItem = (id) => deleteRecord("maintenance_items", id, "maintenance item");
export const saveMaintenanceRecord = (machineId, record) => saveChild("maintenance_records", MAINTENANCE_RECORD_COLUMNS, machineId, record);
export const deleteMaintenanceRecord = (id) => deleteRecord("maintenance_records", id, "maintenance entry");

/** A machine's finished weekly checks, newest first, with the checks that found a problem. */
export async function loadWeeklyChecks(machineId, limit = 6) {
  return unwrap(await supabase
    .from("inspections")
    .select("id, finalized_at, technician_name, done_by_customer, problems:inspection_items(title, notes, sort_order)")
    .eq("machine_id", machineId)
    .eq("kind", "weekly")
    .eq("status", "finalized")
    .in("problems.result", ["fail", "needsDiagnosis"])
    .eq("problems.resolved", false)
    .order("finalized_at", { ascending: false })
    .order("id", { ascending: true })
    .range(0, limit - 1));
}

/** Maintenance items due soon or overdue on the machines this person sees (maintenance_due), most overdue first. */
export async function loadMaintenanceDue(stores, today) {
  return loadAll(() => supabase.rpc("maintenance_due", { stores: stores ?? [], today }));
}

/** Finished weekly checks that found a problem in the last `days` days (weekly_problems), newest first. */
export async function loadWeeklyProblems(stores, today, days = 14) {
  return loadAll(() => supabase.rpc("weekly_problems", { stores: stores ?? [], days, today }));
}

/** Saves feature states as updates to existing rows and inserts for new kinds (see equipment-model featureChanges). */
export async function saveFeatures(machineId, { updates, inserts }) {
  for (const feature of updates) {
    unwrap(await supabase.from("installed_features").update({ state: feature.state }).eq("id", feature.id).select("id"));
  }
  if (inserts.length) {
    unwrap(await supabase.from("installed_features")
      .insert(inserts.map((feature) => ({ id: crypto.randomUUID(), machine_id: machineId, kind: feature.kind, state: feature.state }))));
  }
}
