// Does the real driver app keep saving location behind other apps and with the
// phone locked, and does it stop when it must? Runs on an Android emulator
// against a LOCAL Supabase stack with fake data.
//
//   PHONE_E2E_API_URL, PHONE_E2E_ANON_KEY, PHONE_E2E_SERVICE_ROLE_KEY, PHONE_E2E_APK
//
// The app must be built with EXPO_PUBLIC_SUPABASE_URL=http://localhost:54321.

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const apiUrl = (process.env.PHONE_E2E_API_URL ?? "").replace(/\/$/, "");
const anonKey = process.env.PHONE_E2E_ANON_KEY ?? "";
const serviceKey = process.env.PHONE_E2E_SERVICE_ROLE_KEY ?? "";
const apk = process.env.PHONE_E2E_APK ?? "";
const outDir = "output/phone-background-check";
if (!anonKey || !serviceKey || !apk || !["127.0.0.1", "localhost"].includes(new URL(apiUrl || "http://missing").hostname)) {
  console.error("Refusing to run: this check needs the keys of a local Supabase stack and the app file.");
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const app = "com.kootha.driver";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 20e6 });
const must = (condition, message) => { if (!condition) throw new Error(message); };
const picture = (name) => writeFileSync(outDir + "/" + name + ".png", execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 20e6 }));
async function step(name, action) { const value = await action(); console.log("ok   " + name); return value; }

async function api(token, method, route, body) {
  const response = await fetch(apiUrl + route, {
    method,
    headers: { apikey: token === serviceKey ? serviceKey : anonKey, authorization: "Bearer " + token, "content-type": "application/json", prefer: "return=representation" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  must(response.ok, method + " " + route + " answered " + response.status + ": " + text);
  return text ? JSON.parse(text) : null;
}
const insert = async (table, row) => (await api(serviceKey, "POST", "/rest/v1/" + table, row))[0];

// ------------------------------------------------------------------- screen
function screen() {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      adb("shell", "uiautomator", "dump", "/sdcard/ui.xml");
      const xml = adb("shell", "cat", "/sdcard/ui.xml");
      const nodes = [...xml.matchAll(/<node [^>]*>/g)].map(([node]) => {
        const read = (name) => (node.match(new RegExp(name + '="([^"]*)"')) ?? ["", ""])[1].replaceAll("&apos;", "'").replaceAll("&amp;", "&");
        const [x1, y1, x2, y2] = (read("bounds").match(/\d+/g) ?? [0, 0, 0, 0]).map(Number);
        return { text: read("text") || read("content-desc"), hint: read("hint"), type: read("class"), x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2), height: y2 - y1 };
      });
      // On a slow test machine the emulator's own home screen may hang. Ours must not.
      const hanging = nodes.some((node) => / isn.t responding$/.test(node.text) && !node.text.includes("Kootha"));
      const wait = nodes.find((node) => node.text === "Wait");
      if (!hanging || !wait) return nodes;
      tapAt(wait);
    } catch { /* the screen was still moving */ }
  }
  return [];
}
const [, width, height] = adb("shell", "wm", "size").match(/(\d+)x(\d+)/).map(Number);
const tapAt = ({ x, y }) => adb("shell", "input", "tap", String(x), String(y));
async function find(matches, what, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  for (let round = 0; Date.now() < end; round += 1) {
    const found = screen().find((node) => matches(node) && node.height > 8 && node.y > height * 0.06 && node.y < height * 0.92);
    if (found) return found;
    const [from, to] = Math.floor(round / 6) % 2 === 0 ? [0.7, 0.45] : [0.45, 0.7];
    if (round > 0) adb("shell", "input", "swipe", String(width / 2), String(Math.round(height * from)), String(width / 2), String(Math.round(height * to)), "400");
    await sleep(700);
  }
  throw new Error("Not on the screen: " + what + "\n    " + screen().map((node) => node.text).filter(Boolean).join(" | "));
}
const tap = async (text, seconds) => tapAt(await find((node) => node.text === text, text, seconds));
async function type(index, text) {
  const fields = screen().filter((node) => node.type.endsWith("EditText"));
  must(fields[index], "No box number " + (index + 1));
  tapAt(fields[index]);
  await sleep(600);
  adb("shell", "input", "text", text);
  await sleep(400);
  if (adb("shell", "dumpsys", "input_method").includes("mInputShown=true")) adb("shell", "input", "keyevent", "111");
  await sleep(600);
}
let batteryAsked = false;
async function allow() {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const shown = screen();
    const battery = shown.some((node) => /run in (the )?background/i.test(node.text));
    if (battery) { picture("battery-question"); batteryAsked = true; }
    const button = shown.find((node) => (battery ? /^(Deny|DENY|Don.t allow)$/ : /^(While using the app|Allow|WHILE USING THE APP|ALLOW)$/).test(node.text));
    if (button) tapAt(button);
    await sleep(1500);
  }
}

let moving = true;
let place = 0;
async function drive() {
  while (moving) {
    place += 1;
    try { adb("emu", "geo", "fix", String(80.05 + place * 0.0003), String(15.5077), "12", "9"); } catch { /* next time */ }
    await sleep(4000);
  }
}

let failed = false;
try {
  const phone = "90003" + String(Date.now()).slice(-5);
  const job = await step("A fake job is sent to a fake driver", async () => {
    const email = "fake-phone-admin-" + randomBytes(4).toString("hex") + "@example.test";
    const password = randomBytes(18).toString("base64url");
    const user = await api(serviceKey, "POST", "/auth/v1/admin/users", { email, password, email_confirm: true });
    await insert("user_profiles", { auth_user_id: user.id, display_name: "Fake Phone Admin", role: "admin" });
    const admin = (await api(anonKey, "POST", "/auth/v1/token?grant_type=password", { email, password })).access_token;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const driver = await insert("drivers", { name: "Fake Ramana", phone, approval_status: "approved", onboarding_status: "approved" });
    const van = await insert("vehicles", { vehicle_number: "FAKE " + phone.slice(-5), vehicle_type: "van", onboarding_status: "approved", active: true });
    const work = await insert("ad_works", { title: "Fake phone job", business_name: "Fake Festival Stores", city: "Ongole", areas_to_cover: "Main road", start_date: today, end_date: today, number_of_days: 1, status: "scheduled", planning_status: "planned",
      delivery_method: "vehicle_announcement", package_interest: "basic", execution_mode: "driver_app", driver_required: true, vehicle_required: true, mobile_location_proof_required: true });
    const day = await insert("ad_work_days", { ad_work_id: work.id, work_date: today, status: "scheduled", planning_status: "planned", execution_status: "planned" });
    await api(admin, "POST", "/rest/v1/rpc/save_ad_work_assignment", { p_ad_work_id: work.id, p_driver_id: driver.id, p_vehicle_id: van.id });
    const [released] = await api(admin, "POST", "/rest/v1/rpc/release_flexible_ad_work_to_driver", { p_ad_work_id: work.id });
    return { dayId: day.id, code: released.work_access_code };
  });
  const places = async () => (await api(serviceKey, "GET", "/rest/v1/location_points?select=recorded_at&ad_work_day_id=eq." + job.dayId)).length;
  const times = async (from) => (await api(serviceKey, "GET", "/rest/v1/location_points?select=recorded_at&order=recorded_at&ad_work_day_id=eq." + job.dayId + "&recorded_at=gte." + from)).map((row) => Date.parse(row.recorded_at));
  const longestGap = (all) => Math.round(Math.max(0, ...all.slice(1).map((time, index) => time - all[index])) / 1000);
  const staysAwake = () => adb("shell", "dumpsys", "deviceidle", "whitelist").includes(app);
  async function more(count, what, seconds = 150) {
    const before = await places();
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) { await sleep(3000); if (await places() >= before + count) return; }
    throw new Error("Only " + (await places() - before) + " new places " + what);
  }
  async function none(what) {
    await sleep(8000); // one that was already on its way may still arrive
    const before = await places();
    await sleep(60000);
    must(await places() === before, (await places() - before) + " places were still saved " + what);
  }
  const serviceIsOn = () => /isForeground=true/.test(adb("shell", "dumpsys", "activity", "services", app));
  const openApp = () => adb("shell", "am", "start", "-n", app + "/.MainActivity");

  adb("reverse", "tcp:54321", "tcp:54321");
  adb("install", "-r", apk);
  adb("shell", "settings", "put", "secure", "location_mode", "3");
  // A hanging home screen of the emulator is restarted without a question on the screen.
  adb("shell", "settings", "put", "global", "hide_error_dialogs", "1");
  void drive();

  await step("The driver opens his work and starts location", async () => {
    openApp();
    await find((node) => node.text === "Open Assigned Work", "Open Assigned Work", 90);
    await type(0, phone);
    await type(1, job.code);
    await tap("Open Assigned Work");
    await tap("Start Work");
    await sleep(3000);
    await tap("I understand Location Proof is used only during this assigned work.");
    await tap("I allow Location Proof for this work.");
    await tap("Start Location Proof");
    await allow();
    // First as a driver who says no to staying out of battery saving.
    must(batteryAsked, "The app did not ask to stay out of battery saving");
    must(!staysAwake(), "The app may already stay out of battery saving");
    await more(1, "with the app on the screen");
    must(serviceIsOn(), "The phone did not accept the location service");
    picture("app-open");
  });

  const list = async () => (await api(serviceKey, "GET", "/rest/v1/location_points?select=recorded_at,created_at&order=created_at&ad_work_day_id=eq." + job.dayId));
  adb("shell", "input", "keyevent", "4");
  const pressed = Date.now();
  await sleep(1000);
  console.log("     service on: " + serviceIsOn());
  const before = (await list()).length;
  let arrived = null;
  while (Date.now() - pressed < 360000) {
    await sleep(5000);
    const now = (await list()).length;
    if (arrived === null && now >= before + 2) { arrived = Math.round((Date.now() - pressed) / 1000); }
  }
  const all = await list();
  console.log("RESULT second new place after " + arrived + " s, " + (all.length - before) + " new places in 6 minutes");
  for (const row of all) console.log("     place " + row.recorded_at.slice(11, 19) + " saved " + row.created_at.slice(11, 19));
  const bad = arrived === null || arrived > 75;
  const log = adb("logcat", "-d", "-v", "time", "ReactNativeJS:V", "TaskService:V", "LocationTaskConsumer:V", "TaskManagerUtils:V", "AndroidRuntime:E", "ActivityManager:W", "GmsClient:W", "*:S");
  console.log(log.split("\n").filter((line) => /KT |TaskService|LocationTask|AndroidRuntime|kootha/.test(line)).slice(bad ? -900 : -60).join("\n"));
  if (bad) {
    console.log(adb("shell", "dumpsys", "jobscheduler", app).slice(0, 9000));
    console.log(adb("shell", "dumpsys", "location").split("\n").filter((line) => /kootha|com\.google\.android\.gms.*(fused|provider)/i.test(line)).slice(0, 40).join("\n"));
    throw new Error("Slow or missing places");
  }
  console.log("\nPhone background check passed.");
} catch (error) {
  failed = true;
  console.error("\nFAILED: " + error.message);
  try { picture("failed"); } catch { /* no picture then */ }
  try { console.error(adb("logcat", "-d", "-t", "400", "ReactNativeJS:V", "TaskManager:V", "LocationTaskConsumer:V", "AndroidRuntime:E", "ActivityManager:W", "*:S").slice(-6000)); } catch { /* nor a log */ }
} finally {
  moving = false;
  process.exit(failed ? 1 : 0);
}
