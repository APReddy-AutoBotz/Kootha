import { describe, expect, it } from "vitest";
import {
  buildDaySummaryMessage, buildReportShareMessage, buildWhatsAppShareUrl, formatApproxDistance, formatIndiaDate,
  formatIndiaTime, formatMinutes, parseMapPoint, projectRoute, splitRouteAtGaps, workingMinutes
} from "./workReport";
import type { CoverageArea, CoverageDay } from "./workReport";

const day: CoverageDay = {
  id: "day-1", workDate: "2026-12-20", status: "completed",
  startedAt: "2026-12-20T04:00:00Z", completedAt: "2026-12-20T07:30:00Z", breakMinutes: 30,
  photosUploaded: 3, photosApproved: 2, alertCount: 1, customerNote: "Good crowd at the bus stand.",
  activity: {
    source: "phone", pointCount: 40, usablePointCount: 38, firstLocationAt: null, lastLocationAt: null,
    longestGapMinutes: 2, approxDistanceMeters: 3420, approxDistanceInAreasMeters: 900, stops: [], path: []
  }
};
const area = (name: string, dayIds: string[]): CoverageArea => ({
  id: name, areaId: name, name, town: "Ongole", hasMapPoint: true, centerLat: 15.5, centerLng: 80.05, radiusMeters: 500,
  status: dayIds.length ? "covered" : "missed", markedBy: dayIds.length ? "location" : null, reason: null,
  firstSeenAt: null, lastSeenAt: null, dayIds
});

describe("WhatsApp share link", () => {
  it("adds the India code to a ten-digit number and keeps the message intact", () => {
    const url = buildWhatsAppShareUrl("90000 11111", "Line one\nA & B");
    expect(url.startsWith("https://wa.me/919000011111?text=")).toBe(true);
    expect(new URL(url).searchParams.get("text")).toBe("Line one\nA & B");
  });
  it("handles +91, a leading zero, and a number that cannot be used", () => {
    expect(buildWhatsAppShareUrl("+91 90000-11111", "x")).toBe("https://wa.me/919000011111?text=x");
    expect(buildWhatsAppShareUrl("09000011111", "x")).toBe("https://wa.me/919000011111?text=x");
    expect(buildWhatsAppShareUrl("12345", "x")).toBe("https://wa.me/?text=x");
    expect(buildWhatsAppShareUrl(null, "x")).toBe("https://wa.me/?text=x");
  });
});

describe("map point entry", () => {
  it("reads typed numbers and pasted Google Maps addresses", () => {
    expect(parseMapPoint("15.5057, 80.0499")).toEqual({ lat: 15.5057, lng: 80.0499 });
    expect(parseMapPoint("https://www.google.com/maps/place/Ongole/@15.5,80.05,14z/data=!3d15.5057!4d80.0499")).toEqual({ lat: 15.5057, lng: 80.0499 });
    expect(parseMapPoint("https://www.google.com/maps/@15.5057,80.0499,15z")).toEqual({ lat: 15.5057, lng: 80.0499 });
    expect(parseMapPoint("https://maps.google.com/?q=15.5057%2C80.0499")).toEqual({ lat: 15.5057, lng: 80.0499 });
  });
  it("refuses text without a point", () => {
    expect(parseMapPoint("Main Road, Ongole")).toBeNull();
    expect(parseMapPoint("https://maps.app.goo.gl/abc")).toBeNull();
    expect(parseMapPoint("150.5, 80.0")).toBeNull();
  });
});

describe("plain-language figures", () => {
  it("shows India time and rounded distance", () => {
    expect(formatIndiaTime("2026-12-20T04:00:00Z").toLowerCase()).toBe("9:30 am");
    expect(formatIndiaDate("2026-12-20")).toBe("20 Dec 2026");
    expect(formatApproxDistance(3420)).toBe("about 3.4 km");
    expect(formatApproxDistance(430)).toBe("about 450 m");
    expect(formatApproxDistance(12)).toBe("less than 100 m");
    expect(formatMinutes(180)).toBe("3 hours");
    expect(formatMinutes(75)).toBe("1 hour 15 min");
  });
  it("takes breaks out of working time and gives nothing for an unfinished day", () => {
    expect(workingMinutes(day)).toBe(180);
    expect(workingMinutes({ ...day, completedAt: null })).toBeNull();
  });
});

describe("day summary message", () => {
  const input = { businessName: "Fake Shop", day, areas: [area("Bus Stand", ["day-1"]), area("Colony", [])], includeLocation: true };
  it("states what was recorded and nothing about areas that were not seen", () => {
    const text = buildDaySummaryMessage(input);
    expect(text).toContain("Areas visited: Bus Stand");
    expect(text).not.toContain("Colony");
    expect(text).toContain("Working time: 3 hours");
    expect(text).toContain("Checked photos: 2");
    expect(text).toContain("Good crowd at the bus stand.");
    expect(text).not.toMatch(/alert|gps|verified|certified/i);
  });
  it("leaves location results out unless they were chosen", () => {
    const text = buildDaySummaryMessage({ ...input, includeLocation: false });
    expect(text).not.toContain("Bus Stand, ");
    expect(text).not.toContain("Areas visited");
    expect(text).not.toContain("Distance");
  });
  it("has a Telugu version", () => {
    expect(buildDaySummaryMessage(input, "te")).toContain("పని సమయం");
  });
  it("puts the report link and its last day in the share message", () => {
    const text = buildReportShareMessage({ businessName: "Fake Shop", url: "https://example.test/report#abc", expiresAt: "2027-01-20T06:00:00Z" });
    expect(text).toContain("https://example.test/report#abc");
    expect(text).toContain("20 Jan 2027");
  });
});

describe("route drawing", () => {
  const at = (minute: number, lat: number) => ({ at: new Date(Date.UTC(2026, 11, 20, 4, minute)).toISOString(), lat, lng: 80.05 });
  it("does not join points across a long gap", () => {
    expect(splitRouteAtGaps([at(0, 15.5), at(1, 15.501), at(30, 15.52)]).map((piece) => piece.length)).toEqual([2, 1]);
    expect(splitRouteAtGaps([])).toEqual([]);
  });
  it("keeps every point and area inside the drawing, with north at the top", () => {
    const size = { width: 400, height: 260, padding: 10 };
    const drawing = projectRoute([at(0, 15.5), at(1, 15.52)], [area("Bus Stand", [])], size)!;
    const south = drawing.place(15.5, 80.05);
    const north = drawing.place(15.52, 80.05);
    expect(north.y).toBeLessThan(south.y);
    for (const point of [south, north]) {
      expect(point.x).toBeGreaterThanOrEqual(0); expect(point.x).toBeLessThanOrEqual(400);
      expect(point.y).toBeGreaterThanOrEqual(0); expect(point.y).toBeLessThanOrEqual(260);
    }
    expect(projectRoute([], [], size)).toBeNull();
  });
});
