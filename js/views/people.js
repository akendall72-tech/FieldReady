// The People & stores page (People & locations on a farm, which has no customers, so no contacts for
// them, contact titles, promotions, or leads, and where each person's location is only their home one): who can sign in to Field Status, with what role, at which store; the
// stores themselves; and each store's contacts for customers. Customer logins are on the
// Customers page.
//
// Owners manage everyone and every store. Admins manage the employees at their own store. New logins
// and password links go through the `people` server function (they need Supabase's secret key), which
// emails the person a link to choose their password; everything else goes straight to the database,
// whose access rules have the final say.

import * as api from "../api.js";
import { escape, attr, notice, formatDate } from "../ui.js";
import * as model from "../people-model.js";
import { inviteResult, inviteNotice } from "../invite-model.js";
import { inviteCard, copyLink } from "../invite-card.js";
import { placeWords, viewerFrom } from "../organization-model.js";
import { canEditContacts, contactGroups, contactProblems, contactTitles, cleanTitles, titleProblems, TITLE_MAX } from "../customers-model.js";

export function mountPeople(root, { profile }) {
  const isOwner = profile.role === "owner";
  const viewer = viewerFrom(profile);
  const isFarm = viewer.farm;
  const words = placeWords(isFarm);
  /** What a person's location is called: on a farm it's only where the machines they add start. */
  const placeLabel = isFarm ? "Home location" : "Store";
  /** Owners choose any store; on a farm admins do too, since they look after everyone. */
  const choosesPlace = isOwner || isFarm;
  const HOME_HINT = '<p class="hint">Everyone on the farm sees every location. Their home location is where machines they add start.</p>';
  const blankPerson = () => ({ full_name: "", email: "", role: "employee", location_id: isOwner ? "" : profile.location_id });
  const state = {
    /** Staff only; `everyone` and `allInvitations` include customer logins, so no email is used twice. */
    people: [],
    everyone: [],
    invitations: [],
    allInvitations: [],
    stores: [],
    contacts: [],
    /** Owners: requests (made in the app) to delete a login. */
    deletionRequests: [],
    /** The organization's level and staff logins in use (public.staff_allowance), or null before it's known. */
    allowance: null,
    /** People & stores › Show: the people whose access is off, hidden until asked for. */
    showOff: false,
    /** The organization's own names for its kinds of store contact (organizations.contact_titles). */
    titles: {},
    /** The store whose contacts are open (owners pick one; admins see their own). */
    contactsStore: isOwner ? null : profile.location_id,
    /** A contact being added: its store, role, and details so far. */
    newContact: null,
    /** Owners: the store whose people are shown, or "" for everyone. */
    filter: "",
    /** The person being edited, and the edits so far. */
    editing: null,
    edits: null,
    adding: false,
    newPerson: blankPerson(),
    /** What happened to the last invitation or password link, shown until dismissed. */
    handover: null,
    busy: false,
    loadError: null,
    /** Owners: the Agri-Barn company the organization is linked to (null: not linked), and its locations once loaded. */
    agriBarn: { company: null, locations: null },
  };

  const storeName = (id) => state.stores.find((store) => store.id === id)?.name ?? (id ? `Unknown ${words.one}` : words.Every);
  const activeStores = () => state.stores.filter((store) => store.active);
  const personFor = (id) => state.people.find((person) => person.id === id);
  const permissionsFor = (person) => model.permissions(viewer, person, state.people);
  const canChange = (person) => Object.values(permissionsFor(person)).some(Boolean);

  // ---------------------------------------------------------------- loading

  async function fetchAll() {
    const [people, invitations, stores, contacts, deletionRequests, allowance, titles] = await Promise.all([
      api.loadPeople(), api.loadInvitations(), api.loadStores(), api.loadContacts(),
      isOwner ? api.loadDeletionRequests() : [], api.loadStaffAllowance(), isFarm ? {} : api.loadContactTitles(profile.organization_id),
    ]);
    state.deletionRequests = deletionRequests;
    state.allowance = allowance;
    state.titles = titles;
    state.everyone = people;
    state.people = model.sortPeople(people.filter((person) => person.role !== "customer"));
    state.allInvitations = invitations;
    state.invitations = invitations.filter((invite) => invite.role !== "customer");
    state.stores = stores;
    state.contacts = contacts;
    state.loadError = null;
    if (isOwner && !isFarm) state.agriBarn.company = await api.loadAgriBarnCompany(profile.organization_id).catch(() => null);
  }

  async function load() {
    state.busy = true;
    try {
      await fetchAll();
    } catch (error) {
      state.loadError = api.describe(error);
    }
    state.busy = false;
    render();
  }

  // ---------------------------------------------------------------- rendering

  function render() {
    if (state.loadError) {
      root.innerHTML = `
        <div data-notice></div>
        <div class="card"><h2>Couldn't load people and ${words.many}</h2><p>${escape(state.loadError)}</p>
        <button class="secondary" data-action="reload">Try Again</button></div>`;
      return;
    }
    root.innerHTML = `
      <div data-notice></div>
      <div class="toolbar">
        <div>
          <h1>People &amp; ${words.many}</h1>
          <p class="meta">${isFarm ? "Who can sign in to Field Status and with what role, and the places the farm keeps machines." : "Who can sign in to Field Status, with what role, and at which store."}</p>
        </div>
        <div class="actions">
          <button class="primary" data-action="add"${attr("disabled", state.adding || state.busy)}>Add Person</button>
        </div>
      </div>
      ${isOwner ? "" : `<p class="callout">As an admin you add and manage the ${isFarm ? "farm's employees" : `employees at ${escape(storeName(profile.location_id))}`}. Owners manage everyone else and the ${words.many}.</p>`}
      ${staffRoomLine()}
      ${deletionCard()}
      ${handoverCard()}
      ${state.adding ? addForm() : ""}
      ${peopleCard()}
      ${waitingCard()}
      ${isOwner ? storesCard() : ""}
      ${isOwner && state.agriBarn.company ? agriBarnCard() : ""}
      ${isOwner && !isFarm ? titlesCard() : ""}
      ${!isOwner && !isFarm && canEditContacts(viewer, profile.location_id) ? `
        <div class="card">
          <h2>Contacts for customers</h2>
          <p class="hint">Customers of ${escape(storeName(profile.location_id))} see these people on their app's Home screen.</p>
          ${contactsPanel(profile.location_id)}
        </div>` : ""}`;
  }

  /** How many staff logins the organization's level allows and how many are in use. */
  function staffRoomLine() {
    const room = model.staffRoom(state.allowance, isFarm);
    if (!room.line) return "";
    return room.full
      ? `<p class="callout warning" data-staff-room>${escape(room.line)}</p>`
      : `<p class="meta staff-room" data-staff-room>${escape(room.line)}</p>`;
  }

  // ---------------------------------------------------------------- store contacts

  function contactsPanel(storeId) {
    const editable = canEditContacts(viewer, storeId);
    return `
      <div class="contacts">
        ${contactGroups(state.contacts, storeId, state.titles).map((group) => `
          <fieldset>
            <legend>${escape(group.label)}</legend>
            ${group.contacts.length ? group.contacts.map((contact) => contactRow(contact, editable)).join("") : '<p class="hint">Nobody yet.</p>'}
            ${state.newContact?.location_id === storeId && state.newContact.role === group.value
              ? newContactRow()
              : editable ? `<button class="add" data-action="add-contact" data-store="${escape(storeId)}" data-role="${group.value}"${attr("disabled", state.busy)}>+ Add ${escape(group.label)}</button>` : ""}
          </fieldset>`).join("")}
      </div>`;
  }

  function contactRow(contact, editable) {
    const id = escape(contact.id);
    const disabled = attr("disabled", !editable || state.busy);
    return `
      <div class="contact-row">
        <label>Name <input data-contact="${id}" data-contact-field="name" value="${escape(contact.name)}"${disabled}></label>
        <label>Phone <input data-contact="${id}" data-contact-field="phone" type="tel" value="${escape(contact.phone)}"${disabled}></label>
        <label>Email <input data-contact="${id}" data-contact-field="email" type="email" value="${escape(contact.email)}"${disabled}></label>
        ${editable ? `<button class="danger" data-action="remove-contact" data-id="${id}"${attr("disabled", state.busy)}>Remove</button>` : ""}
      </div>`;
  }

  function newContactRow() {
    const contact = state.newContact;
    return `
      <div class="contact-row new">
        <label>Name <input data-new-contact="name" value="${escape(contact.name)}" autocomplete="off"></label>
        <label>Phone <input data-new-contact="phone" type="tel" value="${escape(contact.phone)}" autocomplete="off"></label>
        <label>Email <input data-new-contact="email" type="email" value="${escape(contact.email)}" autocomplete="off"></label>
        <span class="tools">
          <button class="primary" data-action="save-new-contact"${attr("disabled", state.busy)}>Save</button>
          <button class="secondary" data-action="cancel-contact">Cancel</button>
        </span>
      </div>`;
  }

  function saveContactField(id, field, value) {
    const contact = state.contacts.find((c) => c.id === id);
    if (!contact || contact[field] === value.trim()) return;
    const changed = { ...contact, [field]: value };
    const problems = contactProblems(changed);
    if (problems.length) {
      notice(root, problems[0], "error");
      return;
    }
    return run(async () => {
      await api.saveContact(changed);
      await fetchAll();
      return `Saved ${changed.name.trim()}. Customers see the change at their next sync.`;
    });
  }

  function saveNewContact() {
    const contact = state.newContact;
    const problems = contactProblems(contact);
    if (problems.length) {
      notice(root, problems[0], "error");
      return;
    }
    const sameGroup = state.contacts.filter((c) => c.location_id === contact.location_id && c.role === contact.role);
    return run(async () => {
      await api.saveContact({ ...contact, organization_id: profile.organization_id, sort_order: sameGroup.length });
      state.newContact = null;
      await fetchAll();
      return `Added ${contact.name.trim()}. Customers see them at their next sync.`;
    });
  }

  function removeContact(id) {
    const contact = state.contacts.find((c) => c.id === id);
    if (!contact || !confirm(`Remove ${contact.name} from ${storeName(contact.location_id)}'s contacts?`)) return;
    return run(async () => {
      await api.deleteContact(id);
      await fetchAll();
      return `Removed ${contact.name}.`;
    });
  }

  /** Owners: people who asked in the app for their login to be deleted (Apple requires the option). */
  function deletionCard() {
    if (!isOwner || state.deletionRequests.length === 0) return "";
    const roleName = (role) => ({ owner: "Owner", admin: "Admin", employee: "Employee", customer: "Customer login" })[role] ?? role;
    return `
      <div class="card warning">
        <h2>Asked to delete their login</h2>
        <p class="hint">These people asked in the Field Status app for their account to be deleted. Delete Login removes the login for good;
          inspections they did and their machines stay as your organization's records. Decline keeps it (tell them why).</p>
        <ol class="person-list">
          ${state.deletionRequests.map((request) => `
            <li class="login">
              <span><strong>${escape(request.full_name || request.email)}</strong>
                <span class="hint">${escape([request.email, roleName(request.role), `asked ${formatDate(request.requested_at)}`].filter(Boolean).join(" · "))}</span></span>
              <span class="tools">
                <button class="danger" data-action="delete-login" data-id="${escape(request.profile_id)}" data-name="${escape(request.full_name || request.email)}"${attr("disabled", state.busy)}>Delete Login</button>
                <button class="link" data-action="decline-deletion" data-request="${escape(request.id)}"${attr("disabled", state.busy)}>Decline</button>
              </span>
            </li>`).join("")}
        </ol>
      </div>`;
  }

  const handoverCard = () => inviteCard(state.handover);

  function roleOptions(selected, allowed) {
    return model.rolesAbout(isFarm).filter((role) => allowed.includes(role.value))
      .map((role) => `<option value="${role.value}"${attr("selected", role.value === selected)}>${escape(role.label)}: ${escape(role.about)}</option>`)
      .join("");
  }

  function storeOptions(selected, { includeInactive = false } = {}) {
    const stores = includeInactive ? state.stores : state.stores.filter((store) => store.active || store.id === selected);
    return `<option value=""${attr("selected", !selected)}>Choose a ${isFarm ? "home location" : "store"}</option>`
      + stores.map((store) => `<option value="${escape(store.id)}"${attr("selected", store.id === selected)}>${escape(store.name)}${store.active ? "" : " (turned off)"}</option>`).join("");
  }

  function addForm() {
    const person = state.newPerson;
    const problems = model.newPersonProblems(person, viewer, state.everyone, state.allInvitations, state.allowance);
    const isNewOwner = person.role === "owner";
    return `
      <form class="card" data-add-form>
        <h2>Add a person</h2>
        <div class="grid2">
          <label>Name <input data-new="full_name" value="${escape(person.full_name)}" autocomplete="off"></label>
          <label>Email <input data-new="email" type="email" value="${escape(person.email)}" autocomplete="off"></label>
          <label>Role
            <select data-new="role"${attr("disabled", !isOwner)}>${roleOptions(person.role, model.rolesFor(viewer))}</select>
          </label>
          <label>${placeLabel}
            ${choosesPlace
              ? `<select data-new="location_id"${attr("disabled", isNewOwner)}>${isNewOwner ? `<option value="">${words.Every} (owners)</option>` : storeOptions(person.location_id)}</select>`
              : `<input value="${escape(storeName(profile.location_id))}" disabled>`}
          </label>
        </div>
        ${isFarm && !isNewOwner ? HOME_HINT : ""}
        <p class="hint">Send Invite creates their login and emails them a link to choose their password.</p>
        <p class="form-error" data-new-problems>${person.email || person.full_name ? escape(problems[0] ?? "") : ""}</p>
        <div class="actions">
          <button class="primary" type="submit" data-submit${attr("disabled", problems.length > 0 || state.busy)}>Send Invite</button>
          <button class="secondary" type="button" data-action="cancel-add">Cancel</button>
        </div>
      </form>`;
  }

  function peopleCard() {
    const shown = state.people.filter((person) => !state.filter || person.location_id === state.filter);
    const filter = isOwner && !isFarm ? `
      <label class="inline">Show
        <select data-field="filter">
          <option value="">Everyone</option>
          ${state.stores.map((store) => `<option value="${escape(store.id)}"${attr("selected", store.id === state.filter)}>${escape(store.name)}</option>`).join("")}
        </select>
      </label>` : "";
    const { on, off } = model.byAccess(shown);
    return `
      <div class="card">
        <div class="detail-head"><h2>People</h2>${filter}</div>
        ${on.length ? `<ol class="person-list">${on.map(personRow).join("")}</ol>` : '<p class="hint">Nobody here yet.</p>'}
        ${off.length ? `
          <button class="link" data-action="toggle-off" aria-expanded="${state.showOff}">
            ${state.showOff ? "Hide people with access off" : `Show ${off.length} ${off.length === 1 ? "person" : "people"} with access off`}</button>
          ${state.showOff ? `
            <p class="hint">They can't sign in or sync. Their inspections stay. ${isOwner ? "Turn their access back on, or remove them for good." : `Turn your ${isFarm ? "farm" : "store"}'s employees back on here.`}</p>
            <ol class="person-list">${off.map(personRow).join("")}</ol>` : ""}` : ""}
      </div>`;
  }

  function personRow(person) {
    if (state.editing === person.id) return editRow(person);
    const you = person.id === viewer.id ? " <small>(you)</small>" : "";
    return `
      <li class="person${person.active ? "" : " off"}">
        <div class="person-main">
          <span><strong>${escape(person.full_name || person.email)}</strong>${you}</span>
          <span class="hint">${escape(person.email)}</span>
        </div>
        <div class="person-meta">
          <span class="role role-${escape(person.role)}">${escape(model.roleLabel(person.role))}</span>
          ${!isFarm && person.can_manage_promotions && person.role !== "owner" ? '<span class="tag">Promotions</span>' : ""}
          ${person.can_edit_setup && person.role !== "owner" && person.role !== "customer" ? '<span class="tag">Forms &amp; options</span>' : ""}
          ${!isFarm && person.can_manage_leads && person.role !== "owner" && person.role !== "customer" ? '<span class="tag">Lead manager</span>' : ""}
          ${person.can_edit_custom && person.role !== "owner" && person.role !== "customer" ? '<span class="tag">Custom checklists</span>' : ""}
          <span>${escape(person.role === "owner" ? words.Every : isFarm ? `Home: ${storeName(person.location_id)}` : storeName(person.location_id))}</span>
          ${person.agri_barn_user ? '<span class="tag">From Agri-Barn</span>' : ""}
          ${person.active ? "" : `<span class="access-off">${person.agri_barn_paused ? "Access off in Agri-Barn" : "Access off"}</span>`}
        </div>
        ${person.agri_barn_paused && !person.active ? '<p class="hint">Agri-Barn took their access away. It comes back from Agri-Barn, or unlink them to set them up here.</p>' : ""}
        <div class="person-actions">
          ${canChange(person) ? `<button class="secondary" data-action="edit" data-id="${escape(person.id)}"${attr("disabled", state.busy)}>Edit</button>` : ""}
          ${model.canTurnBackOn(viewer, person, state.people) ? `<button class="secondary" data-action="turn-on" data-id="${escape(person.id)}"${attr("disabled", state.busy)}>Turn Access Back On</button>` : ""}
          ${model.canTurnOff(viewer, person, state.people) ? `<button class="link" data-action="turn-off" data-id="${escape(person.id)}"${attr("disabled", state.busy)}>Turn Off Access</button>` : ""}
          ${isOwner && !model.removeProblem(viewer, person, state.people) ? `<button class="link danger-link" data-action="remove" data-id="${escape(person.id)}"${attr("disabled", state.busy)}>Remove</button>` : ""}
        </div>
      </li>`;
  }

  /** Turns someone's access off, or back on. The database checks the rules (and the organization's level). */
  function setAccess(person, active) {
    const name = person.full_name || person.email;
    if (!active && !confirm(`Turn off ${name}'s access? They can't sign in or sync until it's turned back on. Their inspections stay.${person.agri_barn_user ? " It stays off even when they open Field Status from Agri-Barn." : ""}`)) return;
    return run(async () => {
      await api.savePerson(person, { active });
      await fetchAll();
      return active ? `${name} can sign in again.` : `Turned off ${name}'s access. They're under Show people with access off.`;
    });
  }

  /** Owners remove someone's login for good (the people function's deleteLogin). Their records stay. */
  function removePerson(person) {
    const problem = model.removeProblem(viewer, person, state.people);
    if (problem) return notice(root, problem, "error");
    const name = person.full_name || person.email;
    const agriBarn = state.agriBarn.company
      ? " If they also use Agri-Barn with Field Status turned on there, opening Field Status from Agri-Barn gives them a new login; to keep them out, turn off their access instead."
      : "";
    if (!confirm(`Remove ${name}'s login for good? They can't sign in again, and this can't be undone. Inspections they did and their machines stay with your organization.${agriBarn}`)) return;
    return run(async () => {
      await api.callPeople("deleteLogin", { userId: person.id });
      await fetchAll();
      return `Removed ${name}'s login.`;
    });
  }

  function editRow(person) {
    const can = permissionsFor(person);
    const edits = state.edits;
    const isOwnerRole = edits.role === "owner";
    return `
      <li class="person editing">
        <div class="grid2">
          <label>Name <input data-edit="full_name" value="${escape(edits.full_name)}"${attr("disabled", !can.name)}></label>
          <label>Email <input value="${escape(person.email)}" disabled></label>
          <label>Role <select data-edit="role"${attr("disabled", !can.role)}>${roleOptions(edits.role, can.role ? model.rolesFor(viewer) : [person.role])}</select></label>
          <label>${placeLabel}
            <select data-edit="location_id"${attr("disabled", !can.store || isOwnerRole)}>${isOwnerRole ? `<option value="">${words.Every} (owners)</option>` : storeOptions(edits.location_id)}</select>
          </label>
        </div>
        ${isFarm && !isOwnerRole ? HOME_HINT : ""}
        <label class="check"><input type="checkbox" data-edit="active"${attr("checked", edits.active)}${attr("disabled", !can.access)}> Can sign in to Field Status</label>
        ${isOwner && !isFarm && !isOwnerRole && person.role !== "customer" && person.id !== viewer.id ? `
          <label class="check"><input type="checkbox" data-edit="can_manage_promotions"${attr("checked", edits.can_manage_promotions)}> Can manage promotions</label>
          <p class="hint">Writes and publishes offers for customers on the Promotions page, and sees every store's leads. Owners always can.</p>` : ""}
        ${model.canGiveSetup(viewer, { ...person, role: edits.role }) ? `
          <label class="check"><input type="checkbox" data-edit="can_edit_setup"${attr("checked", edits.can_edit_setup)}> Can edit forms and options</label>
          <p class="hint">Changes and publishes the inspection forms, and changes Machine options and Subscriptions, for ${isFarm ? "the whole farm" : "every store"}. Uncheck it when they're done. Owners always can.</p>` : ""}
        ${model.canGiveCustom(viewer, { ...person, role: edits.role }) ? `
          <label class="check"><input type="checkbox" data-edit="can_edit_custom"${attr("checked", edits.can_edit_custom)}> Can make custom checklists</label>
          <p class="hint">Makes, changes, publishes, and retires the custom checklists on Inspection forms, which everyone on staff uses in the app. Owners always can.</p>` : ""}
        ${!isFarm && model.canGiveLeads(viewer, { ...person, role: edits.role }) ? `
          <label class="check"><input type="checkbox" data-edit="can_manage_leads"${attr("checked", edits.can_manage_leads)}> Customer lead manager</label>
          <p class="hint">Gets a notification when a customer at their store taps I'm Interested on an offer, sees those leads, and marks them Contacted, Sold, or Not interested. Without it, staff don't see leads. Owners always can, for every store.</p>` : ""}
        ${person.agri_barn_user ? `<p class="hint">${person.agri_barn_paused
          ? "Agri-Barn took their access away. It's given back there, or unlink them to set them up here."
          : "They sign in from Agri-Barn, and their store follows their Agri-Barn location. Their role is set here."}</p>` : ""}
        ${person.id === viewer.id ? '<p class="hint">You can\'t turn off your own access.</p>' : ""}
        ${model.isLastOwner(person, state.people) ? '<p class="hint">The only owner stays an owner with access. Make someone else an owner first.</p>' : ""}
        <p class="form-error" data-edit-problem></p>
        <div class="actions">
          <button class="primary" data-action="save-person" data-id="${escape(person.id)}"${attr("disabled", state.busy)}>Save</button>
          <button class="secondary" data-action="cancel-edit">Cancel</button>
          ${can.password ? `<button class="link" data-action="reset-password" data-id="${escape(person.id)}"${attr("disabled", state.busy)}>Send Password Link</button>` : ""}
          ${isOwner && person.id !== viewer.id ? `<button class="link" data-action="reset-two-step" data-id="${escape(person.id)}"${attr("disabled", state.busy)}>Reset Two-Step</button>` : ""}
          ${model.canUnlinkAgriBarn(viewer, person) ? `<button class="link" data-action="unlink-agri-barn" data-id="${escape(person.id)}"${attr("disabled", state.busy)}>Unlink from Agri-Barn</button>` : ""}
        </div>
      </li>`;
  }

  function waitingCard() {
    if (state.invitations.length === 0) return "";
    return `
      <div class="card">
        <h2>Waiting for a login</h2>
        <p class="hint">Invited before the website could create logins, or interrupted. Cancel them and add them again to create the login.</p>
        <ol class="person-list">
          ${state.invitations.map((invite) => `
            <li class="person">
              <div class="person-main"><strong>${escape(invite.full_name || invite.email)}</strong><span class="hint">${escape(invite.email)}</span></div>
              <div class="person-meta">
                <span class="role role-${escape(invite.role)}">${escape(model.roleLabel(invite.role))}</span>
                <span>${escape(invite.role === "owner" ? words.Every : storeName(invite.location_id))}</span>
              </div>
              <div class="person-actions"><button class="danger" data-action="cancel-invite" data-email="${escape(invite.email)}"${attr("disabled", state.busy)}>Cancel</button></div>
            </li>`).join("")}
        </ol>
      </div>`;
  }

  function storesCard() {
    const count = (id) => state.people.filter((person) => person.location_id === id && person.active).length;
    const contactCount = (id) => state.contacts.filter((contact) => contact.location_id === id).length;
    return `
      <div class="card">
        <h2>${words.Many}</h2>
        <p class="hint">${isFarm
          ? "The places the farm keeps machines. One that's turned off disappears when choosing a location for a machine. Its machines, people, and history stay."
          : `A store that's turned off disappears from the app's store pickers. Its machines, people, and history stay.
          Each store's contacts are who its customers see on their app's Home screen.`}</p>
        <ol class="store-list">
          ${state.stores.map((store) => `
            <li class="store${store.active ? "" : " off"}">
              <label class="store-name">Name <input data-store-name="${escape(store.id)}" value="${escape(store.name)}"${attr("disabled", state.busy)}></label>
              <label class="check"><input type="checkbox" data-store-active="${escape(store.id)}"${attr("checked", store.active)}${attr("disabled", state.busy)}> In use</label>
              <span class="hint">${count(store.id)} ${count(store.id) === 1 ? "person" : "people"}</span>
              ${isFarm ? "" : `<button class="link" data-action="toggle-contacts" data-store="${escape(store.id)}"${attr("aria-expanded", state.contactsStore === store.id)}>
                ${state.contactsStore === store.id ? "Hide contacts" : `Contacts (${contactCount(store.id)})`}</button>`}
              ${state.contactsStore === store.id ? `<div class="store-contacts">${contactsPanel(store.id)}</div>` : ""}
            </li>`).join("")}
        </ol>
        <form class="add-option" data-add-store>
          <label>Add a ${words.one} <input name="name" placeholder="${words.One} name" autocomplete="off"></label>
          <button class="secondary" type="submit"${attr("disabled", state.busy)}>Add</button>
        </form>
      </div>`;
  }

  /**
   * Owners pair each of Agri-Barn's locations with a store: staff who sign in from Agri-Barn land at the
   * store their Agri-Barn location is paired with. Several locations may share a store.
   */
  function agriBarnCard() {
    const locations = state.agriBarn.locations;
    const stores = activeStores();
    const row = (location) => {
      const suggestion = model.suggestedStore(location, stores);
      return `
        <li class="store${location.gone ? " off" : ""}">
          <label class="store-name">${escape(location.name)}${location.gone ? " <small>(no longer in Agri-Barn)</small>" : ""}
            <select data-agri-barn-pair="${escape(location.key)}"${attr("disabled", state.busy)}>
              <option value="">Not paired</option>
              ${state.stores.filter((store) => store.active || store.id === location.storeId).map((store) =>
                `<option value="${escape(store.id)}"${attr("selected", store.id === location.storeId)}>${escape(store.name)}</option>`).join("")}
            </select>
          </label>
          ${suggestion ? `<button class="link" data-action="agri-barn-suggest" data-key="${escape(location.key)}" data-store="${escape(suggestion.id)}"${attr("disabled", state.busy)}>Pair with ${escape(suggestion.name)}</button>` : ""}
          ${!location.storeId && !location.gone ? '<span class="hint">Nobody from here can sign in until it\'s paired.</span>' : ""}
        </li>`;
    };
    return `
      <div class="card">
        <h2>Agri-Barn</h2>
        <p class="hint">Your organization is linked to Agri-Barn. Staff Agri-Barn gives Field Status to open it from there and
          land at the store paired with their Agri-Barn location, as employees until you change their role. Their store
          follows Agri-Barn; to move someone, move them there.</p>
        ${locations === null
          ? `<button class="secondary" data-action="agri-barn-locations"${attr("disabled", state.busy)}>Show Agri-Barn's Locations</button>`
          : locations.length
            ? `<ol class="store-list">${locations.map(row).join("")}</ol>
               <button class="link" data-action="agri-barn-locations"${attr("disabled", state.busy)}>Check Agri-Barn Again</button>`
            : '<p class="hint">Agri-Barn has no locations for your company yet.</p>'}
      </div>`;
  }

  function pairAgriBarn(key, storeId) {
    const location = state.agriBarn.locations?.find((l) => l.key === key);
    if (!location) return;
    return run(async () => {
      const { moved = 0, paused = 0 } = await api.pairAgriBarnLocation(key, storeId || null);
      location.storeId = storeId || null;
      if (moved || paused) await fetchAll();
      const people = (n) => `${n} ${n === 1 ? "person" : "people"}`;
      return storeId
        ? `${location.name} is paired with ${storeName(storeId)}.${moved ? ` ${people(moved)} moved there.` : ""}`
        : `${location.name} isn't paired with a store.${paused ? ` ${people(paused)} from there can't sign in until it is.` : ""}`;
    });
  }

  /** Owners name the four kinds of store contact their own way; a blank name goes back to the standard one. */
  function titlesCard() {
    return `
      <div class="card">
        <h2>Contact titles</h2>
        <p class="hint">What your stores call each kind of contact. Customers see these names in the app's Who to contact, and
          offer types use them to say where responses go. Leave one blank to use the standard name.</p>
        <div class="grid2">
          ${contactTitles(state.titles).map((role) => `
            <label>${escape(role.standard)}
              <input data-title="${escape(role.value)}" value="${escape(String(state.titles?.[role.value] ?? ""))}" placeholder="${escape(role.standard)}"
                maxlength="${TITLE_MAX}" autocomplete="off"${attr("disabled", state.busy)}></label>`).join("")}
        </div>
      </div>`;
  }

  /** Saves the titles when one is left changed. */
  function saveTitles() {
    const typed = {};
    root.querySelectorAll("[data-title]").forEach((input) => { typed[input.dataset.title] = input.value; });
    const titles = cleanTitles(typed);
    if (JSON.stringify(titles) === JSON.stringify(cleanTitles(state.titles))) return;
    const problems = titleProblems(titles);
    if (problems.length) {
      notice(root, problems[0], "error");
      return;
    }
    return run(async () => {
      await api.saveContactTitles(profile.organization_id, titles);
      await fetchAll();
      return "Saved the contact titles. Customers see them at their next sync, on the newest app.";
    });
  }

  // ---------------------------------------------------------------- editing

  /** Keeps the add form's button and first problem current without redrawing (typing isn't interrupted). */
  function refreshAddForm() {
    const problems = model.newPersonProblems(state.newPerson, viewer, state.everyone, state.allInvitations, state.allowance);
    const area = root.querySelector("[data-new-problems]");
    if (area) area.textContent = state.newPerson.email || state.newPerson.full_name ? problems[0] ?? "" : "";
    const submit = root.querySelector("[data-submit]");
    if (submit) submit.disabled = problems.length > 0 || state.busy;
  }

  function onInput(event) {
    const element = event.target;
    if (element.dataset.field === "filter") {
      state.filter = element.value;
      return render();
    }
    if (element.dataset.new) {
      const field = element.dataset.new;
      state.newPerson[field] = element.value;
      if (field === "role") {
        if (element.value === "owner") state.newPerson.location_id = null;
        else if (!state.newPerson.location_id) state.newPerson.location_id = "";
        return render();
      }
      return refreshAddForm();
    }
    if (element.dataset.newContact && state.newContact) {
      state.newContact[element.dataset.newContact] = element.value;
      return;
    }
    if (element.dataset.edit && state.edits) {
      const field = element.dataset.edit;
      state.edits[field] = element.type === "checkbox" ? element.checked : element.value;
      if (field === "role") {
        if (element.value === "owner") state.edits.location_id = null;
        return render();
      }
    }
  }

  async function onChange(event) {
    onInput(event);
    const element = event.target;
    if (element.dataset.contact) return saveContactField(element.dataset.contact, element.dataset.contactField, element.value);
    if (element.dataset.title) return saveTitles();
    if (element.dataset.storeName) return renameStore(element.dataset.storeName, element.value);
    if (element.dataset.storeActive) return setStoreActive(element.dataset.storeActive, element.checked, element);
    if (element.dataset.agriBarnPair !== undefined) return pairAgriBarn(element.dataset.agriBarnPair, element.value);
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (event.target.closest("[data-add-form]")) return addPerson();
    const storeForm = event.target.closest("[data-add-store]");
    if (storeForm) {
      const name = storeForm.name.value.trim();
      if (!name) return;
      return run(async () => {
        await api.addStore(profile.organization_id, name, words.one);
        await fetchAll();
        return `Added ${name}. Phones see it at their next sync.`;
      });
    }
  }

  async function onClick(event) {
    const element = event.target.closest("[data-action]");
    if (!element || !root.contains(element)) return;
    const person = personFor(element.dataset.id);
    switch (element.dataset.action) {
      case "reload": return load();
      case "delete-login": {
        const name = element.dataset.name;
        if (!confirm(`Delete ${name}'s login for good? They can't sign in again, and this can't be undone. Inspections they did and their machines stay.`)) return;
        return run(async () => {
          await api.callPeople("deleteLogin", { userId: element.dataset.id });
          await fetchAll();
          return `Deleted ${name}'s login.`;
        });
      }
      case "decline-deletion":
        if (!confirm("Decline this request? Their login stays. Let them know why.")) return;
        return run(async () => {
          await api.declineDeletionRequest(element.dataset.request);
          await fetchAll();
          return "Request declined.";
        });
      case "add":
        state.adding = true;
        state.newPerson = blankPerson();
        render();
        root.querySelector('[data-new="full_name"]')?.focus();
        return;
      case "cancel-add":
        state.adding = false;
        return render();
      case "edit":
        state.editing = person.id;
        state.edits = { full_name: person.full_name, role: person.role, location_id: person.location_id, active: person.active,
          can_manage_promotions: person.can_manage_promotions === true, can_edit_setup: person.can_edit_setup === true,
          can_manage_leads: person.can_manage_leads === true, can_edit_custom: person.can_edit_custom === true };
        return render();
      case "cancel-edit":
        state.editing = null;
        state.edits = null;
        return render();
      case "toggle-off":
        state.showOff = !state.showOff;
        return render();
      case "turn-off": return setAccess(person, false);
      case "turn-on": return setAccess(person, true);
      case "remove": return removePerson(person);
      case "save-person": return savePerson(person);
      case "reset-password": return resetPassword(person);
      case "reset-two-step": return resetTwoStep(person);
      case "cancel-invite": return cancelInvitation(element.dataset.email);
      case "agri-barn-locations":
        return run(async () => {
          state.agriBarn.locations = await api.loadAgriBarnLocations();
          return null;
        });
      case "agri-barn-suggest": return pairAgriBarn(element.dataset.key, element.dataset.store);
      case "unlink-agri-barn": {
        const name = person.full_name || person.email;
        if (!confirm(`Unlink ${name} from Agri-Barn? They'll no longer sign in from there; set up their store and access here instead.`)) return;
        return run(async () => {
          await api.savePerson(person, { agri_barn_user: null, agri_barn_paused: false });
          state.editing = null;
          state.edits = null;
          await fetchAll();
          return `${name} is unlinked from Agri-Barn.`;
        });
      }
      case "toggle-contacts":
        state.contactsStore = state.contactsStore === element.dataset.store ? null : element.dataset.store;
        state.newContact = null;
        return render();
      case "add-contact":
        state.newContact = { location_id: element.dataset.store, role: element.dataset.role, name: "", phone: "", email: "" };
        render();
        root.querySelector('[data-new-contact="name"]')?.focus();
        return;
      case "cancel-contact":
        state.newContact = null;
        return render();
      case "save-new-contact": return saveNewContact();
      case "remove-contact": return removeContact(element.dataset.id);
      case "dismiss-handover":
        state.handover = null;
        return render();
      case "copy-link": return copyLink(element, state.handover);
    }
  }

  // ---------------------------------------------------------------- saving

  /** Runs one server action with the buttons held, then redraws and shows what happened. */
  async function run(work) {
    if (state.busy) return;
    state.busy = true;
    root.querySelectorAll("button").forEach((button) => { button.disabled = true; });
    let message;
    let kind = "success";
    try {
      message = await work();
    } catch (error) {
      kind = "error";
      message = error instanceof api.SaveConflict ? `${error.message} Reload the page and try again.` : api.describe(error);
    }
    state.busy = false;
    render();
    if (message) notice(root, message, kind);
  }

  function addPerson() {
    const person = state.newPerson;
    if (model.newPersonProblems(person, viewer, state.everyone, state.allInvitations, state.allowance).length) return;
    const email = person.email.trim().toLowerCase();
    const name = person.full_name.trim();
    return run(async () => {
      const answer = await api.callPeople("create", {
        email, fullName: name, role: person.role, locationId: person.role === "owner" ? null : person.location_id,
      });
      state.adding = false;
      await fetchAll();
      if (answer?.status === "existing") {
        return `${name} already had a Field Status login, so they can sign in now with their own password.`;
      }
      state.handover = inviteResult(answer, { kind: "new", name, email });
      return inviteNotice(state.handover);
    });
  }

  function savePerson(person) {
    const edits = state.edits;
    const changes = {};
    if (edits.full_name.trim() !== person.full_name) changes.full_name = edits.full_name.trim();
    if (edits.role !== person.role) changes.role = edits.role;
    const location = edits.role === "owner" ? null : edits.location_id || null;
    if (location !== person.location_id) changes.location_id = location;
    if (edits.active !== person.active) changes.active = edits.active;
    if (isOwner && edits.role !== "owner" && edits.can_manage_promotions !== (person.can_manage_promotions === true)) {
      changes.can_manage_promotions = edits.can_manage_promotions;
    }
    if (model.canGiveSetup(viewer, { ...person, role: edits.role }) && edits.can_edit_setup !== (person.can_edit_setup === true)) {
      changes.can_edit_setup = edits.can_edit_setup;
    }
    if (model.canGiveLeads(viewer, { ...person, role: edits.role }) && edits.can_manage_leads !== (person.can_manage_leads === true)) {
      changes.can_manage_leads = edits.can_manage_leads;
    }
    if (model.canGiveCustom(viewer, { ...person, role: edits.role }) && edits.can_edit_custom !== (person.can_edit_custom === true)) {
      changes.can_edit_custom = edits.can_edit_custom;
    }
    if (Object.keys(changes).length === 0) {
      state.editing = null;
      return render();
    }
    if (edits.role !== "owner" && !location) {
      root.querySelector("[data-edit-problem]").textContent = isFarm ? "Choose a home location." : "Choose a store.";
      return;
    }
    if (changes.active === false && !confirm(`Turn off ${person.full_name || person.email}'s access? They can't sign in or sync until it's turned back on. Their inspections stay.`)) return;
    return run(async () => {
      await api.savePerson(person, changes);
      state.editing = null;
      state.edits = null;
      await fetchAll();
      return `Saved ${edits.full_name.trim() || person.email}. The app picks up the change the next time they open it.`;
    });
  }

  /** They lost their authenticator: remove it so they can sign in with their password and set it up again. */
  function resetTwoStep(person) {
    const name = person.full_name || person.email;
    if (!confirm(`Reset ${name}'s two-step sign-in? Use this only when they've lost their authenticator and you're sure it's them asking. They can then sign in with just their password and set it up again.`)) return;
    return run(async () => {
      const answer = await api.callPeople("resetTwoStep", { userId: person.id });
      state.editing = null;
      state.edits = null;
      return answer?.removed ? `Turned off two-step sign-in for ${name}. They can set it up again on the Account page.` : `${name} didn't have two-step sign-in.`;
    });
  }

  function resetPassword(person) {
    const name = person.full_name || person.email;
    if (!confirm(`Email ${name} a link to choose a new password? Their current password keeps working until they do.`)) return;
    return run(async () => {
      const answer = await api.callPeople("resetPassword", { userId: person.id });
      state.editing = null;
      state.edits = null;
      state.handover = inviteResult(answer, { kind: "reset", name, email: person.email });
      return inviteNotice(state.handover);
    });
  }

  function cancelInvitation(email) {
    if (!confirm(`Cancel the invitation for ${email}?`)) return;
    return run(async () => {
      await api.cancelInvitation(email);
      await fetchAll();
      return "Invitation cancelled.";
    });
  }

  function renameStore(id, name) {
    const store = state.stores.find((s) => s.id === id);
    if (!store || !name.trim() || name.trim() === store.name) return render();
    return run(async () => {
      await api.saveStore(store, { name: name.trim() }, words.one);
      await fetchAll();
      return `Renamed to ${name.trim()}. Phones show the new name at their next sync.`;
    });
  }

  function setStoreActive(id, active, checkbox) {
    const store = state.stores.find((s) => s.id === id);
    if (!store) return;
    if (!active && !confirm(`Stop using ${store.name}? ${isFarm ? "It's no longer offered for machines" : "It disappears from the app's store pickers"}. Its machines, people, and history stay.`)) {
      checkbox.checked = true;
      return;
    }
    return run(async () => {
      await api.saveStore(store, { active });
      await fetchAll();
      return active ? `${store.name} is back in use.` : `${store.name} is no longer offered${isFarm ? " for machines" : " in the app"}.`;
    });
  }

  root.addEventListener("input", onInput);
  root.addEventListener("change", onChange);
  root.addEventListener("submit", onSubmit);
  root.addEventListener("click", onClick);
  root.innerHTML = `<p class="loading">Loading people and ${words.many}…</p>`;
  load();

  /** Whether it's fine to leave: nothing half-entered, or the person agrees to lose it. */
  return (silent = false) => {
    const busy = state.adding && (state.newPerson.email || state.newPerson.full_name);
    const unsaved = busy || state.editing || (state.newContact && state.newContact.name);
    return !unsaved || (!silent && confirm("You have an unfinished change on this page. Leave without saving?"));
  };
}
