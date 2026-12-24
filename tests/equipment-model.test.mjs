// Tests for js/equipment-model.js. Run with the JavaScript engine built into macOS (no installs):
//
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m tests/equipment-model.test.mjs

import {
  canEdit, canManage, customerOwns, storesFor, canDeleteMachine, canDeleteCustomer, historyWords, customerProblems, machineProblems, cleanMachine,
  isFactoryIntegrated, steeringFor, choices, hasCorrectionLevel, serviceGroups, featureChanges, featureStates, machineName,
  findCustomers, openCustomers, canHaveGuidance, hasPlanterTechnology, questionsFor, answerChoices, cleanAnswers, allowsTyped, isTypedAnswer, typedAnswer, TYPED_ANSWER_LIMIT,
  softwareFits, softwareFor, softwareAfterSystemChange,
  tiesSubscriptionsToReceivers, isReceiver, receiverSummary, receiverMoveTargets, subscriptionProblems, moveQuestion,
  metersFor, meterUnit, meterNumber, formatReading, meterProblem, meterReadingFrom, withReading,
  subscriptionSources, locationGroups, NO_LOCATION,
  isHeader, usesHeaders, attachedHeaders, attachableHeaders, attachTargets, headerSummary, attachedWords, inListOrder,
} from "../js/equipment-model.js";

let passed = 0;
const failures = [];
function check(name, condition) {
  if (condition) passed += 1;
  else failures.push(name);
}

const owner = { role: "owner", location_id: null };
const admin = { role: "admin", location_id: "north" };
const tech = { role: "employee", location_id: "north" };
const stores = [
  { id: "north", name: "North", active: true },
  { id: "south", name: "South", active: true },
  { id: "old", name: "Old", active: false },
];

// Who may do what
check("everyone edits at their own store", canEdit(owner, "south") && canEdit(admin, "north") && canEdit(tech, "north"));
check("…but staff not at another store", !canEdit(admin, "south") && !canEdit(tech, "south"));
const farmer = { id: "c1", role: "customer", customer_id: "farm-1", location_id: null };
check("a customer login owns its farm's machines", customerOwns(farmer, { customer_id: "farm-1" }));
check("…not another farm's", !customerOwns(farmer, { customer_id: "farm-2" }) && !customerOwns(farmer, null));
check("…and staff own none", !customerOwns(owner, { customer_id: "farm-1" }));
check("…nor a customer login with no farm", !customerOwns({ ...farmer, customer_id: null }, { customer_id: null }));
check("customers don't edit by store", !canEdit(farmer, null) && !canManage(farmer, null));
check("owners and admins archive and delete at their store", canManage(owner, "south") && canManage(admin, "north"));
check("employees never archive or delete", !canManage(tech, "north"));
check("owners pick any store in use", storesFor(owner, stores).map((s) => s.id).join() === "north,south");
check("staff pick only their own", storesFor(tech, stores).map((s) => s.id).join() === "north");
check("a record keeps showing its current store", storesFor(tech, stores, "old").map((s) => s.id).join() === "north,old");

// Deleting
const machines = [
  { id: "m1", customer_id: "a", finalized: 0 },
  { id: "m2", customer_id: "a", finalized: 2 },
  { id: "m3", customer_id: "b", finalized: 0 },
];
check("a machine without finalized inspections can be deleted", canDeleteMachine(machines[0]));
check("one with them can't", !canDeleteMachine(machines[1]));
check("history counts weekly checks apart", historyWords({ finalized: 5, weekly: 2 }) === "3 finished inspections · 2 weekly checks"
  && historyWords({ finalized: 1 }, "finalized") === "1 finalized inspection" && historyWords({ finalized: 1, weekly: 1 }) === "1 weekly check"
  && historyWords({ finalized: 0 }) === "");
check("…and a machine with only weekly checks still can't be deleted", !canDeleteMachine({ finalized: 1, weekly: 1 }));
check("a customer can be deleted only if none of their machines has finalized inspections", !canDeleteCustomer({ id: "a" }, machines) && canDeleteCustomer({ id: "b" }, machines));

// Saving
check("a customer needs a name and a store", customerProblems({ name: " ", location_id: null }).length === 2);
check("…and a real email if one is given", customerProblems({ name: "Farm", location_id: "north", email: "farm" }).length === 1
  && customerProblems({ name: "Farm", location_id: "north", email: "" }).length === 0);
check("a machine needs a manufacturer or model, a customer, and a store", machineProblems({}).length === 3
  && machineProblems({ model_name: "3660", customer_id: "a", location_id: "north" }).length === 0);
check("model years are four digits", machineProblems({ manufacturer: "Kinze", customer_id: "a", location_id: "north", model_year: "21" }).length === 1);
const cleaned = cleanMachine({ manufacturer: " Kinze ", model_name: "3660", model_year: "2021", customer_id: "a", location_id: "north" });
check("saved machines are trimmed, with defaults for unanswered questions", cleaned.manufacturer === "Kinze" && cleaned.model_year === 2021
  && cleaned.equipment_type === "tractor" && cleaned.guidance_system === "other" && cleaned.steering === "unknown");

// Options
const rows = [
  { list: "guidance_system", value: "ptx", label: "PTx", sort_order: 0, active: true, details: { factoryIntegrated: false } },
  { list: "guidance_system", value: "fendtGuide", label: "Fendt Guide", sort_order: 1, active: true, details: { factoryIntegrated: true } },
  { list: "guidance_system", value: "old", label: "Old system", sort_order: 2, active: false, details: {} },
  { list: "feature", value: "isobus", label: "ISOBUS", sort_order: 0, active: true, details: { equipment: ["tractor"] } },
  { list: "feature", value: "vDrive", label: "vDrive", sort_order: 1, active: true, details: { equipment: ["planter"] } },
  { list: "feature", value: "legacy", label: "Legacy", sort_order: 2, active: true, details: {} },
  { list: "component_kind", value: "display", label: "Display", sort_order: 0, active: true, details: { equipment: ["tractor", "planter"], correctionLevel: false } },
  { list: "component_kind", value: "receiver", label: "GNSS receiver", sort_order: 1, active: true, details: { equipment: ["tractor"], correctionLevel: true } },
  { list: "correction_service", value: "VRS Now", label: "VRS Now", parent_value: "networkRTK", sort_order: 0, active: true, details: { provider: "Trimble", group: "Trimble" } },
  { list: "correction_service", value: "Local", label: "Local network", parent_value: "networkRTK", sort_order: 1, active: true, details: { provider: "", group: "Other networks" } },
];
check("factory-integrated systems are recognized", isFactoryIntegrated(rows, "fendtGuide") && !isFactoryIntegrated(rows, "ptx"));
check("a factory system gets factory steering", steeringFor(rows, "fendtGuide", "assisted") === "factoryIntegrated");
check("leaving one clears it", steeringFor(rows, "ptx", "factoryIntegrated") === "unknown" && steeringFor(rows, "ptx", "assisted") === "assisted");
check("hidden options aren't offered…", choices(rows, "guidance_system").map((r) => r.value).join() === "ptx,fendtGuide");
check("…unless the record has one", choices(rows, "guidance_system", { current: "old" }).map((r) => r.value).join() === "ptx,fendtGuide,old");
check("unknown values still show as themselves", choices(rows, "guidance_system", { current: "spaceship" }).at(-1).label === "spaceship");
check("planters get planter features", choices(rows, "feature", { equipmentType: "planter" }).map((r) => r.value).join() === "vDrive");
check("tractors get tractor features, including ones saved before planters", choices(rows, "feature", { equipmentType: "tractor" }).map((r) => r.value).join() === "isobus,legacy");
check("component types follow the equipment type", choices(rows, "component_kind", { equipmentType: "planter" }).map((r) => r.value).join() === "display");
check("receivers have a correction level", hasCorrectionLevel(rows, "receiver") && !hasCorrectionLevel(rows, "display"));

// Guidance software follows the guidance system ("Used with")
const software = [
  { list: "guidance_software", value: "ezPilot", label: "EZ-Pilot", sort_order: 0, active: true, details: { systems: ["ptx"] } },
  { list: "guidance_software", value: "greenFit", label: "GREEN FIT (Reichhardt)", sort_order: 1, active: true, details: { systems: ["johnDeere"] } },
  { list: "guidance_software", value: "homemade", label: "Shop-built kit", sort_order: 2, active: true, details: { systems: [] } },
  { list: "guidance_software", value: "unknown", label: "Unknown", sort_order: 3, active: true, details: {} },
];
check("each system offers its own software, plus software used with every system",
  softwareFor(software, "johnDeere").map((r) => r.value).join() === "greenFit,homemade,unknown"
  && softwareFor(software, "ptx").map((r) => r.value).join() === "ezPilot,homemade,unknown");
check("a machine's current software still shows under another system", softwareFor(software, "raven", "ezPilot").map((r) => r.value).join() === "ezPilot,homemade,unknown");
check("software without a system setting fits every system", softwareFits(software, "unknown", "raven") && softwareFits(software, "spaceship", "raven"));
check("switching systems resets software that belongs to another one",
  softwareAfterSystemChange(software, "johnDeere", "ezPilot") === "unknown"
  && softwareAfterSystemChange(software, "johnDeere", "greenFit") === "greenFit"
  && softwareAfterSystemChange(software, "johnDeere", "homemade") === "homemade");
const groups = serviceGroups(rows, "networkRTK");
check("services are grouped under their heading", groups.map((g) => `${g.title}:${g.services.join("+")}`).join("|") === "Trimble:VRS Now|Other networks:Local network");
check("other correction types list nothing", serviceGroups(rows, "satellite").length === 0);

// Equipment types and their questions
const typed = [
  { list: "equipment_type", value: "tractor", label: "Tractor", sort_order: 0, active: true, details: {} },
  { list: "equipment_type", value: "planter", label: "Planter", sort_order: 1, active: true, details: {} },
  { list: "equipment_type", value: "combine", label: "Combine", sort_order: 2, active: true, details: { guidance: true, planter: false } },
  { list: "equipment_type", value: "baler", label: "Baler", sort_order: 3, active: true, details: { guidance: false, planter: false } },
  { list: "machine_question", value: "undercarriage", label: "Wheels or tracks", sort_order: 0, active: true, details: { equipment: ["tractor", "combine"] } },
  { list: "machine_question", value: "balerType", label: "Baler type", sort_order: 1, active: true, details: { equipment: ["baler"] } },
  { list: "machine_question", value: "old", label: "Retired question", sort_order: 2, active: false, details: { equipment: ["baler"] } },
  { list: "machine_answer", value: "wheels", label: "Wheels", parent_value: "undercarriage", sort_order: 0, active: true, details: {} },
  { list: "machine_answer", value: "tracks", label: "Tracks", parent_value: "undercarriage", sort_order: 1, active: true, details: {} },
  { list: "machine_answer", value: "steel", label: "Steel", parent_value: "undercarriage", sort_order: 2, active: false, details: {} },
];
check("types without settings follow the app: tractors have guidance, planters planter technology",
  canHaveGuidance(typed, "tractor") && !canHaveGuidance(typed, "planter") && hasPlanterTechnology(typed, "planter") && !hasPlanterTechnology(typed, "tractor"));
check("type settings decide the rest", canHaveGuidance(typed, "combine") && !canHaveGuidance(typed, "baler") && !canHaveGuidance(typed, "skidSteer"));
check("each type is asked its own questions", questionsFor(typed, "combine").map((q) => q.value).join() === "undercarriage"
  && questionsFor(typed, "baler").map((q) => q.value).join() === "balerType");
check("a hidden question still shows on a machine that answered it", questionsFor(typed, "baler", ["old"]).map((q) => q.value).join() === "balerType,old");
check("answers sit under their question; a hidden one shows only when chosen", answerChoices(typed, "undercarriage").map((a) => a.value).join() === "wheels,tracks"
  && answerChoices(typed, "undercarriage", "steel").map((a) => a.value).join() === "wheels,tracks,steel");
check("saved answers drop blanks and other types' questions, but keep unknown ones",
  JSON.stringify(cleanAnswers(typed, "combine", { undercarriage: "tracks", balerType: "round", loader: "", future: "x" })) === '{"undercarriage":"tracks","future":"x"}');
{
  // Typed answers: only for a question that allows them, saved as the text itself.
  const open = typed.map((row) => (row.value === "undercarriage" ? { ...row, details: { ...row.details, typed: true } } : row));
  check("a question takes typed answers only when its setting is on", allowsTyped(open, "undercarriage")
    && !allowsTyped(typed, "undercarriage") && !allowsTyped(open, "balerType"));
  check("an answer the list doesn't have was typed; a hidden one wasn't", isTypedAnswer(open, "undercarriage", "Half tracks")
    && !isTypedAnswer(open, "undercarriage", "tracks") && !isTypedAnswer(open, "undercarriage", "steel") && !isTypedAnswer(open, "undercarriage", " "));
  check("typed text is tidied, and naming a listed answer picks it", typedAnswer(open, "undercarriage", "  Half   tracks ") === "Half tracks"
    && typedAnswer(open, "undercarriage", "TRACKS ") === "tracks" && typedAnswer(open, "undercarriage", "x".repeat(200)).length === TYPED_ANSWER_LIMIT);
  check("saving tidies typed answers only where they're allowed",
    JSON.stringify(cleanAnswers(open, "combine", { undercarriage: " Half  tracks" })) === '{"undercarriage":"Half tracks"}'
    && JSON.stringify(cleanAnswers(open, "combine", { undercarriage: "wheels " })) === '{"undercarriage":"wheels"}'
    && JSON.stringify(cleanAnswers(open, "combine", { undercarriage: "   " })) === "{}"
    && cleanAnswers(typed, "combine", { undercarriage: "Half  tracks" }).undercarriage === "Half  tracks");
}
check("a cleaned machine carries its answers", cleanMachine({ manufacturer: "Gleaner", equipment_type: "combine", details: { undercarriage: "tracks" } }, typed).details.undercarriage === "tracks");

// Features
const existing = [{ id: "f1", kind: "isobus", state: "installed" }, { id: "f2", kind: "legacy", state: "unknown" }];
const changes = featureChanges(existing, { isobus: "notInstalled", legacy: "unknown", vDrive: "installed", other: "unknown" });
check("existing feature rows are updated, never duplicated", changes.updates.map((f) => `${f.id}:${f.state}`).join() === "f1:notInstalled");
check("new kinds are inserted, but not when left Unknown", changes.inserts.map((f) => `${f.kind}:${f.state}`).join() === "vDrive:installed");
check("states read back by kind", featureStates(existing).isobus === "installed");

// Display and search
check("machine names join make and model", machineName({ manufacturer: "Kinze", model_name: "3660" }) === "Kinze 3660" && machineName({}) === "Unnamed machine");
const customers = [
  { id: "a", name: "Hillcrest Farms", email: "", phone: "555-0142", location_id: "north" },
  { id: "b", name: "Prairie Creek", email: "", phone: "", location_id: "south", archived_at: "2026-01-01" },
];
const fleet = [{ customer_id: "a", manufacturer: "Kinze", model_name: "3660", serial_number: "K-16" }];
check("search finds a customer by their machine's serial", findCustomers(customers, fleet, { search: "k-16" }).map((c) => c.id).join() === "a");
check("archived customers are hidden unless asked", findCustomers(customers, fleet).length === 1 && findCustomers(customers, fleet, { archived: true }).length === 2);
check("a store filter keeps that store's customers", findCustomers(customers, fleet, { store: "south", archived: true }).map((c) => c.id).join() === "b");
{
  const open = openCustomers();
  check("customers start closed", !open.isOpen("a", false));
  open.set("b", true, false);
  check("one opens on its own", open.isOpen("b", false) && !open.isOpen("a", false));
  check("a search opens what it finds", open.isOpen("a", true) && open.isOpen("b", true));
  open.set("b", false, true);
  check("one can be closed while searching", !open.isOpen("b", true) && open.isOpen("a", true));
  check("…and clearing the search leaves the list as it was", open.isOpen("b", false) && !open.isOpen("a", false));
  open.searchChanged();
  check("another search opens it again", open.isOpen("b", true));
  open.set("b", false, false);
  check("a customer closes again", !open.isOpen("b", false));
}

// GNSS receivers and subscriptions (the app's Machine.tiesSubscriptionsToReceivers and receiverMoveTargets)
const receiverRows = [...rows,
  { list: "equipment_type", value: "planter", label: "Planter", sort_order: 1, active: true, details: { guidance: false } },
  { list: "receiver_correction_level", value: "high", label: "High (RTK)", sort_order: 0, active: true, details: {} },
];
const ptxTractor = { id: "m-ptx", customer_id: "c1", equipment_type: "tractor", guidance_system: "ptx", manufacturer: "MF", model_name: "7S.180" };
const fendtTractor = { id: "m-fendt", customer_id: "c1", equipment_type: "tractor", guidance_system: "fendtGuide", manufacturer: "Fendt", model_name: "724" };
check("aftermarket guidance ties subscriptions to receivers", tiesSubscriptionsToReceivers(receiverRows, ptxTractor));
check("factory guidance keeps them on the machine", !tiesSubscriptionsToReceivers(receiverRows, fendtTractor));
check("types without guidance don't", !tiesSubscriptionsToReceivers(receiverRows, { equipment_type: "planter", guidance_system: "ptx" }));
check("only receivers are receivers", isReceiver({ kind: "receiver" }) && !isReceiver({ kind: "display" }) && !isReceiver(null));
check("a receiver in a line", receiverSummary(receiverRows, { model_name: "AG-25", serial_number: "1234", correction_level: "high" }) === "AG-25 · S/N 1234 · High (RTK)");
check("…leaving out what isn't known", receiverSummary(receiverRows, { model_name: "", serial_number: "", correction_level: "unknown" }) === "GNSS receiver");
const farmMachines = [
  ptxTractor, fendtTractor,
  { id: "m-planter", customer_id: "c1", equipment_type: "planter", manufacturer: "Kinze", model_name: "3660" },
  { id: "m-old", customer_id: "c1", equipment_type: "tractor", manufacturer: "MF", model_name: "6499", archived_at: "2026-01-01" },
  { id: "m-neighbor", customer_id: "c2", equipment_type: "tractor", manufacturer: "Case", model_name: "Magnum" },
  { id: "m-raven", customer_id: "c1", equipment_type: "tractor", guidance_system: "raven", manufacturer: "Case", model_name: "Puma" },
];
check("a receiver moves only to the customer's other active guidance machines, by name",
  receiverMoveTargets(receiverRows, farmMachines, ptxTractor).map((m) => m.id).join() === "m-raven,m-fendt");
check("…and nowhere without a customer", receiverMoveTargets(receiverRows, farmMachines, { id: "x", customer_id: null }).length === 0);
check("an aftermarket subscription needs its receiver", subscriptionProblems(receiverRows, ptxTractor, { component_id: null }).length === 1
  && subscriptionProblems(receiverRows, ptxTractor, { component_id: "r1" }).length === 0);
check("a factory one doesn't", subscriptionProblems(receiverRows, fendtTractor, { component_id: null }).length === 0);
check("the move question names what moves", moveQuestion("AG-25", 1, "Fendt 724", "MF 7S.180") === "Move the AG-25 receiver and its 1 subscription from Fendt 724 to MF 7S.180?"
  && moveQuestion("AG-25", 2, "A", "B") === "Move the AG-25 receiver and its 2 subscriptions from A to B?"
  && moveQuestion("AG-25", 0, "A", "B") === "Move the AG-25 receiver from A to B?");

// Service meters (SMU): which a type reads, and the rules for a reading (the app's MeterEntry)
{
  const meterRows = [
    { list: "service_meter", value: "engineHours", label: "Engine hours", active: true, sort_order: 0, details: { unit: "hours", equipment: ["tractor", "combine"] } },
    { list: "service_meter", value: "separatorHours", label: "Separator hours", active: true, sort_order: 1, details: { unit: "hours", equipment: ["combine"] } },
    { list: "service_meter", value: "odometer", label: "Odometer", active: true, sort_order: 2, details: { unit: "miles", equipment: ["truck"] } },
    { list: "service_meter", value: "oldMeter", label: "Old", active: false, sort_order: 3, details: { equipment: ["combine"] } },
  ];
  check("a combine reads engine and separator hours", metersFor(meterRows, "combine").map((m) => m.value).join() === "engineHours,separatorHours");
  check("a truck reads its odometer, a planter nothing", metersFor(meterRows, "truck").map((m) => m.value).join() === "odometer" && metersFor(meterRows, "planter").length === 0);
  check("units, hours when unset", meterUnit(meterRows, "odometer") === "miles" && meterUnit(meterRows, "oldMeter") === "hours");
  check("numbers: commas ignored, one decimal", meterNumber("1,240.55") === 1240.6 && meterNumber("12") === 12);
  check("…never below zero or not a number", meterNumber("-4") === null && meterNumber("lots") === null && meterNumber("") === null);
  check("readings read plainly", formatReading({ value: 1240.5 }, "hours") === "1,240.5 hours" && formatReading({ value: 88, readOn: "x" }, "miles") === "88 miles");
  check("…and say why one couldn't be read", formatReading({ value: null, note: "display blank" }) === "Couldn't be read: display blank");
  const last = { value: 1240.5, readOn: "2026-11-01" };
  check("an empty reading isn't ready", meterProblem({ text: "" }, last) !== null);
  check("a higher reading is ready", meterProblem({ text: "1300" }, last) === null);
  const lower = meterProblem({ text: "12" }, last);
  check("a lower one asks for confirmation", lower?.lower === true && lower.message.includes("1,240.5 hours"));
  check("…and is ready once confirmed", meterProblem({ text: "12", confirmedLower: true }, last) === null);
  check("can't read it needs a reason", meterProblem({ cantRead: true, reason: " " }, last) !== null && meterProblem({ cantRead: true, reason: "x".repeat(201) }, last) !== null);
  check("…which is kept", JSON.stringify(meterReadingFrom({ cantRead: true, reason: "display blank" }, last, "2026-12-04")) === '{"value":null,"readOn":"2026-12-04","note":"display blank"}');
  check("a reading is saved with its day", JSON.stringify(meterReadingFrom({ text: "1,300" }, last, "2026-12-04")) === '{"value":1300,"readOn":"2026-12-04"}');
  check("nothing saved until it's ready", meterReadingFrom({ text: "12" }, last, "2026-12-04") === null);
  check("other meters keep their readings", JSON.stringify(withReading({ a: { value: 1 } }, "b", { value: 2 })) === '{"a":{"value":1},"b":{"value":2}}');
}

{
  // Headers (2026-12-24): machines of their own, on one machine at a time.
  const type = (value, usesIt) => ({ list: "equipment_type", value, label: value, parent_value: null, sort_order: 0, active: true, details: usesIt === undefined ? {} : { usesHeaders: usesIt } });
  const question = (value, equipment, order = 0) => ({ list: "machine_question", value, label: value, parent_value: null, sort_order: order, active: true, details: { equipment, typed: true } });
  const answer = (parent, value, label) => ({ list: "machine_answer", value, label, parent_value: parent, sort_order: 0, active: true, details: {} });
  const rows = [
    type("combine", true), type("windrower", true), type("tractor"), type("header", true),
    question("separator", ["combine"]), question("combineHeader", ["combine"], 1), question("headerType", ["header"]), question("headerRows", ["header"], 1),
    answer("headerType", "corn", "Corn head"), answer("headerRows", "rows8", "8 rows"), answer("combineHeader", "corn", "Corn"),
  ];
  const farm = [
    { id: "c", customer_id: "a", equipment_type: "combine", manufacturer: "Gleaner", model_name: "S98" },
    { id: "w", customer_id: "a", equipment_type: "windrower", manufacturer: "MF", model_name: "WR9980" },
    { id: "t", customer_id: "a", equipment_type: "tractor", manufacturer: "Fendt", model_name: "724" },
    { id: "h1", customer_id: "a", equipment_type: "header", manufacturer: "Gleaner", model_name: "9255", serial_number: "1", attached_to: "c" },
    { id: "h2", customer_id: "a", equipment_type: "header", manufacturer: "Gleaner", model_name: "3308", serial_number: "2", attached_to: "w", details: { headerType: "corn", headerRows: "rows8" } },
    { id: "h3", customer_id: "a", equipment_type: "header", manufacturer: "Geringhoff", model_name: "Custom", serial_number: "3", attached_to: null, details: { headerType: "Stripper" } },
    { id: "h4", customer_id: "a", equipment_type: "header", manufacturer: "Old", model_name: "One", attached_to: "c", archived_at: "2026-01-01" },
    { id: "h5", customer_id: "b", equipment_type: "header", manufacturer: "Other", model_name: "Farm", attached_to: null },
  ];
  const [combine, , , draper, corn, loose] = farm;
  check("a header, and what takes one", isHeader(draper) && !isHeader(combine) && usesHeaders(rows, "combine") && !usesHeaders(rows, "tractor") && !usesHeaders(rows, "header"));
  check("the headers on a machine, not archived ones", attachedHeaders(farm, combine).map((h) => h.id).join() === "h1");
  check("the farm's others can go on it, unattached first", attachableHeaders(farm, combine).map((h) => h.id).join() === "h3,h2");
  check("a header goes on the farm's machines that take one", attachTargets(rows, farm, draper).map((m) => m.id).join() === "c,w");
  check("…and keeps showing the one it's on", attachTargets(rows, farm, { ...loose, attached_to: "t" }).map((m) => m.id).join() === "t,c,w");
  check("a header in a few words, typed answers as written", headerSummary(rows, corn) === "Corn head · 8 rows" && headerSummary(rows, loose) === "Stripper" && headerSummary(rows, draper) === "");
  check("where a header is", attachedWords(farm, corn) === "On MF WR9980" && attachedWords(farm, loose) === "" && attachedWords([corn], corn) === "On a machine at another store");
  check("lists put a header right after its machine", inListOrder(farm.slice(0, 6)).map((m) => m.id).join() === "t,h3,c,h1,w,h2");
  check("only a header is saved attached", cleanMachine({ ...draper }, rows).attached_to === "c" && cleanMachine({ ...combine, attached_to: "w" }, rows).attached_to === null
    && cleanMachine({ ...loose, attached_to: "" }, rows).attached_to === null);
  check("questions the headers answer aren't asked or kept", questionsFor(rows, "combine", ["combineHeader"]).map((q) => q.value).join() === "separator"
    && JSON.stringify(cleanAnswers(rows, "combine", { combineHeader: "corn", separator: "rotary" })) === '{"separator":"rotary"}');
}

// A farm with its own account: no customers, machines by location, and everyone reaches every location
{
  const [farmOwner, farmAdmin, farmHand] = ["owner", "admin", "employee"].map((role) => ({ id: role, role, location_id: role === "owner" ? null : "north", farm: true }));
  check("everyone on a farm edits at every location", [farmOwner, farmAdmin, farmHand].every((v) => canEdit(v, "north") && canEdit(v, "south")));
  check("…and may choose any that's in use", storesFor(farmHand, stores).map((s) => s.id).join() === "north,south");
  check("…while owners and admins manage at every one", canManage(farmAdmin, "south") && canManage(farmOwner, "south") && !canManage(farmHand, "north"));
  check("a dealer's staff still keep to their store", !canEdit(tech, "south") && storesFor(tech, stores).map((s) => s.id).join() === "north");
  const draft = { manufacturer: "Massey Ferguson", model_name: "8S.265", location_id: "south", customer_id: null };
  check("a farm's machine needs no customer", machineProblems(draft, true).length === 0 && machineProblems(draft).includes("Choose the customer."));
  check("…but a location", machineProblems({ ...draft, location_id: "" }, true).includes("Choose a location."));
  check("…and is saved without one", cleanMachine({ ...draft, customer_id: undefined }, []).customer_id === null);

  const own = [
    { id: "t", location_id: "north", customer_id: null, manufacturer: "Fendt", model_name: "724", serial_number: "F1", archived_at: null },
    { id: "c", location_id: "south", customer_id: null, manufacturer: "Gleaner", model_name: "S97", equipment_type: "combine", archived_at: null },
    { id: "h", location_id: "north", customer_id: null, manufacturer: "Geringhoff", model_name: "RD830", equipment_type: "header", attached_to: null, archived_at: null },
    { id: "x", location_id: "north", customer_id: null, manufacturer: "Hesston", model_name: "4760", archived_at: "2026-11-01T00:00:00Z" },
    { id: "lost", location_id: "gone", customer_id: null, manufacturer: "Case", model_name: "580", archived_at: null },
  ];
  const types = [
    { list: "equipment_type", value: "tractor", active: true, details: { guidance: true } },
    { list: "equipment_type", value: "combine", active: true, details: { guidance: true, usesHeaders: true } },
    { list: "equipment_type", value: "header", active: true, details: {} },
  ];
  check("a header goes on the farm's machine at any location", attachTargets(types, own, own[2]).map((m) => m.id).join() === "c");
  check("…and the machine offers it", attachableHeaders(own, own[1]).map((m) => m.id).join() === "h");
  check("…but never on a customer's machine", attachTargets(types, [{ ...own[1], customer_id: "k1" }], own[2]).length === 0);
  check("a receiver moves to any of the farm's machines", receiverMoveTargets(types, own, own[0]).map((m) => m.id).includes("c"));

  const groups = locationGroups(own, stores, {});
  check("machines sit under their location", groups.find((g) => g.id === "north").machines.map((m) => m.id).sort().join() === "h,t" && groups.find((g) => g.id === "south").total === 1);
  check("a location with no machines still shows", locationGroups([], stores, {}).map((g) => g.id).join().includes("south"));
  check("…unless it's turned off", !locationGroups([], stores, {}).some((g) => g.id === "old"));
  check("a machine whose location is gone isn't lost", groups.find((g) => g.id === NO_LOCATION)?.machines[0].id === "lost");
  check("archived machines show when asked", locationGroups(own, stores, { archived: true }).find((g) => g.id === "north").machines.length === 3);
  check("searching finds a machine and keeps only its location", locationGroups(own, stores, { search: "gleaner" }).map((g) => g.id).join() === "south");
  check("…or a location by name, with all its machines", locationGroups(own, stores, { search: "north" })[0].machines.length === 2);

  const sources = subscriptionSources(true, "notVerified").map((s) => s.value);
  check("a farm has no customer to report a subscription", !sources.includes("customerReported") && subscriptionSources(false, "notVerified").some((s) => s.value === "customerReported"));
  check("…but one already saved so still reads", subscriptionSources(true, "customerReported").some((s) => s.value === "customerReported"));
}

print(`${passed} passed, ${failures.length} failed`);
for (const name of failures) print(`FAIL ${name}`);
if (failures.length) throw new Error(`${failures.length} failed`);
