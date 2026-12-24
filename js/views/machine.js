// One machine on the website: its details and technology, components, features (a planter's
// Precision Planting products), and correction subscriptions; the same things the app edits.
// Opened from the Customers & machines page (a farm's Machines page), which it returns to when closed.
//
// Everyone on staff edits machines at their own store (owners anywhere); owners and admins also
// archive and delete. Customer logins (from My equipment) edit their own farm's machines, archive
// them, and delete ones with no inspections; they never pick a customer or store. The database
// enforces all of this; the page only hides what someone can't do.
//
// On aftermarket guidance (2026-11-20) each correction subscription belongs to one of the machine's
// GNSS receivers, and a receiver can move to another of the customer's machines, taking its
// subscriptions; on factory guidance subscriptions stay with the machine (equipment-model.js).
//
// Maintenance and weekly checks (2026-12-05): a ring per maintenance item (maintenance-model.js, the
// same rules as the app), Log Maintenance and Add Item for whoever can change the machine, the
// maintenance log, and the machine's recent weekly checks (done in the app).
//
// Headers (2026-12-24): a header is a machine of its own, on one machine at a time. A combine's or
// windrower's page lists the headers on it, attaches the farm's others, takes them off, and adds new
// ones; a header's page says which machine it's on. Opening one from the other stays on this page.

import * as api from "../api.js";
import { escape, attr, notice } from "../ui.js";
import * as model from "../equipment-model.js";
import * as mm from "../maintenance-model.js";
import { placeWords, viewerFrom } from "../organization-model.js";

const BLANK_COMPONENT = { kind: "display", model_name: "", serial_number: "", firmware_version: "", correction_level: null, verification: "unknown", notes: "" };
const BLANK_SUBSCRIPTION = {
  provider: "", service_name: "", correction_type: "unknown", account_reference: "", expiration_date: null,
  source: "notVerified", checked_on: null, notes: "",
};

/** The "Not on the list…" choice; no answer is saved as this (their values are letters and numbers). */
const TYPED = "#typed";

/**
 * @param ctx {profile, machineId (null for a new machine), customerId, customers, locationId (a farm's: where a new machine starts), stores, options, onClose}
 * Returns a function that says whether it's fine to leave (no unsaved changes, or the person agrees).
 */
export function mountMachine(root, ctx) {
  const { profile, options: rows, stores, customers } = ctx;
  const viewer = viewerFrom(profile);
  const isCustomer = profile.role === "customer";
  /** A farm's own staff: no customer to choose, and stores are its locations. */
  const isFarm = viewer.farm;
  const words = placeWords(isFarm);
  const backLabel = isCustomer ? "← My equipment" : isFarm ? "← Machines" : "← Customers &amp; machines";
  const state = {
    machine: null,
    draft: null,
    saved: "",
    /** Unsaved edits to components and subscriptions, by id ("new" for one being added). */
    components: {},
    subscriptions: {},
    /** Questions being answered by typing ("Not on the list…" chosen). */
    typing: new Set(),
    /** The customer's machines, for moving a receiver or a header between them, and whose they are. */
    farmMachines: [],
    farmFor: null,
    /** While adding a header from a machine's page: that machine. */
    headerFor: null,
    /** A header's finished inspections with the machine it was on, newest first. */
    headerInspections: [],
    /** Update Readings: open, and what's typed for each meter ({ text, cantRead, reason, confirmedLower }). */
    metersOpen: false,
    meters: {},
    /** The maintenance item being added or edited (form text), or null. */
    maintItem: null,
    /** The maintenance entry being logged or edited (form text), or null. */
    maintRecord: null,
    /** Log entries shown before Show All. */
    logShown: 5,
    /** Finished weekly checks, newest first (null until read; read separately so a failure doesn't stop the page). */
    weekly: null,
    busy: false,
    loadError: null,
  };

  const editable = () => (isCustomer
    ? model.customerOwns(viewer, state.machine ?? state.draft)
    : model.canEdit(viewer, state.machine?.location_id ?? state.draft.location_id));
  /** Customers archive their own machines (only staff bring one back) and delete ones with no inspections. */
  const manageable = () => state.machine?.id && (isCustomer
    ? model.customerOwns(viewer, state.machine) && !state.machine.archived_at
    : model.canManage(viewer, state.machine.location_id));
  /** The type's settings decide which technology the machine records (the app's rules). */
  const hasGuidance = () => model.canHaveGuidance(rows, state.draft.equipment_type);
  /** Aftermarket guidance: subscriptions belong to a receiver (from the saved machine, not unsaved edits). */
  const tiesToReceivers = () => Boolean(state.machine) && model.tiesSubscriptionsToReceivers(rows, state.machine);
  const receivers = () => (state.machine?.technology_components ?? []).filter(model.isReceiver);
  const isHeader = () => state.draft?.equipment_type === model.HEADER;
  const takesHeaders = (machine) => model.usesHeaders(rows, machine?.equipment_type ?? "tractor");
  /** A machine nothing finished depends on: no inspection of its own, and none that covered this header. */
  const deletable = () => model.canDeleteMachine(state.machine) && !state.headerInspections.length;
  const isDirty = () => JSON.stringify(state.draft) !== state.saved
    || Object.keys(state.components).length > 0 || Object.keys(state.subscriptions).length > 0
    || (state.metersOpen && Object.keys(state.meters).length > 0)
    || Boolean(state.maintItem?.changed || state.maintRecord?.changed);
  const storeName = (id) => stores.find((s) => s.id === id)?.name ?? `Unknown ${words.one}`;

  function draftFrom(machine) {
    return {
      customer_id: machine.customer_id, location_id: machine.location_id, equipment_type: machine.equipment_type ?? "tractor",
      manufacturer: machine.manufacturer ?? "", model_name: machine.model_name ?? "", model_year: machine.model_year ?? "",
      serial_number: machine.serial_number ?? "", yard_location: machine.yard_location ?? "",
      guidance_system: machine.guidance_system ?? "other", guidance_software: machine.guidance_software ?? "unknown",
      steering: machine.steering ?? "unknown", correction: machine.correction ?? "unknown",
      details: { ...(machine.details ?? {}) },
      attached_to: machine.attached_to ?? null,
    };
  }

  async function loadWeekly() {
    try {
      state.weekly = state.machine?.id ? await api.loadWeeklyChecks(state.machine.id) : [];
    } catch {
      state.weekly = [];
    }
  }

  async function loadFarm() {
    const customer = state.machine?.customer_id ?? state.draft?.customer_id ?? null;
    state.farmMachines = customer || isFarm ? await api.loadCustomerMachines(customer) : [];
    state.farmFor = farmKey(customer);
  }

  /** Whose machines `farmMachines` are: a customer's id, or "farm" for the farm's own. */
  const farmKey = (customer) => (isFarm ? "farm" : customer);

  /** The chosen customer's machines, for a header's Attached to while its details are being filled in. */
  async function loadFarmForDraft() {
    const customer = state.draft.customer_id;
    if (!isHeader() || (!customer && !isFarm) || state.farmFor === farmKey(customer)) return;
    try {
      const machines = await api.loadCustomerMachines(customer);
      if (state.draft.customer_id !== customer) return;
      state.farmMachines = machines;
      state.farmFor = farmKey(customer);
      render();
    } catch (error) {
      notice(root, api.describe(error), "error");
    }
  }

  /** The finished inspections a header was part of; read separately so a failure doesn't stop the page. */
  async function loadHeaderInspections() {
    try {
      state.headerInspections = state.machine?.equipment_type === model.HEADER ? await api.loadHeaderInspections(state.machine.id) : [];
    } catch {
      state.headerInspections = [];
    }
  }

  async function load(id) {
    state.busy = true;
    try {
      state.machine = await api.loadMachine(id);
      state.draft = draftFrom(state.machine);
      state.saved = JSON.stringify(state.draft);
      state.headerFor = null;
      await Promise.all([loadFarm(), loadWeekly(), loadHeaderInspections()]);
      state.loadError = null;
    } catch (error) {
      state.loadError = api.describe(error);
    }
    state.busy = false;
    render();
  }

  function startNew() {
    const customer = customers.find((c) => c.id === ctx.customerId);
    state.machine = null;
    state.draft = draftFrom({ customer_id: ctx.customerId, location_id: ctx.locationId ?? customer?.location_id ?? viewer.location_id });
    state.saved = JSON.stringify(state.draft);
    render();
  }

  /** Nothing half-entered from the machine that was open. */
  function clearEntries() {
    Object.assign(state, { components: {}, subscriptions: {}, metersOpen: false, meters: {}, maintItem: null, maintRecord: null, logShown: 5, weekly: null, headerInspections: [] });
    state.typing.clear();
  }

  const mayLeave = () => !isDirty() || confirm("You have unsaved changes to this machine. Leave without saving?");

  /** Opens another machine on this page (a header, or the machine a header is on). */
  function openOther(id) {
    if (!mayLeave()) return;
    clearEntries();
    root.innerHTML = '<p class="loading">Loading the machine…</p>';
    window.scrollTo(0, 0);
    return load(id);
  }

  /** A new header for the machine that's open: its customer, store, and place filled in, and attached when saved. */
  function startHeader() {
    if (!mayLeave()) return;
    const machine = state.machine;
    clearEntries();
    state.headerFor = machine;
    state.machine = null;
    state.draft = draftFrom({
      equipment_type: model.HEADER, customer_id: machine.customer_id, location_id: machine.location_id, yard_location: machine.yard_location, attached_to: machine.id,
    });
    state.saved = JSON.stringify(state.draft);
    render();
    window.scrollTo(0, 0);
    root.querySelector('[data-field="manufacturer"]')?.focus();
  }

  // ---------------------------------------------------------------- rendering

  function render() {
    if (state.loadError) {
      root.innerHTML = `
        <div data-notice></div>
        <button class="link" data-action="close">${backLabel}</button>
        <div class="card"><h2>Couldn't open the machine</h2><p>${escape(state.loadError)}</p></div>`;
      return;
    }
    const machine = state.machine;
    const customer = customers.find((c) => c.id === state.draft.customer_id);
    root.innerHTML = `
      <div data-notice></div>
      <button class="link back" data-action="close">${state.headerFor ? `← ${escape(model.machineName(state.headerFor))}` : backLabel}</button>
      <div class="toolbar">
        <div>
          <h1>${escape(machine ? model.machineName(machine) : isHeader() ? "New header" : "New machine")}</h1>
          <p class="meta">${escape([isCustomer ? "" : customer?.name, isCustomer ? "" : storeName(state.draft.location_id), machine?.serial_number, machine?.archived_at ? "Archived" : ""].filter(Boolean).join(" · "))}</p>
          ${machine ? `<p class="meta">${model.historyWords(machine, "finalized") || "No finalized inspections"}. Inspections are done in the app.</p>` : ""}
        </div>
      </div>
      ${editable() ? "" : `<p class="callout">${isCustomer ? "This machine isn't on your farm, so you can look but not change it." : `This machine is at another ${words.one}, so you can look but not change it.`}</p>`}
      ${isCustomer && machine?.archived_at ? '<p class="callout">Archived. Your dealer can bring it back.</p>' : ""}
      ${machine?.customer_changed && !isCustomer ? `
        <div class="card customer-changed">
          <p><strong>The customer added or changed this machine in their app.</strong> Check its details and technology. Saving a change here, or Mark Checked, clears this.</p>
          ${editable() ? `<button class="secondary" data-action="mark-checked"${attr("disabled", state.busy)}>Mark Checked</button>` : ""}
        </div>` : ""}
      ${detailsCard()}
      ${machine ? headersCard() + placementCard() + metersCard() + maintenanceCard() + (machine.equipment_type === model.HEADER ? "" : weeklyCard()) + featuresCard() + componentsCard() + (hasGuidance() || machine.correction_subscriptions?.length ? subscriptionsCard() : "") + manageCard() : ""}`;
  }

  const disabled = () => attr("disabled", !editable() || state.busy);

  function select(field, list, value, extra = {}) {
    return `<select data-field="${field}"${disabled()}>
      ${(extra.options ?? model.choices(rows, list, { current: value, ...extra })).filter((o) => !extra.hide?.includes(o.value) || o.value === value)
        .map((o) => `<option value="${escape(o.value)}"${attr("selected", o.value === value)}>${escape(o.label)}${o.active === false ? " (hidden)" : ""}</option>`).join("")}
    </select>`;
  }

  function detailsCard() {
    const d = state.draft;
    const factory = model.isFactoryIntegrated(rows, d.guidance_system);
    const storeOptions = model.storesFor(viewer, stores, d.location_id);
    // On a farm a header is wherever its machine is (the database keeps it so).
    const followsMachine = isFarm && isHeader() && Boolean(d.attached_to);
    const customerOptions = customers.filter((c) => !c.archived_at || c.id === d.customer_id);
    return `
      <div class="card">
        <h2>Details</h2>
        <div class="grid2">
          <label>Equipment type ${select("equipment_type", "equipment_type", d.equipment_type)}</label>
          ${isCustomer || isFarm ? "" : `<label>Customer
            <select data-field="customer_id"${disabled()}>
              ${customerOptions.map((c) => `<option value="${escape(c.id)}"${attr("selected", c.id === d.customer_id)}>${escape(c.name)}</option>`).join("")}
            </select>
          </label>`}
          <label>Manufacturer <input data-field="manufacturer" value="${escape(d.manufacturer)}"${disabled()}></label>
          <label>Model <input data-field="model_name" value="${escape(d.model_name)}"${disabled()}></label>
          <label>Model year <input data-field="model_year" inputmode="numeric" value="${escape(d.model_year ?? "")}"${disabled()}></label>
          <label>Serial number <input data-field="serial_number" value="${escape(d.serial_number)}"${disabled()}></label>
          <label>Kept at (yard, shed…) <input data-field="yard_location" value="${escape(d.yard_location)}"${disabled()}></label>
          ${isHeader() ? attachedToField() : ""}
          ${isCustomer ? "" : `<label>${words.One}
            <select data-field="location_id"${followsMachine ? " disabled" : disabled()}>
              ${!isFarm || storeOptions.some((s) => s.id === d.location_id) ? "" : `<option value="" selected>Choose a ${words.one}</option>`}
              ${storeOptions.map((s) => `<option value="${escape(s.id)}"${attr("selected", s.id === d.location_id)}>${escape(s.name)}${s.active ? "" : " (not in use)"}</option>`).join("")}
            </select>
          </label>`}
        </div>
        ${followsMachine ? '<p class="hint">A header on a machine is at that machine\'s location, and moves with it.</p>' : ""}
        ${questionsBlock()}
        ${!hasGuidance() ? "" : `
          <h3>Technology</h3>
          <div class="grid2">
            <label>Guidance system ${select("guidance_system", "guidance_system", d.guidance_system)}</label>
            ${factory
              ? `<label>Guidance software <input value="Built into ${escape(model.labelFor(rows, "guidance_system", d.guidance_system))}" disabled></label>`
              : `<label>Guidance software ${select("guidance_software", "guidance_software", d.guidance_software, { options: model.softwareFor(rows, d.guidance_system, d.guidance_software) })}</label>`}
            ${factory
              ? `<label>Steering <input value="${escape(model.labelFor(rows, "steering", "factoryIntegrated"))}" disabled></label>`
              : `<label>Steering ${select("steering", "steering", d.steering, { hide: ["factoryIntegrated"] })}</label>`}
            <label>Correction source ${select("correction", "correction_type", d.correction)}</label>
          </div>
          <p class="hint">Choose Unknown rather than guessing. Unknown answers keep the related checks in the inspection.</p>`}
        <p class="form-error" data-problems></p>
        ${editable() ? `
          <div class="actions">
            <button class="primary" data-action="save-details"${attr("disabled", state.busy)}>${state.machine ? "Save Details" : isHeader() ? "Add Header" : "Add Machine"}</button>
            ${state.machine ? "" : '<button class="secondary" data-action="close">Cancel</button>'}
          </div>` : ""}
      </div>`;
  }

  // ---------------------------------------------------------------- headers

  /** Which machine a header is on: the customer's machines that take one, or none. */
  function attachedToField() {
    const d = state.draft;
    const targets = model.attachTargets(rows, state.farmMachines, { ...d, id: state.machine?.id });
    const elsewhere = d.attached_to && !targets.some((m) => m.id === d.attached_to);
    return `
      <label>Attached to
        <select data-field="attached_to"${disabled()}>
          <option value="">Not attached</option>
          ${targets.map((m) => `<option value="${escape(m.id)}"${attr("selected", m.id === d.attached_to)}>${escape([model.machineName(m), m.serial_number].filter(Boolean).join(" · "))}</option>`).join("")}
          ${elsewhere ? `<option value="${escape(d.attached_to)}" selected>${state.farmFor === farmKey(d.customer_id) ? `A machine at another ${words.one}` : "Loading…"}</option>` : ""}
        </select>
      </label>`;
  }

  const headerFacts = (header) => [model.headerSummary(rows, header), header.serial_number ? `Serial ${header.serial_number}` : "No serial number"].filter(Boolean).join(" · ");

  /** The headers on a machine that takes them: open one, take it off, attach another, or add a new one. */
  function headersCard() {
    const machine = state.machine;
    const attached = model.attachedHeaders(state.farmMachines, machine);
    if (machine.equipment_type === model.HEADER || (!takesHeaders(machine) && !attached.length)) return "";
    const others = model.attachableHeaders(state.farmMachines, machine);
    const canChange = editable() && !machine.archived_at;
    return `
      <div class="card">
        <h2>Headers</h2>
        <p class="hint">Each header keeps its own model, serial number, width, and options, and prints on this machine's reports. Pick the ones an inspection covers when you start it in the app.</p>
        ${attached.length ? `
          <ul class="header-list">
            ${attached.map((header) => `
              <li>
                <span class="header-text"><strong>${escape(model.machineName(header))}</strong><span class="hint">${escape(headerFacts(header))}</span></span>
                <span class="tools">
                  <button class="link" data-action="open-other" data-id="${escape(header.id)}">Open</button>
                  ${canChange ? `<button class="link" data-action="detach-header" data-id="${escape(header.id)}"${attr("disabled", state.busy)}>Take Off</button>` : ""}
                </span>
              </li>`).join("")}
          </ul>` : '<p class="hint">No header attached.</p>'}
        ${canChange ? `
          <div class="header-attach">
            ${others.length ? `
              <label class="inline">Attach
                <select data-attach${attr("disabled", state.busy)}>
                  <option value="">Choose a header</option>
                  ${others.map((header) => `<option value="${escape(header.id)}">${escape([model.machineName(header), headerFacts(header), model.attachedWords(state.farmMachines, header)].filter(Boolean).join(" · "))}</option>`).join("")}
                </select></label>
              <button class="secondary" data-action="attach-header"${attr("disabled", state.busy)}>Attach Header</button>` : ""}
            <button class="secondary" data-action="new-header"${attr("disabled", state.busy)}>Add New Header</button>
          </div>` : ""}
      </div>`;
  }

  /** A header's page: the machine it's on, and the finished inspections it was part of there. */
  function placementCard() {
    const header = state.machine;
    if (header.equipment_type !== model.HEADER) return "";
    const machine = state.farmMachines.find((m) => m.id === header.attached_to);
    const day = (stamp) => new Date(stamp).toLocaleDateString(undefined, { dateStyle: "medium" });
    return `
      <div class="card">
        <h2>Machine</h2>
        <ul class="header-list">
          <li>
            <span class="header-text"><strong>${escape(machine ? model.machineName(machine) : header.attached_to ? `A machine at another ${words.one}` : "Not attached")}</strong>
              <span class="hint">${machine ? escape(machine.serial_number ? `Serial ${machine.serial_number}` : "No serial number") : "Choose it above under Attached to, or attach this header from the machine's page."}</span></span>
            ${machine ? `<span class="tools"><button class="link" data-action="open-other" data-id="${escape(machine.id)}">Open</button></span>` : ""}
          </li>
        </ul>
        ${state.headerInspections.length ? `
          <h3>Inspected with its machine</h3>
          <ul class="header-list">
            ${state.headerInspections.slice(0, 10).map((inspection) => {
              const on = state.farmMachines.find((m) => m.id === inspection.machine_id);
              return `<li><span class="header-text"><strong>${escape(day(inspection.finalized_at))}</strong><span class="hint">${escape([on ? `With ${model.machineName(on)}` : "With another machine", inspection.technician_name, inspection.done_by_customer ? "By the farm" : ""].filter(Boolean).join(" · "))}</span></span></li>`;
            }).join("")}
          </ul>` : ""}
      </div>`;
  }

  function attachHeader() {
    const header = state.farmMachines.find((m) => m.id === root.querySelector("[data-attach]")?.value);
    if (!header) return notice(root, "Choose the header to attach.", "error");
    const machine = state.machine;
    const where = model.attachedWords(state.farmMachines, header);
    if (where && !confirm(`Move ${model.machineName(header)} to ${model.machineName(machine)}? It comes off ${where.replace(/^On /, "").replace(/^a machine/, "the machine")}.`)) return;
    return run(async () => {
      await api.attachHeader(header.id, machine.id);
      await loadFarm();
      return `Attached ${model.machineName(header)}. Phones pick up the change at their next sync.`;
    });
  }

  function detachHeader(id) {
    const header = state.farmMachines.find((m) => m.id === id);
    return run(async () => {
      await api.attachHeader(id, null);
      await loadFarm();
      return `Took off ${header ? model.machineName(header) : "the header"}. Phones pick up the change at their next sync.`;
    });
  }

  /** The equipment type's questions, each with "Not answered" plus its answers. */
  function questionsBlock() {
    const d = state.draft;
    const questions = model.questionsFor(rows, d.equipment_type, Object.keys(d.details));
    if (!questions.length) return "";
    return `
      <h3>${isHeader() ? "About this header" : "About this machine"}</h3>
      <div class="grid2">
        ${questions.map((question) => {
          const answer = d.details[question.value];
          const typing = isTyping(question.value);
          const key = escape(question.value);
          const select = `
          <label>${escape(question.label)}
            <select data-answer="${key}"${disabled()}>
              <option value="">Not answered</option>
              ${model.answerChoices(rows, question.value, typing ? null : answer).map((choice) => `<option value="${escape(choice.value)}"${attr("selected", !typing && choice.value === answer)}>${escape(choice.label)}${choice.active === false ? " (hidden)" : ""}</option>`).join("")}
              ${model.allowsTyped(rows, question.value) ? `<option value="${TYPED}"${attr("selected", typing)}>Not on the list…</option>` : ""}
            </select>
          </label>`;
          return typing ? `
          <div>${select}
            <input class="typed-answer" data-typed="${key}" value="${escape(answer ?? "")}" maxlength="${model.TYPED_ANSWER_LIMIT}" placeholder="Type the answer" aria-label="${escape(question.label)}: type the answer" autocomplete="off"${disabled()}>
          </div>` : select;
        }).join("")}
      </div>
      <p class="hint">Checklists include or skip checks based on these answers. Leave any you can't confirm unanswered; every check stays in.${questions.some((question) => model.allowsTyped(rows, question.value)) ? " An answer you type in keeps every check too." : ""}</p>`;
  }

  /** Whether a question shows its text box: chosen just now, or its saved answer was typed. */
  const isTyping = (question) => model.allowsTyped(rows, question)
    && (state.typing.has(question) || model.isTypedAnswer(rows, question, state.draft.details[question]));

  /** Service meters (SMU): each meter's last reading, and Update Readings for whoever may change the machine. */
  function metersCard() {
    const machine = state.machine;
    const meters = model.metersFor(rows, machine.equipment_type ?? "tractor");
    if (!meters.length) return "";
    const readings = machine.meters ?? {};
    const day = (text) => (text ? new Date(`${text}T12:00:00`).toLocaleDateString(undefined, { dateStyle: "medium" }) : "");
    return `
      <div class="card">
        <h2>Service meters</h2>
        <p class="hint">Read before every inspection in the app.</p>
        <dl class="meter-list">
          ${meters.map((meter) => {
            const reading = readings[meter.value];
            const unit = model.meterUnit(rows, meter.value);
            return `<div><dt>${escape(meter.label)}</dt><dd>${reading
              ? `${escape(model.formatReading(reading, unit))}${reading.readOn ? ` <span class="hint">· ${escape(day(reading.readOn))}</span>` : ""}`
              : '<span class="hint">No reading yet</span>'}</dd></div>`;
          }).join("")}
        </dl>
        ${editable() && !state.metersOpen ? `<button class="secondary" data-action="update-meters"${attr("disabled", state.busy)}>Update Readings</button>` : ""}
        ${state.metersOpen ? metersForm(meters, readings) : ""}
      </div>`;
  }

  function metersForm(meters, readings) {
    return `
      <div class="meter-form">
        ${meters.map((meter) => {
          const entry = state.meters[meter.value] ?? {};
          const unit = model.meterUnit(rows, meter.value);
          const touched = entry.cantRead || String(entry.text ?? "").trim();
          const problem = touched ? model.meterProblem(entry, readings[meter.value], unit) : null;
          const key = escape(meter.value);
          return `
            <fieldset>
              <legend>${escape(meter.label)}</legend>
              ${entry.cantRead
                ? `<label>Why can't it be read? <input data-meter="${key}" data-meter-part="reason" maxlength="200" value="${escape(entry.reason ?? "")}" placeholder="For example, display blank"></label>`
                : `<label>Reading (${escape(model.UNIT_WORDS[unit])}) <input data-meter="${key}" data-meter-part="text" inputmode="decimal" value="${escape(entry.text ?? "")}"></label>`}
              <label class="check"><input type="checkbox" data-meter="${key}" data-meter-part="cantRead"${attr("checked", entry.cantRead)}> Can't read it</label>
              ${problem?.lower || entry.confirmedLower ? `<label class="check"><input type="checkbox" data-meter="${key}" data-meter-part="confirmedLower"${attr("checked", entry.confirmedLower)}> The lower reading is right</label>` : ""}
              <p class="form-error" data-meter-problem="${key}">${escape(problem && !problem.lower ? problem.message : problem?.message ?? "")}</p>
            </fieldset>`;
        }).join("")}
        <p class="hint">Fill in the meters you've read today. The others keep their last reading.</p>
        <div class="actions">
          <button class="primary" data-action="save-meters"${attr("disabled", state.busy)}>Save Readings</button>
          <button class="secondary" data-action="cancel-meters">Cancel</button>
        </div>
      </div>`;
  }

  /** Saves the meters they filled in, dated today; the others keep their last reading. */
  function saveMeters() {
    const machine = state.machine;
    const readings = machine.meters ?? {};
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    let meters = { ...readings };
    let filled = 0;
    for (const meter of model.metersFor(rows, machine.equipment_type ?? "tractor")) {
      const entry = state.meters[meter.value] ?? {};
      if (!entry.cantRead && !String(entry.text ?? "").trim()) continue;
      const problem = model.meterProblem(entry, readings[meter.value], model.meterUnit(rows, meter.value));
      if (problem) {
        render();
        return notice(root, `${meter.label}: ${problem.message}`, "error");
      }
      meters = model.withReading(meters, meter.value, model.meterReadingFrom(entry, readings[meter.value], day));
      filled += 1;
    }
    if (!filled) return notice(root, "Fill in at least one reading, or tick Can't read it.", "error");
    return run(async () => {
      await api.saveMeters(machine, meters);
      state.metersOpen = false;
      state.meters = {};
      await reload();
      return "Saved the readings. Phones pick them up at their next sync.";
    });
  }

  // ---------------------------------------------------------------- maintenance

  const today = () => mm.localDay();
  const longDay = (text) => (text ? new Date(`${String(text).slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { dateStyle: "medium" }) : "");
  const machineMeters = () => model.metersFor(rows, state.machine.equipment_type ?? "tractor");
  const items = () => mm.sortedItems(state.machine.maintenance_items ?? []);
  const records = () => state.machine.maintenance_records ?? [];
  const unitOf = (meter) => (meter ? model.meterUnit(rows, meter) : "hours");
  const meterLabel = (meter) => machineMeters().find((m) => m.value === meter)?.label ?? model.labelFor(rows, "service_meter", meter);

  /** A ring that fills with the share of the interval used; its words sit beside it, so color is never the only signal. */
  function ring(result) {
    const fill = Math.round(result.fill * 1000) / 10;
    return `
      <svg class="ring ring-${escape(result.state)}" viewBox="0 0 44 44" aria-hidden="true" focusable="false">
        <circle class="ring-track" cx="22" cy="22" r="18"/>
        ${result.fill > 0 ? `<circle class="ring-fill" cx="22" cy="22" r="18" pathLength="100" stroke-dasharray="${fill} 100" transform="rotate(-90 22 22)"/>` : ""}
        <text class="ring-text" x="22" y="22" text-anchor="middle" dominant-baseline="central">${escape(mm.ringLabel(result))}</text>
      </svg>`;
  }

  function maintenanceCard() {
    const list = items();
    const log = [...records()].sort((a, b) => mm.compareRecords(b, a));
    const canChange = editable() && !state.machine.archived_at;
    if (!list.length && !log.length && !canChange) return "";
    const now = today();
    return `
      <div class="card">
        <h2>Maintenance</h2>
        <p class="hint">Each ring fills as the machine uses up the interval since the item was last done: by its meter, by months, or whichever comes first.</p>
        ${list.length ? `<ul class="maint-list">${list.map((item) => maintenanceRow(item, now, canChange)).join("")}</ul>` : '<p class="hint">No maintenance items yet.</p>'}
        ${state.maintItem ? itemForm() : ""}
        ${state.maintRecord ? recordForm() : ""}
        ${canChange && !state.maintItem && !state.maintRecord ? `
          <div class="actions">
            <button class="primary" data-action="log-maintenance"${attr("disabled", state.busy)}>Log Maintenance</button>
            <button class="secondary" data-action="add-maint-item"${attr("disabled", state.busy)}>Add Item</button>
          </div>` : ""}
        ${log.length ? `
          <h3>Maintenance log</h3>
          <ul class="maint-log">${log.slice(0, state.logShown).map((record) => logRow(record, list, canChange)).join("")}</ul>
          ${log.length > state.logShown ? `<button class="link" data-action="show-log">Show all ${log.length}</button>` : ""}` : ""}
      </div>`;
  }

  function maintenanceRow(item, now, canChange) {
    const result = mm.itemStatus(item, state.machine, records(), now);
    const unit = unitOf(item.meter);
    const last = mm.lastDone(item, records());
    const lastWords = last.record
      ? `Last done ${longDay(last.on)}${last.value !== null ? ` at ${model.formatMeterNumber(last.value)} ${model.UNIT_WORDS[unit]}` : ""}`
      : `Tracking from ${longDay(last.on)}${last.value !== null ? ` at ${model.formatMeterNumber(last.value)} ${model.UNIT_WORDS[unit]}` : ""}`;
    const key = escape(item.id);
    return `
      <li class="maint-item">
        ${ring(result)}
        <div class="maint-body">
          <strong>${escape(item.name)}</strong>
          <span class="maint-state state-${escape(result.state)}">${escape(mm.stateLine(result, unit, Boolean(item.meter)))}</span>
          <span class="hint">${escape(mm.interval(item.meter ? item.every_units : null, item.every_months, unit))}${item.meter ? ` · ${escape(meterLabel(item.meter))}` : ""}</span>
          <span class="hint">${escape(lastWords)}${result.dueOn ? ` · due by ${escape(longDay(result.dueOn))}` : ""}</span>
        </div>
        ${canChange && !state.maintItem && !state.maintRecord ? `
          <span class="maint-tools">
            <button class="link" data-action="log-item" data-id="${key}">Log It Done</button>
            <button class="link" data-action="edit-maint-item" data-id="${key}">Edit</button>
          </span>` : ""}
      </li>`;
  }

  function logRow(record, list, canChange) {
    const names = (record.item_ids ?? []).map((id) => list.find((item) => item.id.toLowerCase() === String(id).toLowerCase())?.name ?? "A removed item");
    const readings = Object.entries(record.meters ?? {})
      .filter(([, reading]) => typeof reading?.value === "number")
      .map(([meter, reading]) => `${meterLabel(meter)} ${model.formatMeterNumber(reading.value)}`);
    const who = [isFarm ? "" : record.by_dealer ? "Logged by the dealer" : "Logged by the farm", String(record.done_by ?? "").trim()].filter(Boolean).join(" · ");
    return `
      <li>
        <div class="maint-log-head">
          <strong>${escape(longDay(record.done_on))}</strong>
          ${canChange && !state.maintItem && !state.maintRecord ? `<button class="link" data-action="edit-maint-record" data-id="${escape(record.id)}">Edit</button>` : ""}
        </div>
        ${names.length ? `<div>${escape(names.join(", "))}</div>` : ""}
        ${String(record.work ?? "").trim() ? `<div class="maint-work">${escape(record.work)}</div>` : ""}
        <div class="hint">${escape([who, readings.join(", ")].filter(Boolean).join(" · "))}</div>
      </li>`;
  }

  function itemForm() {
    const form = state.maintItem;
    const tasks = model.choices(rows, "maintenance_task", { equipmentType: state.machine.equipment_type ?? "tractor" });
    const meters = machineMeters();
    const unit = model.UNIT_WORDS[unitOf(form.meter)];
    const problem = form.changed ? mm.itemProblem(form) : null;
    return `
      <div class="maint-form" data-maint-form>
        <h3>${form.id ? "Edit Item" : "Add Item"}</h3>
        <div class="grid2">
          ${!form.id && tasks.length ? `
            <label>From the list
              <select data-mi="task">
                <option value=""${attr("selected", !form.task)}>My own</option>
                ${tasks.map((task) => `<option value="${escape(task.value)}"${attr("selected", task.value === form.task)}>${escape(task.label)}</option>`).join("")}
              </select>
            </label>` : ""}
          <label>Name <input data-mi="name" maxlength="${mm.LIMITS.name}" value="${escape(form.name)}" placeholder="Like Engine oil and filter"></label>
          ${meters.length ? `
            <label>Follows
              <select data-mi="meter">
                ${meters.map((meter) => `<option value="${escape(meter.value)}"${attr("selected", meter.value === form.meter)}>${escape(meter.label)}</option>`).join("")}
                <option value=""${attr("selected", !form.meter)}>Months only</option>
              </select>
            </label>` : ""}
          ${form.meter ? `<label>Every (${escape(unit)}) <input data-mi="every_units" inputmode="decimal" value="${escape(form.every_units)}" placeholder="250"></label>` : ""}
          <label>${form.meter ? "Or every (months)" : "Every (months)"} <input data-mi="every_months" inputmode="numeric" value="${escape(form.every_months)}" placeholder="12"></label>
          <label>Last done <input type="date" data-mi="start_on" max="${today()}" value="${escape(form.start_on)}"></label>
          ${form.meter ? `<label>Reading then (${escape(unit)}) <input data-mi="start_value" inputmode="decimal" value="${escape(form.start_value)}" placeholder="Optional"></label>` : ""}
        </div>
        <p class="hint">Use the interval in the operator's manual.${form.meter ? " With both, it's due at whichever comes first." : ""} ${form.logged ? "It was logged since, so its ring counts from the last time it was logged." : "Last done: when it was last done, if you know; otherwise leave today and the latest reading."}</p>
        <p class="form-error" data-maint-problem>${escape(problem ?? "")}</p>
        <div class="actions">
          <button class="primary" data-action="save-maint-item"${attr("disabled", state.busy)}>Save Item</button>
          <button class="secondary" data-action="cancel-maint">Cancel</button>
          ${form.id ? `<button class="danger" data-action="remove-maint-item">Remove Item</button>` : ""}
        </div>
      </div>`;
  }

  function recordForm() {
    const form = state.maintRecord;
    const list = items();
    const meters = machineMeters();
    const problem = form.changed ? mm.recordProblem(form, meters) : null;
    return `
      <div class="maint-form" data-maint-form>
        <h3>${form.id ? "Maintenance Entry" : "Log Maintenance"}</h3>
        <div class="grid2">
          <label>Done on <input type="date" data-mr="done_on" max="${today()}" value="${escape(form.done_on)}"></label>
          <label>Done by <input data-mr="done_by" maxlength="${mm.LIMITS.doneBy}" value="${escape(form.done_by)}"></label>
          ${meters.map((meter) => `
            <label>${escape(meter.label)} that day (${escape(model.UNIT_WORDS[unitOf(meter.value)])})
              <input data-mr-reading="${escape(meter.value)}" inputmode="decimal" value="${escape(form.readings[meter.value] ?? "")}">
            </label>`).join("")}
        </div>
        ${meters.length ? '<p class="hint">Filled in with the latest readings. Change them to what the meters showed when the work was done.</p>' : ""}
        <div class="choices">
          <span class="choices-title">Done</span>
          ${list.length ? list.map((item) => `
            <label class="check"><input type="checkbox" data-mr-item="${escape(item.id)}"${attr("checked", form.item_ids.includes(item.id.toLowerCase()))}> ${escape(item.name)}</label>`).join("")
            : '<p class="hint">This machine has no maintenance items yet. Describe the work below, or add items first.</p>'}
        </div>
        ${list.length ? '<p class="hint">Ticked items start their ring over from this day.</p>' : ""}
        <label>What was done <textarea data-mr="work" rows="3" maxlength="${mm.LIMITS.work}" placeholder="Details, parts, or anything else done">${escape(form.work)}</textarea></label>
        <p class="form-error" data-maint-problem>${escape(problem ?? "")}</p>
        <div class="actions">
          <button class="primary" data-action="save-maint-record"${attr("disabled", state.busy)}>Save</button>
          <button class="secondary" data-action="cancel-maint">Cancel</button>
          ${form.id ? `<button class="danger" data-action="remove-maint-record">Delete Entry</button>` : ""}
        </div>
      </div>`;
  }

  const numberText = (value) => (typeof value === "number" ? String(value) : value === null || value === undefined || value === "" ? "" : String(Number(value)));

  function openItem(id) {
    const item = items().find((i) => i.id === id);
    const latest = (meter) => numberText(state.machine.meters?.[meter]?.value);
    if (item) {
      state.maintItem = {
        id: item.id, task: item.task, name: item.name,
        meter: item.meter && machineMeters().some((m) => m.value === item.meter) ? item.meter : item.meter ? machineMeters()[0]?.value ?? null : null,
        every_units: numberText(item.every_units), every_months: numberText(item.every_months),
        start_on: item.start_on, start_value: numberText(item.start_value),
        sort_order: item.sort_order, logged: Boolean(mm.lastDone(item, records()).record), changed: false,
      };
    } else {
      const meter = machineMeters()[0]?.value ?? null;
      state.maintItem = {
        id: null, task: null, name: "", meter, every_units: "", every_months: "", start_on: today(), start_value: meter ? latest(meter) : "",
        sort_order: items().length ? Math.max(...items().map((i) => i.sort_order ?? 0)) + 1 : 0, logged: false, changed: false,
      };
    }
    render();
    root.querySelector("[data-maint-form] input, [data-maint-form] select")?.focus();
  }

  function openRecord(id, ticked = []) {
    const record = records().find((r) => r.id === id);
    const readings = {};
    const source = record ? record.meters ?? {} : state.machine.meters ?? {};
    for (const meter of machineMeters()) readings[meter.value] = numberText(source[meter.value]?.value);
    state.maintRecord = record
      ? { id: record.id, done_on: record.done_on, done_by: record.done_by ?? "", work: record.work ?? "", item_ids: (record.item_ids ?? []).map((i) => String(i).toLowerCase()), readings, changed: false }
      : { id: null, done_on: today(), done_by: profile.full_name ?? "", work: "", item_ids: ticked.map((i) => i.toLowerCase()), readings, changed: false };
    render();
    root.querySelector("[data-maint-form] input")?.focus();
  }

  /** Fills in what the dealer set for the item: its name, meter, and this type's default interval, if any. */
  function chooseTask(value) {
    const form = state.maintItem;
    form.task = value || null;
    const start = mm.startFromList(rows, state.machine.equipment_type ?? "tractor", value, machineMeters().map((m) => m.value));
    if (!start) return;
    form.name = start.name;
    form.meter = start.meter;
    form.every_units = start.every;
    form.every_months = start.months;
    form.start_value = form.meter ? numberText(state.machine.meters?.[form.meter]?.value) : "";
  }

  function saveMaintItem() {
    const form = state.maintItem;
    form.changed = true;
    const problem = mm.itemProblem(form);
    if (problem) return render();
    return run(async () => {
      await api.saveMaintenanceItem(state.machine.id, { id: form.id, ...mm.itemValues(form), sort_order: form.sort_order });
      state.maintItem = null;
      await reload();
      return `Saved ${form.name.trim()}. Phones pick it up at their next sync.`;
    });
  }

  function saveMaintRecord() {
    const form = state.maintRecord;
    form.changed = true;
    if (mm.recordProblem(form, machineMeters())) return render();
    // In the machine's item order, so the same ticks always save the same way.
    const order = items().map((item) => item.id.toLowerCase());
    const itemIds = [...order.filter((id) => form.item_ids.includes(id)), ...form.item_ids.filter((id) => !order.includes(id))];
    const meters = mm.recordMeters(form.readings);
    const latest = mm.latestAfter(state.machine.meters, meters, form.done_on);
    return run(async () => {
      await api.saveMaintenanceRecord(state.machine.id, {
        id: form.id, done_on: form.done_on, meters, item_ids: itemIds, work: form.work.trim(), done_by: form.done_by.trim(),
      });
      let note = "";
      if (latest) {
        try {
          await api.saveMeters(state.machine, latest);
        } catch {
          note = " The readings weren't made the machine's latest; update them under Service meters.";
        }
      }
      state.maintRecord = null;
      await reload();
      return `Saved.${note} Phones pick it up at their next sync.`;
    });
  }

  function removeMaintItem() {
    const form = state.maintItem;
    if (!confirm(`Remove ${form.name.trim() || "this item"}? Its ring goes. What was logged stays in the maintenance log.`)) return;
    return run(async () => {
      await api.deleteMaintenanceItem(form.id);
      state.maintItem = null;
      await reload();
      return "Item removed.";
    });
  }

  function removeMaintRecord() {
    if (!confirm("Delete this entry? The items it lists go back to the entry before it. This can't be undone.")) return;
    return run(async () => {
      await api.deleteMaintenanceRecord(state.maintRecord.id);
      state.maintRecord = null;
      await reload();
      return "Entry deleted.";
    });
  }

  /** Typing in the maintenance forms: shows the problem without redrawing (so typing isn't interrupted). */
  function onMaintenanceInput(element) {
    if (element.dataset.mi !== undefined && state.maintItem) {
      const field = element.dataset.mi;
      state.maintItem.changed = true;
      if (field === "task") {
        chooseTask(element.value);
        return render();
      }
      state.maintItem[field] = element.value || (field === "meter" ? null : "");
      if (field === "meter") {
        if (state.maintItem.meter) state.maintItem.start_value = numberText(state.machine.meters?.[state.maintItem.meter]?.value);
        return render();
      }
      const line = root.querySelector("[data-maint-problem]");
      if (line) line.textContent = mm.itemProblem(state.maintItem) ?? "";
      return true;
    }
    if (state.maintRecord && (element.dataset.mr !== undefined || element.dataset.mrReading !== undefined || element.dataset.mrItem !== undefined)) {
      const form = state.maintRecord;
      form.changed = true;
      if (element.dataset.mr !== undefined) form[element.dataset.mr] = element.value;
      if (element.dataset.mrReading !== undefined) form.readings[element.dataset.mrReading] = element.value;
      if (element.dataset.mrItem !== undefined) {
        const id = element.dataset.mrItem.toLowerCase();
        form.item_ids = element.checked ? [...new Set([...form.item_ids, id])] : form.item_ids.filter((i) => i !== id);
      }
      const line = root.querySelector("[data-maint-problem]");
      if (line) line.textContent = mm.recordProblem(form, machineMeters()) ?? "";
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- weekly checks

  function weeklyCard() {
    const checks = state.weekly ?? [];
    const last = checks[0]?.finalized_at;
    const day = (stamp) => new Date(stamp).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
    return `
      <div class="card">
        <h2>Weekly checks</h2>
        <p><strong>Last weekly check:</strong> ${last ? escape(day(last)) : "None yet"}</p>
        <p class="hint">A few minutes each week in the app: read the meters, walk around for leaks and damage, and check the fluids.</p>
        ${checks.length ? `
          <ul class="weekly-list">
            ${checks.map((check) => {
              const found = [...(check.problems ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
              const who = [isFarm ? "" : check.done_by_customer ? "By the farm" : "By the dealer", String(check.technician_name ?? "").trim()].filter(Boolean).join(" · ");
              return `
                <li>
                  <div class="maint-log-head">
                    <strong>${escape(day(check.finalized_at))}</strong>
                    <span class="weekly-result ${found.length ? "state-overdue" : "state-ok"}">${found.length ? escape(mm.problems(found.length)) : "No problems"}</span>
                  </div>
                  <div class="hint">${escape(who)}</div>
                  ${found.length ? `<ul class="weekly-problems">${found.map((p) => `<li><strong>${escape(p.title)}</strong>${String(p.notes ?? "").trim() ? `: ${escape(p.notes)}` : ""}</li>`).join("")}</ul>` : ""}
                </li>`;
            }).join("")}
          </ul>` : ""}
      </div>`;
  }

  function featuresCard() {
    const type = state.machine.equipment_type ?? "tractor";
    const existing = state.machine.installed_features ?? [];
    const states = model.featureStates(existing);
    // The type's features, plus any this machine has answered that were since hidden.
    const shown = model.choices(rows, "feature", { equipmentType: type });
    for (const feature of existing) {
      const row = rows.find((r) => r.list === "feature" && r.value === feature.kind);
      if (feature.state !== "unknown" && !shown.some((s) => s.value === feature.kind) && (!row || (row.details?.equipment ?? ["tractor"]).includes(type))) {
        shown.push(row ?? { value: feature.kind, label: feature.kind, details: {} });
      }
    }
    if (!shown.length) return "";
    return `
      <div class="card">
        <h2>${model.hasPlanterTechnology(rows, type) ? "Planter technology" : type === model.HEADER ? "Options" : "Optional features"}</h2>
        <p class="hint">${type === model.HEADER ? "Mark what's on this header. Installed options print on the report." : `The inspection checks a ${model.hasPlanterTechnology(rows, type) ? "product" : "feature"} only when it's marked Installed.`} Changes save right away.</p>
        <div class="feature-list">
          ${shown.map((feature) => `
            <label class="feature-row">
              <span><strong>${escape(feature.label)}</strong>${feature.details?.examples ? `<span class="hint">${escape(feature.details.examples)}</span>` : ""}</span>
              <select data-feature="${escape(feature.value)}"${disabled()}>
                ${model.FEATURE_STATES.map((s) => `<option value="${s.value}"${attr("selected", (states[feature.value] ?? "unknown") === s.value)}>${s.label}</option>`).join("")}
              </select>
            </label>`).join("")}
        </div>
      </div>`;
  }

  function componentsCard() {
    const type = state.machine.equipment_type ?? "tractor";
    const list = [...(state.machine.technology_components ?? [])].sort((a, b) =>
      model.choices(rows, "component_kind").findIndex((o) => o.value === a.kind) - model.choices(rows, "component_kind").findIndex((o) => o.value === b.kind));
    const adding = state.components.new;
    // Types with no component types (balers, tillage…) have nothing to record here.
    if (!list.length && !adding && !model.choices(rows, "component_kind", { equipmentType: type }).length) return "";
    return `
      <div class="card">
        <h2>Components</h2>
        ${list.length ? list.map((c) => componentRow(state.components[c.id] ?? c, c.id, type)).join("") : '<p class="hint">None recorded yet.</p>'}
        ${adding ? componentRow(adding, "new", type) : editable() ? '<button class="add" data-action="add-component">+ Add component</button>' : ""}
      </div>`;
  }

  function componentRow(c, id, type) {
    const key = escape(id);
    const level = model.hasCorrectionLevel(rows, c.kind);
    const pending = Boolean(state.components[id]);
    return `
      <div class="part-row${id === "new" ? " new" : ""}">
        <div class="part-grid">
          <label>Type
            <select data-component="${key}" data-part-field="kind"${disabled()}>
              ${model.choices(rows, "component_kind", { equipmentType: type, current: c.kind }).map((o) => `<option value="${escape(o.value)}"${attr("selected", o.value === c.kind)}>${escape(o.label)}</option>`).join("")}
            </select>
          </label>
          <label>Model <input data-component="${key}" data-part-field="model_name" value="${escape(c.model_name ?? "")}"${disabled()}></label>
          <label>Serial number <input data-component="${key}" data-part-field="serial_number" value="${escape(c.serial_number ?? "")}"${disabled()}></label>
          <label>Software or firmware <input data-component="${key}" data-part-field="firmware_version" value="${escape(c.firmware_version ?? "")}"${disabled()}></label>
          ${level ? `<label>Correction level
            <select data-component="${key}" data-part-field="correction_level"${disabled()}>
              ${model.choices(rows, "receiver_correction_level", { current: c.correction_level ?? "unknown" }).map((o) => `<option value="${escape(o.value)}"${attr("selected", o.value === (c.correction_level ?? "unknown"))}>${escape(o.label)}</option>`).join("")}
            </select></label>` : ""}
          <label>How sure?
            <select data-component="${key}" data-part-field="verification"${disabled()}>
              ${model.VERIFICATION.map((v) => `<option value="${v.value}"${attr("selected", v.value === (c.verification ?? "unknown"))}>${v.label}</option>`).join("")}
            </select>
          </label>
        </div>
        <label>Notes <input data-component="${key}" data-part-field="notes" value="${escape(c.notes ?? "")}"${disabled()}></label>
        ${id !== "new" && model.isReceiver(c) && tiesToReceivers() ? receiverMove(id) : ""}
        ${partTools("component", id, pending)}
      </div>`;
  }

  /** A receiver's subscriptions, and Move to… another of the customer's machines that can have guidance. */
  function receiverMove(id) {
    const key = escape(id);
    const count = (state.machine.correction_subscriptions ?? []).filter((s) => s.component_id === id).length;
    const targets = model.receiverMoveTargets(rows, state.farmMachines, state.machine);
    return `
      <div class="receiver-move">
        <span class="hint">${count === 1 ? "1 subscription belongs" : `${count} subscriptions belong`} to this receiver and move${count === 1 ? "s" : ""} with it.</span>
        ${editable() && targets.length ? `
          <label class="inline">Move to
            <select data-move="${key}"${attr("disabled", state.busy)}>
              <option value="">Choose a machine</option>
              ${targets.map((m) => `<option value="${escape(m.id)}">${escape(`${model.machineName(m)} · ${model.labelFor(rows, "guidance_system", m.guidance_system ?? "other")}`)}</option>`).join("")}
            </select></label>
          <button class="secondary" data-action="move-receiver" data-id="${key}"${attr("disabled", state.busy)}>Move</button>` : ""}
      </div>`;
  }

  /** Save and Cancel (shown once the row has unsaved changes) and Remove, for a component or subscription. */
  function partTools(kind, id, pending) {
    if (!editable()) return "";
    const key = escape(id);
    return `
      <div class="part-tools">
        <span class="tools" data-pending="${kind}-${key}"${attr("hidden", !pending)}>
          <button class="primary" data-action="save-${kind}" data-id="${key}"${attr("disabled", state.busy)}>Save</button>
          <button class="secondary" data-action="cancel-${kind}" data-id="${key}">Cancel</button>
        </span>
        ${id === "new" ? "" : `<button class="danger" data-action="remove-${kind}" data-id="${key}"${attr("disabled", state.busy)}>Remove</button>`}
      </div>`;
  }

  function subscriptionsCard() {
    const list = [...(state.machine.correction_subscriptions ?? [])].sort((a, b) => (a.expiration_date ?? "9999").localeCompare(b.expiration_date ?? "9999"));
    const adding = state.subscriptions.new;
    return `
      <div class="card">
        <h2>Correction subscriptions</h2>
        <p class="hint">Never enter passwords or login details. An expiration date alone doesn't prove a subscription is active.</p>
        ${list.length ? list.map((s) => subscriptionRow(state.subscriptions[s.id] ?? s, s.id)).join("") : '<p class="hint">None recorded yet.</p>'}
        ${adding ? subscriptionRow(adding, "new") : editable() ? '<button class="add" data-action="add-subscription">+ Add subscription</button>' : ""}
      </div>`;
  }

  /** A listed service's picker value: its provider and name (either may hold any character). */
  const serviceKey = (provider, name) => JSON.stringify([provider, name]);

  /** The listed service a subscription matches (its serviceKey), or "custom". */
  function serviceChoice(s) {
    const group = model.serviceGroups(rows, s.correction_type).find((g) => g.provider === (s.provider ?? "") && g.services.includes(s.service_name));
    return group ? serviceKey(group.provider, s.service_name) : "custom";
  }

  function subscriptionRow(s, id) {
    const key = escape(id);
    const groups = model.serviceGroups(rows, s.correction_type);
    const choice = s._choice ?? (id === "new" && groups.length ? "" : serviceChoice(s));
    const pending = Boolean(state.subscriptions[id]);
    return `
      <div class="part-row${id === "new" ? " new" : ""}">
        ${receiverChoice(s, key)}
        <div class="part-grid">
          <label>Correction type
            <select data-subscription="${key}" data-part-field="correction_type"${disabled()}>
              ${model.choices(rows, "correction_type", { current: s.correction_type }).map((o) => `<option value="${escape(o.value)}"${attr("selected", o.value === s.correction_type)}>${escape(o.label)}</option>`).join("")}
            </select>
          </label>
          <label>Service
            <select data-subscription="${key}" data-part-field="_choice"${disabled()}>
              ${choice === "" ? '<option value="" selected>Choose a service</option>' : ""}
              ${groups.map((g) => `<optgroup label="${escape(g.title)}">${g.services.map((name) => `<option value="${escape(serviceKey(g.provider, name))}"${attr("selected", choice === serviceKey(g.provider, name))}>${escape(name)}</option>`).join("")}</optgroup>`).join("")}
              <option value="custom"${attr("selected", choice === "custom")}>Custom service</option>
            </select>
          </label>
          ${choice === "custom" ? `
            <label>Provider <input data-subscription="${key}" data-part-field="provider" value="${escape(s.provider ?? "")}"${disabled()}></label>
            <label>Service name <input data-subscription="${key}" data-part-field="service_name" value="${escape(s.service_name ?? "")}"${disabled()}></label>` : ""}
          <label>Account or subscription reference <input data-subscription="${key}" data-part-field="account_reference" value="${escape(s.account_reference ?? "")}" autocomplete="off"${disabled()}></label>
          <label>Expires <input type="date" data-subscription="${key}" data-part-field="expiration_date" value="${escape(s.expiration_date ?? "")}"${disabled()}></label>
          <label>Source
            <select data-subscription="${key}" data-part-field="source"${disabled()}>
              ${model.subscriptionSources(isFarm, s.source).map((o) => `<option value="${o.value}"${attr("selected", o.value === (s.source ?? "notVerified"))}>${o.label}</option>`).join("")}
            </select>
          </label>
          <label>Checked on <input type="date" data-subscription="${key}" data-part-field="checked_on" value="${escape((s.checked_on ?? "").slice(0, 10))}"${disabled()}></label>
        </div>
        <label>Notes <input data-subscription="${key}" data-part-field="notes" value="${escape(s.notes ?? "")}"${disabled()}></label>
        ${partTools("subscription", id, pending)}
      </div>`;
  }

  /** Aftermarket guidance: which GNSS receiver a subscription belongs to (required). Factory guidance: a note. */
  function receiverChoice(s, key) {
    if (!tiesToReceivers()) {
      return hasGuidance() ? '<p class="hint receiver-note">Goes with the machine (factory guidance).</p>' : "";
    }
    const list = receivers();
    const chosen = s.component_id ?? "";
    return `
      <label class="receiver-choice">Receiver
        <select data-subscription="${key}" data-part-field="component_id"${disabled()}>
          ${chosen === "" ? '<option value="" selected>Choose a receiver</option>' : ""}
          ${list.map((r) => `<option value="${escape(r.id)}"${attr("selected", r.id === chosen)}>${escape(model.receiverSummary(rows, r))}</option>`).join("")}
        </select>
      </label>
      ${list.length ? "" : '<p class="hint">Add the GNSS receiver under Components first; the subscription belongs to it and moves with it.</p>'}`;
  }

  function manageCard() {
    if (!manageable()) return "";
    const machine = state.machine;
    return `
      <div class="card">
        <h2>Archive or delete</h2>
        <p class="hint">Archived machines are hidden from lists in the app and here, with their history kept.${isCustomer ? " Only your dealer can bring one back." : ""}
          ${deletable() ? "Deleting removes the machine and its technology and draft inspections everywhere." : "This machine has finalized inspections, so it can be archived but not deleted."}</p>
        <div class="actions">
          <button class="secondary" data-action="archive"${attr("disabled", state.busy)}>${machine.archived_at ? "Bring Back" : "Archive"}</button>
          ${deletable() ? `<button class="danger" data-action="delete"${attr("disabled", state.busy)}>Delete Machine</button>` : ""}
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------- editing

  function showProblems() {
    const area = root.querySelector("[data-problems]");
    const problems = model.machineProblems(state.draft, isFarm);
    if (area) area.textContent = problems[0] ?? "";
    return problems;
  }

  function onInput(event) {
    const element = event.target;
    if (onMaintenanceInput(element)) return;
    if (element.dataset.meter) {
      const meter = element.dataset.meter;
      const part = element.dataset.meterPart;
      const entry = { ...(state.meters[meter] ?? {}) };
      entry[part] = element.type === "checkbox" ? element.checked : element.value;
      // A new number needs its own confirmation if it's lower.
      if (part === "text") entry.confirmedLower = false;
      state.meters[meter] = entry;
      // Checkboxes change what's shown; typing only updates the message, so it isn't interrupted.
      if (element.type === "checkbox") return render();
      const reading = state.machine.meters?.[meter];
      const problem = model.meterProblem(entry, reading, model.meterUnit(rows, meter));
      const line = root.querySelector(`[data-meter-problem="${CSS.escape(meter)}"]`);
      if (line) line.textContent = problem?.message ?? "";
      return;
    }
    if (element.dataset.answer && state.draft) {
      const question = element.dataset.answer;
      const wasTyping = isTyping(question);
      const typing = element.value === TYPED;
      if (typing) state.typing.add(question);
      else state.typing.delete(question);
      if (element.value && !typing) state.draft.details[question] = element.value;
      else delete state.draft.details[question];
      if (typing !== wasTyping) {
        render();
        root.querySelector(`[data-${typing ? "typed" : "answer"}="${CSS.escape(question)}"]`)?.focus();
      }
      return;
    }
    if (element.dataset.typed && state.draft) {
      const question = element.dataset.typed;
      state.typing.add(question);
      if (element.value.trim()) state.draft.details[question] = element.value;
      else delete state.draft.details[question];
      return;
    }
    if (element.dataset.field && state.draft) {
      const field = element.dataset.field;
      state.draft[field] = field === "attached_to" ? element.value || null : element.value;
      if (field === "guidance_system") {
        state.draft.steering = model.steeringFor(rows, element.value, state.draft.steering);
        state.draft.guidance_software = model.softwareAfterSystemChange(rows, element.value, state.draft.guidance_software);
        return render();
      }
      if (field === "equipment_type") {
        render();
        return loadFarmForDraft();
      }
      if (field === "customer_id") {
        const customer = customers.find((c) => c.id === element.value);
        if (customer && !state.machine) state.draft.location_id = customer.location_id;
        // A header can't stay on the last customer's machine.
        if (isHeader()) {
          state.draft.attached_to = null;
          return loadFarmForDraft();
        }
      }
      if (field === "attached_to" && isFarm) {
        const machine = state.farmMachines.find((m) => m.id === element.value);
        if (machine?.location_id) state.draft.location_id = machine.location_id;
        render();
        root.querySelector('[data-field="attached_to"]')?.focus();
        return;
      }
      return;
    }
    for (const [kind, store] of [["component", state.components], ["subscription", state.subscriptions]]) {
      const id = element.dataset[kind];
      if (!id) continue;
      const field = element.dataset.partField;
      const next = { ...(store[id] ?? partFor(kind, id)), [field]: element.value || (element.type === "date" ? null : "") };
      if (kind === "subscription" && field === "_choice" && element.value !== "custom" && element.value) {
        const [provider, service] = JSON.parse(element.value);
        Object.assign(next, { provider, service_name: service });
      }
      if (kind === "subscription" && field === "correction_type") next._choice = undefined;
      store[id] = next;
      // Redraw when the fields shown depend on the change (always a picker, so focus comes back
      // cleanly); otherwise just show Save, so typing isn't interrupted.
      if (["kind", "_choice", "correction_type", "component_id"].includes(field)) {
        render();
        root.querySelector(`[data-${kind}="${CSS.escape(id)}"][data-part-field="${field}"]`)?.focus();
      } else {
        root.querySelector(`[data-pending="${kind}-${CSS.escape(id)}"]`)?.removeAttribute("hidden");
      }
    }
  }

  const partFor = (kind, id) => (kind === "component" ? state.machine.technology_components : state.machine.correction_subscriptions).find((p) => p.id === id);

  /** Features save as soon as they're picked. Everything else is handled as it's typed (onInput). */
  function onChange(event) {
    // A number lower than the last reading offers its confirmation once they leave the box.
    if (event.target.dataset.meterPart === "text") {
      const meter = event.target.dataset.meter;
      const entry = state.meters[meter] ?? {};
      const problem = model.meterProblem(entry, state.machine.meters?.[meter], model.meterUnit(rows, meter));
      if (problem?.lower) render();
      return;
    }
    const feature = event.target.dataset.feature;
    if (!feature) return;
    const changes = model.featureChanges(state.machine.installed_features ?? [], { [feature]: event.target.value });
    return run(async () => {
      await api.saveFeatures(state.machine.id, changes);
      await reload();
      return "Saved. Phones pick up the change at their next sync.";
    });
  }

  async function onClick(event) {
    const element = event.target.closest("[data-action]");
    if (!element || !root.contains(element)) return;
    const id = element.dataset.id;
    switch (element.dataset.action) {
      case "close": return close();
      case "save-details": return saveDetails();
      case "open-other": return openOther(id);
      case "new-header": return startHeader();
      case "attach-header": return attachHeader();
      case "detach-header": return detachHeader(id);
      case "add-component":
        state.components.new = { ...BLANK_COMPONENT, kind: model.choices(rows, "component_kind", { equipmentType: state.machine.equipment_type ?? "tractor" })[0]?.value ?? "other" };
        return render();
      case "cancel-component":
        delete state.components[id];
        return render();
      case "save-component": return savePart("component", id);
      case "remove-component": return removePart("component", id);
      case "add-subscription": {
        // The machine's only receiver is the likely one.
        const only = tiesToReceivers() && receivers().length === 1 ? receivers()[0].id : null;
        state.subscriptions.new = { ...BLANK_SUBSCRIPTION, correction_type: state.machine.correction ?? "unknown", component_id: only };
        return render();
      }
      case "cancel-subscription":
        delete state.subscriptions[id];
        return render();
      case "save-subscription": return savePart("subscription", id);
      case "remove-subscription": return removePart("subscription", id);
      case "move-receiver": return moveReceiver(id);
      case "archive": return archive();
      case "mark-checked":
        return run(async () => {
          await api.markChecked(state.machine);
          await reload();
          return "Marked as checked.";
        });
      case "delete": return deleteMachine();
      case "update-meters":
        state.metersOpen = true;
        state.meters = {};
        render();
        root.querySelector("[data-meter-part='text']")?.focus();
        return;
      case "cancel-meters":
        state.metersOpen = false;
        state.meters = {};
        return render();
      case "save-meters": return saveMeters();
      case "add-maint-item": return openItem(null);
      case "edit-maint-item": return openItem(id);
      case "log-maintenance": return openRecord(null);
      case "log-item": return openRecord(null, [id]);
      case "edit-maint-record": return openRecord(id);
      case "cancel-maint":
        if ((state.maintItem?.changed || state.maintRecord?.changed) && !confirm("Leave without saving?")) return;
        state.maintItem = null;
        state.maintRecord = null;
        return render();
      case "save-maint-item": return saveMaintItem();
      case "save-maint-record": return saveMaintRecord();
      case "remove-maint-item": return removeMaintItem();
      case "remove-maint-record": return removeMaintRecord();
      case "show-log":
        state.logShown = Infinity;
        return render();
    }
  }

  // ---------------------------------------------------------------- saving

  async function run(work) {
    if (state.busy) return;
    state.busy = true;
    root.querySelectorAll("button, select, input").forEach((control) => { control.disabled = true; });
    let message;
    let kind = "success";
    try {
      message = await work();
    } catch (error) {
      kind = "error";
      message = error instanceof api.SaveConflict ? `${error.message} Close and reopen the machine to see the latest.` : api.describe(error);
    }
    state.busy = false;
    render();
    if (message) notice(root, message, kind);
  }

  async function reload() {
    state.machine = await api.loadMachine(state.machine.id);
    state.typing.clear();
    state.draft = draftFrom(state.machine);
    state.saved = JSON.stringify(state.draft);
    if (state.machine.equipment_type === model.HEADER || takesHeaders(state.machine)) await loadFarm();
  }

  function saveDetails() {
    if (showProblems().length) return;
    const isNew = !state.machine;
    return run(async () => {
      const saved = await api.saveMachine(state.machine ?? { organization_id: profile.organization_id }, model.cleanMachine(state.draft, rows));
      state.machine = { id: saved.id };
      state.headerFor = null;
      await reload();
      if (isNew && isHeader()) return state.machine.attached_to ? "Header added and attached. Mark its options below." : "Header added. Mark its options below.";
      return isNew ? "Machine added. Add its components, features, and subscriptions below." : "Saved. Phones pick up the change at their next sync.";
    });
  }

  function savePart(kind, id) {
    const store = kind === "component" ? state.components : state.subscriptions;
    const { _choice, ...part } = store[id];
    if (kind === "subscription" && !`${part.provider}${part.service_name}`.trim()) {
      notice(root, "Choose a listed service, or enter a provider or service name.", "error");
      return;
    }
    if (kind === "subscription") {
      part.component_id = part.component_id || null;
      const problem = model.subscriptionProblems(rows, state.machine, part)[0];
      if (problem) {
        notice(root, problem, "error");
        return;
      }
    }
    return run(async () => {
      const save = kind === "component" ? api.saveComponent : api.saveSubscription;
      await save(state.machine.id, { ...part, id: id === "new" ? null : id });
      delete store[id];
      await reload();
      return `${kind === "component" ? "Component" : "Subscription"} saved.`;
    });
  }

  function moveReceiver(id) {
    const receiver = (state.machine.technology_components ?? []).find((c) => c.id === id);
    const target = state.farmMachines.find((m) => m.id === root.querySelector(`[data-move="${CSS.escape(id)}"]`)?.value);
    if (!receiver || !target) {
      notice(root, "Choose the machine to move the receiver to.", "error");
      return;
    }
    const count = (state.machine.correction_subscriptions ?? []).filter((s) => s.component_id === id).length;
    const name = String(receiver.model_name ?? "").trim() || "GNSS";
    if (!confirm(model.moveQuestion(name, count, model.machineName(state.machine), model.machineName(target)))) return;
    return run(async () => {
      await api.moveComponent(id, target.id);
      delete state.components[id];
      await reload();
      await loadFarm();
      return `Moved to ${model.machineName(target)}${count ? ", with its subscriptions" : ""}. Phones pick up the change at their next sync.`;
    });
  }

  function removePart(kind, id) {
    const count = kind === "component" ? (state.machine.correction_subscriptions ?? []).filter((s) => s.component_id === id).length : 0;
    if (count && !confirm(`Remove this receiver? Its ${count === 1 ? "subscription stays" : `${count} subscriptions stay`} on this machine, not tied to a receiver.`)) return;
    if (!count && !confirm(`Remove this ${kind}?`)) return;
    return run(async () => {
      await (kind === "component" ? api.deleteComponent(id) : api.deleteSubscription(id));
      delete (kind === "component" ? state.components : state.subscriptions)[id];
      await reload();
      return `${kind === "component" ? "Component" : "Subscription"} removed.`;
    });
  }

  function archive() {
    const archiving = !state.machine.archived_at;
    if (archiving && !confirm("Archive this machine? It's hidden from lists in the app and here; its history stays.")) return;
    return run(async () => {
      await api.setArchived("machines", state.machine, archiving);
      await reload();
      return archiving ? "Archived." : "Brought back.";
    });
  }

  function deleteMachine() {
    if (!confirm(`Delete ${model.machineName(state.machine)}? Its technology, subscriptions, and draft inspections are deleted everywhere. This can't be undone.`)) return;
    return run(async () => {
      await api.deleteMachine(state.machine.id);
      state.saved = JSON.stringify(state.draft);
      ctx.onClose(`Deleted ${model.machineName(state.machine)}.`);
    });
  }

  function close() {
    // Leaving a new header goes back to the machine it was for.
    if (state.headerFor && !state.machine) return openOther(state.headerFor.id);
    if (!mayLeave()) return;
    ctx.onClose();
  }

  root.addEventListener("input", onInput);
  root.addEventListener("change", onChange);
  root.addEventListener("click", onClick);
  if (ctx.machineId) {
    root.innerHTML = `<p class="loading">Loading the machine…</p>`;
    load(ctx.machineId);
  } else {
    startNew();
  }

  return (silent = false) => !isDirty() || (!silent && confirm("You have unsaved changes to this machine. Leave without saving?"));
}
