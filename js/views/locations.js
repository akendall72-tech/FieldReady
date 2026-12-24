// A farm's Machines page (2026-12-25): its locations, each opening to its machines, as a dealer's
// Customers & machines page has customers. Everyone on the farm adds and edits machines at every
// location; owners add and rename locations here (and turn them off on People & locations). A machine
// opens on its own page (views/machine.js). The database enforces all of this
// (supabase/migrations/…_farm_organizations.sql); the page only hides what someone can't do.

import * as api from "../api.js";
import { escape, attr, notice } from "../ui.js";
import * as model from "../equipment-model.js";
import { viewerFrom } from "../organization-model.js";
import { machineRow } from "./machine-row.js";
import { mountMachine } from "./machine.js";

export function mountLocations(root, { profile }) {
  const isOwner = profile.role === "owner";
  const viewer = viewerFrom(profile);
  const state = {
    machines: [],
    locations: [],
    options: [],
    search: "",
    archived: false,
    /** Which locations show their machines; the rest are one line each. */
    open: model.openCustomers(),
    /** Whether a farm's only location, which starts open, has been closed. */
    closedOnly: false,
    /** The location being named ("new" for one being added), and the name so far. */
    editing: null,
    name: "",
    /** While a machine is open: whether it's fine to leave it (from mountMachine). */
    machinePage: null,
    busy: false,
    loadError: null,
  };

  const locationFor = (id) => state.locations.find((location) => location.id === id);
  const storeName = (id) => locationFor(id)?.name ?? "Unknown location";
  const isSearching = () => state.search.trim() !== "";
  const shownGroups = () => model.locationGroups(state.machines, state.locations, { search: state.search, archived: state.archived });
  /** A farm with one location shows it open: there's nothing to choose between. */
  const isOpen = (group, groups) => (groups.length === 1 && !isSearching() ? !state.closedOnly : state.open.isOpen(group.id, isSearching()));

  // ---------------------------------------------------------------- loading

  async function fetchAll() {
    const [machines, locations, options] = await Promise.all([api.loadMachines(), api.loadStores(), api.loadOptionRows()]);
    Object.assign(state, { machines, locations, options, loadError: null });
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
        <div class="card"><h2>Couldn't load machines</h2><p>${escape(state.loadError)}</p>
        <button class="secondary" data-action="reload">Try Again</button></div>`;
      return;
    }
    root.innerHTML = `
      <div data-notice></div>
      <div class="toolbar">
        <div>
          <h1>Machines</h1>
          <p class="meta">Changes here reach phones at their next sync. Inspections are done in the Field Status app.</p>
        </div>
        ${isOwner ? `<div class="actions"><button class="primary" data-action="add-location"${attr("disabled", state.busy || state.editing === "new")}>Add Location</button></div>` : ""}
      </div>
      ${profile.role === "employee" ? '<p class="callout">You add and edit machines at every location. Owners and admins archive and delete them.</p>' : ""}
      ${state.editing === "new" ? `<div class="card">${locationForm(null)}</div>` : ""}
      <div class="card">
        <div class="filters">
          <label>Search <input data-field="search" value="${escape(state.search)}" placeholder="Location, make, model, or serial" autocomplete="off"></label>
          <label class="check"><input type="checkbox" data-field="archived"${attr("checked", state.archived)}> Show archived</label>
        </div>
        <div data-location-list>${locationList()}</div>
      </div>`;
  }

  function locationList() {
    const groups = shownGroups();
    if (groups.length === 0) {
      return `<p class="hint">${state.locations.length ? "Nothing matches." : isOwner ? "No locations yet. Add one, then add its machines." : "No locations yet. An owner adds them."}</p>`;
    }
    return `
      <div class="customer-list-head">
        <span class="hint">${groups.length === 1 ? "1 location" : `${groups.length} locations`}</span>
        ${groups.length > 1 ? `<button class="link" data-action="toggle-all">${toggleAllLabel(groups)}</button>` : ""}
      </div>
      <ol class="customer-list">${groups.map((group) => locationRow(group, groups)).join("")}</ol>`;
  }

  const allOpen = (groups) => groups.every((group) => isOpen(group, groups));
  const toggleAllLabel = (groups) => (allOpen(groups) ? "Close All" : "Open All");

  /** Opens or closes locations where they stand, so nothing being typed is redrawn. */
  function setOpen(chosen, open) {
    const groups = shownGroups();
    if (groups.length === 1 && !isSearching()) state.closedOnly = !open;
    for (const group of chosen) state.open.set(group.id, open, isSearching());
    for (const item of root.querySelectorAll("[data-location]")) {
      const group = groups.find((g) => g.id === item.dataset.location);
      if (!group) continue;
      const shows = isOpen(group, groups);
      item.querySelector(".customer-toggle")?.setAttribute("aria-expanded", String(shows));
      const body = item.querySelector(".customer-body");
      if (body) body.hidden = !shows;
    }
    const all = root.querySelector('[data-action="toggle-all"]');
    if (all) all.textContent = toggleAllLabel(groups);
  }

  function locationRow(group, groups) {
    const id = escape(group.id);
    const open = isOpen(group, groups);
    const { location, machines, total } = group;
    const everyone = state.machines.filter((m) => (locationFor(m.location_id)?.id ?? model.NO_LOCATION) === group.id);
    const hidden = everyone.length - total;
    const counts = total ? `${total} ${total === 1 ? "machine" : "machines"}` : hidden ? "Every machine archived" : "No machines yet";
    const rowContext = { machines: state.machines, options: state.options, viewer, storeName, busy: state.busy };
    return `
      <li class="customer" data-location="${id}">
        ${location && state.editing === location.id ? locationForm(location) : `
          <div class="customer-head">
            <button class="customer-toggle" data-action="toggle" data-id="${id}" aria-expanded="${open}" aria-controls="location-${id}">
              <span><strong>${escape(group.name)}</strong> <span class="customer-count">${counts}</span>${location && !location.active ? ' <span class="tag">Not in use</span>' : ""}</span>
              ${location ? "" : '<span class="hint">Open a machine and choose its location.</span>'}
            </button>
            <span class="tools">
              ${isOwner && location ? `<button class="link" data-action="rename" data-id="${id}"${attr("disabled", state.busy || state.editing)}>Rename</button>` : ""}
              ${location?.active ? `<button class="secondary" data-action="add-machine" data-id="${id}"${attr("disabled", state.busy)}>Add Machine</button>` : ""}
            </span>
          </div>`}
        <div class="customer-body" id="location-${id}"${attr("hidden", !open)}>
          ${machines.length ? `<ul class="machine-list">${machines.map((machine) => machineRow(machine, rowContext)).join("")}</ul>` : (hidden ? "" : '<p class="hint">No machines yet.</p>')}
          ${hidden ? `<p class="hint">${hidden} archived ${hidden === 1 ? "machine" : "machines"} not shown. Check Show archived to see ${hidden === 1 ? "it" : "them"}.</p>` : ""}
        </div>
      </li>`;
  }

  function locationForm(location) {
    return `
      <form class="customer-form" data-location-form>
        <h2>${location ? `Rename ${escape(location.name)}` : "New location"}</h2>
        <label>Name <input data-name value="${escape(state.name)}" placeholder="North Place, Main shop…" maxlength="120" autocomplete="off"></label>
        <p class="hint">${location ? "Everyone on the farm sees the new name after their phone syncs. Finished reports keep the old one."
          : "A place the farm keeps machines. Everyone on the farm sees every location."}</p>
        <p class="form-error" data-name-problem></p>
        <div class="actions">
          <button class="primary" type="submit"${attr("disabled", state.busy)}>${location ? "Save" : "Add Location"}</button>
          <button class="secondary" type="button" data-action="cancel-name">Cancel</button>
        </div>
      </form>`;
  }

  // ---------------------------------------------------------------- editing

  const nameDirty = () => Boolean(state.editing) && state.name.trim() !== (locationFor(state.editing)?.name ?? "");
  const leaveName = () => !nameDirty() || confirm("You have an unsaved location name. Leave without saving?");

  function refreshList() {
    const list = root.querySelector("[data-location-list]");
    if (list) list.innerHTML = locationList();
  }

  function startNaming(id) {
    if (!leaveName()) return;
    state.editing = id;
    state.name = locationFor(id)?.name ?? "";
    render();
    const input = root.querySelector("[data-name]");
    input?.focus();
    input?.select();
  }

  function stopNaming() {
    state.editing = null;
    state.name = "";
  }

  function onInput(event) {
    if (state.machinePage) return;
    const element = event.target;
    if (element.matches("[data-name]")) {
      state.name = element.value;
      root.querySelector("[data-name-problem]").textContent = "";
      return;
    }
    switch (element.dataset.field) {
      case "search":
        if (state.search === element.value) return;
        state.search = element.value;
        state.open.searchChanged();
        return refreshList();
      case "archived":
        state.archived = element.checked;
        return refreshList();
    }
  }

  function onClick(event) {
    if (state.machinePage) return;
    const element = event.target.closest("[data-action]");
    if (!element || !root.contains(element)) return;
    const id = element.dataset.id;
    const groups = shownGroups();
    const group = groups.find((g) => g.id === id);
    switch (element.dataset.action) {
      case "reload": return load();
      case "add-location": return startNaming("new");
      case "rename": return startNaming(id);
      case "cancel-name":
        stopNaming();
        return render();
      case "toggle": return group && setOpen([group], !isOpen(group, groups));
      case "toggle-all": return setOpen(groups, !allOpen(groups));
      case "add-machine":
        // Open when they come back, so the new machine is in sight.
        state.open.set(id, true, isSearching());
        return openMachine(null, id);
      case "open-machine": return openMachine(id);
    }
  }

  function onSubmit(event) {
    if (state.machinePage || !event.target.closest("[data-location-form]")) return;
    event.preventDefault();
    const name = state.name.trim();
    const location = state.editing === "new" ? null : locationFor(state.editing);
    if (!name) {
      root.querySelector("[data-name-problem]").textContent = "Enter the location's name.";
      return;
    }
    if (location && name === location.name) {
      stopNaming();
      return render();
    }
    return run(async () => {
      if (location) await api.saveStore(location, { name }, "location");
      else await api.addStore(profile.organization_id, name, "location");
      stopNaming();
      await fetchAll();
      const added = location ? null : state.locations.find((l) => l.name === name);
      if (added) state.open.set(added.id, true, isSearching());
      return location ? `Renamed ${location.name} to ${name}.` : `Added ${name}. Use Add Machine to add its equipment.`;
    });
  }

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
      message = api.describe(error);
    }
    state.busy = false;
    render();
    if (message) notice(root, message, kind);
  }

  // ---------------------------------------------------------------- machines

  function openMachine(machineId, locationId = null) {
    if (!leaveName()) return;
    stopNaming();
    root.innerHTML = `<div data-machine-page></div>`;
    state.machinePage = mountMachine(root.querySelector("[data-machine-page]"), {
      profile,
      machineId,
      locationId,
      customerId: null,
      customers: [],
      stores: state.locations,
      options: state.options,
      onClose: closeMachine,
    });
    window.scrollTo(0, 0);
  }

  async function closeMachine(message) {
    state.machinePage = null;
    root.innerHTML = `<p class="loading">Loading machines…</p>`;
    await load();
    if (message) notice(root, message, "success");
  }

  root.addEventListener("input", onInput);
  root.addEventListener("change", onInput);
  root.addEventListener("submit", onSubmit);
  root.addEventListener("click", onClick);
  root.innerHTML = `<p class="loading">Loading machines…</p>`;
  load();

  /** Whether it's fine to leave: nothing half-entered (here or on an open machine), or the person agrees to lose it. */
  return (silent = false) => {
    if (state.machinePage) return state.machinePage(silent);
    return !nameDirty() || (!silent && confirm("You have an unsaved location name. Leave without saving?"));
  };
}
