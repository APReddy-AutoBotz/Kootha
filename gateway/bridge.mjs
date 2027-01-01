// Kootha GPS bridge.
//
// GPS devices talk to Traccar in their own language. Traccar hands every
// position to this small program, which rewrites it into the form Kootha
// accepts and sends it in small batches, signed with that device's own key.
//
// Positions are written to disk before Traccar gets its answer, so an internet
// break or a restart loses nothing. Kootha keeps a location only while a job is
// running; the bridge drops anything older than a day.
//
// No packages are needed: node bridge.mjs

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

const KNOTS_TO_METRES_A_SECOND = 0.514444;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_WAITING = 20000;
const MAX_BODY_BYTES = 256 * 1024;

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const round = (value, places) => Number(value.toFixed(places));

/** Turns one Traccar position into one Kootha event. Returns null when there is nothing usable in it. */
export function toKoothaEvent(body) {
  const position = body?.position;
  const imei = String(body?.device?.uniqueId ?? "");
  const capturedMs = Date.parse(position?.fixTime ?? position?.deviceTime ?? "");
  if (!position || !/^\d{15}$/.test(imei) || !Number.isFinite(capturedMs)) return null;
  const attributes = position.attributes ?? {};

  // Without a satellite fix the device repeats its last known place. That is not where the van is now.
  const placed = position.valid === true && position.outdated !== true
    && finite(position.latitude) && finite(position.longitude)
    && Math.abs(position.latitude) <= 90 && Math.abs(position.longitude) <= 180
    && !(position.latitude === 0 && position.longitude === 0);
  // A repeated place carries its old time. The device is alive now, so use the time it was sent.
  const deviceMs = Date.parse(position.deviceTime ?? "");
  const at = placed || !Number.isFinite(deviceMs) ? capturedMs : deviceMs;

  const event = { capturedAt: new Date(at).toISOString() };
  if (placed) {
    event.position = { latitude: round(position.latitude, 7), longitude: round(position.longitude, 7) };
    if (finite(position.altitude) && position.altitude >= -1000 && position.altitude <= 20000) event.position.altitudeMeters = round(position.altitude, 1);
    if (finite(position.accuracy) && position.accuracy > 0 && position.accuracy <= 100000) event.position.accuracyMeters = round(position.accuracy, 1);
    if (finite(position.speed) && position.speed >= 0 && position.speed < 380) event.position.speedMetersPerSecond = round(position.speed * KNOTS_TO_METRES_A_SECOND, 2);
    if (finite(position.course) && position.course >= 0 && position.course <= 360) event.position.headingDegrees = round(position.course, 1);
    if (Number.isInteger(attributes.sat) && attributes.sat >= 0 && attributes.sat <= 256) event.position.satellites = attributes.sat;
  }

  // "No fix" is not reported as a health value: Kootha would then treat the
  // device as faulty and stop accepting it, just because the van is under a roof.
  event.health = { heartbeat: true };
  if (placed) event.health.gpsFix = "three_dimensional";
  if (finite(attributes.batteryLevel) && attributes.batteryLevel >= 0 && attributes.batteryLevel <= 100) event.health.batteryPercent = round(attributes.batteryLevel, 0);
  if (finite(attributes.power)) event.health.externalPower = attributes.power > 6;
  const observations = [];
  if (typeof attributes.ignition === "boolean") observations.push({ metric: "ignition", value: attributes.ignition, unit: "boolean" });
  // Digital input 1 is wired to the loudspeaker amplifier's power (see README).
  if (typeof attributes.in1 === "boolean") observations.push({ metric: "loudspeaker_power", value: attributes.in1, unit: "boolean" });
  if (observations.length > 0) event.observations = observations;

  // The same reading sent twice gets the same id, so Kootha counts it once.
  event.clientEventId = at + "-" + createHash("sha256").update(JSON.stringify(event)).digest("hex").slice(0, 16);
  return { imei, at, event };
}

export function createBridge({ url, devicesFile, dataDir, sendEverySeconds = 20, idleEverySeconds = 100, batchSize = 15, log = console.log, now = Date.now, request = fetch }) {
  const endpoint = new URL("/api/telemetry/v1", url).toString();
  mkdirSync(dataDir, { recursive: true });
  const states = new Map();
  let keys = {};
  let keysReadAt = -1;
  let stopped = false;

  // Read again whenever the file changes, so a new van needs no restart.
  function readKeys() {
    try {
      const changed = statSync(devicesFile).mtimeMs;
      if (changed === keysReadAt) return;
      const parsed = JSON.parse(readFileSync(devicesFile, "utf8"));
      const next = {};
      for (const [imei, key] of Object.entries(parsed)) {
        if (/^\d{15}$/.test(imei) && typeof key === "string" && /^kt1\.[\w-]+\.[\w-]+\.[\w-]{43,128}$/.test(key.trim())) next[imei] = key.trim();
        else log("devices file: the entry for ..." + imei.slice(-4) + " is not valid and is ignored");
      }
      keys = next;
      keysReadAt = changed;
      log("devices file: " + Object.keys(keys).length + " device(s)");
      for (const state of states.values()) { state.waitUntil = 0; state.failures = 0; }
    } catch (error) {
      log("devices file could not be read: " + error.message);
    }
  }

  const queueFile = (imei) => path.join(dataDir, imei + ".jsonl");

  function stateFor(imei) {
    let state = states.get(imei);
    if (state) return state;
    state = { waiting: [], recent: new Set(), waitUntil: 0, failures: 0, batch: batchSize, idle: false, lastSentAt: 0, busy: false };
    if (existsSync(queueFile(imei))) {
      for (const line of readFileSync(queueFile(imei), "utf8").split("\n")) {
        try { if (line) state.waiting.push(JSON.parse(line)); } catch { /* half a line, left by a power cut */ }
      }
      // Write the file clean, so the next reading does not land on that half line.
      saveQueue(imei, state);
    }
    for (const item of state.waiting) state.recent.add(item.event.clientEventId);
    states.set(imei, state);
    return state;
  }

  function saveQueue(imei, state) {
    const file = queueFile(imei);
    writeFileSync(file + ".new", state.waiting.map((item) => JSON.stringify(item) + "\n").join(""));
    renameSync(file + ".new", file);
  }

  function receive(body) {
    const converted = toKoothaEvent(body);
    if (!converted) return "ignored";
    const { imei, at, event } = converted;
    if (!keys[imei]) return "unknown";
    if (at > now() + 5 * 60 * 1000 || at < now() - DAY_MS) return "ignored";
    const state = stateFor(imei);
    if (state.recent.has(event.clientEventId)) return "repeated";
    const item = { at, event };
    appendFileSync(queueFile(imei), JSON.stringify(item) + "\n");
    state.waiting.push(item);
    state.recent.add(event.clientEventId);
    if (state.recent.size > 5000) state.recent = new Set([...state.recent].slice(-2500));
    if (state.waiting.length > MAX_WAITING) { state.waiting.splice(0, state.waiting.length - MAX_WAITING); saveQueue(imei, state); }
    return "saved";
  }

  function pause(state, seconds, reason, imei) {
    state.failures += 1;
    state.waitUntil = now() + seconds * 1000;
    log("..." + imei.slice(-4) + ": " + reason + ". Trying again in " + seconds + " s, " + state.waiting.length + " waiting");
  }

  async function sendOne(imei, state) {
    if (!keys[imei] || state.busy || now() < state.waitUntil) return;
    const every = (state.idle ? idleEverySeconds : sendEverySeconds) * 1000;
    if (now() - state.lastSentAt < every && state.waiting.length < state.batch) return;
    const fresh = state.waiting.filter((item) => item.at >= now() - DAY_MS);
    if (fresh.length !== state.waiting.length) { state.waiting = fresh; saveQueue(imei, state); }
    if (state.waiting.length === 0) return;

    state.busy = true;
    state.lastSentAt = now();
    const batch = state.waiting.slice(0, state.batch);
    const backoff = Math.min(300, 5 * 2 ** state.failures);
    try {
      const response = await request(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + keys[imei] },
        body: JSON.stringify({ contractVersion: "1", events: batch.map((item) => item.event) }),
        signal: AbortSignal.timeout(20000),
      });
      const answer = await response.json().catch(() => ({}));
      if (response.status === 202) {
        const again = new Set((answer.results ?? []).filter((result) => result.retryable).map((result) => result.clientEventId));
        const done = new Set(batch.filter((item) => !again.has(item.event.clientEventId)));
        state.waiting = state.waiting.filter((item) => !done.has(item));
        saveQueue(imei, state);
        state.failures = 0;
        state.batch = batchSize;
        const kept = (answer.results ?? []).filter((result) => result.disposition === "accepted_live" || result.disposition === "accepted_delayed").length;
        // With no job running, Kootha keeps no location. Ask less often until it does.
        state.idle = kept === 0;
        log("..." + imei.slice(-4) + ": sent " + batch.length + ", " + kept + " location(s) kept, " + state.waiting.length + " waiting");
        if (again.size > 0) pause(state, backoff, "Kootha asked to repeat some", imei);
      } else if (response.status === 401) {
        pause(state, 300, "the key was not accepted. Make a new key in Kootha admin and put it in the devices file", imei);
      } else if (response.status === 429) {
        pause(state, Math.min(300, Math.max(5, Number(response.headers.get("retry-after")) || 60)), "Kootha asked to slow down", imei);
      } else if (response.status === 400 || response.status === 413) {
        // One bad reading must not hold up the rest: narrow it down, then drop it.
        if (batch.length > 1) { state.batch = Math.max(1, Math.floor(batch.length / 2)); state.lastSentAt = 0; }
        else { state.waiting.shift(); saveQueue(imei, state); state.batch = batchSize; log("..." + imei.slice(-4) + ": one reading was refused and dropped"); }
      } else {
        // A slow answer can mean the batch is too big for one request.
        state.batch = Math.max(1, Math.floor(state.batch / 2));
        pause(state, backoff, answer.reasonCode === "temporarily_unavailable" ? "Kootha is not ready to receive (switched off, or busy)" : "answer " + response.status, imei);
      }
    } catch (error) {
      pause(state, backoff, "no connection to Kootha (" + error.name + ")", imei);
    } finally {
      state.busy = false;
    }
  }

  async function sendDue() {
    readKeys();
    await Promise.all([...states].map(([imei, state]) => sendOne(imei, state)));
  }

  readKeys();
  for (const file of readdirSync(dataDir)) if (/^\d{15}\.jsonl$/.test(file)) stateFor(file.slice(0, 15));

  const unknownSeen = new Set();
  const server = createServer((incoming, outgoing) => {
    if (incoming.method === "GET" && incoming.url === "/health") return void outgoing.writeHead(200).end("ok");
    if (incoming.method !== "POST") return void outgoing.writeHead(405).end();
    const chunks = [];
    let size = 0;
    incoming.on("data", (chunk) => { size += chunk.length; if (size > MAX_BODY_BYTES) incoming.destroy(); else chunks.push(chunk); });
    incoming.on("error", () => {});
    incoming.on("end", () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const result = receive(body);
        const imei = String(body?.device?.uniqueId ?? "");
        if (result === "unknown" && !unknownSeen.has(imei) && unknownSeen.size < 1000) {
          unknownSeen.add(imei);
          log("a device that is not in the devices file is sending: ..." + imei.slice(-4));
        }
        outgoing.writeHead(200).end();
      } catch (error) {
        // Traccar keeps the reading and tries again.
        log("could not save a reading: " + error.message);
        outgoing.writeHead(500).end();
      }
    });
  });

  const timer = setInterval(() => { if (!stopped) void sendDue(); }, 1000);
  return {
    server, receive, sendDue,
    waiting: (imei) => states.get(imei)?.waiting.length ?? 0,
    stop: () => { stopped = true; clearInterval(timer); server.close(); },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.KOOTHA_URL ?? "";
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url)) {
    console.error("Set KOOTHA_URL to the Kootha website address, starting with https://");
    process.exit(2);
  }
  const bridge = createBridge({
    url,
    devicesFile: process.env.DEVICES_FILE ?? "./devices.json",
    dataDir: process.env.DATA_DIR ?? "./data",
    sendEverySeconds: Number(process.env.SEND_EVERY_SECONDS) || 20,
    idleEverySeconds: Number(process.env.IDLE_EVERY_SECONDS) || 100,
    log: (text) => console.log(new Date().toISOString() + " " + text),
  });
  bridge.server.listen(Number(process.env.PORT) || 8090, process.env.HOST ?? "0.0.0.0");
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { bridge.stop(); process.exit(0); });
}
