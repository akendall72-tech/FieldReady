// Tests for js/organization-model.js (dealer or farm). Run with the JavaScript engine built into macOS:
//
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m tests/organization-model.test.mjs

import { KINDS, isFarmKind, isFarmStaff, seesEveryLocation, placeWords, viewerFrom } from "../js/organization-model.js";
import { blankOrganization, newOrganizationProblems, renameProblems, summary, handoverMessage } from "../js/organizations-model.js";

let passed = 0;
const failures = [];
function check(name, condition) {
  if (condition) passed += 1;
  else failures.push(name);
}

const dealer = { name: "Agri-Service", kind: "dealer" };
const farm = { name: "Rivera Farms", kind: "farm" };
const person = (role, organizations, more = {}) => ({ id: role, role, location_id: role === "owner" ? null : "north", customer_id: null, organizations, ...more });

check("an organization is a dealer or a farm", KINDS.map((k) => k.value).join() === "dealer,farm");
check("one read before the change is a dealer", !isFarmKind(undefined) && !isFarmKind(null) && !isFarmStaff(person("owner", { name: "Old" })) && !isFarmStaff(person("owner", null)));
check("a farm's staff", ["owner", "admin", "employee"].every((role) => isFarmStaff(person(role, farm)) && !isFarmStaff(person(role, dealer))));
check("a dealer's customer isn't a farm's staff", !isFarmStaff(person("customer", dealer)));
check("owners see every store, and everyone on a farm every location", seesEveryLocation(person("owner", dealer)) && seesEveryLocation(person("employee", farm)));
check("…while a dealer's staff see their own", !seesEveryLocation(person("admin", dealer)) && !seesEveryLocation(person("employee", dealer)));
check("stores are a farm's locations", placeWords(true).one === "location" && placeWords(true).Every === "Every location" && placeWords(false).many === "stores");
check("who's looking says if it's a farm", viewerFrom(person("employee", farm)).farm === true && viewerFrom(person("employee", dealer)).farm === false && viewerFrom(person("admin", dealer)).location_id === "north");

// Setting one up
{
  const list = [{ id: "a", owners: [], ...dealer }, { id: "f", owners: [], ...farm }];
  const ok = { ...blankOrganization(), kind: "farm", name: "Hill Farms", storeName: "Home Place", ownerName: "Pat Hill", ownerEmail: "pat@example.com" };
  check("a new organization starts as a dealer", blankOrganization().kind === "dealer");
  check("a farm can be set up", newOrganizationProblems(ok, list).length === 0);
  check("…with its first location", newOrganizationProblems({ ...ok, storeName: "" }, list).includes("Enter the first location's name."));
  check("two farms may share a name", newOrganizationProblems({ ...ok, name: "Rivera Farms" }, list).length === 0);
  check("…but not two dealers", newOrganizationProblems({ ...ok, kind: "dealer", name: "Agri-Service" }, list).length > 0);
  check("…nor by renaming", renameProblems("Rivera Farms", { id: "g", kind: "farm", name: "Hill Farms" }, list).length === 0
    && renameProblems("Agri-Service", { id: "b", kind: "dealer", name: "Prairie Ag" }, list).length > 0);
  const line = summary({ kind: "farm", stores: [{ active: true }, { active: true }], staff: 3, customerLogins: 0, level: 1, staffLimit: 50 });
  check("a farm's line has locations and no customer logins", line === "Level 1 · 2 locations · 3 of 50 staff");
  const message = JSON.stringify(handoverMessage({ kind: "invite", organizationName: "Hill Farms", ownerName: "Pat", email: "pat@example.com", link: "https://example.com", farm: true }));
  check("what its owner is told doesn't mention customers or stores", !/customer|store|dealer/i.test(message));
}

print(`${passed} passed, ${failures.length} failed`);
for (const name of failures) print(`FAIL ${name}`);
if (failures.length) throw new Error(`${failures.length} failed`);
