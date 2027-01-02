import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";
import appConfig from "../app.json";
import { getAppLabel } from "./closings";
import type { Closing, LocationStop } from "./closings";

// Our own small Android part: modules/kootha-phone.
type KoothaPhone = {
  /** Location is on. If the app gets closed from now on, the driver sees this notice. */
  watchLocation(title: string, text: string): void;
  locationArrived(): void;
  stopWatching(): void;
  locationWasClosed(): void;
  locationDidNotStart(): void;
  takeLastStop(): LocationStop | null;
  closings(): Closing[];
  goToBackground(): boolean;
};

export const phone = requireOptionalNativeModule<KoothaPhone>("KoothaPhone");
export const appVersion = appConfig.expo.version;

export function readClosings(): Closing[] {
  try {
    return phone?.closings() ?? [];
  } catch {
    return [];
  }
}

export function takeLastStop(): LocationStop | null {
  try {
    return phone?.takeLastStop() ?? null;
  } catch {
    return null;
  }
}

export function getPhoneName(): string {
  const { Brand = "", Model = "", Release = "" } = Platform.constants as { Brand?: string; Model?: string; Release?: string };
  return [Brand, Model].filter(Boolean).join(" ") + ", Android " + Release;
}

// The app's version and why it was closed, sent with each request like a browser does.
let label: string | null = null;
export function getUserAgent(): string {
  label ??= getAppLabel(appVersion, (Platform.constants as { Release?: string }).Release ?? "", readClosings(), Date.now());
  return label;
}
