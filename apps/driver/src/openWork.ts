import * as SecureStore from "expo-secure-store";

// While work is running or on a break, its login stays on the phone, encrypted. If
// the app gets closed, the driver continues without typing the Work Code again. It
// is deleted when the work ends, or when another Work Code is used.
const storageKey = "kootha-open-work-v1";

export type OpenWork = { mobileNumber: string; workCode: string; workDate: string };

export function parseOpenWork(saved: string | null, today: string): OpenWork | null {
  try {
    const work = JSON.parse(saved ?? "null") as Partial<OpenWork> | null;
    return work && typeof work.mobileNumber === "string" && work.mobileNumber && typeof work.workCode === "string" && work.workCode && work.workDate === today
      ? { mobileNumber: work.mobileNumber, workCode: work.workCode, workDate: work.workDate }
      : null;
  } catch {
    return null;
  }
}

export async function keepOpenWork(work: OpenWork): Promise<void> {
  await SecureStore.setItemAsync(storageKey, JSON.stringify(work)).catch(() => undefined);
}

export async function forgetOpenWork(): Promise<void> {
  await SecureStore.deleteItemAsync(storageKey).catch(() => undefined);
}

export async function readOpenWork(today: string): Promise<OpenWork | null> {
  const saved = await SecureStore.getItemAsync(storageKey).catch(() => null);
  const work = parseOpenWork(saved, today);
  if (saved && !work) await forgetOpenWork();
  return work;
}
