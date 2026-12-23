import { formatMinutes } from "./workReport";
import type { LoudspeakerReading, RoutePoint } from "./workReport";

export interface LiveVan {
  dayId: string;
  adWorkId: string;
  businessName: string;
  town: string | null;
  status: "running" | "on_break";
  startedAt: string | null;
  driverName: string | null;
  vehicleNumber: string | null;
  phoneSeenAt: string | null;
  deviceSeenAt: string | null;
  last: { at: string; lat: number; lng: number; source: "phone" | "device"; speedKmh: number | null; heading: number | null } | null;
  loudspeaker: LoudspeakerReading | null;
  path: RoutePoint[];
  areas: { name: string; lat: number; lng: number; radiusMeters: number }[];
}

export interface LiveMap { at: string; vans: LiveVan[] }

/** Minutes without a location after which the place shown may no longer be right. */
export const LIVE_QUIET_MINUTES = 5;

export function describeAge(at: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - new Date(at).getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + " min ago";
  const hours = Math.floor(minutes / 60);
  return hours + " h " + (minutes % 60) + " min ago";
}

/** What to tell the admin about a van's place right now. "quiet" means the place is old. */
export function describeVan(van: LiveVan, now: number): { state: "break" | "none" | "quiet" | "moving" | "stopped"; text: string } {
  if (!van.last) return { state: "none", text: "No location received yet" };
  const age = describeAge(van.last.at, now);
  // Location is not collected during a break, so an old place is expected then.
  if (van.status === "on_break") return { state: "break", text: "On a break. Last seen " + age };
  if (now - new Date(van.last.at).getTime() > LIVE_QUIET_MINUTES * 60000) return { state: "quiet", text: "No location for a while. Last seen " + age };
  const speed = van.last.speedKmh ?? 0;
  return speed >= 3 ? { state: "moving", text: "Moving, " + Math.round(speed) + " km/h, " + age } : { state: "stopped", text: "Standing still, " + age };
}

/** Says whether the loudspeaker amplifier has power. Null when the device is not wired to it, or its reading is old. */
export function describeLoudspeaker(van: LiveVan, now: number): { on: boolean; text: string } | null {
  const reading = van.loudspeaker;
  if (!reading || van.status !== "running" || now - new Date(reading.at).getTime() > LIVE_QUIET_MINUTES * 60000) return null;
  const minutes = Math.round(reading.onSeconds / 60);
  const total = minutes > 0 ? formatMinutes(minutes) + " today" : "";
  if (reading.on) return { on: true, text: "Loudspeaker on" + (total ? ", " + total : "") };
  return { on: false, text: "Loudspeaker off" + (total ? ", was on for " + total : "") };
}
