// Why Kootha stopped during work, in words for the driver and the team.
import type { DriverLocale } from "./translate";

/** One time that Android ended the app. `reason` is Android's own number. */
export type Closing = { at: number; reason: number; details: string };

/** The last time location stopped although the work was still running. */
export type LocationStop = { by: string; at: number; arrivedAt: number };

export type ClosingCause = "swiped" | "stopped" | "phone" | "restart" | "error" | "other";

export function getClosingCause({ reason, details }: Pick<Closing, "reason" | "details">): ClosingCause {
  if (/remove.?task/i.test(details)) return "swiped";
  if (reason === 10 || reason === 11) return "stopped";
  if ([4, 5, 6, 7].includes(reason)) return "error";
  if ([2, 3, 9, 13, 14].includes(reason)) return "phone";
  return "other";
}

/** `closings` is newest first. The one that ended the work came right after the last saved place. */
export function getStopCause(stop: LocationStop, closings: Closing[]): ClosingCause {
  if (stop.by === "screen") return "swiped";
  if (stop.by === "restart") return "restart";
  if (stop.by === "start" || stop.by === "update") return "other";
  const first = closings.filter((closing) => closing.at > stop.arrivedAt - 5000 && closing.at <= stop.at + 5000).at(-1);
  return first ? getClosingCause(first) : "phone";
}

const causeText: Record<ClosingCause, Record<DriverLocale, string>> = {
  swiped: {
    en: "It was swiped away from the recent apps. Please do not do that during work.",
    te: "ఇటీవలి యాప్‌ల నుంచి దాన్ని తీసేశారు. పని సమయంలో అలా చేయవద్దు.",
  },
  stopped: {
    en: "It was stopped in the phone settings.",
    te: "ఫోన్ సెట్టింగ్స్‌లో దాన్ని ఆపేశారు.",
  },
  phone: {
    en: "The phone closed it, mostly to save battery. Open the phone settings below, choose Battery, then No restrictions.",
    te: "బ్యాటరీ ఆదా కోసం ఫోన్ దాన్ని మూసేసింది. కింద ఫోన్ సెట్టింగ్స్ తెరిచి, Battery లో No restrictions ఎంచుకోండి.",
  },
  restart: {
    en: "The phone was switched off or restarted.",
    te: "ఫోన్ ఆఫ్ అయింది లేదా రీస్టార్ట్ అయింది.",
  },
  error: {
    en: "The app had an error. Please tell the Kootha team.",
    te: "యాప్‌లో లోపం వచ్చింది. కూత బృందానికి చెప్పండి.",
  },
  other: { en: "", te: "" },
};

export function getStopMessage(cause: ClosingCause, time: string, locale: DriverLocale): string {
  const first = locale === "te"
    ? `కూత యాప్ మూసుకుపోవడంతో ${time} కు లొకేషన్ ఆగింది.`
    : `Kootha was closed, so location stopped at ${time}.`;
  return [first, causeText[cause][locale]].filter(Boolean).join(" ");
}

/** Short and without personal data, so the team can see it with each request. */
export function getAppLabel(version: string, androidVersion: string | number, closings: Closing[], now: number): string {
  const recent = closings
    .filter((closing) => now - closing.at < 48 * 3600_000)
    .slice(0, 4)
    .map((closing) => new Date(closing.at).toISOString().slice(5, 16) + "Z " + closing.reason + " " + getClosingCause(closing));
  return "KoothaDriver/" + version + " (Android " + androidVersion + (recent.length > 0 ? "; closed " + recent.join(", ") : "") + ")";
}
