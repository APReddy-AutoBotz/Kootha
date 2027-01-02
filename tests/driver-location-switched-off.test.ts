import { beforeEach, describe, expect, it, vi } from "vitest";

const location = vi.hoisted(() => ({ hasServicesEnabledAsync: vi.fn(), enableNetworkProviderAsync: vi.fn() }));
vi.mock("expo-location", () => location);
vi.mock("expo-intent-launcher", () => ({}));
vi.mock("expo-task-manager", () => ({ defineTask: () => undefined }));
vi.mock("react-native", () => ({ PermissionsAndroid: {}, Platform: { OS: "android", Version: 36 } }));
vi.mock("../apps/driver/src/phone", () => ({ phone: null }));

let isOn = true;
const asked = location.enableNetworkProviderAsync;
async function openTheApp() {
  vi.resetModules();
  return (await import("../apps/driver/src/keepLocationOn")).askToSwitchOnLocation;
}

describe("Location in the phone's own settings", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    isOn = true;
    asked.mockReset().mockRejectedValue(new Error("The driver said no"));
    location.hasServicesEnabledAsync.mockReset().mockImplementation(async () => isOn);
  });

  it("offers Google's better accuracy only once, and a no is fine", async () => {
    const ask = await openTheApp();
    expect(await ask(true)).toBe(true);
    expect(await ask(true)).toBe(true);
    expect(asked).toHaveBeenCalledOnce();
  });

  it("asks at every start while Location is off, and says when it stays off", async () => {
    isOn = false;
    const ask = await openTheApp();
    expect(await ask(true)).toBe(false);
    asked.mockImplementation(async () => { isOn = true; });
    expect(await ask(true)).toBe(true);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("asks when the driver comes back to the app only if Location is off", async () => {
    const ask = await openTheApp();
    expect(await ask()).toBe(true);
    expect(asked).not.toHaveBeenCalled();
    isOn = false;
    expect(await ask()).toBe(false);
    expect(asked).toHaveBeenCalledOnce();
  });

  it("does not ask again only because the question itself hid the app", async () => {
    isOn = false;
    const ask = await openTheApp();
    await ask();
    expect(await ask()).toBe(false);
    expect(asked).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(61_000);
    await ask();
    expect(asked).toHaveBeenCalledTimes(2);
  });
});
