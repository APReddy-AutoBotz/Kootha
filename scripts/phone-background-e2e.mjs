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
import { Worker } from "node:worker_threads";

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

// The phone reaches the server through this, in a thread of its own. So a connection
// can die without a word on the way, as it does when the mobile signal is lost.
const relay = new Worker(`
  const net = require("node:net");
  const { parentPort, workerData } = require("node:worker_threads");
  const wires = new Set();
  let signal = "good";
  net.createServer((phone) => {
    if (signal === "none") { phone.destroy(); return; }
    const wire = { dead: signal === "silent" };
    const server = net.connect(workerData, "127.0.0.1");
    for (const [from, to] of [[phone, server], [server, phone]]) {
      from.on("data", (chunk) => { if (!wire.dead) to.write(chunk); });
      from.on("close", () => { wires.delete(wire); if (!wire.dead) to.destroy(); });
      from.on("error", () => undefined);
    }
    wires.add(wire);
  }).listen(0, "127.0.0.1", function () { parentPort.postMessage(this.address().port); });
  parentPort.on("message", (now) => { signal = now; if (now !== "good") for (const wire of wires) wire.dead = true; });
`, { eval: true, workerData: Number(new URL(apiUrl).port) });
const relayPort = await new Promise((resolve) => { relay.once("message", resolve); });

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
  for (let attempt = 0; attempt < 14; attempt += 1) {
    const shown = screen();
    const battery = shown.some((node) => /run in (the )?background/i.test(node.text));
    if (battery) { picture("battery-question"); batteryAsked = true; }
    // Newer phones also offer Google's Location Accuracy. GPS alone must be enough.
    const google = shown.some((node) => node.text.includes("Location Accuracy"));
    const button = shown.find((node) => (google ? /^No,? thanks$/i : battery ? /^(Deny|DENY|Don.t allow)$/ : /^(While using the app|Allow|WHILE USING THE APP|ALLOW)$/).test(node.text));
    if (button) tapAt(button);
    await sleep(1500);
  }
}

// Google's location part often hangs while the emulator is still starting, and is then
// started again. Places can come only when that is over.
async function settle() {
  const google = () => { try { return adb("shell", "pidof", "com.google.android.gms.persistent").trim(); } catch { return ""; } };
  const end = Date.now() + 300000;
  for (let since = Date.now(), last = google(); Date.now() < end; await sleep(5000)) {
    const now = google();
    if (now !== last || !now) { since = Date.now(); last = now; }
    if (Date.now() - since > 60000) return;
  }
  throw new Error("The emulator itself does not come to rest");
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

  // In India, and on request with a clock that is some minutes off.
  const clockError = Number(process.env.PHONE_E2E_CLOCK_MINUTES ?? 0) * 60000;
  adb("root");
  adb("wait-for-device");
  adb("shell", "cmd", "alarm", "set-timezone", "Asia/Kolkata");
  if (clockError) {
    adb("shell", "settings", "put", "global", "auto_time", "0");
    adb("shell", "cmd", "alarm", "set-time", String(Date.now() + clockError));
  }
  const phoneTime = () => Number(adb("shell", "date", "+%s").trim()) * 1000;
  must(Math.abs(phoneTime() - Date.now() - clockError) < 15000, "The clock of the phone was not set");
  adb("unroot");
  adb("wait-for-device");
  adb("reverse", "tcp:54321", "tcp:" + relayPort);
  await settle();
  if (clockError) console.log("     the phone's clock is " + Math.round((phoneTime() - Date.now()) / 60000) + " minutes off");
  // On battery, like a real phone. Android limits background work only then.
  adb("shell", "dumpsys", "battery", "unplug");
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
    const newest = (await times(new Date(Date.now() - 120000).toISOString())).at(-1) ?? 0;
    must(Math.abs(Date.now() - newest) < 60000, "The newest place has a wrong time: " + new Date(newest).toISOString());
    picture("app-open");
  });

  await step("Back leaves the screen, and location continues", async () => {
    adb("shell", "input", "keyevent", "4");
    await sleep(2000);
    must(!/topResumedActivity=.*com\.kootha\.driver/.test(adb("shell", "dumpsys", "activity", "activities")), "The app did not leave the screen");
    must(serviceIsOn(), "Back stopped the location service");
    await more(2, "after he pressed Back");
  });

  await step("Location continues while he uses another app", async () => {
    adb("shell", "am", "start", "-a", "android.settings.SETTINGS");
    await sleep(3000);
    await more(4, "behind another app");
    adb("shell", "cmd", "statusbar", "expand-notifications");
    await sleep(2000);
    picture("behind-another-app");
    must(screen().some((node) => node.text.includes("Location is being saved")), "The notice is not shown");
    adb("shell", "cmd", "statusbar", "collapse");
  });

  await step("After three minutes without a signal, every place arrives by itself", async () => {
    await more(1, "before the signal was lost");
    const from = new Date().toISOString();
    relay.postMessage("silent"); // requests get no answer at all
    await sleep(40000);
    relay.postMessage("none"); // requests fail at once
    await sleep(140000);
    relay.postMessage("good"); // for new connections. The old ones stay dead.
    await sleep(60000);
    const after = await times(from);
    console.log("     " + after.length + " places in 3 minutes without and 1 with a signal, longest gap " + longestGap(after) + " s");
    must(after.length >= 10 && longestGap(after) <= 45, "Places are missing after the signal came back: " + JSON.stringify(await api(serviceKey, "GET", "/rest/v1/location_points?select=recorded_at,created_at&order=recorded_at&ad_work_day_id=eq." + job.dayId + "&recorded_at=gte." + from)));
  });

  await step("Location continues with the phone locked", async () => {
    adb("shell", "input", "keyevent", "223");
    await sleep(2000);
    must(!/mWakefulness=Awake/.test(adb("shell", "dumpsys", "power")), "The phone did not lock");
    await more(4, "with the phone locked");
  });

  await step("Location continues with Battery Saver on", async () => {
    const batterySaver = (on) => {
      adb("shell", "cmd", "power", "set-mode", on ? "1" : "0");
      must(adb("shell", "settings", "get", "global", "low_power").trim() === (on ? "1" : "0"), "Battery Saver did not change");
    };
    batterySaver(true);
    await sleep(20000);
    await more(4, "with Battery Saver on and the phone locked");
    batterySaver(false);
  });

  const sleepDeeply = () => {
    adb("shell", "dumpsys", "deviceidle", "force-idle", "deep");
    must(/IDLE/.test(adb("shell", "dumpsys", "deviceidle", "get", "deep")), "The phone did not fall asleep");
  };
  const wakeUp = () => adb("shell", "dumpsys", "deviceidle", "unforce");

  await step("Location continues when the phone sleeps with battery saving on", async () => {
    const from = new Date().toISOString();
    sleepDeeply();
    await sleep(150000);
    const whileAsleep = await times(from);
    wakeUp();
    await sleep(45000);
    const after = await times(from);
    console.log("     " + whileAsleep.length + " arrived while asleep, " + after.length + " after waking up, longest gap " + longestGap(after) + " s");
    must(whileAsleep.length >= 4, "Only " + whileAsleep.length + " places arrived while the phone was asleep");
    must(after.length >= 5 && longestGap(after) <= 60, "Places from the sleep are missing");
  });

  await step("A sleeping phone sends at once when the app may stay awake", async () => {
    adb("shell", "dumpsys", "deviceidle", "whitelist", "+" + app);
    must(staysAwake(), "The phone did not accept the battery setting");
    const from = new Date().toISOString();
    sleepDeeply();
    await sleep(120000);
    const whileAsleep = await times(from);
    wakeUp();
    console.log("     " + whileAsleep.length + " arrived while asleep, longest gap " + longestGap(whileAsleep) + " s");
    must(whileAsleep.length >= 4, "Only " + whileAsleep.length + " places arrived while the phone was asleep");
    adb("shell", "input", "keyevent", "224");
    adb("shell", "wm", "dismiss-keyguard");
  });

  await step("A break stops location, and it goes on by itself when he continues", async () => {
    openApp();
    await tap("Take Break", 90);
    await sleep(4000);
    must(!serviceIsOn(), "The location service is still on during the break");
    await none("during the break");
    await tap("Resume Work", 90);
    await more(1, "after the break");
    must(serviceIsOn(), "The location service did not start again after the break");
    adb("shell", "input", "keyevent", "3");
    await more(2, "in the background after the break");
  });

  await step("It stops when he stops it", async () => {
    openApp();
    await tap("Stop Location Proof", 90);
    await sleep(4000);
    must(!serviceIsOn(), "The location service is still on");
    await none("after he stopped it");
  });

  // ------------------------------------------------ closed during the work
  // Only notices that are shown now. The list also names channels and old notices.
  const notice = () => /NotificationRecord\(0x[0-9a-f]+: pkg=com\.kootha\.driver user=\S+ id=7318 /.test(adb("shell", "dumpsys", "notification", "--noredact"));
  async function tapTheNotice() {
    adb("shell", "cmd", "statusbar", "expand-notifications");
    for (let attempt = 0; attempt < 15; attempt += 1) {
      await sleep(1000);
      const shown = screen().find((node) => node.text === "Location has stopped");
      if (shown) { tapAt(shown); return; }
    }
    throw new Error("The notice cannot be tapped");
  }
  const switchLocationOff = () => adb("shell", "cmd", "location", "set-location-enabled", "false");
  async function sayYesToLocation() {
    let button;
    for (let second = 0; second < 90 && !button; second += 1) {
      await sleep(1000);
      button = screen().find((node) => /^(Turn on|OK)$/i.test(node.text));
    }
    must(button, "The phone did not ask to switch Location on: " + screen().map((node) => node.text).filter(Boolean).join(" | "));
    picture("switch-location-on");
    tapAt(button);
  }
  async function goesOnWithoutACode(reason) {
    await find((node) => node.text === "Stop Location Proof", "the open work, without typing the Work Code", 90);
    await find((node) => node.text.includes(reason), "why location stopped: " + reason, 60);
    picture("continued-" + reason.replaceAll(" ", "-"));
    await more(2, "after he opened it again");
    must(serviceIsOn(), "The location service did not start again");
    must(!notice(), "The notice is still shown");
    adb("shell", "input", "keyevent", "3");
    await more(3, "in the background after he opened it again");
  }

  await step("Swiping the app away stops location, and the phone says so", async () => {
    await tap("Start Location Proof");
    await more(1, "after starting again");
    adb("shell", "input", "keyevent", "3");
    await sleep(2000);
    const task = adb("shell", "dumpsys", "activity", "recents").match(/Task\{\S+ #(\d+) [^}]*com\.kootha\.driver/);
    must(task, "The app is not in the list of recent apps");
    adb("shell", "am", "stack", "remove", task[1]);
    for (let second = 0; second < 20 && !notice(); second += 1) await sleep(1000);
    must(notice(), "The driver was not told: " + adb("shell", "dumpsys", "notification", "--noredact").split("\n").filter((line) => line.includes("kootha")).slice(0, 12).join("\n"));
    must(!serviceIsOn(), "The location service is still on after swiping the app away");
    await none("after the app was swiped away");
  });

  await step("One tap on the notice continues the work", async () => {
    await tapTheNotice();
    await goesOnWithoutACode("swiped away");
  });

  await step("When the phone itself ends the app, the driver is told", async () => {
    adb("root");
    await sleep(3000);
    adb("wait-for-device");
    adb("reverse", "tcp:54321", "tcp:" + relayPort);
    const before = Date.now();
    adb("shell", "kill", "-9", adb("shell", "pidof", app).trim());
    while (Date.now() - before < 300000 && !notice()) await sleep(2000);
    must(notice(), "The driver was not told");
    console.log("     told after " + Math.round((Date.now() - before) / 1000) + " s");
    await none("after the phone ended the app");
  });

  await step("One tap continues the work again, also after Location was switched off meanwhile", async () => {
    switchLocationOff();
    await tapTheNotice();
    await sayYesToLocation();
    await goesOnWithoutACode("The phone closed it");
  });

  await step("When Location is switched off in the phone, he is told and one tap switches it on", async () => {
    await more(1, "before Location was switched off");
    const before = Date.now();
    switchLocationOff();
    while (Date.now() - before < 420000 && !notice()) await sleep(3000);
    must(notice(), "The driver was not told");
    console.log("     told after " + Math.round((Date.now() - before) / 1000) + " s");
    await tapTheNotice();
    await sayYesToLocation();
    await more(2, "after Location was switched on again");
    must(!notice(), "The notice is still shown");
    adb("shell", "input", "keyevent", "3");
    await more(2, "in the background after that");
  });

  await step("After the phone was restarted, the driver is told", async () => {
    adb("reboot");
    await sleep(15000);
    adb("wait-for-device");
    while (adb("shell", "getprop", "sys.boot_completed").trim() !== "1") await sleep(3000);
    adb("shell", "input", "keyevent", "82");
    adb("shell", "wm", "dismiss-keyguard");
    adb("reverse", "tcp:54321", "tcp:" + relayPort);
    const end = Date.now() + 300000;
    while (Date.now() < end && !notice()) await sleep(3000);
    must(notice(), "The driver was not told");
    await settle();
    adb("shell", "dumpsys", "battery", "unplug");
    await tapTheNotice();
    await goesOnWithoutACode("switched off or restarted");
  });

  await step("The login is not kept after he leaves the work", async () => {
    openApp();
    await tap("Use a different Work Code", 90);
    await sleep(3000);
    must(!serviceIsOn(), "The location service is still on");
    adb("shell", "am", "force-stop", app);
    openApp();
    await find((node) => node.text === "Open Assigned Work", "Open Assigned Work", 90);
    await sleep(10000);
    must(!screen().some((node) => node.text === "Stop Location Proof"), "The work opened again by itself");
    must(!notice(), "A notice came although he left the work himself");
    await none("after he left the work");
  });
  console.log("\nPhone background check passed.");
} catch (error) {
  failed = true;
  console.error("\nFAILED: " + error.message);
  try { picture("failed"); } catch { /* no picture then */ }
  try {
    console.error("On the screen: " + screen().map((node) => node.text).filter(Boolean).join(" | ").slice(0, 600));
    console.error(adb("logcat", "-d", "-v", "time").split("\n").filter((line) => /ReactNativeJS|TaskService|LocationTask|AndroidRuntime: FATAL|E\/AndroidRuntime|kootha|(Killing|Start proc|died).*gms.persistent|Killing.*anr/.test(line) && !/NodeInfoDumper|WindowManager/.test(line)).slice(-150).map((line) => line.slice(0, 220)).join("\n"));
  } catch { /* nor a log */ }
} finally {
  moving = false;
  process.exit(failed ? 1 : 0);
}
