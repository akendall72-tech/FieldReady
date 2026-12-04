// Tests for js/maintenance-model.js. Run with the JavaScript engine built into macOS (no installs):
//
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m tests/maintenance-model.test.mjs
//
// The ring cases match the app's MaintenanceTests (FieldReadyTests/MaintenanceTests.swift).

import {
  localDay, daysBetween, addMonths, status, lastDone, historyOf, itemStatus, sortedItems, interval, span, summary, ringLabel,
  itemProblem, itemValues, recordProblem, recordMeters, latestAfter, meterFor, settingText, startFromList, problems, weeklyDue, STATE_WORDS, stateLine,
} from "../js/maintenance-model.js";

let passed = 0;
const failures = [];
function check(name, condition) {
  if (condition) passed += 1;
  else failures.push(name);
}
const near = (a, b) => Math.abs(a - b) < 1e-9;

// Days
check("a local day", localDay(new Date(2026, 2, 4, 23, 30)) === "2026-03-04");
check("days between", daysBetween("2026-01-01", "2026-07-02") === 182 && daysBetween("2026-03-07", "2026-03-09") === 2);
check("months later", addMonths("2026-01-01", 12) === "2027-01-01" && addMonths("2026-11-15", 3) === "2027-02-15");
check("…the 31st of a shorter month is its last day", addMonths("2026-01-31", 1) === "2026-02-28" && addMonths("2028-01-31", 1) === "2028-02-29");

// Rings (the app's cases)
const hours = (reading, lastValue = 1000) => status({ everyUnits: 250, lastOn: "2026-01-01", lastValue, reading, today: "2026-01-01" });
const early = hours(1200);
check("hours only: share of the interval", early.unitShare === 0.8 && early.dayShare === null && early.state === "ok" && early.unitsLeft === 50);
check("…in words", summary(early, "hours") === "50 hours left");
check("…due soon from 90%", hours(1225).state === "dueSoon");
check("…due now at 100%", hours(1250).state === "overdue" && summary(hours(1250), "hours") === "Due now");
check("…overdue past it, the ring full", hours(1260.5).state === "overdue" && hours(1260.5).fill === 1
  && summary(hours(1260.5), "hours") === "Overdue by 10.5 hours");

const months = (n, today, lastOn = "2026-01-01") => status({ everyMonths: n, lastOn, today });
const half = months(12, "2026-07-02");
check("months only: share of the days", half.unitShare === null && near(half.dayShare, 182 / 365));
check("…due on the day the months run out", half.dueOn === "2027-01-01" && half.daysLeft === 183);
check("…in words", summary(half, "hours", false) === "Due in 6 months");
check("…a few days left", months(1, "2026-01-29").state === "dueSoon" && summary(months(1, "2026-01-29"), "hours", false) === "Due in 3 days");
check("…due today", months(1, "2026-02-01").state === "overdue" && summary(months(1, "2026-02-01"), "hours", false) === "Due today");
check("…overdue in weeks", summary(months(1, "2026-02-22"), "hours", false) === "Overdue by 3 weeks");
check("…a start after today counts as nothing used", months(12, "2026-02-01", "2026-03-01").dayShare === 0);

const byHours = status({ everyUnits: 250, everyMonths: 12, lastOn: "2026-01-01", lastValue: 1000, reading: 1200, today: "2026-03-01" });
check("both: the closer one leads", byHours.fraction === 0.8 && byHours.meterLeads && summary(byHours, "hours") === "50 hours left");
const byMonths = status({ everyUnits: 250, everyMonths: 12, lastOn: "2026-01-01", lastValue: 1000, reading: 1010, today: "2026-12-01" });
check("…the months when they're closer", byMonths.fraction === byMonths.dayShare && !byMonths.meterLeads && byMonths.state === "dueSoon"
  && summary(byMonths, "hours") === "Due in 4 weeks");

const lower = hours(900);
check("a lower reading doesn't go backwards", lower.unitShare === 0 && lower.unitsLeft === 250 && lower.state === "ok");
const unread = hours(null);
check("no reading: not started", unread.state === "notStarted" && unread.fill === 0 && summary(unread, "hours") === "Read the meter to start tracking");
check("…nor without the reading then", hours(1200, null).state === "notStarted");
check("…the months carry it meanwhile", status({ everyUnits: 250, everyMonths: 12, lastOn: "2026-01-01", reading: 1200, today: "2026-07-02" }).state === "ok");
check("numbers from the server as text read the same", status({ everyUnits: "250", lastOn: "2026-01-01", lastValue: "1000", reading: 1200, today: "2026-01-01" }).unitShare === 0.8);
check("the ring's middle", ringLabel(early) === "80%" && ringLabel(hours(1260)) === "!" && ringLabel(unread) === "–");
check("the state and its line, without saying overdue twice", stateLine(hours(1225), "hours") === "Due soon · 25 hours left"
  && stateLine(hours(1260), "hours") === "Overdue by 10 hours" && stateLine(early, "hours") === "OK · 50 hours left"
  && stateLine(unread, "hours") === "Read the meter to start tracking");
check("every state has words", Object.keys(STATE_WORDS).join() === "notStarted,ok,dueSoon,overdue");

// Words
check("intervals", interval(250, 12, "hours") === "Every 250 hours or 12 months" && interval(5000, null, "miles") === "Every 5,000 miles"
  && interval(null, 1) === "Every month" && interval(null, null) === "No interval");
check("spans", span(1) === "1 day" && span(20) === "3 weeks" && span(400) === "13 months");

// The last-done point
const oil = { id: "A0000000-0000-0000-0000-000000000001", name: "Engine oil and filter", meter: "engineHours", every_units: 250, every_months: null, start_on: "2026-01-01", start_value: 1000, sort_order: 0 };
const grease = { id: "a0000000-0000-0000-0000-000000000002", name: "Grease points", meter: "engineHours", every_units: 50, start_on: "2026-01-01", start_value: 1000, sort_order: 1 };
const machine = { meters: { engineHours: { value: 1300, readOn: "2026-06-01" } } };
const record = (id, day, items, value, created) => ({
  id, done_on: day, item_ids: items.map((i) => i.id.toLowerCase()), meters: value === null ? {} : { engineHours: { value } }, created_at: created,
});
check("the start until it's logged", lastDone(oil, []).on === "2026-01-01" && lastDone(oil, []).value === 1000
  && near(itemStatus(oil, machine, [], "2026-06-01").unitShare, 300 / 250));
const records = [
  record("r1", "2026-03-01", [oil, grease], 1150, "2026-03-01T10:00:00Z"),
  record("r2", "2026-04-01", [grease], 1200, "2026-04-01T10:00:00Z"),
];
check("the newest record listing it (ids in any case)", lastDone(oil, records).on === "2026-03-01" && lastDone(oil, records).value === 1150);
check("…a record that doesn't list it doesn't count", lastDone(grease, records).value === 1200 && historyOf(grease, records).length === 2);
records.push(record("r3", "2026-04-01", [grease], 1210, "2026-04-01T18:00:00Z"));
check("…on the same day, the one saved later", lastDone(grease, records).value === 1210 && historyOf(grease, records)[0].id === "r3");
records.push(record("r4", "2026-05-01", [oil], null, "2026-05-01T10:00:00Z"));
check("…a record without the reading leaves the meter share unknown", lastDone(oil, records).value === null
  && itemStatus(oil, machine, records, "2026-06-01").state === "notStarted");
check("items in their order", sortedItems([grease, oil]).map((i) => i.name).join() === "Engine oil and filter,Grease points");

// Forms
const form = (changes) => ({ name: "Engine oil", meter: "engineHours", every_units: "250", every_months: "", start_value: "", ...changes });
check("an item that can be saved", itemProblem(form({})) === null && itemProblem(form({ meter: null, every_units: "", every_months: "24" })) === null);
check("…needs a name", itemProblem(form({ name: " " })) === "Give it a name." && itemProblem(form({ name: "x".repeat(81) })) !== null);
check("…and an interval", itemProblem(form({ every_units: "" })) !== null && itemProblem(form({ meter: null })) === "Enter how many months between services.");
check("…numbers, in range", itemProblem(form({ every_units: "abc" })) !== null && itemProblem(form({ every_units: "0" })) !== null
  && itemProblem(form({ every_months: "1.5" })) !== null && itemProblem(form({ every_months: "121" })) !== null);
check("…a reading then that's a number", itemProblem(form({ start_value: "lots" })) === "Enter the reading as a number.");
const values = itemValues({ ...form({ every_units: "1,250.5", every_months: "12", start_value: "980" }), task: "engineOil", start_on: "2026-12-01" });
check("an item's columns", values.every_units === 1250.5 && values.every_months === 12 && values.start_value === 980 && values.task === "engineOil" && values.meter === "engineHours");
const monthsOnly = itemValues({ name: "Coolant", meter: "", every_units: "250", every_months: "24", start_value: "5", start_on: "2026-12-01" });
check("…months only keeps no units or reading", monthsOnly.meter === null && monthsOnly.every_units === null && monthsOnly.start_value === null && monthsOnly.task === null);

const meters = [{ value: "engineHours", label: "Engine hours" }];
check("a record needs something done", recordProblem({ item_ids: [], work: " " }, meters) === "Tick what was done, or describe it.");
check("…items or words will do", recordProblem({ item_ids: ["x"], work: "" }, meters) === null && recordProblem({ item_ids: [], work: "New belt" }, meters) === null);
check("…readings that are numbers", recordProblem({ item_ids: ["x"], readings: { engineHours: "12a" } }, meters) !== null);
check("…within the limits", recordProblem({ item_ids: Array(51).fill("x") }, meters) !== null && recordProblem({ item_ids: ["x"], work: "x".repeat(1001) }, meters) !== null);
check("a record's readings, empty ones left out", JSON.stringify(recordMeters({ engineHours: "1,262.4", separatorHours: "" })) === '{"engineHours":{"value":1262.4}}');

const latest = { engineHours: { value: 1240, readOn: "2026-12-01" } };
check("a newer, higher reading becomes the latest", latestAfter(latest, { engineHours: { value: 1262 } }, "2026-12-03").engineHours.readOn === "2026-12-03");
check("…an older or lower one doesn't", latestAfter(latest, { engineHours: { value: 1262 } }, "2026-11-30") === null
  && latestAfter(latest, { engineHours: { value: 1200 } }, "2026-12-03") === null);
check("…a meter with no reading yet takes it", latestAfter({}, { odometer: { value: 5 } }, "2026-12-03").odometer.value === 5);

const task = { details: { meter: "engineHours" } };
check("a dealer item follows its own meter", meterFor(task, ["engineHours", "separatorHours"]) === "engineHours");
check("…or the machine's first (a truck's odometer)", meterFor(task, ["odometer"]) === "odometer" && meterFor(task, []) === null);
check("default intervals as text", settingText(250) === "250" && settingText(undefined) === "" && settingText("x") === "");
{
  // Adding from the list (2026-12-05): the type's default for the item when the dealer set one.
  const rows = [
    { list: "maintenance_task", value: "engineOil", label: "Engine oil and filter", active: true, details: { meter: "engineHours", equipment: ["tractor", "truck"] } },
    { list: "maintenance_default", parent_value: "tractor", value: "engineOil", label: "Engine oil", active: true, details: { meter: "engineHours", every: 500, months: 12 } },
    { list: "maintenance_default", parent_value: "truck", value: "engineOil", label: "Engine oil", active: false, details: { meter: "odometer", every: 15000 } },
  ];
  const tractor = startFromList(rows, "tractor", "engineOil", ["engineHours"]);
  check("from the list: the type's default name, meter, and interval", tractor.name === "Engine oil" && tractor.meter === "engineHours"
    && tractor.every === "500" && tractor.months === "12");
  const truck = startFromList(rows, "truck", "engineOil", ["odometer"]);
  check("…and without one (or a removed one), the item's name and meter, no interval", truck.name === "Engine oil and filter"
    && truck.meter === "odometer" && truck.every === "" && truck.months === "");
  const noMeters = startFromList(rows, "tractor", "engineOil", []);
  check("…a machine without meters gets the months only", noMeters.meter === null && noMeters.every === "" && noMeters.months === "12");
  check("…and an item the list doesn't have fills nothing", startFromList(rows, "tractor", "nope", ["engineHours"]) === null);
}

// Weekly checks
check("problems in words", problems(1) === "1 problem" && problems(3) === "3 problems");
check("a weekly check is due 7 to 30 days after the last", weeklyDue("2026-03-24", "2026-03-31") && weeklyDue("2026-03-01", "2026-03-31")
  && !weeklyDue("2026-03-28", "2026-03-31") && !weeklyDue("2026-02-20", "2026-03-31") && !weeklyDue(null, "2026-03-31"));

print(`${passed} passed, ${failures.length} failed`);
for (const name of failures) print(`FAIL ${name}`);
if (failures.length) throw new Error(`${failures.length} failed`);
