// Tests for js/options-model.js. Run with the JavaScript engine built into macOS (no installs):
//
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m tests/options-model.test.mjs -- ../FieldReady/supabase/seed/default_catalog.sql
//
// The optional argument is the app's default option seed, whose lists must all be known here.

import {
  LISTS, SYMBOLS, optionsIn, canHide, newValue, newOption, moveOption, problems, baseline, changes, hasUsedOn, usedOn, usedWith, shownSymbol,
  listInfo, MACHINE_LISTS, numberSetting, defaultProblem, answeredByHeaders, optionSummary,
} from "../js/options-model.js";

let passed = 0;
const failures = [];
function check(name, condition) {
  if (condition) passed += 1;
  else failures.push(name);
}

let nextId = 1;
const row = (list, value, label, order, extra = {}) => ({
  id: `id-${nextId++}`, organization_id: "org", list, value, label, parent_value: null, sort_order: order, active: true, details: {},
  ...extra,
});

const sample = () => [
  row("guidance_system", "ptx", "PTx", 0),
  row("guidance_system", "fendtGuide", "Fendt Guide", 1, { details: { factoryIntegrated: true } }),
  row("guidance_system", "other", "Other", 2),
  row("correction_service", "VRS Now", "VRS Now", 0, { parent_value: "networkRTK", details: { provider: "Trimble" } }),
  row("correction_service", "RTX", "RTX", 0, { parent_value: "satellite", details: { provider: "Trimble" } }),
];

// Lists and order
{
  const rows = sample();
  check("options come in order", optionsIn(rows, "guidance_system").map((r) => r.value).join() === "ptx,fendtGuide,other");
  check("services are per correction type", optionsIn(rows, "correction_service", "networkRTK").map((r) => r.value).join() === "VRS Now");
  check("every list has a title and about text", LISTS.every((list) => list.title && list.about));
  check("icons are SF Symbols names", SYMBOLS.every((s) => /^[a-z0-9.]+$/.test(s.value)));
}

// Values the app relies on
{
  const rows = sample();
  check("Other can't be hidden", !canHide(rows[2]));
  check("PTx can be hidden", canHide(rows[0]));
  check("component types the app uses stay", !canHide(row("component_kind", "receiver", "GNSS receiver", 1)));
}

// New options
{
  check("values are camel case from the name", newValue("John Deere StarFire", new Set()) === "johnDeereStarfire");
  check("values never repeat in a list", newValue("PTx", new Set(["ptx"])) === "ptx2");
  check("service values are the name", newValue("Local VRS", new Set(), "correction_service") === "Local VRS");
  check("service values never repeat", newValue("Local VRS", new Set(["Local VRS"]), "correction_service") === "Local VRS 2");

  const rows = sample();
  const deere = newOption(rows, "guidance_system", "  John Deere ", { organizationId: "org" });
  check("a new option goes last", deere.sort_order === 3 && deere.label === "John Deere" && deere.value === "johnDeere");
  check("a new option is unsaved and shown", deere.id === null && deere.active === true && deere.organization_id === "org");
  check("yes/no settings start off", deere.details.factoryIntegrated === false && !("subtitle" in deere.details));
  const steering = newOption(rows, "steering", "Hydraulic kit", { organizationId: "org" });
  check("auto-steer starts not known", steering.details.autoSteer === null && "autoSteer" in steering.details);
  const service = newOption(rows, "correction_service", "Local VRS", { organizationId: "org", parent: "networkRTK" });
  check("a new service belongs to its correction type", service.parent_value === "networkRTK" && service.sort_order === 1);
  check("a new service needs a provider", problems([...rows, service]).some((p) => p.includes("needs a provider or a heading")));
  service.details.provider = "Agri-Service";
  check("…and is fine with one", problems([...rows, service]).length === 0);
  service.details = { provider: "", group: "Other networks" };
  check("…or with just a heading, like the built-in VRS / NTRIP network", problems([...rows, service]).length === 0);
}

// Equipment types ("used on")
{
  check("features and component types say what they're used on", hasUsedOn("feature") && hasUsedOn("component_kind") && !hasUsedOn("steering"));
  check("options saved before planters are tractor options", usedOn(row("feature", "isobus", "ISOBUS", 0)).join() === "tractor");
  check("equipment types can be added, with their guidance, planter, and headers settings", LISTS.find((list) => list.id === "equipment_type").canAdd !== false
    && LISTS.find((list) => list.id === "equipment_type").settings.map((setting) => setting.key).join() === "symbol,guidance,planter,usesHeaders");
  check("machine questions say which types ask them, and answers sit under their question",
    hasUsedOn("machine_question") && LISTS.find((list) => list.id === "machine_answer").parentList === "machine_question");
  check("a machine question can take typed answers, off until someone turns it on",
    LISTS.find((list) => list.id === "machine_question").settings.map((setting) => `${setting.key}:${setting.type}`).join() === "typed:bool,equipment:equipment"
    && newOption([], "machine_question", "Product control").details.typed === false);
  check("rows saved without an icon show the app's own", shownSymbol(row("equipment_type", "tractor", "Tractor", 0)) === "steeringwheel"
    && shownSymbol(row("equipment_type", "planter", "Planter", 1)) === "leaf"
    && shownSymbol({ ...row("equipment_type", "combine", "Combine", 2), details: { symbol: "gearshape.2" } }) === "gearshape.2"
    && shownSymbol(row("component_kind", "other", "Other", 6)) === "shippingbox");
  const answer = newOption(sample(), "machine_answer", "Tracks", { organizationId: "org", parent: "undercarriage" });
  check("a new answer belongs to the question being viewed", answer.parent_value === "undercarriage" && answer.value === "tracks");
  check("tractor and planter can't be hidden", !canHide(row("equipment_type", "planter", "Planter", 1)));
  const rows = sample();
  const product = newOption(rows, "feature", "Seed firmer", { organizationId: "org", equipment: "planter" });
  check("a new option is used on the type being viewed", product.details.equipment.join() === "planter");
  const unsure = newOption(rows, "feature", "Yield monitor", { organizationId: "org" });
  check("…or on nothing yet, which must be fixed before saving", unsure.details.equipment.length === 0
    && problems([...rows, unsure]).some((p) => p.includes("isn't used on any equipment type")));
}

// Guidance software ("used with")
{
  check("guidance software says which systems it's used with", LISTS.find((list) => list.id === "guidance_software").settings.map((setting) => setting.key).join() === "systems");
  check("software saved before the setting is used with every system", usedWith(row("guidance_software", "ezPilot", "EZ-Pilot", 0)).length === 0);
  const kit = newOption(sample(), "guidance_software", "Shop-built kit", { organizationId: "org" });
  check("new software starts used with every system", Array.isArray(kit.details.systems) && kit.details.systems.length === 0);
}

// Moving
{
  const rows = sample();
  const order = moveOption(rows, rows[2], -1).map((r) => r.value).join();
  check("moving up swaps and renumbers", order === "ptx,other,fendtGuide" && rows[2].sort_order === 1 && rows[1].sort_order === 2);
  check("moving past the top does nothing", moveOption(rows, rows[0], -1).map((r) => r.value).join() === "ptx,other,fendtGuide");
}

// Problems
{
  const rows = sample();
  check("the sample is fine", problems(rows).length === 0);
  rows[0].label = " ";
  check("blank names are caught", problems(rows).some((p) => p.includes("has no name")));
  rows[0].label = "fendt guide";
  check("repeated names are caught", problems(rows).some((p) => p.includes("both called")));
  rows[0].active = false;
  check("a hidden option may share a name", problems(rows).length === 0);
}

// Changes
{
  const rows = sample();
  const saved = baseline(rows);
  check("nothing changed at first", changes(rows, saved).added.length === 0 && changes(rows, saved).updated.length === 0);
  rows[0].label = "PTx Trimble";
  rows[1].details = { ...rows[1].details, subtitle: "Built in" };
  rows.push(newOption(rows, "feature", "Yield monitor", { organizationId: "org" }));
  const found = changes(rows, saved);
  check("edited rows are found", found.updated.map((r) => r.value).join() === "ptx,fendtGuide");
  check("new rows are found", found.added.map((r) => r.value).join() === "yieldMonitor");
}

// The app's default seed uses only lists this editor knows.
const seedPath = (typeof arguments !== "undefined" ? arguments : scriptArgs ?? [])[0];
if (seedPath) {
  const seed = read(seedPath);
  const text = (sql) => sql.slice(1, -1).replaceAll("''", "'");
  const literal = "'(?:[^']|'')*'";
  // Option rows have six columns; the Guidance forms' (system, title) pairs don't count.
  const tuple = new RegExp(`^\\s*\\((${literal}), (${literal}), (${literal}), (null|${literal}), (\\d+), (${literal})\\)`, "gm");
  const seeded = [...seed.matchAll(tuple)].map((m, n) => ({
    id: `seed-${n}`, list: text(m[1]), value: text(m[2]), label: text(m[3]), parent_value: m[4] === "null" ? null : text(m[4]),
    sort_order: Number(m[5]), active: true, details: JSON.parse(text(m[6])),
  }));
  const lists = new Set(seeded.map((row) => row.list));
  const ids = new Set(LISTS.map((list) => list.id));
  const unknown = [...lists].filter((list) => !ids.has(list));
  check(`every seeded list is editable (${unknown.join(", ")})`, lists.size > 0 && unknown.length === 0);
  const found = problems(seeded);
  check(`the default options pass the rules (${found.join(" ")})`, seeded.length > 50 && found.length === 0);
  const symbols = new Set(SYMBOLS.map((s) => s.value));
  const icons = [...seed.matchAll(/"symbol":"([^"]+)"/g)].map((m) => m[1]);
  check(`every seeded icon can be chosen (${icons.filter((s) => !symbols.has(s)).join(", ")})`, icons.every((s) => symbols.has(s)));
}

// Service meters (2026-12-04): a unit to choose and the types they're read on, on Machine options
{
  const meters = listInfo("service_meter");
  check("Service meters is a Machine options list", MACHINE_LISTS.includes(meters));
  check("…with a Unit choice and Used on", meters.settings.map((s) => `${s.key}:${s.type}`).join() === "unit:choice,equipment:equipment"
    && meters.settings[0].choices.map((c) => c.value).join() === "hours,miles,kilometers,bales,cycles,acres");
}

// Maintenance items (2026-12-05): names with a meter and Used on; the intervals each type starts with
// are maintenance defaults, edited on the Maintenance page.
{
  const tasks = listInfo("maintenance_task");
  check("Maintenance items is a Machine options list", MACHINE_LISTS.includes(tasks));
  check("…with Follows and Used on", tasks.settings.map((s) => `${s.key}:${s.type}`).join() === "meter:meter,equipment:equipment");
  check("a new item starts with no interval", JSON.stringify(newOption([], "maintenance_task", "Gearbox oil", { equipment: "tractor" }).details) === '{"equipment":["tractor"]}');
  check("numbers as typed", numberSetting("1,250.5") === 1250.5 && numberSetting(" ") === undefined && numberSetting("lots") === "lots");
  const defaults = listInfo("maintenance_default");
  check("Maintenance defaults are on their own page, under a machine type", !MACHINE_LISTS.includes(defaults)
    && defaults.page === "maintenance" && defaults.parentList === "equipment_type");
  const row = (details) => ({ list: "maintenance_default", value: "engineOil", label: "Engine oil", parent_value: "tractor", active: true, sort_order: 0, details });
  check("defaults that can be saved", problems([row({ meter: "engineHours", every: 250, months: 12 })]).length === 0
    && problems([row({ months: 3, answers: { drive: ["twoTrack", "quadTrack"] } })]).length === 0
    && problems([row({ meter: "engineHours", every: 250 })]).length === 0);
  check("…but not without an interval, or hours without a meter", problems([row({})]).length === 1
    && problems([row({ meter: "engineHours" })]).length === 1 && problems([row({ every: 250 })]).length === 1);
  check("…nor a word, nothing, or part of a month", problems([row({ meter: "engineHours", every: "lots" })]).length === 1
    && problems([row({ meter: "engineHours", every: 0 })]).length === 1
    && problems([row({ months: 1.5 })]).length === 1 && problems([row({ months: 121 })]).length === 1);
  check("…nor unreadable answers", problems([row({ months: 3, answers: { drive: "twoTrack" } })]).length === 1
    && problems([row({ months: 3, answers: ["twoTrack"] })]).length === 1 && problems([row({ months: 3, answers: { drive: [""] } })]).length === 1);
  check("the same rules as the server's", defaultProblem({ months: 6 }) === null && defaultProblem({ meter: "bad meter", months: 6 }) !== null);
  check("Header stays a type, and takes no headers itself", !canHide({ list: "equipment_type", value: "header" })
    && listInfo("equipment_type").settings.find((s) => s.key === "usesHeaders").except.includes("header"));
  check("the three header questions are answered by the headers", ["combineHeader", "windrowerHeader", "forageHeader"].every(answeredByHeaders) && !answeredByHeaders("headerType"));
  check("Weekly check stays an inspection type", listInfo("inspection_type").fixed.includes("weekly"));
}

// What a closed option says on the Machine options page
{
  const rows = [
    row("equipment_type", "tractor", "Tractor", 0, { details: { guidance: true } }),
    row("equipment_type", "combine", "Combine", 1, { details: { guidance: true, usesHeaders: true } }),
    row("equipment_type", "baler", "Baler", 2),
    row("equipment_type", "drill", "Grain drill", 3),
    row("equipment_type", "header", "Header", 4, { details: { usesHeaders: true } }),
    row("guidance_system", "ptx", "PTx", 0),
    row("service_meter", "engineHours", "Engine hours", 0, { details: { equipment: ["tractor"] } }),
  ];
  const says = (list, value, details) => optionSummary(rows, row(list, value, value, 0, { details }));
  check("a type says what it's set to", optionSummary(rows, rows[1]) === "Guidance · Uses headers" && optionSummary(rows, rows[2]) === "");
  check("…and never a setting it doesn't have", optionSummary(rows, rows[4]) === "");
  check("up to three types are named, in the list's order", says("feature", "x", { equipment: ["baler", "tractor", "combine"] }) === "Tractor, Combine, Baler");
  check("more are counted", says("feature", "x", { equipment: ["tractor", "combine", "baler", "drill"] }) === "Tractor, Combine + 2 more");
  check("every type is All equipment", says("feature", "x", { equipment: ["tractor", "combine", "baler", "drill", "header"] }) === "All equipment");
  check("no type says so", says("feature", "x", { equipment: [] }) === "Not used on any type");
  check("a question says if answers can be typed", says("machine_question", "x", { equipment: ["combine"], typed: true }) === "Typed answers allowed · Combine");
  check("…or that headers answer it", says("machine_question", "combineHeader", { equipment: ["combine"] }) === "Answered by the headers attached · Combine");
  check("a meter's unit is always said", says("service_meter", "x", { equipment: ["baler"] }).endsWith(" · Baler") && !says("service_meter", "x", { equipment: ["baler"] }).startsWith(" "));
  check("a maintenance item names its meter", says("maintenance_task", "x", { meter: "engineHours", equipment: ["tractor"] }) === "Follows Engine hours · Tractor");
  check("software says its systems", says("guidance_software", "x", { systems: ["ptx"] }) === "PTx" && says("guidance_software", "x", {}) === "Every system");
  check("steering says whether its checks apply", says("steering", "x", { autoSteer: true }) !== says("steering", "x", { autoSteer: false }) && says("steering", "x", { autoSteer: null }) === "");
  check("every tick on this page has its few words", MACHINE_LISTS.every((list) => (list.settings ?? []).every((s) => s.type !== "bool" || s.short)));
}

print(`${passed} passed, ${failures.length} failed`);
for (const name of failures) print(`FAIL ${name}`);
if (failures.length) throw new Error(`${failures.length} failed`);
