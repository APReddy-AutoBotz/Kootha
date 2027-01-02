import { PermissionsAndroid, Platform } from "react-native";
import * as IntentLauncher from "expo-intent-launcher";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { phone } from "./phone";

// Keeps location coming while the driver takes a call, uses another app or locks
// the phone. Android allows this because a notice stays visible the whole time
// (a "foreground service"), so the app never asks for background location.
const taskName = "kootha-work-location";
const everyMs = 20000;

let onLocations: ((positions: Location.LocationObject[]) => void) | null = null;
// Times already passed on. Android sometimes hands over the same place twice.
const seen = new Set<number>();
// Starts and stops run one after the other, so a quick stop cannot be overtaken.
let queue: Promise<unknown> = Promise.resolve();

TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(taskName, async ({ data }) => {
  // Nobody is listening: the app was closed. Nothing may be collected then, but the
  // driver should know. After a normal stop this shows nothing.
  if (!onLocations) {
    phone?.locationWasClosed();
    return stopUpdates();
  }
  phone?.locationArrived();
  // A sleeping phone holds places back and then hands over many at once. All count.
  const fresh = (data?.locations ?? []).filter(({ timestamp }) => !seen.has(timestamp) && seen.add(timestamp));
  if (fresh.length > 0) onLocations(fresh.sort((a, b) => a.timestamp - b.timestamp));
});

async function stopUpdates() {
  if (await Location.hasStartedLocationUpdatesAsync(taskName).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(taskName).catch(() => undefined);
  }
}

let askedAt = 0;
let accuracyAsked = false;

/**
 * Asks to switch on Location when it is off in the phone itself. At the start Google
 * may also offer its Location Accuracy: only once, because GPS alone is enough.
 * Answers whether Location is on now.
 */
export async function askToSwitchOnLocation(atStart = false): Promise<boolean> {
  const isOn = () => Location.hasServicesEnabledAsync().catch(() => true);
  // The question hides the app for a moment. That must not bring the next question.
  const mayAsk = atStart ? !accuracyAsked || !(await isOn()) : Date.now() - askedAt > 60000 && !(await isOn());
  if (mayAsk) {
    if (atStart) accuracyAsked = true;
    askedAt = Date.now();
    await Location.enableNetworkProviderAsync().catch(() => undefined);
    askedAt = Date.now();
  }
  return isOn();
}

/**
 * Asks once to leave this app out of battery saving, so a locked phone sends each
 * place at once. Android shows nothing when it is already allowed. A "no" is fine:
 * the places then arrive later, together.
 */
export async function askToStayAwake(): Promise<void> {
  if (Platform.OS !== "android") return;
  await IntentLauncher.startActivityAsync("android.settings.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", { data: "package:com.kootha.driver" }).catch(() => undefined);
}

type Notice = { title: string; body: string };

/** Must be called while the app is on the screen. Answers false when the phone refuses. */
export function keepLocationOn(notice: Notice, closedNotice: Notice, listener: (positions: Location.LocationObject[]) => void): Promise<boolean> {
  onLocations = listener;
  seen.clear();
  const started = queue.then(async () => {
    if (onLocations !== listener) return false;
    // Without this the notice is hidden on newer phones, but location still works.
    if (Platform.OS === "android" && Number(Platform.Version) >= 33) {
      await PermissionsAndroid.request("android.permission.POST_NOTIFICATIONS").catch(() => undefined);
    }
    if (onLocations !== listener) return false;
    phone?.watchLocation(closedNotice.title, closedNotice.body);
    await Location.startLocationUpdatesAsync(taskName, {
      accuracy: Location.Accuracy.High,
      timeInterval: everyMs,
      distanceInterval: 0,
      foregroundService: { notificationTitle: notice.title, notificationBody: notice.body, notificationColor: "#b83f12", killServiceOnDestroy: true }
    });
    return true;
  }).catch(() => {
    // The phone refuses when the driver has already gone to another app. Tell him.
    if (onLocations === listener) phone?.locationDidNotStart();
    return false;
  });
  queue = started;
  return started;
}

/** `appClosed` means nobody asked for it: the app's screen was removed during work. */
export function stopKeepingLocationOn(appClosed = false): Promise<void> {
  onLocations = null;
  if (appClosed) phone?.locationWasClosed();
  else phone?.stopWatching();
  const stopped = queue.then(stopUpdates).catch(() => undefined);
  queue = stopped;
  return stopped;
}
