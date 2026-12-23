// Browser check of the built website and admin page against a LOCAL stack.
//
// Opens the public pages and signs in to the admin page in a real browser,
// visits every admin section, and creates an Ad Work from an enquiry. It fails
// on a page crash, a JavaScript error, an API call the page makes that the
// database refuses, or an error message shown on screen. Screenshots are
// written for review.
//
// It is not a phone test and does not cover every button. It proves the pages
// load and talk to the database with the queries they actually send.
//
// The script refuses to run against anything but local addresses.

import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const siteUrl = (process.env.BROWSER_E2E_SITE_URL ?? "").replace(/\/$/, "");
const apiUrl = (process.env.BROWSER_E2E_API_URL ?? "").replace(/\/$/, "");
const anonKey = process.env.BROWSER_E2E_ANON_KEY ?? "";
const serviceKey = process.env.BROWSER_E2E_SERVICE_ROLE_KEY ?? "";
const outDir = process.env.BROWSER_E2E_OUT ?? "output/browser-e2e";

if (!siteUrl || !apiUrl || !anonKey || !serviceKey) {
  console.error("BROWSER_E2E_SITE_URL, BROWSER_E2E_API_URL, BROWSER_E2E_ANON_KEY and BROWSER_E2E_SERVICE_ROLE_KEY are required.");
  process.exit(2);
}

for (const url of [siteUrl, apiUrl]) {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)) {
    console.error("Refusing to run: this check creates a fake admin login and only runs against local addresses.");
    process.exit(2);
  }
}

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.BROWSER_E2E_PLAYWRIGHT ?? "playwright-core");

mkdirSync(outDir, { recursive: true });

const runId = Date.now().toString(36) + randomBytes(3).toString("hex");
const businessName = "Fake Browser Stores " + runId;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const problems = [];
const passed = [];
const dumpNames = new Set((process.env.BROWSER_E2E_DUMP ?? "").split(",").map((name) => name.trim()).filter(Boolean));

function problem(where, what) {
  problems.push({ where, what });
  console.log("FAIL " + where + ": " + String(what).slice(0, 500));
}

function ok(what) {
  passed.push(what);
  console.log("ok   " + what);
}

async function api(method, pathname, body, token, extraHeaders = {}) {
  const response = await fetch(apiUrl + pathname, {
    method,
    headers: {
      apikey: token ? anonKey : serviceKey,
      Authorization: "Bearer " + (token ?? serviceKey),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(method + " " + pathname + " failed with HTTP " + response.status + ": " + text.slice(0, 400));
  }
  return text ? JSON.parse(text) : null;
}

async function seed() {
  const email = "fake-browser-admin-" + runId + "@example.test";
  const password = randomBytes(18).toString("base64url");
  const user = await api("POST", "/auth/v1/admin/users", { email, password, email_confirm: true });
  await api("POST", "/rest/v1/user_profiles", { auth_user_id: user.id, display_name: "Fake Browser Admin", role: "admin" }, undefined, { Prefer: "return=minimal" });
  await api("POST", "/rest/v1/enquiries", {
    customer_name: "Fake Browser Customer",
    business_name: businessName,
    phone: "9000044444",
    city: "Ongole",
    required_areas: "Fake Main Road",
    preferred_start_date: today,
    number_of_days: 1,
    source: "website",
    status: "new",
    message: "Fake browser check announcement",
    package_interest: "standard",
    live_tracking_needed: "no",
    notes: null,
    consent_to_contact: true,
    locale: "en",
    consent_notice_version: "2026-07-12",
  }, undefined, { Prefer: "return=minimal" });
  return { email, password };
}

function slug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "page";
}

// Everything the page reports while one screen is open.
function watch(page) {
  const seen = { errors: [], refused: [] };
  page.on("pageerror", (error) => seen.errors.push("JavaScript error: " + error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/Failed to load resource/.test(message.text())) {
      seen.errors.push("Console error: " + message.text());
    }
  });
  page.on("response", (response) => {
    const url = response.url();
    if (url.startsWith(apiUrl) && response.status() >= 400) {
      const parsed = new URL(url);
      seen.refused.push(response.request().method() + " " + parsed.pathname + " -> HTTP " + response.status() + " (" + parsed.search.slice(0, 160) + ")");
    }
    if (url.startsWith(siteUrl) && response.status() >= 400) {
      seen.refused.push("Site file " + new URL(url).pathname + " -> HTTP " + response.status());
    }
  });
  return {
    take() {
      const snapshot = { errors: [...seen.errors], refused: [...seen.refused] };
      seen.errors.length = 0;
      seen.refused.length = 0;
      return snapshot;
    },
  };
}

async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(400);
}

async function report(page, watcher, where, { allowAlerts = false } = {}) {
  const seen = watcher.take();
  for (const error of seen.errors) problem(where, error);
  for (const refused of seen.refused) problem(where, "Refused request: " + refused);
  if (await page.locator(".app-error-boundary").count() > 0) {
    problem(where, "The screen crashed and showed \"Something went wrong\".");
  }
  if (!allowAlerts) {
    const alerts = await page.locator('[role="alert"]:visible').allInnerTexts();
    for (const alert of alerts.filter((text) => text.trim())) problem(where, "Error shown on screen: " + alert.trim());
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 2) {
    problem(where, "Page is " + overflow + "px wider than the screen and scrolls sideways.");
  }
  const layout = await page.evaluate(() => {
    const scrollsSideways = (element) => {
      for (let node = element.parentElement; node; node = node.parentElement) {
        const overflowX = getComputedStyle(node).overflowX;
        if ((overflowX === "auto" || overflowX === "scroll") && node.scrollWidth > node.clientWidth) return true;
      }
      return false;
    };
    const clipped = [];
    for (const element of document.querySelectorAll("header a, header button, .admin-nav-list button, .admin-sidebar-footer a, .admin-sidebar-footer button")) {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0 || getComputedStyle(element).visibility === "hidden") continue;
      if (scrollsSideways(element)) continue;
      if (rect.right > window.innerWidth + 1 || rect.left < -1) {
        clipped.push((element.textContent || element.getAttribute("aria-label") || element.tagName).trim().slice(0, 40) + " (" + Math.round(rect.left) + " to " + Math.round(rect.right) + " of " + window.innerWidth + ")");
      }
    }
    const nav = document.querySelector(".admin-sidebar");
    const main = document.querySelector(".admin-app-main");
    let covered = 0;
    if (nav && main && getComputedStyle(nav).position === "fixed") {
      covered = Math.round(nav.getBoundingClientRect().height - parseFloat(getComputedStyle(main).paddingBottom));
    }
    return { clipped, covered };
  });
  for (const control of layout.clipped) problem(where, "A header or navigation control is cut off at the screen edge: " + control);
  if (layout.covered > 2) {
    problem(where, "The fixed navigation bar covers the last " + layout.covered + "px of the page, so content at the bottom cannot be reached.");
  }
  await page.screenshot({ path: path.join(outDir, slug(where) + ".png"), fullPage: true });
  if (dumpNames.has(slug(where))) {
    // Lets a reviewer without access to the uploaded files see a screen from the job log.
    const jpeg = await page.screenshot({ type: "jpeg", quality: 38, fullPage: false });
    console.log("::screen::" + slug(where) + "::" + jpeg.toString("base64") + "::end");
  }
  return seen.errors.length + seen.refused.length;
}

async function publicPages(context, label) {
  const page = await context.newPage();
  const watcher = watch(page);
  for (const [route, expectation] of [
    ["/", "home page"],
    ["/privacy", "privacy page"],
    ["/terms", "terms page"],
    ["/driver-consent", "driver consent page"],
    ["/data-request", "data request page"],
    ["/sample-report", "sample report page"],
    ["/report", "report page without a link"],
    ["/no-such-page-" + runId, "not-found page"],
  ]) {
    const where = label + " " + expectation;
    await page.goto(siteUrl + route, { waitUntil: "domcontentloaded" });
    await settle(page);
    const heading = (await page.locator("h1").first().innerText().catch(() => "")).trim();
    if (!heading) {
      problem(where, "No main heading was shown.");
    }
    const before = problems.length;
    await report(page, watcher, where);
    if (problems.length === before && heading) ok(where + ": \"" + heading.slice(0, 60) + "\"");
  }
  await page.goto(siteUrl + "/", { waitUntil: "domcontentloaded" });
  await settle(page);
  const formCount = await page.locator("form, .contact-panel").count();
  if (formCount === 0) problem(label + " home page", "The enquiry form or contact panel is missing.");
  else ok(label + " home page has a way to get in touch");
  watcher.take();

  const english = (await page.locator("h1").first().innerText()).trim();
  const languageSwitch = page.locator(".language-switch").first();
  const switched = await languageSwitch.click({ timeout: 5000 }).then(() => true).catch(() => false);
  if (!switched) {
    problem(label + " home page in Telugu", "The language switch could not be clicked.");
  } else {
    await settle(page);
    const telugu = (await page.locator("h1").first().innerText()).trim();
    const lang = await page.evaluate(() => document.documentElement.lang);
    const before = problems.length;
    if (lang !== "te" || telugu === english) {
      problem(label + " home page in Telugu", "Switching language did not change the page to Telugu (lang=" + lang + ").");
    }
    await report(page, watcher, label + " home page in Telugu");
    if (problems.length === before) ok(label + " home page in Telugu");
    await page.evaluate(() => { try { localStorage.removeItem("kootha-locale"); } catch { /* storage unavailable */ } });
  }
  await page.close();
}

// Adds an enquiry for a phone caller and an area with a pasted map address.
async function addEnquiryAndArea(page, watcher, where) {
  const caller = "Fake Phone Caller " + runId;
  let section = where + " add enquiry for a phone caller";
  await page.locator(".admin-nav-list button", { hasText: "Enquiries" }).first().click();
  await page.getByRole("button", { name: "Add enquiry" }).click();
  const form = page.getByRole("form", { name: "Add enquiry" });
  await form.getByLabel("Customer name").fill(caller);
  await form.getByLabel("Business or shop name").fill(caller + " Stores");
  await form.getByLabel("Mobile number").fill("9000055555");
  await form.getByLabel("City or town").fill("Ongole");
  await form.getByLabel(/agreed that we may contact/).check();
  await form.getByRole("button", { name: "Save enquiry" }).click();
  await settle(page);
  let before = problems.length;
  await report(page, watcher, section);
  const rows = await api("GET", "/rest/v1/enquiries?select=source&customer_name=eq." + encodeURIComponent(caller));
  if (rows.length !== 1 || rows[0].source !== "phone_call") problem(section, "The enquiry was not saved once as a phone call.");
  else if (problems.length === before) ok(section);

  section = where + " add area";
  const areaName = "Fake Area " + runId;
  await page.locator(".admin-nav-list button", { hasText: "Towns & Areas" }).first().click();
  await settle(page);
  await page.getByRole("button", { name: "Add area" }).click();
  await page.getByLabel("Area name").fill(areaName);
  await page.getByLabel("Map point").fill("https://www.google.com/maps/@15.5057,80.0499,15z");
  await page.getByRole("button", { name: "Save area" }).click();
  await settle(page);
  before = problems.length;
  await report(page, watcher, section);
  const areas = await api("GET", "/rest/v1/areas?select=center_lat&name=eq." + encodeURIComponent(areaName));
  if (areas.length !== 1 || Number(areas[0].center_lat) !== 15.5057) problem(section, "The area was not saved with its map point.");
  else if (problems.length === before) ok(section);
}

// Finishes the new job behind the scenes, then uses the page to make a customer
// report with a real photo and opens the link as the customer would.
async function reportJourney(context, page, watcher, where, adWorkId) {
  const section = where + " make a customer report";
  const photo = await page.screenshot({ type: "jpeg", quality: 60 });
  const filePath = "browser-check/" + runId + ".jpg";
  const upload = await fetch(apiUrl + "/storage/v1/object/proof-photos/" + filePath, {
    method: "POST", headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "image/jpeg" }, body: photo,
  });
  if (!upload.ok) return problem(section, "Could not store the fake photo: " + (await upload.text()).slice(0, 200));
  await api("POST", "/rest/v1/proof_uploads", {
    ad_work_id: adWorkId, type: "photo", file_path: filePath, file_mime_type: "image/jpeg", upload_status: "uploaded", review_status: "approved", area_place_name: "Fake Main Road",
  }, undefined, { Prefer: "return=minimal" });
  await api("PATCH", "/rest/v1/ad_works?id=eq." + adWorkId, { closure_status: "closed", closure_closed_at: new Date().toISOString() }, undefined, { Prefer: "return=minimal" });
  await page.locator(".refresh-button").click();
  await settle(page);
  for (const step of ["Work", "Finish"]) {
    if (await page.locator(".workflow-section-picker[open]").count() === 0) await page.getByText("View or edit another section").click();
    await page.locator(".workflow-section-picker").getByRole("button", { name: step, exact: true }).click();
    await settle(page);
    await report(page, watcher, where + " work section " + step);
  }
  const panel = page.locator(".m31-report");
  await panel.getByRole("button", { name: "Make report link" }).click();
  await panel.getByText("The report link is ready").waitFor({ timeout: 20000 }).catch(() => {});
  const before = problems.length;
  await report(page, watcher, section);
  const link = /https?:\/\/\S+\/report#[0-9a-f]{64}/.exec(await panel.innerText())?.[0];
  if (!link) return problem(section, "No report link was shown.");
  if (problems.length === before) ok(section);

  const customer = await context.newPage();
  const customerWatcher = watch(customer);
  await customer.setViewportSize({ width: 390, height: 800 });
  await customer.goto(link, { waitUntil: "domcontentloaded" });
  await customer.locator(".report-photos img").first().waitFor({ timeout: 15000 }).catch(() => {});
  await settle(customer);
  const heading = (await customer.locator("h1").first().innerText().catch(() => "")).trim();
  const photoWidth = await customer.locator(".report-photos img").first().evaluate((image) => image.naturalWidth).catch(() => 0);
  const customerBefore = problems.length;
  await report(customer, customerWatcher, where + " customer opens the report");
  if (heading !== businessName) problem(where + " customer opens the report", "The report heading was \"" + heading + "\".");
  if (photoWidth === 0) problem(where + " customer opens the report", "The report photo did not load.");
  if (problems.length === customerBefore) ok(where + " customer opens the report");
  await customer.close();
}

// The less used sections sit behind More. On phones it closes after each choice.
async function openMore(page) {
  const more = page.locator('.admin-nav-more[aria-expanded="false"]');
  if (await more.count() > 0) await more.click();
}

async function adminPages(context, credentials, label, { act }) {
  const page = await context.newPage();
  const watcher = watch(page);
  const where = label + " admin";

  await page.goto(siteUrl + "/admin", { waitUntil: "domcontentloaded" });
  await settle(page);
  if (await page.locator(".admin-nav-list button").count() === 0) {
    await page.locator('input[type="email"]').fill(credentials.email);
    await page.locator('input[type="password"]').fill(credentials.password);
    await page.getByRole("button", { name: "Log in" }).click();
    await page.locator(".admin-nav-list button").first().waitFor({ timeout: 20000 }).catch(() => {});
  }
  await settle(page);
  await openMore(page);
  const sections = page.locator(".admin-nav-list button:not(.admin-nav-more)");
  const navCount = await sections.count();
  if (navCount === 0) {
    const shown = (await page.locator("body").innerText()).slice(0, 300);
    problem(where + " login", "Signing in did not open the admin page. Screen shows: " + shown);
    await report(page, watcher, where + " login", { allowAlerts: true });
    await page.close();
    return;
  }
  ok(where + " login opens " + navCount + " sections");

  for (let index = 0; index < navCount; index += 1) {
    await openMore(page);
    const button = sections.nth(index);
    const name = (await button.innerText()).trim();
    const section = where + " section " + name;
    if (!(await button.isVisible())) {
      problem(section, "The section cannot be reached from the menu.");
      continue;
    }
    await button.click();
    await settle(page);
    const before = problems.length;
    await report(page, watcher, section);
    if (problems.length === before) ok(section);
  }

  if (act) {
    const section = where + " create Ad Work from enquiry";
    await page.locator(".admin-nav-list button", { hasText: "Enquiries" }).first().click();
    await settle(page);
    const row = page.getByText(businessName, { exact: false }).first();
    if (await row.count() === 0) {
      problem(section, "The seeded enquiry is not listed.");
    } else {
      await row.click();
      await settle(page);
      const create = page.getByRole("button", { name: "Create Ad Work" }).first();
      if (await create.count() === 0) {
        problem(section, "The Create Ad Work button is not shown for the selected enquiry.");
      } else {
        await create.click();
        await settle(page);
        const before = problems.length;
        await report(page, watcher, section);
        const works = await api("GET", "/rest/v1/ad_works?select=id,business_name&business_name=eq." + encodeURIComponent(businessName));
        if (works.length !== 1) {
          problem(section, "Expected one Ad Work for the enquiry, found " + works.length + ".");
        } else if (problems.length === before) {
          ok(section);
        }
        if (works.length === 1) await reportJourney(context, page, watcher, where, works[0].id);
      }
    }
    await addEnquiryAndArea(page, watcher, where);

    const logout = page.locator(".admin-sidebar-footer").getByRole("button", { name: "Log out" });
    const reachable = await logout.click({ timeout: 5000 }).then(() => true).catch(() => false);
    if (!reachable) {
      const layout = await page.evaluate(() => {
        const box = (selector) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            top: Math.round(rect.top), bottom: Math.round(rect.bottom), height: Math.round(rect.height),
            scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
            position: style.position, overflowY: style.overflowY,
          };
        };
        return {
          window: { width: window.innerWidth, height: window.innerHeight },
          sidebar: box(".admin-sidebar"),
          nav: box(".admin-nav-list"),
          footer: box(".admin-sidebar-footer"),
        };
      });
      problem(where + " log out", "The Log out button in the sidebar cannot be reached on a " + layout.window.width + "x" + layout.window.height + " screen. Layout: " + JSON.stringify(layout));
      await report(page, watcher, where + " log out unreachable", { allowAlerts: true });
    } else {
      await settle(page);
      if (await page.locator('input[type="password"]').count() === 0) {
        problem(where + " log out", "Logging out did not return to the login form.");
      } else {
        ok(where + " log out returns to the login form");
      }
      await report(page, watcher, where + " after log out", { allowAlerts: true });
    }
  }
  await page.close();
}

function writeSummary() {
  if (!process.env.GITHUB_STEP_SUMMARY) return;
  const lines = ["## Browser check", "", passed.length + " screens passed, " + problems.length + " problems.", ""];
  for (const item of problems) lines.push("- FAILED " + item.where + ": " + String(item.what).slice(0, 300).replace(/\n/g, " "));
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
}

const credentials = await seed();
const browser = await chromium.launch({ channel: process.env.BROWSER_E2E_CHANNEL ?? "chrome", headless: true });
try {
  // 1366x768 is the common small laptop screen.
  const desktop = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  await publicPages(desktop, "Desktop");
  await adminPages(desktop, credentials, "Desktop", { act: true });
  await desktop.close();

  const phone = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await publicPages(phone, "Phone-width");
  await adminPages(phone, credentials, "Phone-width", { act: false });
  await phone.close();
} finally {
  await browser.close();
}

writeSummary();
if (problems.length > 0) {
  console.error("\nBrowser check found " + problems.length + " problem(s).");
  process.exit(1);
}
console.log("\nBrowser check passed: " + passed.length + " screens.");
