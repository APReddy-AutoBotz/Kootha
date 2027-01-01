import { PermissionsAndroid, Platform } from "react-native";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";

// Keeps location coming while the driver takes a call, uses another app or locks
// the phone. Android allows this because a notice stays visible the whole time
// (a "foreground service"), so the app never asks for background location.
const taskName = "kootha-work-location";
const everyMs = 20000;

let onLocation: ((position: Location.LocationObject) => void) | null = null;
// Starts and stops run one after the other, so a quick stop cannot be overtaken.
let queue: Promise<unknown> = Promise.resolve();

TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(taskName, async ({ data }) => {
  const latest = data?.locations?.at(-1);
  if (onLocation && latest) onLocation(latest);
  // Nobody is listening: the app was closed. Nothing may be collected then.
  else if (!onLocation) await stopUpdates();
});

async function stopUpdates() {
  if (await Location.hasStartedLocationUpdatesAsync(taskName).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(taskName).catch(() => undefined);
  }
}

/** Must be called while the app is on the screen. Answers false when the phone refuses. */
export function keepLocationOn(notice: { title: string; body: string }, listener: (position: Location.LocationObject) => void): Promise<boolean> {
  onLocation = listener;
  const started = queue.then(async () => {
    if (onLocation !== listener) return false;
    // Without this the notice is hidden on newer phones, but location still works.
    if (Platform.OS === "android" && Number(Platform.Version) >= 33) {
      await PermissionsAndroid.request("android.permission.POST_NOTIFICATIONS").catch(() => undefined);
    }
    if (onLocation !== listener) return false;
    await Location.startLocationUpdatesAsync(taskName, {
      accuracy: Location.Accuracy.High,
      timeInterval: everyMs,
      distanceInterval: 0,
      foregroundService: { notificationTitle: notice.title, notificationBody: notice.body, notificationColor: "#b83f12", killServiceOnDestroy: true }
    });
    return true;
  }).catch(() => false);
  queue = started;
  return started;
}

export function stopKeepingLocationOn(): Promise<void> {
  onLocation = null;
  const stopped = queue.then(stopUpdates).catch(() => undefined);
  queue = stopped;
  return stopped;
}
