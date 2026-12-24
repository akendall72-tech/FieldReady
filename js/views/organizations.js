// The Organizations page, only for platform admins (public.platform_admins): every dealer and farm using
// Field Status, setting up a new one with its first owner, who runs it from there, renaming one
// (only platform admins can, since 20261124100000_organization_names.sql), setting its level
// (how many staff logins it can have, 20261128100000_organization_levels.sql), and deactivating it or
// reactivating it (20261224110000_deactivate_organizations.sql). Everything
// goes through the `people` server function; the page shows names and counts only, never another
// organization's records.

import * as api from "../api.js";
import { escape, attr, notice } from "../ui.js";
import * as model from "../organizations-model.js";
import { inviteResult } from "../invite-model.js";
import { verifiedFactor } from "../two-step-model.js";

export function mountOrganizations(root, { profile }) {
  const state = {
    organizations: [],
    adding: false,
    form: model.blankOrganization(),
    /** What happened to the last invitation or password link (and the link to send by hand), shown until dismissed. */
    handover: null,
    /** The organization being renamed: { id, name } (the name as typed), or null. */
    renaming: null,
    /** The organization whose level is being changed: { id, level } (as chosen, text), or null. */
    levelling: null,
    /** The organization about to be deactivated (its id), or null: what happens shows first. */
    deactivating: null,
    busy: false,
    loadError: null,
  };

  async function load() {
    root.innerHTML = `<p class="loading">Loading organizations…</p>`;
    try {
      // Platform actions need two-step sign-in (the server refuses them without it).
      if (!verifiedFactor(await api.listFactors())) {
        root.innerHTML = `
          <div class="card">
            <h2>Set up two-step sign-in first</h2>
            <p>Managing organizations needs two-step sign-in, so a stolen password can't reach every organization.
              Turn it on on the <a href="#account">Account</a> page, then come back.</p>
          </div>`;
        return;
      }
      state.organizations = (await api.callPeople("listOrganizations", {})).organizations ?? [];
      state.loadError = null;
    } catch (error) {
      state.loadError = api.describe(error);
    }
    render();
  }

  function render() {
    if (state.loadError) {
      root.innerHTML = `
        <div data-notice></div>
        <div class="card"><h2>Couldn't load organizations</h2><p>${escape(state.loadError)}</p>
        <button class="secondary" data-action="reload">Try Again</button></div>`;
      return;
    }
    root.innerHTML = `
      <div data-notice></div>
      <div class="toolbar">
        <div>
          <h1>Organizations</h1>
          <p class="meta">Every dealer and farm using Field Status. You set up each one and its first owner; the owner runs it from there.</p>
        </div>
        <div class="actions">
          <button class="primary" data-action="add"${attr("disabled", state.adding || state.busy)}>New Organization</button>
        </div>
      </div>
      <p class="callout">Only platform admins see this page. It shows names and counts; you can't open or change another
        organization's stores or locations, people, customers, machines, or checklists.</p>
      ${handoverCard()}
      ${state.adding ? addForm() : ""}
      ${listCard()}`;
  }

  function handoverCard() {
    const handover = state.handover;
    if (!handover) return "";
    const reset = handover.kind === "reset";
    if (handover.emailed) {
      return `
        <div class="card handover" role="status">
          <h2>${reset ? "Password link sent to" : "Invitation sent to"} ${escape(handover.name)}</h2>
          <p>Field Status emailed <strong>${escape(handover.email)}</strong> a link to choose ${reset ? "a new" : "their"} password${reset ? "" : `,
            then set up ${escape(handover.organizationName)} on the website`}. The link works once; if it expires, use
            <strong>New Password Link</strong>.</p>
          <button class="link" data-action="dismiss-handover">Done</button>
        </div>`;
    }
    const message = handover.link ? model.handoverMessage(handover, location.href) : "";
    return `
      <div class="card handover warning" role="status">
        <h2>Couldn't email ${escape(handover.name)}</h2>
        <p>${escape(handover.problem)}</p>
        ${handover.link ? `
          <label>Send them this message yourself
            <textarea class="handover-message" rows="14" readonly>${escape(message)}</textarea></label>
          <div class="actions">
            <button class="secondary" data-action="copy" data-copy="message">Copy Message</button>
            <button class="secondary" data-action="copy" data-copy="link">Copy Link</button>
            <button class="link" data-action="dismiss-handover">Done</button>
          </div>
          <p class="hint">The link works once and isn't shown again once you close this.</p>` : `
          <p>${reset ? "" : "The organization and login are ready. "}Try <strong>New Password Link</strong> in a moment.</p>
          <button class="link" data-action="dismiss-handover">Done</button>`}
      </div>`;
  }

  function addForm() {
    const form = state.form;
    const problems = model.newOrganizationProblems(form, state.organizations);
    const started = model.formStarted(form);
    const farm = model.isFarmKind(form.kind);
    const words = model.placeWords(farm);
    return `
      <form class="card" data-add-form>
        <h2>New organization</h2>
        <fieldset class="kind-choice">
          <legend>What kind of organization is it?</legend>
          ${model.KINDS.map((kind) => `
            <label class="check"><input type="radio" name="kind" data-new="kind" value="${kind.value}"${attr("checked", kind.value === form.kind)}>
              <span><strong>${escape(kind.label)}</strong> <span class="hint">${escape(kind.about)}</span></span></label>`).join("")}
          <p class="hint">This can't be changed later.</p>
        </fieldset>
        <div class="grid2">
          <label>${farm ? "Farm" : "Dealer"} name <input data-new="name" value="${escape(form.name)}" autocomplete="off"></label>
          <label>First ${words.one} <input data-new="storeName" value="${escape(form.storeName)}" autocomplete="off"></label>
          <label>Owner's name <input data-new="ownerName" value="${escape(form.ownerName)}" autocomplete="off"></label>
          <label>Owner's email <input data-new="ownerEmail" type="email" value="${escape(form.ownerEmail)}" autocomplete="off"></label>
          <label>Level <select data-new="level">${levelOptions(form.level)}</select></label>
        </div>
        <p class="hint">Create makes the organization, its first ${words.one}, and the owner's login, and emails the owner a link to
          choose their password. It also loads the default option lists, the Guidance forms, and the Precision Planting and
          starter Machine forms.
          The email can't already have a Field Status login: each login belongs to one organization. The level sets how many
          staff logins (owners, admins, and employees) it can have${farm ? "" : "; customer logins don't count"}. You can change it later.</p>
        <p class="form-error" data-new-problems>${started ? escape(problems[0] ?? "") : ""}</p>
        <div class="actions">
          <button class="primary" type="submit" data-submit${attr("disabled", problems.length > 0 || state.busy)}>Create Organization</button>
          <button class="secondary" type="button" data-action="cancel-add">Cancel</button>
        </div>
      </form>`;
  }

  function levelOptions(selected) {
    return model.LEVELS.map((l) => `<option value="${l.level}"${attr("selected", String(l.level) === String(selected))}>${escape(model.levelLabel(l.level))}</option>`).join("");
  }

  function listCard() {
    return `
      <div class="card">
        <h2>Organizations</h2>
        ${state.organizations.length ? `<ol class="org-list">${model.inListOrder(state.organizations).map(organizationRow).join("")}</ol>` : '<p class="hint">None yet.</p>'}
      </div>`;
  }

  function organizationRow(organization) {
    const yours = organization.id === profile.organization_id ? " <small>(yours)</small>" : "";
    const stores = organization.stores.map((store) => `${escape(store.name)}${store.active ? "" : " (turned off)"}`).join(", ");
    const id = escape(organization.id);
    const farm = model.isFarmKind(organization.kind);
    const kindTag = farm ? ' <span class="tag">Farm</span>' : "";
    const held = attr("disabled", state.busy || state.renaming || state.levelling || state.deactivating);
    if (organization.deactivatedAt) return deactivatedRow(organization, stores, held, kindTag);
    return `
      <li class="org">
        ${state.renaming?.id === organization.id ? renameForm(organization) : `
        <div class="org-head">
          <span><strong>${escape(organization.name)}</strong>${kindTag}${yours}
            <button class="link" data-action="rename" data-org="${id}"${held}>Rename</button>
            <button class="link" data-action="level" data-org="${id}"${held}>Change Level</button>
            ${organization.id === profile.organization_id ? "" : `<button class="link danger-link" data-action="deactivate" data-org="${id}"${held}>Deactivate</button>`}</span>
          <span class="hint">${escape(model.summary(organization))}${organization.createdAt ? ` · since ${escape(new Date(organization.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" }))}` : ""}</span>
        </div>`}
        ${state.levelling?.id === organization.id ? levelForm(organization) : ""}
        ${state.deactivating === organization.id ? deactivateForm(organization) : ""}
        <p class="hint">${model.placeWords(farm).Many}: ${stores || "none"}</p>
        <ol class="org-owners">
          ${organization.owners.map((owner) => `
            <li>
              <span class="role role-owner">Owner</span>
              <span><strong>${escape(owner.name || owner.email)}</strong> <span class="hint">${escape(owner.email)}</span></span>
              <span class="${owner.active ? "hint" : "access-off"}">${escape(model.ownerStatus(owner))}</span>
              ${owner.id === profile.id ? "" : `<button class="link" data-action="reset-owner" data-id="${escape(owner.id)}" data-org="${escape(organization.id)}"${attr("disabled", state.busy)}>New Password Link</button>
                <button class="link" data-action="reset-two-step" data-id="${escape(owner.id)}" data-name="${escape(owner.name || owner.email)}"${attr("disabled", state.busy)}>Reset Two-Step</button>`}
            </li>`).join("") || '<li class="hint">No owner yet.</li>'}
        </ol>
      </li>`;
  }

  /** A deactivated organization: when, who comes back, and Reactivate. */
  function deactivatedRow(organization, stores, held, kindTag) {
    const day = new Date(organization.deactivatedAt).toLocaleDateString(undefined, { dateStyle: "medium" });
    return `
      <li class="org deactivated">
        <div class="org-head">
          <span><strong>${escape(organization.name)}</strong>${kindTag} <span class="tag">Deactivated</span>
            <button class="link" data-action="reactivate" data-org="${escape(organization.id)}"${held}>Reactivate</button></span>
          <span class="hint">Since ${escape(day)}</span>
        </div>
        <p class="hint">Nobody in it can sign in. Its records are kept, and reactivating it gives
          ${escape(model.loginCounts(organization.pausedStaff, organization.pausedCustomerLogins))} their access back.</p>
        <p class="hint">${model.placeWords(model.isFarmKind(organization.kind)).Many}: ${stores || "none"}${organization.owners.length ? ` · Owners: ${organization.owners.map((owner) => escape(owner.name || owner.email)).join(", ")}` : ""}</p>
      </li>`;
  }

  function deactivateForm(organization) {
    return `
      <form class="rename-form" data-deactivate-form>
        <p><strong>Deactivate ${escape(organization.name)}?</strong> ${escape(model.loginCounts(organization.staff, organization.customerLogins))}
          lose access to the website and the app right away.</p>
        <p class="hint">The next time each phone checks in, the app removes the organization's records from it, unless some
          haven't synced yet: those stay on the phone. Nothing is deleted here. <strong>Reactivate</strong> gives the same
          people their access back.</p>
        <div class="actions">
          <button class="danger" type="submit"${attr("disabled", state.busy)}>Deactivate Organization</button>
          <button class="secondary" type="button" data-action="cancel-deactivate">Cancel</button>
        </div>
      </form>`;
  }

  function setActive(organizationId, active) {
    const organization = state.organizations.find((o) => o.id === organizationId);
    if (!organization) return;
    return run(async () => {
      const answer = await api.callPeople("setOrganizationActive", { organizationId: organization.id, active });
      state.deactivating = null;
      state.organizations = (await api.callPeople("listOrganizations", {})).organizations ?? [];
      const logins = model.loginCounts(answer?.staff, answer?.customerLogins);
      return active ? `Reactivated ${organization.name}: ${logins} back on.` : `Deactivated ${organization.name}: ${logins} turned off.`;
    });
  }

  function reactivate(organizationId) {
    const organization = state.organizations.find((o) => o.id === organizationId);
    if (!organization) return;
    const logins = model.loginCounts(organization.pausedStaff, organization.pausedCustomerLogins);
    if (!confirm(`Reactivate ${organization.name}? ${logins} get their access back right away.`)) return;
    return setActive(organizationId, true);
  }

  function levelForm(organization) {
    const chosen = model.levelInfo(state.levelling.level);
    const over = chosen.limit !== null && organization.staff > chosen.limit;
    return `
      <form class="rename-form" data-level-form>
        <label>Level <select data-level>${levelOptions(state.levelling.level)}</select></label>
        <p class="hint">${escape(organization.name)} has ${escape(String(organization.staff))} staff logins on now.${model.isFarmKind(organization.kind) ? "" : " Customer logins don't count."}
          ${over ? `That's more than Level ${chosen.level} allows: nobody loses access, but they can't add staff logins or turn
          access back on until fewer than ${chosen.limit} are on.` : ""}</p>
        <div class="actions">
          <button class="primary" type="submit"${attr("disabled", state.busy)}>Save Level</button>
          <button class="secondary" type="button" data-action="cancel-level">Cancel</button>
        </div>
      </form>`;
  }

  function setLevel() {
    const organization = state.organizations.find((o) => o.id === state.levelling?.id);
    if (!organization) return;
    const level = Number(state.levelling.level);
    if (level === Number(organization.level ?? 1)) {
      state.levelling = null;
      return render();
    }
    return run(async () => {
      await api.callPeople("setOrganizationLevel", { organizationId: organization.id, level });
      state.levelling = null;
      state.organizations = (await api.callPeople("listOrganizations", {})).organizations ?? [];
      return `${organization.name} is now ${model.levelLabel(level)}.`;
    });
  }

  function renameForm(organization) {
    const problems = model.renameProblems(state.renaming.name, organization, state.organizations);
    return `
      <form class="rename-form" data-rename-form>
        <label>Organization name <input data-rename value="${escape(state.renaming.name)}" maxlength="120" autocomplete="off"></label>
        <p class="hint">Everyone in ${escape(organization.name)} sees the new name on the website, and in the app the next time it
          checks in. It's the name on new reports (unless a phone has its own report branding)${model.isFarmKind(organization.kind) ? "" : " and in offer emails"}. Finished
          reports keep the name they were made with.</p>
        <p class="form-error" data-rename-problems>${escape(problems[0] ?? "")}</p>
        <div class="actions">
          <button class="primary" type="submit" data-rename-submit${attr("disabled", problems.length > 0 || state.busy)}>Save Name</button>
          <button class="secondary" type="button" data-action="cancel-rename">Cancel</button>
        </div>
      </form>`;
  }

  function renameOrganization() {
    const organization = state.organizations.find((o) => o.id === state.renaming?.id);
    if (!organization || model.renameProblems(state.renaming.name, organization, state.organizations).length) return;
    const name = state.renaming.name.trim();
    if (name === organization.name) {
      state.renaming = null;
      return render();
    }
    const before = organization.name;
    return run(async () => {
      await api.callPeople("renameOrganization", { organizationId: organization.id, name });
      state.renaming = null;
      state.organizations = (await api.callPeople("listOrganizations", {})).organizations ?? [];
      return `Renamed ${before} to ${name}.`;
    });
  }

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
      message = api.describe(error);
    }
    state.busy = false;
    render();
    if (message) notice(root, message, kind);
  }

  function createOrganization() {
    const form = state.form;
    if (model.newOrganizationProblems(form, state.organizations).length) return;
    const details = {
      kind: form.kind, name: form.name.trim(), storeName: form.storeName.trim(), ownerName: form.ownerName.trim(),
      ownerEmail: form.ownerEmail.trim().toLowerCase(), level: Number(form.level),
    };
    return run(async () => {
      const answer = await api.callPeople("createOrganization", details);
      state.adding = false;
      state.form = model.blankOrganization();
      state.handover = {
        ...inviteResult(answer, { kind: "new", name: details.ownerName, email: details.ownerEmail }),
        organizationName: details.name, ownerName: details.ownerName, farm: model.isFarmKind(details.kind),
      };
      state.organizations = (await api.callPeople("listOrganizations", {})).organizations ?? [];
      return `Created ${details.name} with its default options and forms.${state.handover.emailed ? ` Emailed ${details.ownerName}.` : ""}`;
    });
  }

  function resetOwner(ownerId, organizationId) {
    const organization = state.organizations.find((o) => o.id === organizationId);
    const owner = organization?.owners.find((o) => o.id === ownerId);
    if (!owner) return;
    const name = owner.name || owner.email;
    if (!confirm(`Email ${name} (${organization.name}) a link to choose a new password? Their current password keeps working until they do.`)) return;
    return run(async () => {
      const answer = await api.callPeople("resetOwnerPassword", { userId: owner.id });
      state.handover = {
        ...inviteResult(answer, { kind: "reset", name, email: owner.email }),
        organizationName: organization.name, ownerName: name,
      };
      state.organizations = (await api.callPeople("listOrganizations", {})).organizations ?? [];
      return state.handover.emailed ? `Emailed ${name} a password link.` : `Couldn't email ${name}.`;
    });
  }

  /** An owner lost their authenticator: remove it so they can sign in with their password and set it up again. */
  function resetTwoStep(userId, name) {
    if (!confirm(`Reset ${name}'s two-step sign-in? Use this only when they've lost their authenticator and you're sure it's them asking. They can then sign in with just their password and set it up again.`)) return;
    return run(async () => {
      const answer = await api.callPeople("resetTwoStep", { userId });
      return answer?.removed ? `Turned off two-step sign-in for ${name}. They can set it up again on the Account page.` : `${name} didn't have two-step sign-in.`;
    });
  }

  /** Keeps the form's button and first problem current without redrawing (typing isn't interrupted). */
  function onInput(event) {
    if (event.target.matches("[data-level]") && state.levelling) {
      state.levelling.level = event.target.value;
      render();
      root.querySelector("[data-level]")?.focus();
      return;
    }
    if (event.target.matches("[data-rename]") && state.renaming) {
      state.renaming.name = event.target.value;
      const organization = state.organizations.find((o) => o.id === state.renaming.id);
      const problems = model.renameProblems(state.renaming.name, organization, state.organizations);
      root.querySelector("[data-rename-problems]").textContent = problems[0] ?? "";
      root.querySelector("[data-rename-submit]").disabled = problems.length > 0 || state.busy;
      return;
    }
    const field = event.target.dataset.new;
    if (!field) return;
    state.form[field] = event.target.value;
    if (field === "kind") {
      // The names asked for change with it; what's typed stays.
      render();
      root.querySelector(`[data-new="kind"][value="${CSS.escape(state.form.kind)}"]`)?.focus();
      return;
    }
    const problems = model.newOrganizationProblems(state.form, state.organizations);
    root.querySelector("[data-new-problems]").textContent = problems[0] ?? "";
    root.querySelector("[data-submit]").disabled = problems.length > 0 || state.busy;
  }

  function onSubmit(event) {
    event.preventDefault();
    if (event.target.closest("[data-add-form]")) return createOrganization();
    if (event.target.closest("[data-rename-form]")) return renameOrganization();
    if (event.target.closest("[data-level-form]")) return setLevel();
    if (event.target.closest("[data-deactivate-form]")) return setActive(state.deactivating, false);
  }

  async function onClick(event) {
    const element = event.target.closest("[data-action]");
    if (!element || !root.contains(element)) return;
    switch (element.dataset.action) {
      case "reload": return load();
      case "add":
        state.adding = true;
        state.form = model.blankOrganization();
        render();
        root.querySelector('[data-new="name"]')?.focus();
        return;
      case "cancel-add":
        state.adding = false;
        return render();
      case "rename": {
        const organization = state.organizations.find((o) => o.id === element.dataset.org);
        if (!organization) return;
        state.renaming = { id: organization.id, name: organization.name };
        render();
        const input = root.querySelector("[data-rename]");
        input?.focus();
        input?.select();
        return;
      }
      case "cancel-rename":
        state.renaming = null;
        return render();
      case "level": {
        const organization = state.organizations.find((o) => o.id === element.dataset.org);
        if (!organization) return;
        state.levelling = { id: organization.id, level: String(organization.level ?? 1) };
        render();
        root.querySelector("[data-level]")?.focus();
        return;
      }
      case "cancel-level":
        state.levelling = null;
        return render();
      case "deactivate":
        state.deactivating = element.dataset.org;
        render();
        root.querySelector("[data-deactivate-form] [data-action]")?.focus();
        return;
      case "cancel-deactivate":
        state.deactivating = null;
        return render();
      case "reactivate": return reactivate(element.dataset.org);
      case "reset-owner": return resetOwner(element.dataset.id, element.dataset.org);
      case "reset-two-step": return resetTwoStep(element.dataset.id, element.dataset.name);
      case "dismiss-handover":
        state.handover = null;
        return render();
      case "copy": {
        const text = element.dataset.copy === "message"
          ? model.handoverMessage(state.handover, location.href)
          : state.handover.link;
        try {
          await navigator.clipboard.writeText(text);
          element.textContent = "Copied";
        } catch {
          element.textContent = "Select and copy it";
        }
      }
    }
  }

  root.addEventListener("input", onInput);
  root.addEventListener("submit", onSubmit);
  root.addEventListener("click", onClick);
  load();

  /** Whether it's fine to leave: nothing half-entered and no link still to send, or the person agrees. */
  return (silent = false) => {
    const unfinished = (state.adding && model.formStarted(state.form)) || state.handover?.link;
    return !unfinished || (!silent && confirm("You have an unfinished organization or a sign-in link you haven't sent. Leave this page?"));
  };
}
