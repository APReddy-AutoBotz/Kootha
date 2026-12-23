import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBridge, toKoothaEvent } from "../gateway/bridge.mjs";
import { alongLoop, encodeRecords } from "../gateway/simulator.mjs";
import { GenericHttpTelemetryAdapterV1 } from "../netlify/functions/_telemetry/generic-http-adapter";
import { describeAge, describeLoudspeaker, describeVan } from "../packages/shared/src/liveMap";
import type { LiveVan } from "../packages/shared/src/liveMap";

const imei = "350000000000001";
const key = "kt1.R1BTLTE.azE." + "s".repeat(43);
const noon = Date.parse("2026-12-24T06:30:00.000Z");
const reading = (at = noon, change: Record<string, unknown> = {}, attributes: Record<string, unknown> = {}) => ({
  position: {
    fixTime: new Date(at).toISOString().replace("Z", "+00:00"), deviceTime: new Date(at).toISOString(), valid: true, outdated: false,
    latitude: 15.5057, longitude: 80.0499, altitude: 12, speed: 10, course: 90, accuracy: 0,
    attributes: { sat: 9, ignition: true, power: 13.6, batteryLevel: 90, rssi: 4, ...attributes }, ...change
  },
  device: { uniqueId: imei }
});

describe("turning a Traccar reading into a Kootha event", () => {
  it("makes an event the Kootha receiver accepts", () => {
    const converted = toKoothaEvent(reading())!;
    const adapter = new GenericHttpTelemetryAdapterV1();
    const result = adapter.normalize(converted.event, { authenticatedDeviceExternalId: "GPS-1", authenticationMethod: "bearer_digest", credentialKeyId: "k1" } as never, new Date(noon + 2000).toISOString());
    expect(result.ok).toBe(true);
    expect(converted.event.position).toMatchObject({ latitude: 15.5057, longitude: 80.0499, headingDegrees: 90, satellites: 9 });
    expect(converted.event.position!.speedMetersPerSecond).toBeCloseTo(5.14, 2);
    expect(converted.event.position).not.toHaveProperty("accuracyMeters");
  });

  it("reports the loudspeaker input only when the device sends it", () => {
    expect(toKoothaEvent(reading(noon, {}, { in1: true }))!.event.observations).toContainEqual({ metric: "loudspeaker_power", value: true, unit: "boolean" });
    expect(JSON.stringify(toKoothaEvent(reading())!.event)).not.toContain("loudspeaker");
    const result = new GenericHttpTelemetryAdapterV1().normalize(toKoothaEvent(reading(noon, {}, { in1: false }))!.event, { authenticatedDeviceExternalId: "GPS-1", authenticationMethod: "bearer_digest", credentialKeyId: "k1" } as never, new Date(noon + 2000).toISOString());
    expect(JSON.stringify(result)).toContain('"metric":"loudspeaker_power","value":false');
  });

  it("never passes on an old or empty place as if the van were there", () => {
    for (const change of [{ valid: false }, { outdated: true }, { latitude: 0, longitude: 0 }]) {
      const { event } = toKoothaEvent(reading(noon, change))!;
      expect(event.position).toBeUndefined();
      expect(event.health.heartbeat).toBe(true);
      // Kootha would shut out a device that reports no fix.
      expect(event.health.gpsFix).toBeUndefined();
    }
  });

  it("ignores readings with no usable device or time", () => {
    expect(toKoothaEvent({ ...reading(), device: { uniqueId: "abc" } })).toBeNull();
    expect(toKoothaEvent(reading(noon, { fixTime: "x", deviceTime: "x" }))).toBeNull();
    expect(toKoothaEvent(null)).toBeNull();
  });
});

describe("the bridge", () => {
  let folder = "";
  let clock = noon;
  let answers: (() => Response | Promise<Response>)[] = [];
  let sent: { events: { clientEventId: string }[]; authorization: string }[] = [];
  let bridges: ReturnType<typeof createBridge>[] = [];
  const accept = (disposition = "accepted_live") => new Response(JSON.stringify({ results: sent[sent.length - 1].events.map((event) => ({ clientEventId: event.clientEventId, disposition, retryable: false })) }), { status: 202 });
  const start = () => {
    const bridge = createBridge({
      url: "https://kootha.test", devicesFile: path.join(folder, "devices.json"), dataDir: path.join(folder, "data"), log: () => undefined, now: () => clock,
      request: async (_url: string, init: RequestInit) => {
        sent.push({ events: JSON.parse(String(init.body)).events, authorization: (init.headers as Record<string, string>).authorization });
        return (answers.shift() ?? accept)();
      }
    } as never);
    bridges.push(bridge);
    return bridge;
  };
  beforeEach(() => {
    folder = mkdtempSync(path.join(os.tmpdir(), "bridge-"));
    writeFileSync(path.join(folder, "devices.json"), JSON.stringify({ [imei]: key }));
    clock = noon; answers = []; sent = []; bridges = [];
  });
  afterEach(() => bridges.forEach((bridge) => bridge.stop()));

  it("sends a device's readings with its own key, each one once", async () => {
    const bridge = start();
    expect(bridge.receive(reading())).toBe("saved");
    expect(bridge.receive(reading())).toBe("repeated");
    await bridge.sendDue();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ authorization: "Bearer " + key });
    expect(sent[0].events).toHaveLength(1);
    expect(bridge.waiting(imei)).toBe(0);
  });

  it("does not keep or send readings from a device it does not know", async () => {
    const bridge = start();
    expect(bridge.receive({ ...reading(), device: { uniqueId: "350000000000099" } })).toBe("unknown");
    await bridge.sendDue();
    expect(sent).toHaveLength(0);
  });

  it("keeps everything through an internet break and a restart", async () => {
    let bridge = start();
    answers = [() => { throw new TypeError("no internet"); }];
    for (let index = 0; index < 4; index += 1) bridge.receive(reading(noon + index * 1000));
    await bridge.sendDue();
    expect(bridge.waiting(imei)).toBe(4);
    bridge.stop();
    bridge = start();
    expect(bridge.waiting(imei)).toBe(4);
    await bridge.sendDue();
    expect(sent[1].events).toHaveLength(4);
    expect(bridge.waiting(imei)).toBe(0);
    expect(readFileSync(path.join(folder, "data", imei + ".jsonl"), "utf8")).toBe("");
  });

  it("does not lose a reading saved after a power cut left half a line", () => {
    start().stop();
    const file = path.join(folder, "data", imei + ".jsonl");
    writeFileSync(file, '{"at":17665');
    const bridge = start();
    expect(bridge.receive(reading())).toBe("saved");
    bridge.stop();
    expect(start().waiting(imei)).toBe(1);
  });

  it("drops one bad reading instead of holding up the good ones", async () => {
    const bridge = start();
    for (let index = 0; index < 3; index += 1) bridge.receive(reading(noon + index * 1000));
    const bad = () => sent[sent.length - 1].events[0].clientEventId.startsWith(String(noon) + "-") ? new Response("{}", { status: 400 }) : accept();
    answers = [bad, bad, bad, bad, bad];
    for (let index = 0; index < 5; index += 1) { await bridge.sendDue(); clock += 21000; }
    expect(bridge.waiting(imei)).toBe(0);
    expect(new Set(sent.flatMap((item) => item.events.map((event) => event.clientEventId))).size).toBe(3);
  });

  it("asks less often while no job is running, and drops readings older than a day", async () => {
    const bridge = start();
    answers = [() => accept("health_only")];
    bridge.receive(reading());
    await bridge.sendDue();
    clock += 30000;
    bridge.receive(reading(clock));
    await bridge.sendDue();
    expect(sent).toHaveLength(1);
    clock += 80000;
    await bridge.sendDue();
    expect(sent).toHaveLength(2);
    expect(bridge.receive(reading(clock - 25 * 3600 * 1000))).toBe("ignored");
  });
});

describe("the pretend FMC130", () => {
  it("makes the packet from Teltonika's own Codec 8 example rules: length, count and checksum", () => {
    const packet = encodeRecords([{ at: noon, ...alongLoop(0), speedKmh: 36 }]);
    expect(packet.readUInt32BE(0)).toBe(0);
    expect(packet.readUInt32BE(4)).toBe(packet.length - 12);
    expect(packet[8]).toBe(8);
    expect(packet[9]).toBe(1);
    expect(packet[packet.length - 5]).toBe(1);
  });
});

describe("what the live map says about a van", () => {
  const van = (change: Partial<LiveVan>): LiveVan => ({ dayId: "d", adWorkId: "w", businessName: "Fake", town: null, status: "running", startedAt: null, driverName: null, vehicleNumber: null, phoneSeenAt: null, deviceSeenAt: null, loudspeaker: null, path: [], areas: [], last: { at: new Date(noon).toISOString(), lat: 1, lng: 1, source: "device", speedKmh: 20, heading: 0 }, ...change });
  it("does not call a van moving when its last place is old", () => {
    expect(describeVan(van({}), noon + 20000)).toEqual({ state: "moving", text: "Moving, 20 km/h, just now" });
    expect(describeVan(van({}), noon + 12 * 60000).state).toBe("quiet");
    expect(describeVan(van({ status: "on_break" }), noon + 12 * 60000).text).toBe("On a break. Last seen 12 min ago");
    expect(describeVan(van({ last: null }), noon).state).toBe("none");
  });

  it("speaks about the loudspeaker only while the reading is fresh and work is running", () => {
    const loudspeaker = { on: true, at: new Date(noon).toISOString(), onSeconds: 4500, knownSeconds: 5000 };
    expect(describeLoudspeaker(van({ loudspeaker }), noon)).toEqual({ on: true, text: "Loudspeaker on, 1 hour 15 min today" });
    expect(describeLoudspeaker(van({ loudspeaker: { ...loudspeaker, on: false } }), noon)?.text).toBe("Loudspeaker off, was on for 1 hour 15 min today");
    expect(describeLoudspeaker(van({ loudspeaker }), noon + 12 * 60000)).toBeNull();
    expect(describeLoudspeaker(van({ loudspeaker, status: "on_break" }), noon)).toBeNull();
    expect(describeLoudspeaker(van({}), noon)).toBeNull();
  });
  it("writes ages plainly", () => {
    expect(describeAge(new Date(noon).toISOString(), noon + 3 * 3600000 + 5 * 60000)).toBe("3 h 5 min ago");
  });
});
