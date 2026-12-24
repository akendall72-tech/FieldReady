// Customer and machine rules for the Customers & machines page. Pure functions, no page code, so
// they're tested on their own (tests/equipment-model.test.mjs). They follow the app's forms
// (CustomerFormView, MachineFormView, TechnologyConfigView in FieldReadyApp) and the database's
// rules (core schema plus migrations/…_equipment_on_website.sql), which have the final say.

import { isEmail } from "./people-model.js";
import { answeredByHeaders, optionsIn, usedOn } from "./options-model.js";

/** The equipment type of a header (the app's KnownOption.header). */
export const HEADER = "header";

export const FEATURE_STATES = [
  { value: "installed", label: "Installed" },
  { value: "notInstalled", label: "Not installed" },
  { value: "unknown", label: "Unknown" },
];

export const VERIFICATION = [
  { value: "verified", label: "Verified on machine" },
  { value: "unverified", label: "Not verified" },
  { value: "unknown", label: "Unknown" },
];

export const SUBSCRIPTION_SOURCES = [
  { value: "notVerified", label: "Not verified" },
  { value: "customerReported", label: "Customer reported" },
  { value: "fromDocument", label: "From customer account or document" },
  { value: "providerVerified", label: "Verified with provider" },
];

// ---------------------------------------------------------------- who may do what

const isStaff = (viewer) => viewer.role === "admin" || viewer.role === "employee";

/** Everyone on staff adds and edits at their own store; owners at every store, and a farm's staff at every location. */
export const canEdit = (viewer, storeId) =>
  viewer.role === "owner" || (isStaff(viewer) && (viewer.farm === true || storeId === viewer.location_id));

/** A customer login's own farm machine: customers add, change, and archive these (the database checks the same). */
export const customerOwns = (viewer, machine) =>
  viewer.role === "customer" && Boolean(viewer.customer_id) && machine?.customer_id === viewer.customer_id;

/** Archiving and deleting: owners anywhere, admins at their own store (a farm's admins at every location). */
export const canManage = (viewer, storeId) =>
  viewer.role === "owner" || (viewer.role === "admin" && (viewer.farm === true || storeId === viewer.location_id));

/** Stores a person can put a customer or machine in (plus the record's current store). */
export function storesFor(viewer, stores, current = null) {
  return stores.filter((store) => store.id === current || (store.active && canEdit(viewer, store.id)));
}

/** A machine's subscription sources: a farm has no customer to report one (one already saved stays). */
export const subscriptionSources = (farm, current = null) => (farm
  ? SUBSCRIPTION_SOURCES.filter((o) => o.value !== "customerReported" || o.value === current).map((o) => ({ ...o, label: FARM_SOURCES[o.value] ?? o.label }))
  : SUBSCRIPTION_SOURCES);
const FARM_SOURCES = { customerReported: "Reported by the farm", fromDocument: "From an account or document" };

/** A machine with a finalized inspection is permanent history: archive it instead. */
export const canDeleteMachine = (machine) => (machine.finalized ?? 0) === 0;

/**
 * A machine's finished inspections in words, weekly checks counted apart ("3 finished inspections ·
 * 2 weekly checks"); "" when there are none. `finalized` counts both (it decides deleting), `weekly`
 * the weekly checks among them.
 */
export function historyWords(machine, word = "finished") {
  const weekly = Math.max(machine.weekly ?? 0, 0);
  const inspections = Math.max((machine.finalized ?? 0) - weekly, 0);
  return [
    inspections ? `${inspections} ${word} ${inspections === 1 ? "inspection" : "inspections"}` : "",
    weekly ? `${weekly} weekly ${weekly === 1 ? "check" : "checks"}` : "",
  ].filter(Boolean).join(" · ");
}

/** Deleting a customer deletes their machines, so none may have finalized inspections. */
export const canDeleteCustomer = (customer, machines) =>
  machines.filter((m) => m.customer_id === customer.id).every(canDeleteMachine);

// ---------------------------------------------------------------- saving

export function customerProblems(customer) {
  const found = [];
  if (!String(customer.name ?? "").trim()) found.push("Enter the customer's name.");
  if (String(customer.email ?? "").trim() && !isEmail(customer.email)) found.push("Check the email address. It should look like name@example.com.");
  if (!customer.location_id) found.push("Choose a store.");
  return found;
}

export function machineProblems(machine, farm = false) {
  const found = [];
  if (!String(machine.manufacturer ?? "").trim() && !String(machine.model_name ?? "").trim()) found.push("Enter the manufacturer or model.");
  if (!farm && !machine.customer_id) found.push("Choose the customer.");
  if (!machine.location_id) found.push(farm ? "Choose a location." : "Choose a store.");
  const year = String(machine.model_year ?? "").trim();
  if (year && !/^(19|20)\d\d$/.test(year)) found.push("Enter the model year as four digits, or leave it blank.");
  return found;
}

/** Trimmed values in the shape the database takes. */
export function cleanCustomer(customer) {
  return {
    name: customer.name.trim(),
    phone: String(customer.phone ?? "").trim(),
    email: String(customer.email ?? "").trim().toLowerCase(),
    location_id: customer.location_id,
    // Offer emails (the website only; the app doesn't send this column, so it keeps what's saved).
    offer_emails: customer.offer_emails !== false,
  };
}

/** A machine as saved. `attached_to` (the machine a header is on) goes along only for a header. */
export function cleanMachine(machine, rows = []) {
  const year = String(machine.model_year ?? "").trim();
  const type = machine.equipment_type || "tractor";
  return {
    customer_id: machine.customer_id ?? null,
    location_id: machine.location_id,
    equipment_type: machine.equipment_type || "tractor",
    manufacturer: String(machine.manufacturer ?? "").trim(),
    model_name: String(machine.model_name ?? "").trim(),
    model_year: year ? Number(year) : null,
    serial_number: String(machine.serial_number ?? "").trim(),
    yard_location: String(machine.yard_location ?? "").trim(),
    guidance_system: machine.guidance_system || "other",
    guidance_software: machine.guidance_software || "unknown",
    steering: machine.steering || "unknown",
    correction: machine.correction || "unknown",
    details: cleanAnswers(rows, type, machine.details),
    attached_to: type === HEADER ? machine.attached_to || null : null,
  };
}

/**
 * A machine's answers as saved: answered questions only, dropping answers to questions that only
 * other equipment types ask (a question this page doesn't know is kept) and to those the headers
 * attached answer now. Typed answers are tidied.
 */
export function cleanAnswers(rows, type, details) {
  return Object.fromEntries(Object.entries(details ?? {}).filter(([question, answer]) => {
    if (!question || !String(answer ?? "").trim() || answeredByHeaders(question)) return false;
    const known = rows.find((row) => row.list === "machine_question" && row.value === question);
    return !known || usedOn(known).includes(type);
  }).map(([question, answer]) => [question,
    allowsTyped(rows, question) && isTypedAnswer(rows, question, answer) ? typedAnswer(rows, question, answer) : answer]));
}

// Typed answers (2026-12-24): a question whose `typed` setting is on takes an answer its list doesn't
// have. It's saved as the text itself, which the app, this page, and reports show as written. Mirrors
// the app's OptionCatalog (allowsTypedAnswer, isTyped, typedAnswer).

/** The longest answer someone may type. */
export const TYPED_ANSWER_LIMIT = 80;

/** Whether people may type an answer the question's list doesn't have. */
export const allowsTyped = (rows, question) =>
  rows.some((row) => row.list === "machine_question" && row.value === question && row.details?.typed === true);

/** Whether an answer was typed in: the question's list, hidden answers included, doesn't have it. */
export const isTypedAnswer = (rows, question, answer) => Boolean(String(answer ?? "").trim())
  && !optionsIn(rows, "machine_answer", question).some((row) => row.value === answer);

/** What a typed answer is saved as: the listed answer when it names one (ignoring case), else the tidied text. */
export function typedAnswer(rows, question, text) {
  const tidy = String(text ?? "").replace(/\s+/g, " ").trim();
  const same = (other) => other.toLowerCase() === tidy.toLowerCase();
  const listed = optionsIn(rows, "machine_answer", question).find((row) => row.active && (same(row.label) || same(row.value)));
  return listed ? listed.value : tidy.slice(0, TYPED_ANSWER_LIMIT).trim();
}

// ---------------------------------------------------------------- options

/** Whether machines of this type can carry guidance technology (the app's rule: tractors, unless the type says). */
export function canHaveGuidance(rows, type) {
  const row = rows.find((r) => r.list === "equipment_type" && r.value === type);
  return typeof row?.details?.guidance === "boolean" ? row.details.guidance : type === "tractor";
}

/** Whether machines of this type record Precision Planting products. */
export function hasPlanterTechnology(rows, type) {
  const row = rows.find((r) => r.list === "equipment_type" && r.value === type);
  return typeof row?.details?.planter === "boolean" ? row.details.planter : type === "planter";
}

/** The questions asked about a machine of this type, in order (plus `answered` ones that are hidden; never those the headers answer). */
export const questionsFor = (rows, type, answered = []) => {
  const shown = choices(rows, "machine_question", { equipmentType: type }).filter((row) => !answeredByHeaders(row.value));
  for (const value of answered) {
    const row = rows.find((r) => r.list === "machine_question" && r.value === value);
    if (row && !answeredByHeaders(value) && !shown.includes(row) && usedOn(row).includes(type)) shown.push(row);
  }
  return shown;
};

// ---------------------------------------------------------------- headers (2026-12-24)
// A combine's, windrower's, or forage harvester's header is a machine of its own (equipment type
// "header") with its own model, serial number, width, and options, on one machine at a time
// (machines.attached_to). Which types take one is their Uses headers setting. Mirrors the app
// (Engine/Headers.swift); the database takes a header off a machine it can't be on
// (migrations/20261224100000_headers.sql). Inspections choose the headers they cover in the app.

export const isHeader = (machine) => machine?.equipment_type === HEADER;

/** Whether headers attach to machines of this type. A header never takes one. */
export const usesHeaders = (rows, type) =>
  type !== HEADER && rows.find((r) => r.list === "equipment_type" && r.value === type)?.details?.usesHeaders === true;

const byName = (a, b) => machineName(a).localeCompare(machineName(b))
  || String(a.serial_number ?? "").localeCompare(String(b.serial_number ?? "")) || String(a.id).localeCompare(String(b.id));

/** The headers on a machine, by name (archived ones aren't used anymore). */
export const attachedHeaders = (machines, machine) =>
  machines.filter((m) => isHeader(m) && m.attached_to === machine?.id && !m.archived_at).sort(byName);

/** Two machines of the same customer, or both a farm's own (which have no customer). */
const sameFarm = (a, b) => (a?.customer_id ?? null) === (b?.customer_id ?? null);

/** The customer's (or farm's) headers that could go on this machine: those not on it already, unattached ones first. */
export const attachableHeaders = (machines, machine) => machines
  .filter((m) => isHeader(m) && sameFarm(m, machine) && m.attached_to !== machine.id && !m.archived_at)
  .sort((a, b) => Boolean(a.attached_to) - Boolean(b.attached_to) || byName(a, b));

/** The customer's (or farm's) machines a header can go on, plus the one it's on now. */
export const attachTargets = (rows, machines, header) => machines
  .filter((m) => !isHeader(m) && m.id !== header.id && sameFarm(m, header)
    && (m.id === header.attached_to || (usesHeaders(rows, m.equipment_type ?? "tractor") && !m.archived_at)))
  .sort(byName);

/** A header's answers shown wherever it's named in a line, in this order (the app's HeaderRules.summaryQuestions). */
const SUMMARY_QUESTIONS = ["headerType", "headerWidth", "headerRows"];

/** A header in a few words, "Corn head · 12 rows"; "" when nothing is answered. */
export const headerSummary = (rows, header) => SUMMARY_QUESTIONS
  .filter((question) => header?.details?.[question])
  .map((question) => answerLabel(rows, question, header.details[question])).join(" · ");

/** Where a header is, "On Gleaner S98", or "" when it isn't on a machine. */
export function attachedWords(machines, header) {
  if (!isHeader(header) || !header.attached_to) return "";
  const machine = machines.find((m) => m.id === header.attached_to);
  return `On ${machine ? machineName(machine) : "a machine at another store"}`;
}

/** Machines in the order lists show them: by name, each header right after the machine it's on. */
export function inListOrder(machines) {
  const shown = new Set(machines.map((m) => m.id));
  const under = (m) => isHeader(m) && shown.has(m.attached_to);
  return machines.filter((m) => !under(m)).sort(byName)
    .flatMap((m) => [m, ...machines.filter((h) => under(h) && h.attached_to === m.id).sort(byName)]);
}

// ---------------------------------------------------------------- service meters (SMU, 2026-12-04)
// Mirrors the app's MeterEntry, MeterReading, and MeterFormat (Engine/ServiceMeters.swift). A machine's
// latest readings are machines.meters: { meter: { value, readOn, note } }, a missing value with its reason.

/** How each unit is written after a number (the app's MeterUnit.title). */
export const UNIT_WORDS = { hours: "hours", miles: "miles", kilometers: "km", bales: "bales", cycles: "cycles", acres: "acres" };

/** The meters read on a machine of this type, in order (none: nothing to read). */
export const metersFor = (rows, type) => choices(rows, "service_meter", { equipmentType: type });

/** What a meter counts; hours when it's not set. */
export const meterUnit = (rows, meter) => {
  const unit = rows.find((row) => row.list === "service_meter" && row.value === meter)?.details?.unit;
  return UNIT_WORDS[unit] ? unit : "hours";
};

/** The typed number, kept to one decimal: commas and spaces ignored; null when it isn't a number of zero or more. */
export function meterNumber(text) {
  const cleaned = String(text ?? "").replace(/,/g, "").trim();
  if (!cleaned || !/^\d*\.?\d+$|^\d+\.$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 10) / 10 : null;
}

/** "1,240.5" */
export const formatMeterNumber = (value) => Number(value).toLocaleString("en-US", { maximumFractionDigits: 1 });

/** "1,240.5 hours", or "Couldn't be read: display blank". */
export function formatReading(reading, unit = "hours") {
  if (typeof reading?.value === "number") return `${formatMeterNumber(reading.value)} ${UNIT_WORDS[unit] ?? unit}`;
  const note = String(reading?.note ?? "").trim();
  return note ? `Couldn't be read: ${note}` : "Couldn't be read";
}

/**
 * What stops a reading being saved, in plain words, or null when it's ready. `entry` is { text, cantRead,
 * reason, confirmedLower }; `last` the meter's last reading. A number lower than the last needs
 * confirmedLower (a replaced meter); `lower` says so, so the page can offer the confirmation.
 */
export function meterProblem(entry, last, unit = "hours") {
  if (entry.cantRead) {
    const reason = String(entry.reason ?? "").trim();
    if (!reason) return { message: "Say why it can't be read." };
    if (reason.length > 200) return { message: "Keep the reason to 200 characters." };
    return null;
  }
  if (!String(entry.text ?? "").trim()) return { message: "Enter a reading, or tick Can't read it." };
  const number = meterNumber(entry.text);
  if (number === null) return { message: "Enter a number, like 1240.5." };
  if (typeof last?.value === "number" && number < last.value && !entry.confirmedLower) {
    return { lower: true, message: `This is lower than the last reading (${formatMeterNumber(last.value)} ${UNIT_WORDS[unit] ?? unit}). Confirm it's right, such as a replaced meter.` };
  }
  return null;
}

/** The reading to save for `day` ("2026-12-04"), or null until it's ready. */
export function meterReadingFrom(entry, last, day) {
  if (meterProblem(entry, last)) return null;
  if (entry.cantRead) return { value: null, readOn: day, note: String(entry.reason).trim() };
  return { value: meterNumber(entry.text), readOn: day };
}

/** A machine's readings with one meter's new reading, the others kept. */
export const withReading = (meters, meter, reading) => ({ ...(meters ?? {}), [meter]: reading });

/** A question's answers, in order, plus the current answer when it's hidden or unknown. */
export function answerChoices(rows, question, current = null) {
  const all = optionsIn(rows, "machine_answer", question);
  const shown = all.filter((row) => row.active);
  if (current && !shown.some((row) => row.value === current)) {
    shown.push(all.find((row) => row.value === current) ?? { list: "machine_answer", value: current, label: current, active: false, details: {} });
  }
  return shown;
}

/** An answer as people read it: its label, or the text itself when it was typed in. */
export const answerLabel = (rows, question, answer) =>
  optionsIn(rows, "machine_answer", question).find((row) => row.value === answer)?.label ?? answer;

/** Whether a guidance system is factory-integrated (its software and steering are built in). */
export const isFactoryIntegrated = (rows, system) =>
  rows.some((row) => row.list === "guidance_system" && row.value === system && row.details?.factoryIntegrated === true);

/** A factory-integrated system has factory steering; switching away from one clears it (as the app does). */
export function steeringFor(rows, system, steering) {
  if (isFactoryIntegrated(rows, system)) return "factoryIntegrated";
  return steering === "factoryIntegrated" ? "unknown" : steering;
}

/**
 * Whether guidance software belongs with a guidance system (the app's rule): its "Used with"
 * systems list it, or it lists none (Unknown, or a product added without the setting).
 */
export function softwareFits(rows, software, system) {
  const row = rows.find((r) => r.list === "guidance_software" && r.value === software);
  const systems = Array.isArray(row?.details?.systems) ? row.details.systems : [];
  return systems.length === 0 || systems.includes(system);
}

/** Guidance software for a picker: the products for this system, plus the current value so it still shows. */
export const softwareFor = (rows, system, current = null) =>
  choices(rows, "guidance_software", { current }).filter((row) => row.value === current || softwareFits(rows, row.value, system));

/** Switching guidance systems puts software that belongs to another system back to Unknown (as the app does). */
export const softwareAfterSystemChange = (rows, system, software) => (softwareFits(rows, software, system) ? software : "unknown");

/**
 * A list's options for a picker: active ones (for features and component types, only those used on
 * the machine's equipment type), plus the current value when it's hidden, so it still shows.
 */
export function choices(rows, list, { equipmentType = null, current = null } = {}) {
  const fits = (row) => row.active && (!equipmentType || !["feature", "component_kind", "machine_question", "service_meter", "maintenance_task"].includes(list) || usedOn(row).includes(equipmentType));
  const shown = optionsIn(rows, list).filter(fits);
  if (current && !shown.some((row) => row.value === current)) {
    const kept = optionsIn(rows, list).find((row) => row.value === current);
    shown.push(kept ?? { list, value: current, label: current, active: false, details: {} });
  }
  return shown;
}

export const labelFor = (rows, list, value) => rows.find((row) => row.list === list && row.value === value)?.label ?? value ?? "";

/** Component types that have a correction level (GNSS receivers). */
export const hasCorrectionLevel = (rows, kind) =>
  rows.some((row) => row.list === "component_kind" && row.value === kind && row.details?.correctionLevel === true);

// ---------------------------------------------------------------- GNSS receivers and subscriptions (2026-11-20)
// On aftermarket guidance a correction subscription belongs to a GNSS receiver, which can move to
// another of the customer's machines with its subscriptions; on factory guidance it stays with the
// machine. Mirrors the app (Machine.tiesSubscriptionsToReceivers, receiverMoveTargets,
// SubscriptionFormView.receiverRuleMet); the database keeps a tied subscription on its receiver's
// machine and refuses a move to another customer (migrations/20261120100000_subscription_receivers.sql).

/** Whether this machine's subscriptions belong to its GNSS receivers (aftermarket guidance). */
export const tiesSubscriptionsToReceivers = (rows, machine) =>
  canHaveGuidance(rows, machine?.equipment_type ?? "tractor") && !isFactoryIntegrated(rows, machine?.guidance_system);

/** A GNSS receiver: the only kind a subscription can be tied to (the database checks the same kind). */
export const isReceiver = (component) => component?.kind === "receiver";

/** A receiver in a line: "AG-25 · S/N 1234 · High (RTK)" (unknown parts left out). */
export function receiverSummary(rows, receiver) {
  const level = receiver?.correction_level && receiver.correction_level !== "unknown"
    ? labelFor(rows, "receiver_correction_level", receiver.correction_level) : null;
  return [
    String(receiver?.model_name ?? "").trim() || "GNSS receiver",
    String(receiver?.serial_number ?? "").trim() ? `S/N ${String(receiver.serial_number).trim()}` : null,
    level,
  ].filter(Boolean).join(" · ");
}

/** Where one of this machine's receivers can move: the same customer's (or farm's) other active machines that can have guidance, by name. */
export function receiverMoveTargets(rows, machines, machine) {
  if (!machine) return [];
  return machines
    .filter((m) => m.id !== machine.id && sameFarm(m, machine) && !m.archived_at && canHaveGuidance(rows, m.equipment_type ?? "tractor"))
    .sort((a, b) => machineName(a).localeCompare(machineName(b)) || String(a.id).localeCompare(String(b.id)));
}

/** What a subscription still needs before it's saved: on aftermarket guidance, its receiver. */
export function subscriptionProblems(rows, machine, subscription) {
  if (tiesSubscriptionsToReceivers(rows, machine) && !subscription?.component_id) return ["Choose the receiver this subscription belongs to."];
  return [];
}

/** "Move the AG-25 receiver and its 1 subscription from Fendt 724 to MF 7S.180?" */
export function moveQuestion(receiverName, subscriptions, from, to) {
  const count = subscriptions === 1 ? "its 1 subscription" : `its ${subscriptions} subscriptions`;
  return subscriptions
    ? `Move the ${receiverName} receiver and ${count} from ${from} to ${to}?`
    : `Move the ${receiverName} receiver from ${from} to ${to}?`;
}

/** Listed correction services for a correction type, grouped under their heading, in order. */
export function serviceGroups(rows, correctionType) {
  const groups = [];
  for (const row of optionsIn(rows, "correction_service", correctionType).filter((r) => r.active)) {
    const provider = row.details?.provider ?? "";
    const title = row.details?.group || provider;
    let group = groups.find((g) => g.title === title && g.provider === provider);
    if (!group) groups.push(group = { title, provider, services: [] });
    group.services.push(row.label);
  }
  return groups;
}

// ---------------------------------------------------------------- features

/**
 * What to save for a machine's features: updates to rows it has, inserts for kinds it doesn't
 * (never a second row for a kind), skipping anything unchanged. A kind with no row reads as
 * Unknown, so leaving it Unknown needs nothing saved.
 */
export function featureChanges(existing, desired) {
  const updates = [];
  const inserts = [];
  for (const [kind, state] of Object.entries(desired)) {
    const row = existing.find((f) => f.kind === kind);
    if (row) {
      if (row.state !== state) updates.push({ ...row, state });
    } else if (state !== "unknown") {
      inserts.push({ kind, state });
    }
  }
  return { updates, inserts };
}

/** The machine's state for each feature kind ("unknown" when it has no row). */
export const featureStates = (features) => Object.fromEntries(features.map((f) => [f.kind, f.state]));

// ---------------------------------------------------------------- display

export const machineName = (machine) =>
  [machine.manufacturer, machine.model_name].filter((part) => String(part ?? "").trim()).join(" ") || "Unnamed machine";

/** Customers matching a search (customer name, email, phone, or any of their machines). */
export function findCustomers(customers, machines, { search = "", store = "", archived = false } = {}) {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return customers
    .filter((c) => (archived || !c.archived_at) && (!store || c.location_id === store))
    .filter((c) => {
      const theirs = machines.filter((m) => m.customer_id === c.id);
      const text = [c.name, c.email, c.phone, ...theirs.flatMap((m) => [m.manufacturer, m.model_name, m.serial_number])].join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The group for a farm's machines without a location. */
export const NO_LOCATION = "none";

/**
 * A farm's machines by location, as the app's Equipment list has them (Engine/LocationGroups.swift: change
 * the two together). Every location in use is there even with no machines; one that's been turned off
 * shows only while it still has some; machines without one come last. Searching keeps the machines that
 * match, or every machine of a location whose name does, and leaves out the locations with none.
 */
export function locationGroups(machines, locations, { search = "", archived = false } = {}) {
  const wanted = search.trim().toLowerCase();
  const known = new Set(locations.map((location) => location.id));
  const shown = machines.filter((m) => archived || !m.archived_at);
  const at = (id) => shown.filter((m) => (known.has(m.location_id) ? m.location_id : NO_LOCATION) === id);
  const group = (id, name, location) => {
    const all = at(id);
    const named = Boolean(location) && name.toLowerCase().includes(wanted);
    const found = !wanted || named ? all
      : all.filter((m) => machineName(m).toLowerCase().includes(wanted) || String(m.serial_number ?? "").toLowerCase().includes(wanted));
    return !wanted || named || found.length ? { id, name, location, machines: inListOrder(found), total: all.length } : null;
  };
  return [
    ...locations.filter((location) => location.active || at(location.id).length)
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((location) => group(location.id, location.name, location)),
    at(NO_LOCATION).length ? group(NO_LOCATION, "No location yet", null) : null,
  ].filter(Boolean);
}

/**
 * Which customers show their machines and logins on the Customers & machines page: each is one line
 * until it's opened. While searching, the customers found are open; closing one lasts until the search
 * changes, and what was open before comes back when it's cleared. The app's Equipment list works the
 * same way (Engine/OpenCustomers.swift): change the two together. A farm's locations open the same way.
 */
export function openCustomers() {
  const opened = new Set();
  let closedInSearch = new Set();
  return {
    isOpen: (id, searching) => (searching ? !closedInSearch.has(id) : opened.has(id)),
    set(id, open, searching) {
      if (searching) {
        if (open) closedInSearch.delete(id);
        else closedInSearch.add(id);
      } else if (open) opened.add(id);
      else opened.delete(id);
    },
    searchChanged() { closedInSearch = new Set(); },
  };
}
