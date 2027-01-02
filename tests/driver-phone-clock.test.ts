import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { inServerTime, learnServerTime, serverNow } from "../apps/driver/src/phoneClock";

const real = Date.parse("2027-01-02T10:00:00Z");
const minute = 60_000;
/** One answer from the server, to a phone whose clock is this much off. */
function phoneWith(clockError: number, answerTakes = 400) {
  const now = real + clockError;
  learnServerTime(new Date(real).toUTCString(), now - answerTakes, now);
  return now;
}
const off = (place: { timestamp: number } | undefined, expected: number) => Math.abs(place!.timestamp - expected);

describe("a phone with a wrong clock", () => {
  it.each([[10 * minute], [-3 * minute], [-25_000], [26 * 60 * minute]])("gives places the right time when it is %i ms off", (error) => {
    const now = phoneWith(error);
    expect(Math.abs(serverNow(now) - real)).toBeLessThan(1000);
    const places = [{ timestamp: now - 15 * minute, id: "old" }, { timestamp: now - 1000, id: "new" }];
    const [old, fresh] = inServerTime(places, now);
    expect(off(old, real - 15 * minute)).toBeLessThan(1000);
    expect(off(fresh, real - 1000)).toBeLessThan(1000);
    expect(fresh).toMatchObject({ id: "new" });
  });

  it("does not change a place that already has the time of the satellites", () => {
    const now = phoneWith(10 * minute);
    const places = [{ timestamp: real - 21_000 }, { timestamp: real - 1000 }];
    expect(inServerTime(places, now)).toEqual(places);
  });

  it("changes nothing when the clock is right, and learns when it was corrected", () => {
    phoneWith(10 * minute);
    const now = phoneWith(1500);
    const places = [{ timestamp: now - 1000 }];
    expect(inServerTime(places, now)).toBe(places);
    expect(serverNow(now)).toBe(now);
    expect(inServerTime([], now)).toEqual([]);
  });

  it("does not learn from a slow answer or from one without a time", () => {
    phoneWith(0);
    phoneWith(10 * minute, 9000);
    learnServerTime(null, 0, 10);
    learnServerTime("no time", 0, 10);
    expect(serverNow(real)).toBe(real);
  });

  it("knows the server's words for a place outside the work time", () => {
    const words = readFileSync("apps/driver/App.tsx", "utf8").match(/const placeOutsideWorkTime = "([^"]+)";/)![1];
    const sql = readFileSync("supabase/migrations/20260823154500_m29_phone_permission_missing_rpc_ambiguity_closure.sql", "utf8");
    expect(sql).toContain("raise exception '" + words + "' using errcode = '22000'");
  });
});
