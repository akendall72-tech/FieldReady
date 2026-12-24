// The website shell: sign-in, who may use the site, the header, and pages. Owners and admins see
// every page and open on the Dashboard; employees see Customers & machines for their store and their
// own Custom checklists, plus Machine options, Maintenance, and Subscriptions when an owner lets them edit forms
// and options. Promotions is for owners, promotions managers, and customer lead managers. Customer logins open on their Dashboard, with My equipment and Account.
// A farm with its own account (2026-12-25) has Machines, by location, instead of Customers & machines, and
// People & locations; it has no Promotions.
// Platform admins (public.platform_admins) also see Organizations, where new dealers and farms are set up.
// Someone on a temporary password chooses their own first; someone with
// two-step sign-in on enters their code before anything loads (the database shows them nothing
// without it). Everyone on staff has an Account page to turn two-step sign-in on or off.

import { supabase, signIn, signOut, loadProfile, organizationDeactivated, isPlatformAdmin, chooseOwnPassword, describe, assuranceLevel, listFactors, verifyCode, functionVersion, EXPECTED_FUNCTION_VERSION, offersFunctionVersion, EXPECTED_OFFERS_VERSION } from "./api.js";
import { cleanCode, needsCode, verifiedFactor, WRONG_CODE, NOT_A_CODE } from "./two-step-model.js";
import { escape } from "./ui.js";
import { newPasswordProblem, canEditSetup, seesPromotions } from "./people-model.js";
import { mountChecklist } from "./views/checklist.js";
import { mountOptions } from "./views/options.js";
import { mountMaintenance } from "./views/maintenance.js";
import { mountPeople } from "./views/people.js";
import { mountCustomers } from "./views/customers.js";
import { mountLocations } from "./views/locations.js";
import { isFarmStaff } from "./organization-model.js";
import { mountOrganizations } from "./views/organizations.js";
import { mountSubscriptions } from "./views/subscriptions.js";
import { mountAccount } from "./views/account.js";
import { mountActivity } from "./views/activity.js";
import { mountFarm } from "./views/farm.js";
import { mountPromotions } from "./views/promotions.js";
import { mountDashboard } from "./views/dashboard.js";
import { idleTooLong, lastUse, IDLE_MESSAGE } from "./idle-model.js";

const root = document.getElementById("app");

const STAFF = ["owner", "admin", "employee"];
const MANAGERS = ["owner", "admin"];
const EVERYONE = [...STAFF, "customer"];

const PAGES = [
  { id: "dashboard", label: "Dashboard", mount: mountDashboard, roles: ["owner", "admin", "customer"] },
  { id: "farm", label: "My equipment", mount: mountFarm, roles: ["customer"] },
  { id: "checklist", label: "Inspection forms", mount: mountChecklist, roles: STAFF },
  { id: "subscriptions", label: "Subscriptions", mount: mountSubscriptions, roles: MANAGERS, also: canEditSetup },
  { id: "options", label: "Machine options", mount: mountOptions, roles: MANAGERS, also: canEditSetup },
  { id: "maintenance", label: "Maintenance", mount: mountMaintenance, roles: MANAGERS, also: canEditSetup },
  { id: "people", label: "People & stores", farmLabel: "People & locations", mount: mountPeople, roles: MANAGERS },
  { id: "customers", label: "Customers & machines", mount: mountCustomers, roles: STAFF, farm: false },
  { id: "machines", label: "Machines", mount: mountLocations, roles: STAFF, farm: true },
  { id: "promotions", label: "Promotions", mount: mountPromotions, roles: ["owner"], also: seesPromotions },
  { id: "activity", label: "Activity", mount: mountActivity, roles: ["owner"] },
  { id: "organizations", label: "Organizations", mount: mountOrganizations, roles: STAFF, platformOnly: true },
  { id: "account", label: "Account", mount: mountAccount, roles: EVERYONE },
];

const ROLE_LABELS = { owner: "Owner", admin: "Admin", employee: "Employee", customer: "Customer" };

/** The pages this person may open (`also`: staff an owner gave a permission: forms and options, promotions, leads; `farm`: only a farm's staff, or never them). */
const pagesFor = (profile) => PAGES.filter((page) =>
  (page.roles.includes(profile?.role) || page.also?.(profile) === true)
  && (!page.platformOnly || profile.isPlatformAdmin)
  && (page.farm === undefined || page.farm === isFarmStaff(profile))
  && !(page.id === "promotions" && isFarmStaff(profile)));

const pageLabel = (page, profile) => (isFarmStaff(profile) && page.farmLabel) || page.label;

/** The page named in the address (#options) if this person may open it, or their first page (employees: their machines). */
function pageFromAddress(profile = current.profile) {
  const allowed = profile ? pagesFor(profile) : PAGES;
  const first = profile?.role === "employee" ? allowed.find((page) => page.id === "customers" || page.id === "machines") : allowed[0];
  return allowed.find((page) => `#${page.id}` === location.hash)?.id ?? first?.id ?? "checklist";
}

let current = { session: null, profile: null, page: null, leaveCheck: null };

// Sign In with Agri-Barn: staff of a dealer that also uses Agri-Barn sign in there (their login made
// from Agri-Barn has no password of its own), and Agri-Barn sends this tab back to welcome.html with a
// one-time sign-in link (the agri-barn server function's signIn).
const AGRI_BARN_SIGN_IN = "https://agri-barn.com/?open=inspect-app";

function renderSignIn(message = "") {
  root.innerHTML = `
    <main class="signin">
      <div class="signin-card">
        <div class="hero">
          <p class="eyebrow">Field Status</p>
          <h1>Admin</h1>
          <p>Dealers and farms manage their machines, people, checklists, and options here; dealers' customers see their inspections and subscriptions and update their machines. Sign in with your Field Status email and password.</p>
        </div>
        <form class="card" data-signin>
          <label>Email <input name="email" type="email" autocomplete="username" required></label>
          <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
          ${message ? `<p class="form-error" role="alert">${escape(message)}</p>` : ""}
          <button class="primary" type="submit">Sign In</button>
          <p class="hint">Forgot your password or need an account? Ask your Field Status owner.</p>
          <div class="signin-agri-barn">
            <button class="secondary" type="button" data-agri-barn>Sign In with Agri-Barn</button>
            <p class="hint">Work at a dealer that uses Agri-Barn? It opens Field Status signed in as you, with no password here.</p>
          </div>
          <p class="hint">New here? Read the <a class="guide-link" href="admin-guide.html" target="_blank" rel="noopener">Admin Website Guide</a>.</p>
        </form>
      </div>
    </main>`;
  const form = root.querySelector("[data-signin]");
  root.querySelector("[data-agri-barn]").addEventListener("click", () => { location.href = AGRI_BARN_SIGN_IN; });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    button.textContent = "Signing in…";
    // Signing in is using the site: an old last-used time mustn't sign this new session straight out.
    lastNoted = 0;
    noteUse();
    try {
      await signIn(form.email.value, form.password.value);
    } catch (error) {
      renderSignIn(describe(error));
    }
  });
}

function renderNoAccess(email, reason) {
  root.innerHTML = `
    <main class="signin">
      <div class="card">
        <h2>No website access</h2>
        <p>${escape(reason)}</p>
        <p class="hint">Signed in as ${escape(email)}.</p>
        <button class="secondary" data-signout>Sign Out</button>
      </div>
    </main>`;
  root.querySelector("[data-signout]").addEventListener("click", signOut);
}

/** Two-step sign-in is on for this login: the code from their authenticator app comes next. */
function renderCode(session, message = "") {
  root.innerHTML = `
    <main class="signin">
      <div class="signin-card">
        <div class="hero">
          <p class="eyebrow">Two-step sign-in</p>
          <h1>Enter your code</h1>
          <p>Open your authenticator app and enter the 6-digit code for Field Status.</p>
        </div>
        <form class="card" data-code>
          <label>6-digit code <input name="code" inputmode="numeric" autocomplete="one-time-code" required></label>
          ${message ? `<p class="form-error" role="alert">${escape(message)}</p>` : ""}
          <button class="primary" type="submit">Verify</button>
          <p class="hint">Signed in as ${escape(session.user.email)}. Lost your authenticator? Ask your Field Status owner to reset your two-step sign-in.
            <button class="link" type="button" data-signout>Sign Out</button></p>
        </form>
      </div>
    </main>`;
  root.querySelector("[data-signout]").addEventListener("click", signOut);
  const form = root.querySelector("[data-code]");
  form.code.focus();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = cleanCode(form.code.value);
    if (!code) return renderCode(session, NOT_A_CODE);
    const button = form.querySelector("button.primary");
    button.disabled = true;
    button.textContent = "Checking…";
    try {
      const factor = verifiedFactor(await listFactors());
      if (!factor) throw new Error("Two-step sign-in isn't set up for this login. Sign out and sign in again.");
      await verifyCode(factor.id, code);
      show(session);
    } catch (error) {
      renderCode(session, /invalid|expired|code/i.test(error?.message ?? "") ? WRONG_CODE : describe(error));
    }
  });
}

/** A first sign-in with a temporary password: nothing else opens until they choose their own. */
function renderChoosePassword(profile, message = "") {
  root.innerHTML = `
    <main class="signin">
      <div class="signin-card">
        <div class="hero">
          <p class="eyebrow">Field Status</p>
          <h1>Choose a password</h1>
          <p>You signed in with a temporary password. Choose your own to keep using Field Status. It works in the app too.</p>
        </div>
        <form class="card" data-choose>
          <input name="username" type="email" autocomplete="username" value="${escape(profile.email)}" hidden>
          <label>New password <input name="password" type="password" autocomplete="new-password" required></label>
          <label>New password again <input name="confirmation" type="password" autocomplete="new-password" required></label>
          ${message ? `<p class="form-error" role="alert">${escape(message)}</p>` : ""}
          <button class="primary" type="submit">Save Password</button>
          <p class="hint">Signed in as ${escape(profile.email)}. <button class="link" type="button" data-signout>Sign Out</button></p>
        </form>
      </div>
    </main>`;
  root.querySelector("[data-signout]").addEventListener("click", signOut);
  const form = root.querySelector("[data-choose]");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const problem = newPasswordProblem(form.password.value, form.confirmation.value);
    if (problem) return renderChoosePassword(profile, problem);
    const button = form.querySelector("button.primary");
    button.disabled = true;
    button.textContent = "Saving…";
    try {
      await chooseOwnPassword(profile.id, form.password.value);
      profile.must_change_password = false;
      current.profile = profile;
      current.page = pageFromAddress(profile);
      renderShell();
    } catch (error) {
      renderChoosePassword(profile, describe(error));
    }
  });
}

function renderShell() {
  const { profile } = current;
  const roleLabel = ROLE_LABELS[profile.role] ?? profile.role;
  const pages = pagesFor(profile);
  root.innerHTML = `
    <header class="topbar">
      <div class="brand"><span class="mark" aria-hidden="true"></span><span>Field Status <strong>Admin</strong></span></div>
      <div class="who">
        <span>${escape(profile.full_name || profile.email)} · ${roleLabel}${profile.organizations?.name ? ` · ${escape(profile.organizations.name)}` : ""}</span>
        <a class="guide-link" href="${profile.role === "customer" ? "guide.html" : "admin-guide.html"}" target="_blank" rel="noopener">Guide</a>
        <button class="link" data-signout>Sign Out</button>
      </div>
    </header>
    <nav class="tabs" aria-label="Sections">
      ${pages.map((page) => `<a href="#${page.id}" class="tab${current.page === page.id ? " active" : ""}"${current.page === page.id ? ' aria-current="page"' : ""}>${escape(pageLabel(page, profile))}</a>`).join("")}
    </nav>
    ${current.functionOutdated ? versionBanner() : ""}
    <main class="page" data-page></main>`;
  root.querySelector("[data-signout]").addEventListener("click", async () => {
    if (current.leaveCheck && !current.leaveCheck()) return;
    await signOut();
  });
  const page = root.querySelector("[data-page]");
  current.leaveCheck = pages.find((p) => p.id === current.page).mount(page, { profile });
  checkFunctionVersion(profile);
}

const versionBanner = () => `<p class="callout version-banner" role="status">${current.functionOutdated === "offers"
  ? "The offers server function in Supabase is missing or older than this website, so customers' I'm interested may not reach you. Deploy it: supabase/README.md, Promotions."
  : "The people server function in Supabase is older than this website, so inviting people and sending password links may not work as described. Redeploy it: supabase/README.md, step 8."}</p>`;

/**
 * Once per sign-in, for owners, promotions managers, and the platform admin: do the deployed server
 * functions (people, then offers) match this website?
 */
async function checkFunctionVersion(profile) {
  // A farm has no promotions, so an older offers function doesn't matter to it.
  const promotions = !isFarmStaff(profile) && (profile.role === "owner" || profile.can_manage_promotions === true);
  if (current.versionChecked === profile.id || (profile.role !== "owner" && !profile.isPlatformAdmin && !promotions)) return;
  current.versionChecked = profile.id;
  try {
    if (profile.role === "owner" || profile.isPlatformAdmin) {
      const version = await functionVersion();
      if (version === null || version < EXPECTED_FUNCTION_VERSION) current.functionOutdated = "people";
    }
    if (!current.functionOutdated && promotions) {
      const version = await offersFunctionVersion();
      if (version === null || version < EXPECTED_OFFERS_VERSION) current.functionOutdated = "offers";
    }
  } catch {
    return; // Unreachable or refused: the pages that use them say so themselves.
  }
  if (!current.functionOutdated || current.profile?.id !== profile.id || root.querySelector(".version-banner")) return;
  root.querySelector("nav.tabs")?.insertAdjacentHTML("afterend", versionBanner());
}

window.addEventListener("hashchange", () => {
  const next = pageFromAddress();
  if (!current.profile || next === current.page) return;
  if (current.leaveCheck && !current.leaveCheck()) {
    // Stay, and put the address back to the page that's still showing.
    history.replaceState(null, "", `#${current.page}`);
    return;
  }
  current.page = next;
  renderShell();
});

// ---------------------------------------------------------------- signing out when not used

// When this browser last used the site, shared by its tabs. Storage can be blocked; then nothing is
// recorded and nobody is signed out for it.
const LAST_USED_KEY = "fieldReadyLastUsed";
const lastUsed = () => { try { return Number(localStorage.getItem(LAST_USED_KEY)); } catch { return NaN; } };
let lastNoted = 0;
function noteUse() {
  const now = Date.now();
  if (now - lastNoted < 60 * 1000) return;
  lastNoted = now;
  try { localStorage.setItem(LAST_USED_KEY, String(now)); } catch { /* storage blocked */ }
}
/** Set when the site signed someone out for not using it, so the sign-in screen can say so. */
let signedOutIdle = false;

/** Signs out a session left unused too long. True when it did. */
async function signOutIfIdle() {
  if (!current.session || !idleTooLong(lastUse(lastUsed(), current.session.user?.last_sign_in_at))) return false;
  signedOutIdle = true;
  await signOut();
  return true;
}

for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) {
  window.addEventListener(type, () => { if (current.session) noteUse(); }, { passive: true, capture: true });
}
setInterval(signOutIfIdle, 5 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") signOutIfIdle(); });

async function show(session) {
  if (globalThis.fieldReadyFramed) return;
  current.session = session;
  if (!session) {
    current.profile = null;
    renderSignIn(signedOutIdle ? IDLE_MESSAGE : "");
    signedOutIdle = false;
    return;
  }
  if (await signOutIfIdle()) return;
  lastNoted = 0;
  noteUse();
  root.innerHTML = `<p class="loading">Loading…</p>`;
  try {
    // The code first: until it's entered, the database shows this person nothing.
    if (needsCode(await assuranceLevel())) {
      renderCode(session);
      return;
    }
    const profile = await loadProfile(session.user.id);
    if (profile && !profile.active && await organizationDeactivated(profile.id)) {
      renderNoAccess(session.user.email, "Your organization's Field Status account is deactivated, so nobody in it can sign in. Its records are kept. If your dealer set up this login, contact them; otherwise contact Prime Theory Labs.");
      return;
    }
    if (!profile || !profile.active) {
      renderNoAccess(session.user.email, "Nobody has given this login access to Field Status. Ask your Field Status owner.");
      return;
    }
    if (!EVERYONE.includes(profile.role) || (profile.role === "customer" && !profile.customer_id)) {
      renderNoAccess(session.user.email, "This login can't use the website. Ask your Field Status owner.");
      return;
    }
    profile.isPlatformAdmin = await isPlatformAdmin(profile.id);
    if (profile.must_change_password) {
      renderChoosePassword(profile);
      return;
    }
    current.profile = profile;
    current.page = pageFromAddress(profile);
    renderShell();
  } catch (error) {
    root.innerHTML = `<main class="signin"><div class="card"><h2>Couldn't load your account</h2><p>${escape(describe(error))}</p><button class="secondary" data-retry>Try Again</button></div></main>`;
    root.querySelector("[data-retry]").addEventListener("click", () => show(session));
  }
}

supabase.auth.onAuthStateChange((event, session) => {
  // Token refreshes (and repeat sign-in notices when the tab regains focus) keep the same person
  // signed in; only redraw when who's signed in changes, so unsaved edits aren't lost.
  if (event !== "SIGNED_OUT" && current.profile && session?.user.id === current.profile.id) return;
  // Choosing a password (USER_UPDATED) or entering a code (MFA_CHALLENGE_VERIFIED) doesn't change
  // who's signed in; those screens carry on themselves.
  if (event === "USER_UPDATED" || event === "MFA_CHALLENGE_VERIFIED") return;
  // Load outside the callback: database calls made inside it can wait on the sign-in lock forever.
  setTimeout(() => show(session), 0);
});

window.addEventListener("beforeunload", (event) => {
  if (current.leaveCheck && !current.leaveCheck(true)) event.preventDefault();
});
