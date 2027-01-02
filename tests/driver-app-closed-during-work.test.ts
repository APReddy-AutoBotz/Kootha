import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { getAppLabel, getClosingCause, getStopCause, getStopMessage } from "../apps/driver/src/closings";

const store = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => store.value,
  setItemAsync: async (_key: string, value: string) => { store.value = value; },
  deleteItemAsync: async () => { store.value = null; },
}));
import { forgetOpenWork, keepOpenWork, readOpenWork } from "../apps/driver/src/openWork";

const at = Date.parse("2027-01-02T05:00:00Z");

describe("driver app closed during work", () => {
  it("names why Android ended the app", () => {
    expect(getClosingCause({ reason: 10, details: "remove task" })).toBe("swiped");
    expect(getClosingCause({ reason: 10, details: "stop com.kootha.driver by user request" })).toBe("stopped");
    expect(getClosingCause({ reason: 2, details: "" })).toBe("phone");
    expect(getClosingCause({ reason: 4, details: "" })).toBe("error");
    expect(getClosingCause({ reason: 16, details: "" })).toBe("other");
  });

  it("picks the end that stopped the work, not a later one", () => {
    const closings = [
      { at: at + 120_000, reason: 13, details: "empty for 60s" },
      { at: at + 20_000, reason: 4, details: "crash" },
      { at: at - 3_600_000, reason: 10, details: "remove task" },
    ];
    expect(getStopCause({ by: "process", arrivedAt: at, at: at + 60_000 }, closings)).toBe("error");
    expect(getStopCause({ by: "process", arrivedAt: at, at: at + 60_000 }, [])).toBe("phone");
    expect(getStopCause({ by: "screen", arrivedAt: at, at: at + 60_000 }, closings)).toBe("swiped");
    expect(getStopCause({ by: "start", arrivedAt: at, at: at + 60_000 }, closings)).toBe("other");
    expect(getStopCause({ by: "update", arrivedAt: at, at: at + 60_000 }, closings)).toBe("other");
    expect(getStopCause({ by: "restart", arrivedAt: at, at: at + 60_000 }, closings)).toBe("restart");
  });

  it("explains it in English and Telugu", () => {
    for (const cause of ["swiped", "stopped", "phone", "restart", "error", "other"] as const) {
      expect(getStopMessage(cause, "10:29 AM", "en")).toContain("location stopped at 10:29 AM.");
      expect(getStopMessage(cause, "10:29 AM", "te")).toMatch(/10:29 AM.*[\u0C00-\u0C7F]/);
    }
  });

  it("labels requests with the version and recent closings only", () => {
    const old = { at: at - 72 * 3_600_000, reason: 4, details: "" };
    expect(getAppLabel("1.2.2", "14", [{ at, reason: 10, details: "remove task" }, old], at + 1000)).toBe("KoothaDriver/1.2.2 (Android 14; closed 01-02T05:00Z 10 swiped)");
    expect(getAppLabel("1.2.2", "14", [], at)).toBe("KoothaDriver/1.2.2 (Android 14)");
  });

  it("limits every request in the Android part, because the app's timers stand still in the background", () => {
    const code = readFileSync("apps/driver/modules/kootha-phone/android/src/main/java/com/kootha/phone/KoothaPhonePackage.kt", "utf8");
    for (const limit of ["connectTimeout", "readTimeout", "writeTimeout", "withReadTimeout"]) expect(code).toMatch(new RegExp(limit + "\\([1-9]"));
  });

  it("takes each place directly while the app runs, not through Android's job scheduler", () => {
    const version = (JSON.parse(readFileSync("node_modules/expo-location/package.json", "utf8")) as { version: string }).version;
    const patch = readFileSync("patches/expo-location@" + version + ".patch", "utf8");
    expect(patch).toMatch(/^\+ +if \(mService != null\) \{\n\+ +executeTaskWithLocationBundles\(fresh\)/m);
  });

  it("opens only today's work again, and forgets everything else", async () => {
    await keepOpenWork({ mobileNumber: "9000000000", workCode: "FAKE00", workDate: "2027-01-02" });
    expect(await readOpenWork("2027-01-02")).toEqual({ mobileNumber: "9000000000", workCode: "FAKE00", workDate: "2027-01-02" });
    expect(await readOpenWork("2027-01-03")).toBeNull();
    expect(store.value).toBeNull();
    store.value = "{broken";
    expect(await readOpenWork("2027-01-02")).toBeNull();
    await keepOpenWork({ mobileNumber: "9000000000", workCode: "FAKE00", workDate: "2027-01-02" });
    await forgetOpenWork();
    expect(store.value).toBeNull();
  });
});
