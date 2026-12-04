// The Maintenance page (2026-12-05): the maintenance items each type of machine starts with. Owners
// (and staff they let edit forms and options) choose a type and set up its items: a name, the meter
// it follows, how often, and which machines of the type get it (by their answers, like a tracked
// tractor's track tension). Other admins look only; the database enforces this too.
//
// Each item is an option (catalog_options, list maintenance_default) under its equipment type; the
// rules are js/maintenance-defaults-model.js. The database copies them onto machines and keeps the
// copies nobody changed or logged in step (migration 20261205110000). A change saves with Save Item,
// since it reaches every machine of the type.

import * as api from "../api.js";
import { escape, attr, notice } from "../ui.js";
import * as model from "../maintenance-defaults-model.js";
import { UNIT_WORDS } from "../equipment-model.js";
import { canEditSetup } from "../people-model.js";

export function mountMaintenance(root, { profile }) {
  const canEdit = canEditSetup(profile);
  const state = {
    rows: [],
    /** The equipment type shown. */
    type: null,
    /** The item being added or edited (model.formFrom / model.blankForm, plus `changed`). */
    form: null,
    busy: false,
    loadError: null,
  };

  const types = () => model.types(state.rows);
  const typeInfo = () => types().find((type) => type.value === state.type);
  const unitWord = (meter) => {
    const unit = state.rows.find((row) => row.list === "service_meter" && row.value === meter)?.details?.unit;
    return UNIT_WORDS[unit] ?? "hours";
  };

  async function fetchAll() {
    state.rows = await api.loadOptionRows();
    state.loadError = null;
    const all = types();
    if (!all.some((type) => type.value === state.type)) state.type = (all.find((type) => type.count) ?? all[0])?.value ?? null;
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
        <div class="card"><h2>Couldn't load the maintenance items</h2><p>${escape(state.loadError)}</p>
        <button class="secondary" data-action="reload">Try Again</button></div>`;
      return;
    }
    const type = typeInfo();
    root.innerHTML = `
      <div data-notice></div>
      <div class="toolbar">
        <div>
          <h1>Maintenance</h1>
          <p class="meta">The maintenance items each type of machine starts with, and how often each is due. Every machine of the
            type gets them, in the app and here; farms and your staff change them on each machine to match it.</p>
        </div>
      </div>
      ${canEdit ? "" : '<p class="callout">Only owners, and people an owner lets edit forms and options, change these.</p>'}
      <div class="card">
        <label class="type-picker">Machine type
          <select data-type${attr("disabled", state.busy)}>
            ${types().map((t) => `<option value="${escape(t.value)}"${attr("selected", t.value === state.type)}>${escape(t.label)}${t.count ? ` (${t.count})` : ""}${t.active ? "" : " (hidden)"}</option>`).join("")}
          </select>
        </label>
        ${type ? typeSection(type) : '<p class="hint">No machine types yet. Add them on Machine options.</p>'}
      </div>
      <div class="card">
        <h2>How machines get them</h2>
        <ul class="plain-list">
          <li>Machines get a type's items when they're added, and machines you already have get an item as soon as it's saved here.
            An item with Applies to answers goes only to machines with one of those answers, and to others once their answers change to one.</li>
          <li>A machine's copy follows your changes here until someone changes or logs it on that machine. Then it's that machine's own.</li>
          <li>Removing an item here takes it off the machines where nobody changed or logged it. An item a farm removed from a machine stays removed.</li>
        </ul>
      </div>`;
  }

  function typeSection(type) {
    const list = model.defaultsFor(state.rows, type.value);
    const adding = state.form && !state.form.id;
    return `
      <h2>${escape(type.label)}</h2>
      <p class="hint">Use the intervals in the operator's manuals.</p>
      ${list.length ? `<ol class="maint-list defaults">${list.map((row, index) => defaultRow(row, index, list.length, type)).join("")}</ol>`
        : `<p class="hint">No maintenance items for this type yet.</p>`}
      ${adding ? itemForm(type) : canEdit && !state.form ? `<button class="add" data-action="add"${attr("disabled", state.busy)}>+ Add item</button>` : ""}`;
  }

  function defaultRow(row, index, count, type) {
    if (state.form?.id === row.id) return `<li class="maint-item">${itemForm(type)}</li>`;
    const id = escape(row.id);
    return `
      <li class="maint-item">
        <div class="maint-body">
          <strong>${escape(row.label)}</strong>
          <span>${escape(model.intervalText(state.rows, row.details))}</span>
          <span class="hint">${escape(model.appliesText(state.rows, row.details, type.label))}</span>
        </div>
        ${canEdit && !state.form ? `
          <span class="maint-tools">
            <button class="link" data-action="up" data-id="${id}"${attr("disabled", index === 0 || state.busy)} aria-label="Move ${escape(row.label)} up">Move Up</button>
            <button class="link" data-action="down" data-id="${id}"${attr("disabled", index === count - 1 || state.busy)} aria-label="Move ${escape(row.label)} down">Move Down</button>
            <button class="link" data-action="edit" data-id="${id}"${attr("disabled", state.busy)}>Edit</button>
            <button class="link danger-link" data-action="remove" data-id="${id}"${attr("disabled", state.busy)}>Remove</button>
          </span>` : ""}
      </li>`;
  }

  function itemForm(type) {
    const form = state.form;
    const meters = model.metersFor(state.rows, type.value);
    const tasks = model.taskChoices(state.rows, type.value);
    const questions = model.questionsFor(state.rows, type.value);
    const problem = form.changed ? model.formProblem(state.rows, type.value, form) : null;
    return `
      <form class="maint-form" data-default-form>
        <h3>${form.id ? `Edit ${escape(form.label)}` : "Add Item"}</h3>
        <div class="grid2">
          ${!form.id && tasks.length ? `
            <label>From the list
              <select data-f="task">
                <option value=""${attr("selected", !form.task)}>A new item</option>
                ${tasks.map((task) => `<option value="${escape(task.value)}"${attr("selected", task.value === form.task)}>${escape(task.label)}</option>`).join("")}
              </select>
            </label>` : ""}
          <label>Name <input data-f="label" maxlength="${model.NAME_LIMIT}" value="${escape(form.label)}" placeholder="Like Engine oil and filter" autocomplete="off"></label>
          ${meters.length ? `
            <label>Follows
              <select data-f="meter">
                ${meters.map((meter) => `<option value="${escape(meter.value)}"${attr("selected", meter.value === form.meter)}>${escape(meter.label)}</option>`).join("")}
                <option value=""${attr("selected", !form.meter)}>Months only</option>
              </select>
            </label>` : ""}
          ${form.meter ? `<label>Every (${escape(unitWord(form.meter))}) <input data-f="every" inputmode="decimal" value="${escape(form.every)}" placeholder="Like 500"></label>` : ""}
          <label>${form.meter ? "Or every (months)" : "Every (months)"} <input data-f="months" inputmode="numeric" value="${escape(form.months)}" placeholder="Like 12"></label>
        </div>
        ${form.meter ? '<p class="hint">With both, it\'s due at whichever comes first.</p>' : ""}
        ${questions.length ? `
          <fieldset class="applies">
            <legend>Applies to</legend>
            <p class="hint">Leave a question's answers unticked and every ${escape(type.label.toLowerCase())} gets it. Tick answers to give it
              only to machines with one of them; a machine that hasn't answered yet gets it once it does.</p>
            ${questions.map((question) => `
              <div class="choices">
                <span class="choices-title">${escape(question.label)}</span>
                ${question.answers.map((answer) => `
                  <label class="check"><input type="checkbox" data-q="${escape(question.value)}" data-a="${escape(answer.value)}"${attr("checked", (form.answers[question.value] ?? []).includes(answer.value))}> ${escape(answer.label)}</label>`).join("")}
              </div>`).join("")}
          </fieldset>` : ""}
        <p class="form-error" data-form-problem>${escape(problem ?? "")}</p>
        <div class="actions">
          <button class="primary" type="submit"${attr("disabled", state.busy)}>Save Item</button>
          <button class="secondary" type="button" data-action="cancel">Cancel</button>
        </div>
      </form>`;
  }

  // ---------------------------------------------------------------- changes

  function onInput(event) {
    const field = event.target.dataset.f;
    if (!state.form || !field || event.target.tagName === "SELECT") return;
    state.form[field] = event.target.value;
    state.form.edited = true;
    refreshProblem();
  }

  function onChange(event) {
    const element = event.target;
    if (element.matches("[data-type]")) {
      if (!leaveForm()) {
        element.value = state.type;
        return;
      }
      state.type = element.value;
      state.form = null;
      return render();
    }
    if (!state.form) return;
    if (element.dataset.q) {
      const values = new Set(state.form.answers[element.dataset.q] ?? []);
      if (element.checked) values.add(element.dataset.a);
      else values.delete(element.dataset.a);
      state.form.answers[element.dataset.q] = [...values];
      state.form.edited = true;
      return refreshProblem();
    }
    const field = element.dataset.f;
    if (field === "task") {
      model.chooseTask(state.rows, state.type, state.form, element.value);
      state.form.edited = true;
      return renderForm();
    }
    if (field === "meter") {
      state.form.meter = element.value;
      state.form.edited = true;
      return renderForm();
    }
  }

  /** Redraws with the form open, keeping the focus on the field that changed. */
  function renderForm() {
    const focused = document.activeElement?.dataset?.f;
    render();
    if (focused) root.querySelector(`[data-f="${focused}"]`)?.focus();
  }

  function refreshProblem() {
    const line = root.querySelector("[data-form-problem]");
    if (line && state.form?.changed) line.textContent = model.formProblem(state.rows, state.type, state.form) ?? "";
  }

  function onSubmit(event) {
    event.preventDefault();
    if (!event.target.closest("[data-default-form]") || !state.form) return;
    const form = state.form;
    form.changed = true;
    if (model.formProblem(state.rows, state.type, form)) return renderForm();
    const type = typeInfo();
    const { added, updated } = model.saveRows(state.rows, state.type, form, profile.organization_id);
    const label = form.label.trim();
    return run(async () => {
      await api.saveOptions(added, updated);
      state.form = null;
      await fetchAll();
      return form.id
        ? `Saved ${label}. Copies nobody changed or logged follow it; phones pick it up at their next sync.`
        : `Added ${label}. Every ${type.label.toLowerCase()} it applies to has it now; phones pick it up at their next sync.`;
    });
  }

  /** Whether it's fine to drop the open form: nothing typed, or the person agrees. */
  function leaveForm() {
    return !state.form?.edited || confirm("Your changes to this item aren't saved. Leave them?");
  }

  async function onClick(event) {
    const element = event.target.closest("[data-action]");
    if (!element || !root.contains(element)) return;
    const row = element.dataset.id && state.rows.find((r) => r.id === element.dataset.id);
    switch (element.dataset.action) {
      case "reload":
        return load();
      case "add":
        state.form = { ...model.blankForm(state.rows, state.type), changed: false, edited: false };
        render();
        root.querySelector("[data-default-form] select, [data-default-form] input")?.focus();
        return;
      case "edit":
        state.form = { ...model.formFrom(row), changed: false, edited: false };
        render();
        root.querySelector('[data-f="label"]')?.focus();
        return;
      case "cancel":
        state.form = null;
        return render();
      case "up":
      case "down": {
        const changed = model.moved(state.rows, state.type, row.id, element.dataset.action === "up" ? -1 : 1);
        if (!changed.length) return;
        return run(async () => {
          await api.saveOptions([], changed);
          await fetchAll();
          return null;
        });
      }
      case "remove": {
        const type = typeInfo();
        if (!confirm(`Remove ${row.label} from the ${type.label} items? Machines where nobody changed or logged it lose it too; the others keep theirs.`)) return;
        return run(async () => {
          await api.saveOptions([], [{ ...row, active: false }]);
          await fetchAll();
          return `Removed ${row.label}. Phones pick it up at their next sync.`;
        });
      }
    }
  }

  /** Runs one server action with the buttons held, then redraws and shows what happened. */
  async function run(work) {
    if (state.busy) return;
    state.busy = true;
    root.querySelectorAll("button, select").forEach((control) => { control.disabled = true; });
    let message;
    let kind = "success";
    try {
      message = await work();
    } catch (error) {
      kind = "error";
      message = error instanceof api.SaveConflict ? `${error.message} Reload the page to see the latest, then make the change again.` : api.describe(error);
    }
    state.busy = false;
    render();
    if (message) notice(root, message, kind);
  }

  root.addEventListener("input", onInput);
  root.addEventListener("change", onChange);
  root.addEventListener("submit", onSubmit);
  root.addEventListener("click", onClick);
  root.innerHTML = `<p class="loading">Loading the maintenance items…</p>`;
  load();

  /** Whether it's fine to leave: no item half-edited, or the person agrees. */
  return (silent = false) => !state.form?.edited || (!silent && confirm("An item isn't saved yet. Leave anyway?"));
}
