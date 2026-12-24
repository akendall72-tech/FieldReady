// Tests for js/people-model.js. Run with the JavaScript engine built into macOS (no installs):
//
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m tests/people-model.test.mjs

import {
  rolesFor, permissions, isLastOwner, newPersonProblems, sortPeople, temporaryPassword, roleLabel, staffRoom, levelLabel, levelInfo,
  canEditSetup, canGiveSetup, canManageLeads, canGiveLeads, canEditCustom, canGiveCustom, seesPromotions,
  ROLES, rolesAbout, canUnlinkAgriBarn, suggestedStore, removeProblem, canTurnOff, canTurnBackOn, byAccess,
} from "../js/people-model.js";

let passed = 0;
const failures = [];
function check(name, condition) {
  if (condition) passed += 1;
  else failures.push(name);
}

const person = (id, role, location_id, extra = {}) => ({ id, role, location_id, active: true, email: `${id}@example.com`, full_name: id, ...extra });
const owner = person("owner", "owner", null);
const admin = person("admin", "admin", "north");
const tech = person("tech", "employee", "north");
const southTech = person("southTech", "employee", "south");
const southAdmin = person("southAdmin", "admin", "south");
const people = [owner, admin, tech, southTech, southAdmin];

// Adding people
check("owners give any role", rolesFor(owner).join() === "owner,admin,employee");
check("admins add employees only", rolesFor(admin).join() === "employee");
check("employees add nobody", rolesFor(tech).length === 0);

// The forms and options permission
check("owners always edit forms and options", canEditSetup(owner) && canEditSetup({ ...owner, can_edit_setup: false }));
check("other staff only with the permission", !canEditSetup(admin) && !canEditSetup(tech)
  && canEditSetup({ ...tech, can_edit_setup: true }) && canEditSetup({ ...admin, can_edit_setup: true }));
check("customer logins never", !canEditSetup({ id: "cust", role: "customer", can_edit_setup: true }));
check("nobody signed in can't", !canEditSetup(null));
check("owners give it to admins and employees", canGiveSetup(owner, admin) && canGiveSetup(owner, tech) && canGiveSetup(owner, southAdmin));
check("…not to owners or customer logins", !canGiveSetup(owner, person("owner2", "owner", null)) && !canGiveSetup(owner, person("cust", "customer", null)));
check("…and not to themselves", !canGiveSetup(owner, owner));
check("admins and employees can't give it", !canGiveSetup(admin, tech) && !canGiveSetup({ ...tech, can_edit_setup: true }, southTech));

// The custom checklists permission (2026-11-25)
check("owners always make custom checklists", canEditCustom(owner) && canEditCustom({ ...owner, can_edit_custom: false }));
check("other staff only with the permission", !canEditCustom(admin) && !canEditCustom(tech) && canEditCustom({ ...tech, can_edit_custom: true }));
check("…which is separate from forms and options", !canEditCustom({ ...tech, can_edit_setup: true }) && !canEditSetup({ ...tech, can_edit_custom: true }));
check("customer logins never", !canEditCustom({ id: "cust", role: "customer", can_edit_custom: true }) && !canEditCustom(null));
check("owners give it to admins and employees, not themselves or customers", canGiveCustom(owner, tech) && canGiveCustom(owner, admin)
  && !canGiveCustom(owner, owner) && !canGiveCustom(owner, person("cust", "customer", null)) && !canGiveCustom(admin, tech));

// The customer lead manager box
check("owners always work leads", canManageLeads(owner));
check("other staff only with the box", !canManageLeads(admin) && !canManageLeads(tech) && canManageLeads({ ...tech, can_manage_leads: true }));
check("customer logins never", !canManageLeads({ id: "cust", role: "customer", can_manage_leads: true }));
check("owners give it to admins and employees, not themselves", canGiveLeads(owner, tech) && canGiveLeads(owner, admin) && !canGiveLeads(owner, owner) && !canGiveLeads(admin, tech));
check("Promotions is for owners, promotions managers, and lead managers", seesPromotions(owner)
  && seesPromotions({ ...tech, can_manage_promotions: true }) && seesPromotions({ ...admin, can_manage_leads: true })
  && !seesPromotions(tech) && !seesPromotions(admin) && !seesPromotions({ id: "c", role: "customer", can_manage_leads: true }));

// Changing people
{
  const p = permissions(owner, tech, people);
  check("owners change everything about others", p.name && p.role && p.store && p.access && p.password);
  const self = permissions(owner, owner, people);
  check("owners can't turn off their own access", !self.access);
  check("the last owner stays an owner", isLastOwner(owner, people) && !self.role);
  const second = person("owner2", "owner", null);
  check("with two owners, either can be changed", !isLastOwner(owner, [...people, second]) && permissions(owner, owner, [...people, second]).role);
  check("…but never turn off their own access", !permissions(owner, owner, [...people, second]).access);
}
{
  const p = permissions(admin, tech, people);
  check("admins manage their store's employees", p.name && p.access && p.password && !p.role && !p.store);
  const other = permissions(admin, southTech, people);
  check("admins can't touch other stores", !other.name && !other.access && !other.password);
  const peer = permissions(admin, southAdmin, people);
  check("admins can't change other admins", !peer.access && !peer.password);
  const self = permissions(admin, admin, people);
  check("admins change their own name and password only", self.name && self.password && !self.access && !self.role);
  check("employees change nothing here", Object.values(permissions(tech, tech, people)).every((v) => !v));
}

// The add form
{
  const ok = { full_name: "Pat Tech", email: "Pat@Example.com", role: "employee", location_id: "north" };
  check("a complete new employee is fine", newPersonProblems(ok, owner, people).length === 0);
  check("owners need no store", newPersonProblems({ ...ok, role: "owner", location_id: null }, owner, people).length === 0);
  check("others need a store", newPersonProblems({ ...ok, location_id: null }, owner, people).includes("Choose a store."));
  check("admins can't add admins", newPersonProblems({ ...ok, role: "admin" }, admin, people).includes("Choose a role."));
  check("emails must look right", newPersonProblems({ ...ok, email: "pat" }, owner, people).includes("Enter a valid email address."));
  const full = { level: 1, staff_limit: 50, used: 50 };
  check("a full level takes no new staff login", newPersonProblems(ok, owner, people, [], full).some((p) => p.includes("allows 50 staff logins")));
  check("…but has room for one more below it", newPersonProblems(ok, owner, people, [], { ...full, used: 49 }).length === 0);
  check("…and Level 5 has no limit", newPersonProblems(ok, owner, people, [], { level: 5, staff_limit: null, used: 900 }).length === 0);
  check("…nor does an unknown allowance", newPersonProblems(ok, owner, people, [], null).length === 0);
  check("no one is added twice", newPersonProblems({ ...ok, email: "TECH@example.com" }, owner, people).some((p) => p.includes("already on the list")));
  check("waiting invitations are caught", newPersonProblems(ok, owner, people, [{ email: "pat@example.com" }]).some((p) => p.includes("waiting for a login")));
  check("names are required", newPersonProblems({ ...ok, full_name: " " }, owner, people).includes("Enter their name."));
}

// Order and labels
check("owners, admins, then employees", sortPeople([tech, southAdmin, owner, admin]).map((p) => p.id).join() === "owner,admin,southAdmin,tech");
check("role labels", roleLabel("admin") === "Admin");

// Temporary passwords
{
  const fixed = temporaryPassword((n) => Uint32Array.from({ length: n }, (_, i) => i));
  check("passwords read like Field-BCDE-FGHJ", fixed === "Field-BCDE-FGHJ");
  const real = temporaryPassword((n) => {
    const values = new Uint32Array(n);
    for (let i = 0; i < n; i += 1) values[i] = Math.floor(Math.random() * 2 ** 32);
    return values;
  });
  check("passwords are long enough for the server", real.length >= 13 && /^[A-Z][a-z]+-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(real));
  check("no look-alike characters", !/[01OIL]/.test(real.split("-").slice(1).join("")));
}

// Staff logins and the organization's level
check("nothing to say before it's known", staffRoom(null).line === "" && !staffRoom(null).full);
check("room left", staffRoom({ level: 1, staff_limit: 50, used: 12 }).line === "12 of 50 staff logins in use (Level 1). Customer logins don't count.");
check("full", staffRoom({ level: 1, staff_limit: 50, used: 50 }).full && staffRoom({ level: 1, staff_limit: 50, used: 50 }).line.startsWith("All 50 staff logins of Level 1 are in use."));
check("over after a lower level", staffRoom({ level: 1, staff_limit: 50, used: 63 }).over && staffRoom({ level: 1, staff_limit: 50, used: 63 }).line.includes("Nobody loses access"));
check("no limit", !staffRoom({ level: 5, staff_limit: null, used: 250 }).full && staffRoom({ level: 5, staff_limit: null, used: 250 }).line.includes("no limit"));
check("levels read as ranges", levelLabel(1) === "Level 1 (up to 50 staff)" && levelInfo(9).level === 1);

// Signing in from Agri-Barn
{
  const linked = person("linked", "employee", "north", { agri_barn_user: "ab-1" });
  const paused = person("paused", "employee", "north", { agri_barn_user: "ab-2", agri_barn_paused: true, active: false });
  check("a linked person's store isn't changed here, even by an owner", !permissions(owner, linked, people).store);
  check("…while the rest of what an owner can do stays", permissions(owner, linked, people).role && permissions(owner, linked, people).access);
  check("access Agri-Barn took away isn't given back here", !permissions(owner, paused, people).access && !permissions(admin, paused, people).access);
  check("an admin still switches off a linked employee at their store", permissions(admin, linked, people).access);
  check("anyone else's store still changes", permissions(owner, tech, people).store);
  check("owners unlink, nobody else", canUnlinkAgriBarn(owner, linked) && !canUnlinkAgriBarn(admin, linked) && !canUnlinkAgriBarn(owner, tech));
  const stores = [{ id: "s1", name: "Twin Falls", active: true }, { id: "s2", name: "Moses-Lake", active: true }, { id: "s3", name: "Pasco", active: false }];
  check("a store with the same name is suggested", suggestedStore({ name: "twin falls", storeId: null }, stores)?.id === "s1");
  check("…ignoring punctuation", suggestedStore({ name: "Moses Lake", storeId: null }, stores)?.id === "s2");
  check("…never a store not in use", suggestedStore({ name: "Pasco", storeId: null }, stores) === null);
  check("…nor for a location already paired", suggestedStore({ name: "Twin Falls", storeId: "s2" }, stores) === null);
  check("…nor when nothing matches", suggestedStore({ name: "Admin", storeId: null }, stores) === null);
}

// Removing people, and turning access off and back on
{
  const offTech = person("offTech", "employee", "north", { active: false });
  const linked = person("linked", "employee", "north", { agri_barn_user: "ab-1" });
  const paused = person("paused", "employee", "north", { active: false, agri_barn_user: "ab-2", agri_barn_paused: true });
  const offLinked = person("offLinked", "employee", "north", { active: false, agri_barn_user: "ab-3" });
  const all = [...people, offTech, linked, paused, offLinked];
  check("owners remove someone", removeProblem(owner, tech, all) === null && removeProblem(owner, offTech, all) === null);
  check("…not themselves", removeProblem(owner, owner, all) === "You can't remove yourself.");
  check("…not the only owner", removeProblem(person("owner2", "owner", null), owner, all) === "They're the only owner. Make someone else an owner first.");
  check("…nor someone who signs in from Agri-Barn (Agri-Barn would bring them back)", removeProblem(owner, linked, all)?.includes("Agri-Barn"));
  check("admins and employees remove nobody", removeProblem(admin, tech, all) === "Only owners remove people." && removeProblem(tech, offTech, all) !== null);
  check("owners turn someone's access off", canTurnOff(owner, tech, all) && canTurnOff(owner, linked, all));
  check("…not their own, and not twice", !canTurnOff(owner, owner, all) && !canTurnOff(owner, offTech, all));
  check("admins turn off their own store's employees", canTurnOff(admin, tech, all) && !canTurnOff(admin, southTech, all));
  check("owners turn access back on", canTurnBackOn(owner, offTech, all) && !canTurnBackOn(owner, tech, all));
  check("…including someone from Agri-Barn whom an owner turned off", canTurnBackOn(owner, offLinked, all));
  check("…but not access Agri-Barn took away", !canTurnBackOn(owner, paused, all));
  check("admins turn their own store's employees back on", canTurnBackOn(admin, offTech, all) && !canTurnBackOn(admin, { ...offTech, location_id: "south" }, all));
  const split = byAccess(all);
  check("access-off people are kept apart", split.on.length === people.length + 1 && split.off.map((p) => p.id).join() === "offTech,paused,offLinked");
}

// A farm with its own account: admins look after every employee, and nobody has customer permissions
{
  const people = [
    { id: "o", role: "owner", active: true, location_id: null },
    { id: "a", role: "admin", active: true, location_id: "north" },
    { id: "n", role: "employee", active: true, location_id: "north" },
    { id: "s", role: "employee", active: true, location_id: "south" },
  ];
  const farmAdmin = { id: "a", role: "admin", location_id: "north", farm: true };
  const dealerAdmin = { ...farmAdmin, farm: false };
  check("a farm's admin turns off any employee", canTurnOff(farmAdmin, people[3], people) && !canTurnOff(dealerAdmin, people[3], people));
  check("…but not an owner", !canTurnOff(farmAdmin, people[0], people));
  check("…and doesn't choose roles", !permissions(farmAdmin, people[3], people).role);
  check("a farm's roles don't mention customers or stores", rolesAbout(true).length === ROLES.length && !rolesAbout(true).some((r) => /customer|store/i.test(r.about)));
  check("a dealer's roles read as before", JSON.stringify(rolesAbout(false)) === JSON.stringify(ROLES));
}

print(`${passed} passed, ${failures.length} failed`);
for (const name of failures) print(`FAIL ${name}`);
if (failures.length) throw new Error(`${failures.length} failed`);
