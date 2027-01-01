// Area coverage, day summaries, message sharing and the customer proof report.
// Everything here is plain data in, plain text out, so it can be tested without
// a browser or a database.

export type ReportLocale = "en" | "te";

export type AreaStatus = "covered" | "missed" | "pending" | "not_recorded" | "planned";
export type AreaMarkedBy = "location" | "team" | null;

export type CoverageArea = {
  id: string;
  areaId: string | null;
  name: string;
  town: string | null;
  hasMapPoint: boolean;
  centerLat: number | null;
  centerLng: number | null;
  radiusMeters: number;
  status: AreaStatus;
  markedBy: AreaMarkedBy;
  reason: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  dayIds: string[];
};

export type RoutePoint = { at: string; lat: number; lng: number };
export type RouteStop = { from: string; to: string; lat: number; lng: number };

export type DayActivity = {
  source: "phone" | "device" | null;
  pointCount: number;
  usablePointCount: number;
  firstLocationAt: string | null;
  lastLocationAt: string | null;
  longestGapMinutes: number;
  approxDistanceMeters: number;
  approxDistanceInAreasMeters: number;
  stops: RouteStop[];
  path: RoutePoint[];
};

/** From the GPS device's spare input. "On" means the amplifier has power, not that sound is playing. */
export type LoudspeakerReading = { on: boolean; at: string; onSeconds: number; knownSeconds: number };

export type CoverageDay = {
  id: string;
  workDate: string;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
  breakMinutes: number;
  photosUploaded: number;
  photosApproved: number;
  alertCount: number;
  customerNote: string | null;
  activity: DayActivity;
  loudspeaker?: LoudspeakerReading | null;
};

export type WorkCoverage = {
  adWorkId: string;
  finished: boolean;
  hasLocations: boolean;
  areas: CoverageArea[];
  days: CoverageDay[];
};

export type CustomerReportDay = {
  date: string;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
  breakMinutes: number;
  photosApproved: number;
  note: string | null;
  areasSeen: string[];
  approxDistanceMeters: number | null;
  stopCount: number | null;
};

export type CustomerReport = {
  version: number;
  reference: string;
  businessName: string | null;
  customerName: string;
  title: string;
  town: string | null;
  message: string | null;
  startDate: string | null;
  endDate: string | null;
  plannedAreasText: string | null;
  outcome: "completed" | "completed_with_issues";
  areas: { name: string; status: AreaStatus; markedBy: AreaMarkedBy; firstSeenAt: string | null }[];
  days: CustomerReportDay[];
  locationIncluded: boolean;
  approxDistanceMeters: number | null;
  teamNote: string | null;
  generatedAt: string;
  expiresAt?: string;
  photos?: { id: string; caption: string }[];
};

const indiaTimeZone = "Asia/Kolkata";

export function formatIndiaDate(value: string | null | undefined, locale: ReportLocale = "en"): string {
  if (!value) return "";
  // A plain date has no time zone; noon keeps it on the same day everywhere.
  const parsed = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T12:00:00+05:30" : value);
  if (Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "te" ? "te-IN" : "en-IN", {
    day: "numeric", month: "short", year: "numeric", timeZone: indiaTimeZone
  }).format(parsed);
}

export function formatIndiaTime(value: string | null | undefined): string {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: indiaTimeZone }).format(parsed);
}

/** Rounded on purpose: saved locations do not support an exact figure. */
export function formatApproxDistance(meters: number | null | undefined, locale: ReportLocale = "en"): string {
  const value = Math.max(0, Number(meters) || 0);
  const about = locale === "te" ? "సుమారు " : "about ";
  if (value < 100) return locale === "te" ? "100 మీటర్ల లోపు" : "less than 100 m";
  if (value < 1000) return about + Math.round(value / 50) * 50 + (locale === "te" ? " మీ" : " m");
  return about + (value / 1000).toFixed(1) + (locale === "te" ? " కి.మీ" : " km");
}

export function formatMinutes(minutes: number, locale: ReportLocale = "en"): string {
  const whole = Math.max(0, Math.round(minutes));
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  const hourText = locale === "te" ? " గం" : hours === 1 ? " hour" : " hours";
  const minuteText = locale === "te" ? " ని" : " min";
  if (hours === 0) return rest + minuteText;
  return hours + hourText + (rest ? " " + rest + minuteText : "");
}

export function workingMinutes(day: Pick<CoverageDay, "startedAt" | "completedAt" | "breakMinutes">): number | null {
  if (!day.startedAt || !day.completedAt) return null;
  const total = (new Date(day.completedAt).getTime() - new Date(day.startedAt).getTime()) / 60000;
  if (!Number.isFinite(total) || total < 0) return null;
  return Math.max(0, Math.round(total - day.breakMinutes));
}

const areaStatusText: Record<ReportLocale, Record<AreaStatus, string>> = {
  en: { covered: "Covered", missed: "Not covered", pending: "Not reached yet", not_recorded: "Not recorded", planned: "Planned" },
  te: { covered: "పూర్తయింది", missed: "పూర్తి కాలేదు", pending: "ఇంకా చేరలేదు", not_recorded: "నమోదు కాలేదు", planned: "ప్లాన్ చేసినది" }
};

export function getAreaStatusLabel(status: AreaStatus, locale: ReportLocale = "en"): string {
  return areaStatusText[locale][status] ?? areaStatusText[locale].planned;
}

export function getAreaMarkedByLabel(markedBy: AreaMarkedBy, locale: ReportLocale = "en"): string {
  if (markedBy === "location") return locale === "te" ? "లొకేషన్ ద్వారా" : "seen from saved location";
  if (markedBy === "team") return locale === "te" ? "మా బృందం నిర్ధారించింది" : "confirmed by the team";
  return "";
}

/**
 * A wa.me link that opens WhatsApp with the message typed in. It sends nothing
 * by itself. A number that cannot be used opens WhatsApp's own contact picker.
 */
export function buildWhatsAppShareUrl(phone: string | null | undefined, message: string): string {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^0+/, "");
  const number = /^[6-9]\d{9}$/.test(digits) ? "91" + digits : /^\d{11,15}$/.test(digits) ? digits : "";
  return "https://wa.me/" + number + "?text=" + encodeURIComponent(message);
}

/** Accepts "15.5057, 80.0499" or a pasted Google Maps address that contains the point. */
export function parseMapPoint(text: string): { lat: number; lng: number } | null {
  const number = "(-?\\d{1,3}(?:\\.\\d+)?)";
  const patterns = [
    new RegExp("!3d" + number + "!4d" + number),
    new RegExp("@" + number + "," + number),
    new RegExp("[?&](?:q|query|ll|destination)=" + number + "(?:,|%2C)\\s*" + number, "i"),
    new RegExp("^\\s*" + number + "\\s*[, ]\\s*" + number + "\\s*$")
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) {
      const lat = Number(match[1]);
      const lng = Number(match[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
    }
  }
  return null;
}

export function buildDaySummaryMessage(
  input: { businessName: string; day: CoverageDay; areas: CoverageArea[]; includeLocation: boolean },
  locale: ReportLocale = "en"
): string {
  const { businessName, day, areas, includeLocation } = input;
  const te = locale === "te";
  const seenToday = areas.filter((area) => area.dayIds.includes(day.id)).map((area) => area.name);
  const minutes = workingMinutes(day);
  const lines = [
    te ? businessName + " - " + formatIndiaDate(day.workDate, "te") + " పని వివరాలు" : businessName + " - work summary for " + formatIndiaDate(day.workDate),
    day.startedAt ? (te ? "ప్రారంభం: " : "Started: ") + formatIndiaTime(day.startedAt) : "",
    day.completedAt ? (te ? "ముగింపు: " : "Finished: ") + formatIndiaTime(day.completedAt) : "",
    minutes !== null ? (te ? "పని సమయం: " : "Working time: ") + formatMinutes(minutes, locale) : "",
    includeLocation && seenToday.length ? (te ? "వెళ్లిన ప్రాంతాలు: " : "Areas visited: ") + seenToday.join(", ") : "",
    includeLocation && day.activity.usablePointCount >= 2 ? (te ? "ప్రయాణించిన దూరం: " : "Distance travelled: ") + formatApproxDistance(day.activity.approxDistanceMeters, locale) : "",
    day.photosApproved > 0 ? (te ? "పరిశీలించిన ఫోటోలు: " : "Checked photos: ") + day.photosApproved : "",
    day.customerNote?.trim() ?? ""
  ];
  return lines.filter(Boolean).join("\n");
}

export function buildReportShareMessage(
  input: { businessName: string; url: string; expiresAt: string },
  locale: ReportLocale = "en"
): string {
  const until = formatIndiaDate(input.expiresAt, locale);
  return locale === "te"
    ? input.businessName + " ప్రకటన పని నివేదిక సిద్ధంగా ఉంది.\n" + input.url + "\nఈ లింక్ " + until + " వరకు తెరుచుకుంటుంది."
    : "The proof report for " + input.businessName + " is ready.\n" + input.url + "\nThis link opens until " + until + ".";
}

/** Fits the saved points and areas into a drawing without using a map service. */
export function projectRoute(
  path: RoutePoint[],
  areas: Pick<CoverageArea, "centerLat" | "centerLng" | "radiusMeters">[],
  size: { width: number; height: number; padding: number }
) {
  const located = areas.filter((area) => area.centerLat !== null && area.centerLng !== null);
  const metersPerLat = 111320;
  const middleLat = path[0]?.lat ?? located[0]?.centerLat ?? 0;
  const metersPerLng = metersPerLat * Math.cos((middleLat * Math.PI) / 180);
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  const include = (x: number, y: number, reach: number) => {
    bounds.minX = Math.min(bounds.minX, x - reach);
    bounds.maxX = Math.max(bounds.maxX, x + reach);
    bounds.minY = Math.min(bounds.minY, y - reach);
    bounds.maxY = Math.max(bounds.maxY, y + reach);
  };
  for (const point of path) include(point.lng * metersPerLng, point.lat * metersPerLat, 30);
  for (const area of located) include(area.centerLng! * metersPerLng, area.centerLat! * metersPerLat, area.radiusMeters);
  if (!Number.isFinite(bounds.minX)) return null;
  const scale = Math.min(
    (size.width - 2 * size.padding) / Math.max(1, bounds.maxX - bounds.minX),
    (size.height - 2 * size.padding) / Math.max(1, bounds.maxY - bounds.minY)
  );
  const offsetX = (size.width - (bounds.maxX - bounds.minX) * scale) / 2;
  const offsetY = (size.height - (bounds.maxY - bounds.minY) * scale) / 2;
  return {
    scale,
    place: (lat: number, lng: number) => ({
      x: offsetX + (lng * metersPerLng - bounds.minX) * scale,
      y: offsetY + (bounds.maxY - lat * metersPerLat) * scale
    })
  };
}

/** Splits a route where no location arrived for more than ten minutes, so a gap is not drawn as a journey. */
export function splitRouteAtGaps(path: RoutePoint[], gapMinutes = 10): RoutePoint[][] {
  const pieces: RoutePoint[][] = [];
  let previous: RoutePoint | null = null;
  for (const point of path) {
    const gap = previous ? (new Date(point.at).getTime() - new Date(previous.at).getTime()) / 60000 : Infinity;
    if (gap > gapMinutes) pieces.push([point]);
    else pieces[pieces.length - 1].push(point);
    previous = point;
  }
  return pieces;
}
