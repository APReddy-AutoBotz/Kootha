// The whole way of a GPS device, on a LOCAL Supabase stack with fake data:
//
//   pretend FMC130 -> Traccar -> bridge -> /api/telemetry/v1 -> database -> live map
//
// Usage, after `supabase start` and a build of the website against it:
//   GPS_E2E_API_URL=... GPS_E2E_ANON_KEY=... GPS_E2E_SERVICE_ROLE_KEY=... \
//   GPS_E2E_TRACCAR=127.0.0.1:5027 GPS_E2E_PLAYWRIGHT=/path/to/playwright-core \
//   node scripts/gps-device-e2e.mjs
//
// Traccar must forward to http://127.0.0.1:8090/. Without GPS_E2E_TRACCAR the
// same readings are handed to the bridge directly. Without GPS_E2E_PLAYWRIGHT
// the screens are not opened. It refuses any address that is not local.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createBridge } from "../gateway/bridge.mjs";
import { alongLoop, openDevice } from "../gateway/simulator.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiUrl = (process.env.GPS_E2E_API_URL ?? "").replace(/\/$/, "");
const anonKey = process.env.GPS_E2E_ANON_KEY ?? "";
const serviceKey = process.env.GPS_E2E_SERVICE_ROLE_KEY ?? "";
const traccar = process.env.GPS_E2E_TRACCAR ?? "";
const playwrightPath = process.env.GPS_E2E_PLAYWRIGHT ?? "";
const outDir = process.env.GPS_E2E_OUT ?? path.join(root, "output", "gps-device-check");
if (!apiUrl || !anonKey || !serviceKey || !["127.0.0.1", "localhost"].includes(new URL(apiUrl).hostname)) {
  console.error("Refusing to run: this check needs the keys of a local Supabase stack.");
  process.exit(2);
}

const run = Date.now().toString(36) + randomBytes(2).toString("hex");
const imei = "35" + String(Date.now()).padStart(13, "0").slice(-13);
const strangerImei = "36" + imei.slice(2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function must(condition, message, detail) { if (!condition) throw new Error(message + (detail === undefined ? "" : "\n    " + String(detail).slice(0, 1500))); }
async function step(name, action) { const value = await action(); console.log("ok   " + name); return value; }
async function until(message, check, seconds = 40) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) { last = await check(); if (last) return last; await sleep(500); }
  throw new Error("Waited " + seconds + " s: " + message);
}

async function api(token, method, route, body, prefer) {
  const response = await fetch(apiUrl + route, {
    method,
    headers: { apikey: token === serviceKey ? serviceKey : anonKey, authorization: "Bearer " + token, "content-type": "application/json", ...(prefer ? { prefer } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  must(response.ok, method + " " + route + " answered " + response.status, text);
  return text ? JSON.parse(text) : null;
}
const insert = async (table, row) => (await api(serviceKey, "POST", "/rest/v1/" + table, row, "return=representation"))[0];
const rpc = (token, name, body) => api(token, "POST", "/rest/v1/rpc/" + name, body);

// ------------------------------------------------ the website server, locally
process.env.SUPABASE_URL = apiUrl;
process.env.SUPABASE_SERVICE_ROLE_KEY = serviceKey;
process.env.TELEMETRY_CREDENTIAL_PEPPER = randomBytes(32).toString("hex");
process.env.TELEMETRY_RATE_LIMIT_KEY = randomBytes(32).toString("hex");
process.env.TELEMETRY_INGEST_ENABLED = "true";
const work = mkdtempSync(path.join(os.tmpdir(), "kootha-gps-"));

async function loadFunction(name) {
  // esbuild comes with vite; the website host bundles these files the same way.
  const vite = createRequire(path.join(root, "package.json")).resolve("vite");
  const { build } = createRequire(vite)("esbuild");
  const outfile = path.join(work, name + ".mjs");
  await build({ entryPoints: [path.join(root, "netlify/functions", name + ".ts")], bundle: true, platform: "node", format: "esm", outfile, logLevel: "error" });
  return (await import(pathToFileURL(outfile).href)).default;
}

const dist = path.join(root, "apps/web/dist");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg" };
const policy = /Content-Security-Policy = "([^"]+)"/.exec(readFileSync(path.join(root, "netlify.toml"), "utf8"))[1]
  .replace("; upgrade-insecure-requests", "").replace("connect-src 'self'", "connect-src 'self' " + apiUrl);
let siteIsDown = false;
const [telemetry, deviceKey] = await Promise.all([loadFunction("telemetry-v1"), loadFunction("device-key")]);
const site = createServer(async (incoming, outgoing) => {
  const url = new URL(incoming.url, "http://127.0.0.1:4310");
  const handler = { "/api/telemetry/v1": telemetry, "/api/admin/device-key": deviceKey }[url.pathname];
  if (handler) {
    if (siteIsDown) return void incoming.socket.destroy();
    const chunks = [];
    for await (const chunk of incoming) chunks.push(chunk);
    const answer = await handler(new Request(url, { method: incoming.method, headers: incoming.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }));
    outgoing.writeHead(answer.status, Object.fromEntries(answer.headers));
    return void outgoing.end(Buffer.from(await answer.arrayBuffer()));
  }
  const file = path.join(dist, path.normalize(decodeURIComponent(url.pathname)));
  const found = file.startsWith(dist) && path.extname(file) && existsSync(file) ? file : path.join(dist, "index.html");
  outgoing.writeHead(200, { "content-type": types[path.extname(found)] ?? "application/octet-stream", "content-security-policy": policy, "referrer-policy": "strict-origin-when-cross-origin" });
  outgoing.end(readFileSync(found));
});
await new Promise((resolve) => site.listen(4310, "127.0.0.1", resolve));
const siteUrl = "http://127.0.0.1:4310";

// ------------------------------------------------------------------ devices
const devicesFile = path.join(work, "devices.json");
writeFileSync(devicesFile, "{}");
const bridgeLog = [];
const bridgeSettings = { url: siteUrl, devicesFile, dataDir: path.join(work, "data"), sendEverySeconds: 2, idleEverySeconds: 3, log: (text) => bridgeLog.push(text) };
let bridge = createBridge(bridgeSettings);
await new Promise((resolve) => bridge.server.listen(8090, "0.0.0.0", resolve));

async function startDevice(id) {
  if (traccar) { const [host, port] = traccar.split(":"); return openDevice(host, Number(port), id); }
  return {
    async send(records) {
      for (const record of records) {
        const time = new Date(record.at).toISOString().replace("Z", "+00:00");
        const response = await fetch("http://127.0.0.1:8090/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
          position: { deviceTime: time, fixTime: time, serverTime: time, valid: true, outdated: false, latitude: record.lat, longitude: record.lng, altitude: 12, speed: (record.speedKmh ?? 0) / 1.852, course: record.heading ?? 0, accuracy: 0, protocol: "teltonika",
            attributes: { sat: 11, ignition: record.ignition !== false, in1: Boolean(record.loudspeaker), batteryLevel: 96, power: 13.6, motion: true } },
          device: { id: 1, uniqueId: id, name: id },
        }) });
        must(response.ok, "The bridge did not save a reading");
      }
    },
    close() {},
  };
}

let browser;
let page;
let failed = false;
try {
  const email = "fake-gps-admin-" + run + "@example.test";
  const password = randomBytes(18).toString("base64url");
  const admin = await step("Admin signs in", async () => {
    const user = await api(serviceKey, "POST", "/auth/v1/admin/users", { email, password, email_confirm: true });
    await insert("user_profiles", { auth_user_id: user.id, display_name: "Fake GPS Admin", role: "admin" });
    return (await api(anonKey, "POST", "/auth/v1/token?grant_type=password", { email, password })).access_token;
  });

  const phone = "90001" + String(Date.now()).slice(-5);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const { vehicle, day } = await step("A fake job is released to a driver", async () => {
    const driver = await insert("drivers", { name: "Fake Ramana", phone, approval_status: "approved", onboarding_status: "approved" });
    const van = await insert("vehicles", { vehicle_number: "FAKE GPS " + run.slice(-4).toUpperCase(), vehicle_type: "van", onboarding_status: "approved", active: true });
    const job = await insert("ad_works", {
      title: "Fake GPS job " + run, business_name: "Fake Festival Stores", city: "Ongole", start_date: today, end_date: today, number_of_days: 1, status: "scheduled", planning_status: "planned", assignment_status: "ready_for_execution",
      execution_release_status: "released_to_driver", execution_overall_status: "not_started", closure_status: "not_ready", execution_mode: "driver_app", driver_required: true, vehicle_required: true,
      work_access_code_hash: createHash("sha256").update("fake-" + run).digest("hex"), work_access_code_hint: "FAKE", work_access_code_created_at: new Date().toISOString(),
    });
    await insert("ad_work_assignments", { ad_work_id: job.id, driver_id: driver.id, vehicle_id: van.id, status: "ready_for_execution" });
    const workDay = await insert("ad_work_days", { ad_work_id: job.id, work_date: today, status: "scheduled", planning_status: "planned", execution_status: "ready", driver_id: driver.id, vehicle_id: van.id });
    // The same van already has next week's job, and did one last week.
    for (const shift of [7, -7]) {
      const date = new Date(Date.now() + shift * 86400000).toISOString().slice(0, 10);
      const other = await insert("ad_works", { title: "Fake other job " + shift + " " + run, business_name: "Fake Other Stores", city: "Ongole", start_date: date, end_date: date, number_of_days: 1, status: "scheduled", planning_status: "planned", assignment_status: "ready_for_execution", closure_status: shift < 0 ? "closed" : "not_ready", execution_mode: "driver_app", driver_required: true, vehicle_required: true });
      await insert("ad_work_assignments", { ad_work_id: other.id, driver_id: driver.id, vehicle_id: van.id, status: "ready_for_execution" });
    }
    return { vehicle: van, day: workDay };
  });
  const setDay = (status, times) => api(serviceKey, "PATCH", "/rest/v1/ad_work_days?id=eq." + day.id, { execution_status: status, execution_updated_at: new Date().toISOString(), ...times }, "return=minimal");

  const device = await step("Admin registers the GPS device", async () => {
    const answer = await rpc(admin, "admin_register_gps_device", { p_device_code: "GPS-" + run, p_vendor: "Teltonika", p_model: "FMC130-ME1", p_adapter_type: "generic_http", p_protocol_type: "https", p_imei: imei });
    return answer[0].gps_device_id;
  });
  const devicePoints = (dayId = day.id) => api(serviceKey, "GET", "/rest/v1/location_points?select=recorded_at,lat,lng,speed,source,offline_synced&order=recorded_at.asc&ad_work_day_id=eq." + dayId);

  const pageProblems = [];
  if (playwrightPath) {
    const { chromium } = createRequire(import.meta.url)(path.resolve(playwrightPath));
    mkdirSync(outDir, { recursive: true });
    browser = await chromium.launch({ executablePath: process.env.GPS_E2E_CHROME || undefined, channel: process.env.GPS_E2E_CHROME ? undefined : "chrome", args: ["--no-sandbox"] });
    page = await browser.newPage({ viewport: { width: 1366, height: 820 } });
    page.on("pageerror", (error) => pageProblems.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") pageProblems.push(message.text()); });
    await page.goto(siteUrl + "/admin");
    await page.fill('input[type="email"]', email);
    await page.fill('input[type="password"]', password);
    await page.getByRole("button", { name: "Log in" }).click();
    await page.locator(".admin-nav-list button", { hasText: "Live Map" }).click();
    await page.getByText("No van is working now").waitFor();
    console.log("ok   Live map says plainly when no van is working");
  }

  await step("A key cannot be made for a device that is not fitted, or without an admin", async () => {
    const early = await fetch(siteUrl + "/api/admin/device-key", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + admin }, body: JSON.stringify({ deviceId: device }) });
    must(early.status === 409, "A key was made too early", early.status + " " + await early.text());
    const stranger = await fetch(siteUrl + "/api/admin/device-key", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + anonKey }, body: JSON.stringify({ deviceId: device }) });
    must([401, 403].includes(stranger.status), "A visitor got through to device keys", stranger.status);
  });

  await step(page ? "Admin connects the device with one button on the screen" : "Admin connects the device", async () => {
    let line;
    if (page) {
      await page.locator(".admin-nav-list button", { hasText: "GPS Devices" }).click();
      await page.locator(".device-list button", { hasText: "GPS-" + run }).click();
      await page.getByLabel("Vehicle it is fitted in").selectOption(vehicle.id);
      await page.getByRole("button", { name: "Connect device" }).click();
      line = await page.locator(".device-key > code").innerText({ timeout: 20000 });
      await page.locator("section", { has: page.locator("#device-connect-title") }).last().screenshot({ path: path.join(outDir, "device-connected.png"), mask: [page.locator(".device-key > code")] });
    } else {
      await rpc(admin, "admin_link_gps_device_vehicle", { p_device_id: device, p_vehicle_id: vehicle.id });
      await rpc(admin, "admin_record_gps_device_event", { p_device_id: device, p_event_type: "installed" });
      await rpc(admin, "admin_change_gps_device_status", { p_device_id: device, p_status: "active" });
      const made = await fetch(siteUrl + "/api/admin/device-key", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + admin }, body: JSON.stringify({ deviceId: device }) });
      const answer = await made.json();
      must(made.status === 201, "The key was not made", JSON.stringify(answer));
      line = '"' + imei + '": "' + answer.key + '"';
    }
    writeFileSync(devicesFile, "{" + line + "}");
    const stored = await api(serviceKey, "GET", "/rest/v1/gps_device_credential_metadata?select=verification_material_hash&gps_device_id=eq." + device);
    must(!JSON.stringify(stored).includes(line.split(".").pop().replace('"', "")), "The key itself was stored");
  });

  const tracker = await startDevice(imei);
  let metres = 0;
  let loudspeaker = false;
  const drive = async (count, gapMs = 1000) => {
    for (let index = 0; index < count; index += 1) {
      metres += 36;
      await tracker.send([{ at: Date.now(), ...alongLoop(metres), speedKmh: 36, loudspeaker }]);
      await sleep(gapMs);
    }
  };

  await step("Before the job starts, the device is heard but no location is kept", async () => {
    await drive(3);
    await until("the device to be heard", async () => (await api(serviceKey, "GET", "/rest/v1/gps_devices?select=last_heartbeat_at&id=eq." + device))[0].last_heartbeat_at);
    must((await devicePoints()).length === 0, "A location was kept while no job was running");
  });

  await setDay("running", { execution_started_at: new Date().toISOString() });
  await sleep(1100);
  await step("While the job runs, every location is kept once", async () => {
    await drive(2);
    await until("2 locations", async () => (await devicePoints()).length >= 2);
    const early = (await rpc(admin, "admin_get_live_map_v1", {})).vans.find((item) => item.dayId === day.id);
    must(early.loudspeaker === null, "A loudspeaker that was never on should not be mentioned", JSON.stringify(early.loudspeaker));
    loudspeaker = true;
    await drive(10);
    const points = await until("12 locations", async () => { const rows = await devicePoints(); return rows.length >= 12 && rows; });
    must(points.length === 12 && points.every((point) => point.source === "physical_device"), "Expected 12 device locations", JSON.stringify(points.slice(-3)) + points.length);
    const spot = alongLoop(metres);
    const last = points[points.length - 1];
    must(Math.abs(last.lat - spot.lat) < 0.00001 && Math.abs(last.lng - spot.lng) < 0.00001, "The last place is wrong", JSON.stringify({ last, spot }));
    must(Math.abs(Number(last.speed) - 36) < 1.5, "The speed is wrong", last.speed);
  });

  await step("The live map shows the van, its speed and its way", async () => {
    const map = await rpc(admin, "admin_get_live_map_v1", {});
    const van = map.vans.find((item) => item.dayId === day.id);
    must(van?.last?.source === "device" && van.vehicleNumber === vehicle.vehicle_number && van.path.length === 12, "The van is not on the map as expected", JSON.stringify(van));
    must(van.loudspeaker?.on === true && van.loudspeaker.onSeconds >= 7, "The loudspeaker should be on", JSON.stringify(van.loudspeaker));
    if (!page) return;
    await page.locator(".admin-nav-list button", { hasText: "Live Map" }).click();
    await page.locator(".live-van").waitFor({ timeout: 20000 });
    await page.getByText("Moving, 36 km/h").first().waitFor();
    await page.getByText("Loudspeaker on").first().waitFor();
    await page.waitForTimeout(2500);
    await page.screenshot({ path: path.join(outDir, "live-map-laptop.png") });
    const pictures = await page.evaluate(() => { const all = [...document.querySelectorAll("img.leaflet-tile")]; return { all: all.length, loaded: all.filter((image) => image.complete && image.naturalWidth > 0).length }; });
    must(pictures.all > 0, "No map pictures were asked for");
    console.log("     map pictures loaded: " + pictures.loaded + " of " + pictures.all);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(1500);
    must(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1, "The map page is wider than a phone");
    await page.screenshot({ path: path.join(outDir, "live-map-phone.png") });
    await page.setViewportSize({ width: 1366, height: 820 });
  });

  await step("An internet break and a gateway restart lose nothing", async () => {
    siteIsDown = true;
    await drive(6);
    bridge.stop();
    await sleep(300);
    bridge = createBridge(bridgeSettings);
    await new Promise((resolve) => bridge.server.listen(8090, "0.0.0.0", resolve));
    loudspeaker = false;
    await drive(4);
    siteIsDown = false;
    const points = await until("22 locations after the break", async () => { const rows = await devicePoints(); return rows.length >= 22 && rows; }, 90);
    must(points.length === 22, "Expected 22 locations, each once", points.length);
    const result = (await rpc(admin, "admin_get_ad_work_coverage_v1", { p_ad_work_id: day.ad_work_id })).days[0].loudspeaker;
    must(result?.on === false && result.onSeconds >= 13 && result.onSeconds < result.knownSeconds, "The loudspeaker time is wrong", JSON.stringify(result));
  });

  await step("A device that is not ours is turned away by the bridge", async () => {
    const other = await startDevice(strangerImei);
    await other.send([{ at: Date.now(), ...alongLoop(0), speedKmh: 10 }]);
    other.close();
    await until("the bridge to notice", async () => bridgeLog.some((text) => text.includes("not in the devices file")));
    must(bridge.waiting(strangerImei) === 0, "A stranger's reading was queued");
  });

  await setDay("completed", { execution_completed_at: new Date().toISOString() });
  await sleep(1100);
  await step("After the job ends, no more locations are kept and the van leaves the map", async () => {
    const before = (await devicePoints()).length;
    await drive(3);
    await until("the readings to be sent", async () => bridge.waiting(imei) === 0);
    must((await devicePoints()).length === before, "A location was kept after the job ended");
    const map = await rpc(admin, "admin_get_live_map_v1", {});
    must(!map.vans.some((item) => item.dayId === day.id), "The van is still on the map");
  });

  // ---------------------------------------------- a driver with no smartphone
  const offline = await step("Admin adds a driver who has no smartphone, and takes over his reporting", async () => {
    const number = "90002" + String(Date.now()).slice(-5);
    if (page) {
      await page.goto(siteUrl + "/admin");
      await page.locator(".admin-nav-list button", { hasText: /^Drivers$/ }).click();
      await page.getByRole("button", { name: "Add driver" }).click();
      await page.getByLabel("Name", { exact: true }).fill("Fake Subbaiah");
      await page.getByLabel("Mobile number").fill("+91 " + number);
      await page.getByLabel("Town or village").fill("Fake Village");
      await page.screenshot({ path: path.join(outDir, "add-driver.png") });
      await page.getByLabel("He has a vehicle").uncheck();
      await page.locator("form[aria-label='Add driver']").getByRole("button", { name: "Add driver" }).click();
      await page.getByText("Driver added.").waitFor({ timeout: 15000 });
    } else await rpc(admin, "admin_add_driver_v1", { p_name: "Fake Subbaiah", p_phone: "+91 " + number, p_town: "Fake Village" });
    const driverId = (await api(serviceKey, "GET", "/rest/v1/drivers?select=id&phone=eq." + number))[0].id;
    const twice = await fetch(apiUrl + "/rest/v1/rpc/admin_add_driver_v1", { method: "POST", headers: { apikey: anonKey, authorization: "Bearer " + admin, "content-type": "application/json" }, body: JSON.stringify({ p_name: "Again", p_phone: number, p_town: "X" }) });
    must(!twice.ok && (await twice.text()).includes("already in the list"), "The same driver was added twice");
    const job = await insert("ad_works", {
      title: "Fake village job " + run, business_name: "Fake Village Stores", customer_name: "Fake Customer", city: "Fake Village", areas_to_cover: "Main street", start_date: today, end_date: today, number_of_days: 1, status: "scheduled", planning_status: "planned",
      delivery_method: "vehicle_announcement", package_interest: "basic", execution_mode: "driver_app", driver_required: true, vehicle_required: true, photo_proof_needed: true,
    });
    const workDay = await insert("ad_work_days", { ad_work_id: job.id, work_date: today, status: "scheduled", planning_status: "planned", execution_status: "planned" });
    await rpc(admin, "admin_set_driver_reporting_v1", { p_ad_work_id: job.id, p_uses_app: false });
    const early = await fetch(apiUrl + "/rest/v1/rpc/admin_update_ad_work_day", { method: "POST", headers: { apikey: anonKey, authorization: "Bearer " + admin, "content-type": "application/json" }, body: JSON.stringify({ p_ad_work_day_id: workDay.id, p_action: "start" }) });
    must(!early.ok && (await early.text()).includes("Choose the driver and vehicle"), "The work started without a driver and vehicle");
    await rpc(admin, "save_ad_work_assignment", { p_ad_work_id: job.id, p_driver_id: driverId, p_vehicle_id: vehicle.id });
    return { jobId: job.id, dayId: workDay.id };
  });

  await step("The team starts his work, and the vehicle's device records the way", async () => {
    await drive(1);
    await until("the reading to be sent", async () => bridge.waiting(imei) === 0);
    must((await devicePoints(offline.dayId)).length === 0, "A location was kept before the work started");
    if (page) {
      await page.goto(siteUrl + "/admin");
      await page.locator(".admin-nav-list button", { hasText: "Ad Works" }).click();
      await page.getByText("Fake Village Stores").first().click();
      await page.locator(".workflow-section-picker summary").click();
      await page.locator(".workflow-section-picker button").nth(1).click();
      must(await page.getByRole("radio", { name: /No smartphone/ }).isChecked(), "The choice of no smartphone is not shown");
      await page.screenshot({ path: path.join(outDir, "no-smartphone-plan.png"), fullPage: true });
      await page.locator(".next-action-card").getByRole("button", { name: "Start work" }).click();
      await page.getByText("The GPS device in this vehicle is working").waitFor({ timeout: 15000 });
      await page.locator(".managed-day-card").getByRole("button", { name: "Start work" }).click();
      await page.locator(".managed-day-card").getByRole("button", { name: "Complete work" }).waitFor({ timeout: 15000 });
      await page.screenshot({ path: path.join(outDir, "no-smartphone-work.png"), fullPage: true });
    } else await rpc(admin, "admin_update_ad_work_day", { p_ad_work_day_id: offline.dayId, p_action: "start" });
    await sleep(1100);
    await drive(8);
    await until("8 locations", async () => (await devicePoints(offline.dayId)).length >= 8);
    const van = (await rpc(admin, "admin_get_live_map_v1", {})).vans.find((item) => item.dayId === offline.dayId);
    must(van?.last?.source === "device" && van.driverName === "Fake Subbaiah", "The van is not on the map", JSON.stringify(van));
  });

  await step("His work closes normally with no photos, and the customer report shows the way", async () => {
    if (page) await page.locator(".managed-day-card").getByRole("button", { name: "Complete work" }).click();
    else await rpc(admin, "admin_update_ad_work_day", { p_ad_work_day_id: offline.dayId, p_action: "complete" });
    await until("the work to be completed", async () => (await api(serviceKey, "GET", "/rest/v1/ad_work_days?select=execution_status&id=eq." + offline.dayId))[0].execution_status === "completed");
    const closed = await rpc(admin, "close_flexible_ad_work_with_final_summary", { p_ad_work_id: offline.jobId, p_closure_reason: null, p_closure_note: null, p_customer_accepted: "yes", p_internal_admin_note: null, p_proof_not_required: false, p_customer_updates_reviewed: true });
    must(closed[0].closure_status === "closed", "The job did not close normally", JSON.stringify(closed[0]));
    const made = await rpc(admin, "admin_create_customer_report_v1", { p_ad_work_id: offline.jobId, p_valid_days: 30, p_include_location: true, p_team_note: null, p_photos: [] });
    const snapshot = (await api(serviceKey, "GET", "/rest/v1/reports?select=report_snapshot&ad_work_id=eq." + offline.jobId))[0].report_snapshot;
    must(made[0] && snapshot.outcome === "completed" && snapshot.locationIncluded && snapshot.approxDistanceMeters > 30, "The report is not as expected", JSON.stringify(snapshot));
    if (!page) return;
    await page.goto(siteUrl + "/report#" + made[0].report_token);
    await page.getByText("Fake Village Stores").first().waitFor({ timeout: 15000 });
    await page.screenshot({ path: path.join(outDir, "no-smartphone-report.png"), fullPage: true });
  });

  await step("A new key turns the old one off", async () => {
    const made = await fetch(siteUrl + "/api/admin/device-key", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + admin }, body: JSON.stringify({ deviceId: device }) });
    must(made.status === 201, "The new key was not made", await made.text());
    const old = JSON.parse(readFileSync(devicesFile, "utf8"))[imei];
    const tried = await fetch(siteUrl + "/api/telemetry/v1", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + old }, body: JSON.stringify({ contractVersion: "1", events: [{ capturedAt: new Date().toISOString(), health: { heartbeat: true } }] }) });
    must(tried.status === 401, "The old key still works", tried.status);
  });
  tracker.close();
  // A broken map picture is the map provider's or the network's, not ours.
  const ours = pageProblems.filter((text) => !/tile\.openstreetmap\.org|Failed to load resource/.test(text));
  must(ours.length === 0, "The browser reported problems", ours.join("\n"));
  console.log("\nGPS device check passed" + (traccar ? " through a real Traccar server." : " without Traccar."));
} catch (error) {
  failed = true;
  console.error("\nFAILED: " + error.message);
  await page?.screenshot({ path: path.join(outDir, "failed.png"), fullPage: true }).catch(() => {});
  console.error("Bridge log:\n  " + bridgeLog.slice(-25).join("\n  "));
} finally {
  bridge.stop();
  await browser?.close();
  site.close();
  process.exit(failed ? 1 : 0);
}
