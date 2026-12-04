// Tests for js/maintenance-defaults-model.js. Run with the JavaScript engine built into macOS (no installs):
//
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m tests/maintenance-defaults-model.test.mjs

import {
  LIST, defaultsFor, types, metersFor, questionsFor, taskChoices, intervalText, appliesText, formFrom, blankForm, chooseTask,
  detailsFrom, formProblem, saveRows, moved,
} from "../js/maintenance-defaults-model.js";

let passed = 0;
const failures = [];
function check(name, condition) {
  if (condition) passed += 1;
  else failures.push(name);
}

let next = 1;
const option = (list, value, label, details = {}, extra = {}) => ({
  id: `id-${next++}`, organization_id: "org", list, value, label, parent_value: null, sort_order: next, active: true, details,
  updated_at: "2026-12-05T00:00:00Z", ...extra,
});

const rows = [
  option("equipment_type", "tractor", "Tractor", {}, { sort_order: 0 }),
  option("equipment_type", "baler", "Baler", {}, { sort_order: 1 }),
  option("equipment_type", "sprayer", "Sprayer", {}, { sort_order: 2, active: false }),
  option("service_meter", "engineHours", "Engine hours", { unit: "hours", equipment: ["tractor"] }),
  option("service_meter", "baleCount", "Bale count", { unit: "bales", equipment: ["baler"] }),
  option("machine_question", "drive", "Drive", { equipment: ["tractor"] }),
  option("machine_answer", "mfwd", "MFWD", {}, { parent_value: "drive", sort_order: 0 }),
  option("machine_answer", "twoTrack", "Two-track", {}, { parent_value: "drive", sort_order: 1 }),
  option("machine_answer", "quadTrack", "Four-track", {}, { parent_value: "drive", sort_order: 2 }),
  option("machine_question", "loader", "Front loader", { equipment: ["tractor"] }),
  option("maintenance_task", "engineOil", "Engine oil and filter", { meter: "engineHours", equipment: ["tractor"] }),
  option("maintenance_task", "grease", "Grease points", { meter: "engineHours", equipment: ["tractor", "baler"] }),
  option("maintenance_task", "knotters", "Knotters", { equipment: ["sprayer"] }, { active: false }),
  option(LIST, "engineOil", "Engine oil", { meter: "engineHours", every: 500, months: 12 }, { parent_value: "tractor", sort_order: 0 }),
  option(LIST, "grease", "Grease", { months: 3, answers: { drive: ["twoTrack", "quadTrack"] } }, { parent_value: "tractor", sort_order: 1 }),
  option(LIST, "old", "Old item", { months: 1 }, { parent_value: "tractor", sort_order: 2, active: false }),
];

// Lists
check("a type's defaults, in order, without removed ones", defaultsFor(rows, "tractor").map((r) => r.value).join() === "engineOil,grease");
check("types with their counts, hidden ones only when they have defaults",
  JSON.stringify(types(rows).map((t) => [t.value, t.count])) === '[["tractor",2],["baler",0]]');
check("a type's meters", metersFor(rows, "baler").map((m) => m.value).join() === "baleCount");
const questions = questionsFor(rows, "tractor");
check("a type's questions with answers (none without answers)", questions.length === 1 && questions[0].value === "drive"
  && questions[0].answers.map((a) => a.value).join() === "mfwd,twoTrack,quadTrack");
check("items from the list it can start with: used on it, not on its list yet", taskChoices(rows, "tractor").length === 0
  && taskChoices(rows, "baler").map((r) => r.value).join() === "grease");

// Words
check("intervals in words", intervalText(rows, { meter: "engineHours", every: 500, months: 12 }) === "Every 500 hours or 12 months"
  && intervalText(rows, { meter: "baleCount", every: 20000 }) === "Every 20,000 bales" && intervalText(rows, { months: 1 }) === "Every month");
check("which machines get it", appliesText(rows, {}, "Tractor") === "Every tractor"
  && appliesText(rows, { answers: { drive: ["twoTrack", "quadTrack"] } }, "Tractor") === "Drive: Two-track or Four-track"
  && appliesText(rows, { answers: { drive: ["mfwd", "twoTrack", "quadTrack"], loader: [] } }) === "Drive: MFWD, Two-track or Four-track");

// The form
const editing = formFrom(defaultsFor(rows, "tractor")[1]);
check("a default as form text", editing.label === "Grease" && editing.meter === "" && editing.months === "3"
  && editing.answers.drive.join() === "twoTrack,quadTrack");
editing.answers.drive.push("mfwd");
check("…a copy, so the row isn't changed until it's saved", defaultsFor(rows, "tractor")[1].details.answers.drive.length === 2);
check("a new one starts on the type's first meter", blankForm(rows, "baler").meter === "baleCount" && blankForm(rows, "sprayer").meter === "");
const picked = chooseTask(rows, "baler", blankForm(rows, "baler"), "grease");
check("choosing from the list fills in its name, keeping the type's meter when it isn't the item's", picked.label === "Grease points"
  && picked.meter === "baleCount" && picked.task === "grease");
check("what a form saves", JSON.stringify(detailsFrom({ meter: "engineHours", every: "1,000", months: "", answers: { drive: [], loader: ["yes"] } }))
  === '{"meter":"engineHours","every":1000,"answers":{"loader":["yes"]}}'
  && JSON.stringify(detailsFrom({ meter: "", every: "250", months: "6", answers: {} })) === '{"months":6}');
const form = (fields) => ({ id: null, task: "", label: "Belts", meter: "engineHours", every: "", months: "", answers: {}, ...fields });
check("a form needs a name and how often", formProblem(rows, "tractor", form({ label: " " })) === "Give it a name."
  && formProblem(rows, "tractor", form({})) === "Enter how often: units of its meter, months, or both."
  && formProblem(rows, "tractor", form({ meter: "" })) === "Enter how many months between services.");
check("…numbers it can read", formProblem(rows, "tractor", form({ every: "lots" })) === "Enter Every as a number, like 250."
  && formProblem(rows, "tractor", form({ months: "1.5" })) === "Months must be a whole number from 1 to 120."
  && formProblem(rows, "tractor", form({ every: "250" })) === null && formProblem(rows, "tractor", form({ meter: "", months: "12" })) === null);
check("…and not an item the type has already", formProblem(rows, "tractor", form({ label: "engine OIL", every: "250" })) === "Engine oil is already on this type's list."
  && formProblem(rows, "tractor", form({ task: "grease", label: "Grease again", months: "3" })) === "Grease is already on this type's list.");

// Saving
{
  const { added, updated } = saveRows(rows, "tractor", { ...formFrom(defaultsFor(rows, "tractor")[0]), every: "600" }, "org");
  check("editing saves the default's new name and details", added.length === 0 && updated.length === 1
    && updated[0].details.every === 600 && updated[0].id === defaultsFor(rows, "tractor")[0].id);
}
{
  const { added, updated } = saveRows(rows, "baler", { ...chooseTask(rows, "baler", blankForm(rows, "baler"), "grease"), every: "50" }, "org");
  check("an item from the list: just the default, under the type", updated.length === 0 && added.length === 1
    && added[0].list === LIST && added[0].value === "grease" && added[0].parent_value === "baler" && added[0].sort_order === 0
    && JSON.stringify(added[0].details) === '{"meter":"baleCount","every":50}');
}
{
  const { added, updated } = saveRows(rows, "baler", form({ label: "Knotters", meter: "", months: "12" }), "org");
  check("a name the list has, hidden or on other types: shown and used on this type too", updated.length === 1
    && updated[0].value === "knotters" && updated[0].active && updated[0].details.equipment.join() === "sprayer,baler"
    && added.length === 1 && added[0].value === "knotters");
}
{
  const { added } = saveRows(rows, "baler", form({ label: "Pickup teeth", meter: "baleCount", every: "10000" }), "org");
  check("a new name: a new item on the list first, used on this type, then the default", added.length === 2
    && added[0].list === "maintenance_task" && added[0].value === "pickupTeeth" && added[0].details.equipment.join() === "baler"
    && added[0].details.meter === "baleCount" && added[1].value === "pickupTeeth" && added[1].label === "Pickup teeth");
}
{
  const old = rows.find((r) => r.value === "old" && r.list === LIST);
  const withTask = [...rows, option("maintenance_task", "old", "Old item", { equipment: ["tractor"] })];
  const { added, updated } = saveRows(withTask, "tractor", form({ task: "old", label: "Old item", meter: "", months: "2" }), "org");
  check("adding a removed one back puts it back, at the end", added.length === 0 && updated.length === 1 && updated[0].id === old.id
    && updated[0].active && updated[0].details.months === 2 && updated[0].sort_order === 2);
}

// Order
{
  const [first, second] = defaultsFor(rows, "tractor");
  const changed = moved(rows, "tractor", second.id, -1);
  check("moving one up renumbers the two that changed", changed.length === 2
    && changed.find((r) => r.id === second.id).sort_order === 0 && changed.find((r) => r.id === first.id).sort_order === 1);
  check("…and not past the top", moved(rows, "tractor", first.id, -1).length === 0);
  check("…without changing the rows themselves", first.sort_order === 0 && second.sort_order === 1);
}

print(`${passed} passed, ${failures.length} failed`);
for (const name of failures) print(`FAIL ${name}`);
if (failures.length) throw new Error(`${failures.length} failed`);
