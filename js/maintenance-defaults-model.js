// Maintenance defaults (2026-12-05): the maintenance items each type of machine starts with, set on
// the Maintenance page by owners and the staff they let edit forms and options. Pure functions, no
// page code, so they're tested on their own (tests/maintenance-defaults-model.test.mjs).
//
// Each default is an option in the list `maintenance_default` (catalog_options) under its equipment
// type (parent_value). Its value is the maintenance item (a `maintenance_task` value: new names are
// added to that list too, so farms find them under Add Item), its label the item's name, and its
// details the rest: meter, every (units of the meter), months, and answers ({question: [answers]},
// which machines of the type get it, like a checklist check's "applies to"). The database copies
// defaults onto machines and keeps untouched copies in step (migration 20261205110000; its
// private.check_maintenance_default is `defaultProblem` in options-model.js).

import { answeredByHeaders, optionsIn, usedOn, newValue, numberSetting, defaultProblem } from "./options-model.js";
import { UNIT_WORDS, formatMeterNumber } from "./equipment-model.js";

export const LIST = "maintenance_default";
export const NAME_LIMIT = 80;

const active = (row) => row.active;
const unitOf = (rows, meter) => rows.find((row) => row.list === "service_meter" && row.value === meter)?.details?.unit ?? "hours";

/** The active defaults for a type, in order. */
export const defaultsFor = (rows, type) => optionsIn(rows, LIST, type).filter(active);

/** The machine types to choose from: active ones, then hidden ones that still have defaults; each with its count. */
export function types(rows) {
  return optionsIn(rows, "equipment_type")
    .map((row) => ({ value: row.value, label: row.label, active: row.active, count: defaultsFor(rows, row.value).length }))
    .filter((type) => type.active || type.count > 0);
}

/** The service meters read on a type, in order. */
export const metersFor = (rows, type) => optionsIn(rows, "service_meter").filter((row) => active(row) && usedOn(row).includes(type));

/** The questions asked about a type of machine, each with its answers (not those its headers answer: no machine stores them). */
export function questionsFor(rows, type) {
  return optionsIn(rows, "machine_question")
    .filter((row) => active(row) && usedOn(row).includes(type) && !answeredByHeaders(row.value))
    .map((question) => ({
      value: question.value,
      label: question.label,
      answers: optionsIn(rows, "machine_answer", question.value).filter(active).map((a) => ({ value: a.value, label: a.label })),
    }))
    .filter((question) => question.answers.length > 0);
}

/** Items from the Maintenance items list a type can start with: used on it, active, not a default for it already. */
export function taskChoices(rows, type) {
  const taken = new Set(defaultsFor(rows, type).map((row) => row.value));
  return optionsIn(rows, "maintenance_task").filter((row) => active(row) && usedOn(row).includes(type) && !taken.has(row.value));
}

// ---------------------------------------------------------------- words

/** "Every 500 hours or 12 months". */
export function intervalText(rows, details = {}) {
  const meter = details.meter;
  const units = meter && typeof details.every === "number" ? `${formatMeterNumber(details.every)} ${UNIT_WORDS[unitOf(rows, meter)] ?? "hours"}` : null;
  const months = typeof details.months === "number" ? (details.months === 1 ? "month" : `${details.months} months`) : null;
  if (units && months) return `Every ${units} or ${months}`;
  if (units || months) return `Every ${units ?? months}`;
  return "No interval";
}

/**
 * Which machines of the type get it, in words: "Every tractor" (`typeLabel` lower case), or
 * "Drive: Two-track or Four-track · Front loader: Loader fitted".
 */
export function appliesText(rows, details = {}, typeLabel = "machine") {
  const answers = details.answers && typeof details.answers === "object" ? details.answers : {};
  const parts = Object.entries(answers)
    .filter(([, values]) => Array.isArray(values) && values.length)
    .map(([question, values]) => {
      const q = rows.find((row) => row.list === "machine_question" && row.value === question);
      const words = values.map((value) => rows.find((row) => row.list === "machine_answer" && row.parent_value === question && row.value === value)?.label ?? value);
      return `${q?.label ?? question}: ${orList(words)}`;
    });
  return parts.length ? parts.join(" · ") : `Every ${typeLabel.toLowerCase()}`;
}

const orList = (words) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`);

// ---------------------------------------------------------------- the form

/** A default as form text. */
export function formFrom(row) {
  const d = row.details ?? {};
  return {
    id: row.id,
    task: row.value,
    label: row.label,
    meter: d.meter ?? "",
    every: typeof d.every === "number" ? String(d.every) : "",
    months: typeof d.months === "number" ? String(d.months) : "",
    answers: Object.fromEntries(Object.entries(d.answers ?? {}).map(([q, values]) => [q, [...values]])),
  };
}

/** A new default's form: the type's first meter, nothing else filled in. */
export function blankForm(rows, type) {
  return { id: null, task: "", label: "", meter: metersFor(rows, type)[0]?.value ?? "", every: "", months: "", answers: {} };
}

/** Fills in a chosen item from the list: its name and the meter it normally follows (if the type reads it). */
export function chooseTask(rows, type, form, value) {
  form.task = value;
  const task = rows.find((row) => row.list === "maintenance_task" && row.value === value);
  if (!task) return form;
  form.label = task.label;
  const meters = metersFor(rows, type).map((m) => m.value);
  if (task.details?.meter && meters.includes(task.details.meter)) form.meter = task.details.meter;
  return form;
}

/** The details a form saves: meter and every only together, answers only where some are ticked. */
export function detailsFrom(form) {
  const details = {};
  if (form.meter) {
    details.meter = form.meter;
    const every = numberSetting(form.every);
    if (every !== undefined) details.every = every;
  }
  const months = numberSetting(form.months);
  if (months !== undefined) details.months = months;
  const answers = Object.fromEntries(Object.entries(form.answers ?? {}).filter(([, values]) => values.length));
  if (Object.keys(answers).length) details.answers = answers;
  return details;
}

/** What stops the form from being saved, in plain words, or null. */
export function formProblem(rows, type, form) {
  const label = form.label.trim();
  if (!label) return "Give it a name.";
  if (label.length > NAME_LIMIT) return `Keep the name to ${NAME_LIMIT} characters.`;
  if (!form.id) {
    const clash = defaultsFor(rows, type).find((row) => row.label.trim().toLowerCase() === label.toLowerCase()
      || (form.task && row.value === form.task));
    if (clash) return `${clash.label} is already on this type's list.`;
  }
  const details = detailsFrom(form);
  if (form.meter && form.every.trim() && typeof details.every !== "number") return "Enter Every as a number, like 250.";
  if (form.months.trim() && typeof details.months !== "number") return "Enter the months as a whole number, like 12.";
  const problem = defaultProblem(details);
  if (!problem) return null;
  if (!details.every && !details.months) return form.meter ? "Enter how often: units of its meter, months, or both." : "Enter how many months between services.";
  return problem.charAt(0).toUpperCase() + problem.slice(1);
}

/**
 * What saving a form changes, as `added` and `updated` rows for saveOptions (the item first, so the
 * default always names an item on the list):
 *   - editing: the default with its new name and details;
 *   - a new default for an item on the list, or a name the list has (used on other types, or hidden):
 *     that item, used on this type and shown, if it wasn't;
 *   - a name the list doesn't have: a new item on it, used on this type;
 *   - and the default itself: new, or a removed one for the same item put back.
 */
export function saveRows(rows, type, form, organizationId) {
  const label = form.label.trim();
  const details = detailsFrom(form);
  const added = [];
  const updated = [];
  if (form.id) {
    const row = rows.find((r) => r.id === form.id);
    updated.push({ ...row, label, details });
    return { added, updated };
  }
  const tasks = optionsIn(rows, "maintenance_task");
  let task = tasks.find((row) => row.value === form.task)
    ?? tasks.find((row) => row.label.trim().toLowerCase() === label.toLowerCase());
  if (task) {
    if (!task.active || !usedOn(task).includes(type)) {
      updated.push({ ...task, active: true, details: { ...task.details, equipment: [...new Set([...usedOn(task), type])] } });
    }
  } else {
    const value = newValue(label, new Set(tasks.map((row) => row.value)), "maintenance_task");
    task = {
      id: null, organization_id: organizationId, list: "maintenance_task", value, label, parent_value: null,
      sort_order: tasks.length ? Math.max(...tasks.map((row) => row.sort_order)) + 1 : 0, active: true,
      details: { ...(details.meter ? { meter: details.meter } : {}), equipment: [type] },
    };
    added.push(task);
  }
  const siblings = optionsIn(rows, LIST, type);
  const order = siblings.filter(active).length ? Math.max(...siblings.filter(active).map((row) => row.sort_order)) + 1 : 0;
  const removed = siblings.find((row) => row.value === task.value);
  if (removed) updated.push({ ...removed, label, details, active: true, sort_order: order });
  else added.push({ id: null, organization_id: organizationId, list: LIST, value: task.value, label, parent_value: type, sort_order: order, active: true, details });
  return { added, updated };
}

/** Moves a default up or down among the type's, renumbering them. Returns the rows whose order changed (copies). */
export function moved(rows, type, id, offset) {
  const list = defaultsFor(rows, type);
  const from = list.findIndex((row) => row.id === id);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= list.length) return [];
  const reordered = [...list];
  const [row] = reordered.splice(from, 1);
  reordered.splice(to, 0, row);
  return reordered.map((r, index) => ({ ...r, sort_order: index })).filter((r, index) => list.find((o) => o.id === r.id).sort_order !== index);
}
