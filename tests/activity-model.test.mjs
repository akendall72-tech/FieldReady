// Tests for js/activity-model.js. Run with the JavaScript engine built into macOS (no installs):
//
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m tests/activity-model.test.mjs

import { ACTIVITY_GROUPS, activityGroups, groupFilter, describeActivity, actorLabel } from "../js/activity-model.js";

let passed = 0;
const failures = [];
function check(name, condition) {
  if (condition) passed += 1;
  else failures.push(name);
}
const say = (action, subject, details = {}) => describeActivity({ action, subject, details });

// Filters
check("All has no filter", groupFilter("all") === null);
check("an unknown filter shows everything", groupFilter("nonsense") === null);
check("People covers people, logins and two-step", groupFilter("people") === "action.like.person.*,action.like.login.*,action.like.two_step.*");
check("Emails covers sent and failed", groupFilter("emails") === "action.like.email.*");
const actions = ["person.changed", "person.access_off", "person.access_on", "person.removed", "login.created", "login.deleted", "two_step.reset",
  "email.sent", "email.failed", "store.added", "store.renamed", "store.closed", "store.reopened", "store.removed", "contact.added",
  "contact.changed", "contact.removed", "organization.created", "organization.renamed", "organization.level_changed", "organization.deactivated", "organization.reactivated", "organization.changed", "form.published", "form.retired",
  "option.added", "option.changed", "option.removed", "customer.deleted", "machine.deleted", "inspection.deleted",
  "promotion.published", "promotion.stopped", "lead.new", "lead.contacted", "lead.sold", "lead.notInterested", "receiver.moved"];
const groupsOf = (action) => ACTIVITY_GROUPS.filter((g) => g.prefixes.some((p) => action.startsWith(p))).map((g) => g.id);
check("every action the database and the function record has exactly one filter", actions.every((action) => groupsOf(action).length === 1));

// Wording
check("a receiver moved between a customer's machines", say("receiver.moved", "AG-25", { serial: "1234", from: "Fendt 724", to: "MF 7S.180" })
  === "moved receiver AG-25 (S/N 1234) from Fendt 724 to MF 7S.180");
check("an organization's level", say("organization.level_changed", "Agri-Service", { level: [1, 2] })
  === "changed the organization's level from Level 1 to Level 2");
check("a new organization's level", say("organization.created", "Prairie", { store: "Main", level: 3 }) === "set up the organization Prairie with the store Main at Level 3");
check("Records shows receiver moves", groupFilter("records").includes("action.like.receiver.*"));
check("role and store changes", say("person.changed", "Erin Tech", { role: ["employee", "admin"], store: ["North", "South"] })
  === "changed Erin Tech: role employee → admin; store North → South");
check("a store set for the first time", say("person.changed", "Erin", { store: [null, "North"] }) === "changed Erin: store none → North");
check("access turned off", say("person.access_off", "Pat") === "turned off Pat's access");
check("a new login with its role", say("login.created", "Pat", { email: "pat@x.test", role: "employee" }) === "added a login for Pat (pat@x.test) as an employee");
check("…an admin", say("login.created", "Pat", { email: "pat@x.test", role: "admin" }) === "added a login for Pat (pat@x.test) as an admin");
check("…a customer login", say("login.created", "Hank", { email: "h@x.test", role: "customer" }) === "added a login for Hank (h@x.test) as a customer login");
check("the email isn't repeated when it's the name", say("login.deleted", "pat@x.test", { email: "pat@x.test" }) === "deleted pat@x.test's login");
check("an invitation emailed", say("email.sent", "Pat", { email: "pat@x.test", kind: "staff" }) === "emailed Pat an invitation (pat@x.test)");
check("a password link emailed", say("email.sent", "Pat", { kind: "reset" }) === "emailed Pat a password link");
check("an email that failed, link shown", say("email.failed", "Pat", { linkShown: true }) === "couldn't email Pat; the link was shown to copy");
check("a renamed store", say("store.renamed", "South", { name: ["Old South", "South"] }) === "renamed a store: Old South → South");
check("a store contact", say("contact.added", "Sam", { role: "ptx_specialist", store: "North" }) === "added Sam as a store contact (PTx specialist, North)");
check("an organization deactivated", say("organization.deactivated", "Prairie", { staff: 3, customer_logins: 1 })
  === "deactivated the organization, turning off 3 staff logins and 1 customer login");
check("…and reactivated", say("organization.reactivated", "Prairie", { staff: 1, customer_logins: 0 })
  === "reactivated the organization, turning 1 staff login back on");
check("customer inspections turned off", say("organization.changed", "Agri-Service", { customer_inspections: [true, false] }) === "turned customer inspections off");
check("…and on", say("organization.changed", "Agri-Service", { customer_inspections: [false, true] }) === "turned customer inspections on");
check("the promotions permission", say("person.changed", "Sam", { promotions: [false, true] }) === "changed Sam: can now manage promotions");
check("the forms and options permission", say("person.changed", "Sam", { setup: [false, true] }) === "changed Sam: can now edit forms and options");
check("…taken away", say("person.changed", "Sam", { setup: [true, false] }) === "changed Sam: can no longer edit forms and options");
check("the lead manager box", say("person.changed", "Sam", { leads: [false, true] }) === "changed Sam: is now a customer lead manager");
check("the custom checklists permission", say("person.changed", "Sam", { custom: [false, true] }) === "changed Sam: can now make custom checklists"
  && say("person.changed", "Sam", { custom: [true, false] }) === "changed Sam: can no longer make custom checklists");
check("an emailed offer", say("promotion.emailed", "Renew early", { count: 12 }) === "emailed the offer Renew early to 12 farms");
check("…to one farm", say("promotion.emailed", "Renew early", { count: 1 }) === "emailed the offer Renew early to 1 farm");
check("a farm unsubscribing", say("customer.unsubscribed", "Hillcrest Farms", { email: "office@hillcrest.example" }) === "stopped offer emails with the link in one (office@hillcrest.example)");
check("the mailing address", say("organization.changed", "Dealer", { mailing_address: ["", "12 Main St"] }) === "changed the mailing address for offer emails");
check("contact titles", say("organization.changed", "Dealer", { contact_titles: [{}, { sales: "Sales Team" }] }) === "renamed the store contact titles");
check("a published offer", say("promotion.published", "Renew early", { ends: "2026-12-10" }) === "published the offer Renew early (until 2026-12-10)");
check("a new lead", say("lead.new", "Hillcrest Farms", { offer: "Renew early", machine: "Fendt 724" }) === "tapped I'm interested in Renew early for the Fendt 724 (Hillcrest Farms)");
check("a lead sold", say("lead.sold", "Hillcrest Farms", { offer: "Renew early" }) === "marked Hillcrest Farms's interest in Renew early as sold");
check("a lead email", say("email.sent", "Hillcrest Farms", { kind: "lead", email: "sam@x.test" }) === "emailed the store about Hillcrest Farms's interest (sam@x.test)");
check("a published form", say("form.published", "PTx guidance inspection 1.1") === "published the PTx guidance inspection 1.1 form");
check("an option added names its list", say("option.added", "Trimble RTX", { list: "correction_service" }) === "added Trimble RTX to correction services");
check("an option renamed and hidden", say("option.changed", "Trimble RTX", { list: "correction_service", label: ["RTX", "Trimble RTX"], shown: [true, false] })
  === "changed Trimble RTX in correction services: renamed from RTX, hidden");
check("an unknown list still reads", say("option.removed", "X", { list: "made_up_list" }) === "removed X from made up list");
check("a deleted inspection", say("inspection.deleted", "Field Ready · 2026-11-05") === "deleted an inspection (Field Ready · 2026-11-05)");
check("an action the page doesn't know yet", say("future.thing", "Y") === "future.thing: Y");
const onFarm = (action, subject, details = {}) => describeActivity({ action, subject, details }, true);
check("a farm's stores are locations", onFarm("store.added", "North Place") === "added the location North Place" && onFarm("store.closed", "North Place") === "closed the location North Place");
check("…and a dealer's are stores", say("store.added", "Twin Falls") === "added the store Twin Falls");
check("a farm that was set up", say("organization.created", "Rivera Farms", { kind: "farm", store: "Home Place", level: 1 }) === "set up the farm Rivera Farms with the location Home Place at Level 1");
check("a farm's filters leave out promotions", !activityGroups(true).some((g) => g.id === "promotions") && activityGroups(true).some((g) => g.label === "Locations")
  && activityGroups(false).some((g) => g.id === "promotions"));
check("a missing subject", say("person.access_on", "") === "turned on someone's access");
check("who did it", actorLabel({ actor_name: " Olivia " }) === "Olivia" && actorLabel({ actor_name: "" }) === "Someone");

if (failures.length) {
  print(`activity model: ${passed} passed, ${failures.length} failed`);
  for (const name of failures) print(`  FAIL ${name}`);
  throw new Error("activity model tests failed");
}
print(`activity model: ${passed} checks passed`);
