// What kind of organization someone works for, and the words that go with it (2026-12-25). A dealer's
// machines belong to its customers, who belong to its stores. A farm has no customers: its machines sit
// under its own locations (the same `locations` rows a dealer calls stores), and everyone on staff
// reaches every location. Pure functions, no page code, so they're tested on their own
// (tests/organization-model.test.mjs). The database decides who sees what (private.can_access and
// private.can_manage in supabase/migrations/…_farm_organizations.sql); the app's side is
// UserProfile.isFarmStaff.

/** What Prime Theory Labs chooses from when it sets an organization up. It can't be changed afterward. */
export const KINDS = [
  { value: "dealer", label: "Dealer", about: "Machines belong to customers. Staff work at a store, and customers can have logins." },
  { value: "farm", label: "Farm", about: "Machines sit under the farm's own locations, and everyone on the farm sees all of them. No customers or promotions." },
];

export const isFarmKind = (kind) => kind === "farm";

/** Whether this person works for a farm (a dealer's customer logins never do: their organization is the dealer). */
export const isFarmStaff = (profile) => profile?.role !== "customer" && isFarmKind(profile?.organizations?.kind);

/** Whether this person's records come from every location: owners anywhere, and all of a farm's staff. */
export const seesEveryLocation = (profile) => profile?.role === "owner" || isFarmStaff(profile);

const STORE = { one: "store", One: "Store", many: "stores", Many: "Stores", every: "every store", Every: "Every store" };
const LOCATION = { one: "location", One: "Location", many: "locations", Many: "Locations", every: "every location", Every: "Every location" };

/** What this organization calls the places its machines are at: a dealer's stores, a farm's locations. */
export const placeWords = (farm) => (farm ? LOCATION : STORE);

/** The person's details the page rules go by (equipment-model.js, people-model.js). */
export const viewerFrom = (profile) => ({
  id: profile.id, role: profile.role, location_id: profile.location_id, customer_id: profile.customer_id ?? null, farm: isFarmStaff(profile),
});
