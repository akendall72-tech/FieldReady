// Maintenance and weekly checks on the website (2026-12-05). Pure functions, no page code, so they're
// tested on their own (tests/maintenance-model.test.mjs).
//
// Each machine has maintenance items ("Engine oil and filter, every 250 hours or 12 months") and a
// log of maintenance done (maintenance_records). An item's ring fills as the machine uses up its
// interval since it was last done: by its service meter, by months, or by whichever is closer to due.
// The app (Engine/Maintenance.swift) and the server (maintenance_due in
// 20261205100000_maintenance_and_weekly_checks.sql) follow the same rules: change them together.

import { formatMeterNumber, meterNumber, UNIT_WORDS } from "./equipment-model.js";

/** Due soon from this share of the interval; overdue from 1. */
export const DUE_SOON_AT = 0.9;

/** What the server accepts (the table checks in the migration; MaintenanceRules in the app). */
export const LIMITS = { name: 80, work: 1000, doneBy: 120, maxUnits: 10_000_000, minMonths: 1, maxMonths: 120, itemsPerRecord: 50 };

/** Weekly checks: problems this many days back are listed for the dealer. */
export const PROBLEM_DAYS = 14;

// ---------------------------------------------------------------- days ("2026-12-05", no time zones)

const parts = (day) => String(day).slice(0, 10).split("-").map(Number);
const dayNumber = (day) => {
  const [y, m, d] = parts(day);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};
const pad = (n) => String(n).padStart(2, "0");

/** Today on this computer's calendar. */
export function localDay(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Whole days from one day to another (negative when `to` is earlier). */
export const daysBetween = (from, to) => Math.round(dayNumber(to) - dayNumber(from));

/** The day `months` later; the 31st of a shorter month is its last day (as the app and Postgres do). */
export function addMonths(day, months) {
  const [y, m, d] = parts(day);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${pad(month + 1)}-${pad(Math.min(d, last))}`;
}

// ---------------------------------------------------------------- rings

const number = (value) => (value === null || value === undefined || value === "" ? null : Number.isFinite(Number(value)) ? Number(value) : null);

/**
 * How far along an item is. `lastOn` is a day, `lastValue` the meter reading then, `reading` the
 * machine's latest. Shares are null when they can't be worked out (no meter reading; no months).
 */
export function status({ everyUnits = null, everyMonths = null, lastOn, lastValue = null, reading = null, today }) {
  const units = number(everyUnits);
  const months = number(everyMonths);
  const last = number(lastValue);
  const now = number(reading);
  const result = { unitShare: null, dayShare: null, unitsLeft: null, dueOn: null, daysLeft: null };
  if (units !== null && units > 0 && last !== null && now !== null) {
    const used = Math.max(now - last, 0);
    result.unitShare = used / units;
    result.unitsLeft = units - used;
  }
  if (months !== null && months > 0 && lastOn) {
    const due = addMonths(lastOn, months);
    result.dayShare = Math.max(daysBetween(lastOn, today), 0) / Math.max(daysBetween(lastOn, due), 1);
    result.dueOn = due;
    result.daysLeft = daysBetween(today, due);
  }
  const shares = [result.unitShare, result.dayShare].filter((share) => share !== null);
  result.fraction = shares.length ? Math.max(...shares) : null;
  result.state = result.fraction === null ? "notStarted" : result.fraction >= 1 ? "overdue" : result.fraction >= DUE_SOON_AT ? "dueSoon" : "ok";
  result.fill = Math.min(Math.max(result.fraction ?? 0, 0), 1);
  // The meter leads the words when it's at least as close to due as the months.
  result.meterLeads = result.unitShare !== null && result.unitShare >= (result.dayShare ?? -1);
  return result;
}

/** Older first: by day, then when it was saved, then by id (the server's order). */
export function compareRecords(a, b) {
  if (a.done_on !== b.done_on) return a.done_on < b.done_on ? -1 : 1;
  const saved = String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
  if (saved) return saved;
  return String(a.id).toLowerCase() < String(b.id).toLowerCase() ? -1 : String(a.id).toLowerCase() > String(b.id).toLowerCase() ? 1 : 0;
}

const lists = (record, itemId) => Array.isArray(record.item_ids) && record.item_ids.some((id) => String(id).toLowerCase() === String(itemId).toLowerCase());

/** Records listing an item, newest first. */
export const historyOf = (item, records) => records.filter((record) => lists(record, item.id)).sort((a, b) => compareRecords(b, a));

/** When an item was last done and the reading then: the newest record listing it, else its start. */
export function lastDone(item, records) {
  const record = historyOf(item, records)[0];
  if (record) {
    const value = item.meter ? record.meters?.[item.meter]?.value : null;
    return { on: record.done_on, value: typeof value === "number" ? value : null, record };
  }
  return { on: item.start_on, value: number(item.start_value), record: null };
}

/** An item's ring on a machine (its meters) on a day. */
export function itemStatus(item, machine, records, today) {
  const last = lastDone(item, records);
  const reading = item.meter ? machine?.meters?.[item.meter]?.value : null;
  return status({
    everyUnits: item.meter ? item.every_units : null, everyMonths: item.every_months,
    lastOn: last.on, lastValue: last.value, reading: typeof reading === "number" ? reading : null, today,
  });
}

/** The items in order, then by name. */
export const sortedItems = (items) => [...items].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name));

// ---------------------------------------------------------------- words

const unitWord = (unit) => UNIT_WORDS[unit] ?? unit ?? "hours";

/** "Every 250 hours or 12 months". */
export function interval(everyUnits, everyMonths, unit = "hours") {
  const units = number(everyUnits) !== null ? `${formatMeterNumber(everyUnits)} ${unitWord(unit)}` : null;
  const months = number(everyMonths) !== null ? (Number(everyMonths) === 1 ? "month" : `${everyMonths} months`) : null;
  if (units && months) return `Every ${units} or ${months}`;
  if (units || months) return `Every ${units ?? months}`;
  return "No interval";
}

/** "3 days", "2 weeks", "5 months". */
export function span(days) {
  if (days < 14) return days === 1 ? "1 day" : `${days} days`;
  if (days < 60) return `${Math.round(days / 7)} weeks`;
  const months = Math.round(days / 30.4);
  return months === 1 ? "1 month" : `${months} months`;
}

/** The line under a ring: "50 hours left", "Due in 3 weeks", "Overdue by 15 hours". */
export function summary(result, unit = "hours", followsMeter = true) {
  if (result.state === "notStarted") return followsMeter ? "Read the meter to start tracking" : "Not tracked yet";
  if (result.meterLeads && result.unitsLeft !== null) {
    if (result.unitsLeft > 0) return `${formatMeterNumber(result.unitsLeft)} ${unitWord(unit)} left`;
    if (result.unitsLeft === 0) return "Due now";
    return `Overdue by ${formatMeterNumber(-result.unitsLeft)} ${unitWord(unit)}`;
  }
  if (result.daysLeft === null) return "";
  if (result.daysLeft > 0) return `Due in ${span(result.daysLeft)}`;
  if (result.daysLeft === 0) return "Due today";
  return `Overdue by ${span(-result.daysLeft)}`;
}

/** The ring's state in words (never color alone). */
export const STATE_WORDS = { notStarted: "Not started", ok: "OK", dueSoon: "Due soon", overdue: "Overdue" };

/** The state and the line under the ring together: "Due soon · 18 hours left", "Overdue by 25 hours". */
export function stateLine(result, unit = "hours", followsMeter = true) {
  const words = summary(result, unit, followsMeter);
  if (result.state === "notStarted" || result.state === "overdue" || !words) return words || STATE_WORDS[result.state];
  return `${STATE_WORDS[result.state]} · ${words}`;
}

/** "92%" in the middle of the ring; "!" past due. */
export const ringLabel = (result) => (result.state === "notStarted" ? "–" : result.state === "overdue" ? "!" : `${Math.round(result.fill * 100)}%`);

// ---------------------------------------------------------------- forms

/** A typed months value: a whole number, or null when empty; NaN when it isn't one. */
export function monthsFrom(text) {
  const cleaned = String(text ?? "").trim();
  if (!cleaned) return null;
  return /^\d+$/.test(cleaned) ? Number(cleaned) : NaN;
}

/** A typed number of zero or more to one decimal, or null when empty; NaN when it isn't one. */
export function unitsFrom(text) {
  if (!String(text ?? "").trim()) return null;
  return meterNumber(text) ?? NaN;
}

/**
 * What stops an item from being saved, in plain words, or null. `form` is
 * { name, meter, every_units, every_months, start_value } as typed (text).
 */
export function itemProblem(form) {
  const name = String(form.name ?? "").trim();
  if (!name) return "Give it a name.";
  if (name.length > LIMITS.name) return `Keep the name to ${LIMITS.name} characters.`;
  const units = form.meter ? unitsFrom(form.every_units) : null;
  const months = monthsFrom(form.every_months);
  if (Number.isNaN(units)) return "Enter how often as a number, like 250.";
  if (Number.isNaN(months)) return "Enter months as a whole number, like 12.";
  if (units !== null && (units <= 0 || units > LIMITS.maxUnits)) return "Enter how often, more than 0.";
  if (months !== null && (months < LIMITS.minMonths || months > LIMITS.maxMonths)) return "Months must be 1 to 120.";
  if (months === null && units === null) return form.meter ? "Enter how often: units, months, or both." : "Enter how many months between services.";
  if (form.meter && Number.isNaN(unitsFrom(form.start_value))) return "Enter the reading as a number.";
  return null;
}

/** The columns to save for an item from what was typed (after `itemProblem` passed). */
export function itemValues(form) {
  const meter = form.meter || null;
  return {
    name: String(form.name).trim(),
    task: form.task || null,
    meter,
    every_units: meter ? unitsFrom(form.every_units) : null,
    every_months: monthsFrom(form.every_months),
    start_on: form.start_on,
    start_value: meter ? unitsFrom(form.start_value) : null,
  };
}

/** What stops a record from being saved, or null. `form` is { item_ids, work, done_by, readings } as typed. */
export function recordProblem(form, meters = []) {
  for (const meter of meters) {
    if (Number.isNaN(unitsFrom(form.readings?.[meter.value]))) return `Enter the ${meter.label.toLowerCase()} reading as a number, or leave it empty.`;
  }
  const work = String(form.work ?? "").trim();
  const count = form.item_ids?.length ?? 0;
  if (!count && !work) return "Tick what was done, or describe it.";
  if (count > LIMITS.itemsPerRecord) return `Choose up to ${LIMITS.itemsPerRecord} items.`;
  if (work.length > LIMITS.work) return `Keep the description to ${LIMITS.work} characters.`;
  if (String(form.done_by ?? "").trim().length > LIMITS.doneBy) return `Keep the name to ${LIMITS.doneBy} characters.`;
  return null;
}

/** The readings typed on a record ({ engineHours: { value } }), empty ones left out. */
export function recordMeters(readings = {}) {
  const meters = {};
  for (const [meter, text] of Object.entries(readings)) {
    const value = unitsFrom(text);
    if (value !== null && !Number.isNaN(value)) meters[meter] = { value };
  }
  return meters;
}

/**
 * The machine's readings after a record's: a reading becomes the latest when its day is on or after
 * the latest reading's day and it's higher (an older or lower one is history). Null when nothing changes.
 */
export function latestAfter(machineMeters, readings, day) {
  const next = { ...(machineMeters ?? {}) };
  let changed = false;
  for (const [meter, reading] of Object.entries(readings)) {
    if (typeof reading?.value !== "number") continue;
    const last = next[meter];
    if (last?.readOn && last.readOn > day) continue;
    if (typeof last?.value === "number" && reading.value <= last.value) continue;
    next[meter] = { value: reading.value, readOn: day };
    changed = true;
  }
  return changed ? next : null;
}

/** The meter a new item from the dealer's list follows: its own if the machine has it, else the machine's first. */
export function meterFor(task, machineMeters) {
  const own = task?.details?.meter;
  if (own && machineMeters.includes(own)) return own;
  return machineMeters[0] ?? null;
}

/** A number setting from the dealer's list as form text ("" when there's none). */
export const settingText = (value) => (typeof value === "number" && Number.isFinite(value) ? String(value) : "");

/**
 * What adding an item from the dealer's list fills in on a machine of this type with these meters:
 * the type's default for it (name, meter, and intervals; the Maintenance page) when there is one,
 * else the item's name and meter with no interval, which comes from the operator's manual. null
 * when the list has no such item.
 */
export function startFromList(rows, type, value, machineMeters) {
  const task = rows.find((row) => row.list === "maintenance_task" && row.value === value);
  const preset = rows.find((row) => row.list === "maintenance_default" && row.active && row.parent_value === type && row.value === value);
  if (!preset) return task ? { name: task.label, meter: meterFor(task, machineMeters), every: "", months: "" } : null;
  const own = preset.details?.meter;
  const meter = own ? (machineMeters.includes(own) ? own : machineMeters[0] ?? null) : null;
  return { name: preset.label, meter, every: meter ? settingText(preset.details?.every) : "", months: settingText(preset.details?.months) };
}

// ---------------------------------------------------------------- weekly checks

/** "1 problem", "3 problems". */
export const problems = (count) => (count === 1 ? "1 problem" : `${count} problems`);

/** Whether a weekly check is due: checked within the last 30 days, but 7 or more days ago. */
export function weeklyDue(lastChecked, today) {
  if (!lastChecked) return false;
  const days = daysBetween(lastChecked, today);
  return days >= 7 && days <= 30;
}
