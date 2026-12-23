import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CustomerReport } from "@kootha/shared";
import { CustomerReportDocument } from "../apps/web/src/CustomerReportPage";
import { localMessage, publicText } from "../apps/web/src/public-text";

const report: CustomerReport = {
  version: 1, reference: "AW-FAKE", businessName: "Fake <Shop>", customerName: "Fake customer", title: "Fake", town: "Ongole", message: "Fake offer",
  startDate: "2026-12-20", endDate: "2026-12-21", plannedAreasText: "Main Road", outcome: "completed",
  areas: [{ name: "Bus Stand", status: "covered", markedBy: "location", firstSeenAt: "2026-12-20T04:00:00Z" }, { name: "Colony", status: "missed", markedBy: null, firstSeenAt: null }],
  days: [
    { date: "2026-12-20", status: "completed", startedAt: "2026-12-20T04:00:00Z", completedAt: "2026-12-20T07:00:00Z", breakMinutes: 0, photosApproved: 2, note: null, areasSeen: ["Bus Stand"], approxDistanceMeters: 3400, stopCount: 1 },
    { date: "2026-12-21", status: "planned", startedAt: null, completedAt: null, breakMinutes: 0, photosApproved: 0, note: null, areasSeen: [], approxDistanceMeters: null, stopCount: null }
  ],
  locationIncluded: true, approxDistanceMeters: 3400, teamNote: null, generatedAt: "2026-12-22T05:00:00Z"
};
const plain = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("customer report page", () => {
  it("states missed areas and unfinished days as plainly as the good results", () => {
    const text = plain(renderToStaticMarkup(<CustomerReportDocument report={report} locale="en" />));
    expect(text).toContain("1 of 2 Days completed");
    expect(text).toContain("1 of 2 Areas covered");
    expect(text).toContain("Not covered");
    expect(text).toContain("Not completed");
    expect(text).toContain("about 3.4 km");
    expect(text).toContain("do not prove every street was covered");
  });

  it("does not claim coverage when only planned areas are known", () => {
    const text = plain(renderToStaticMarkup(<CustomerReportDocument locale="en" report={{ ...report, locationIncluded: false, approxDistanceMeters: null, areas: [{ name: "Bus Stand", status: "planned", markedBy: null, firstSeenAt: null }] }} />));
    expect(text).not.toContain("Areas covered");
    expect(text).not.toContain("Total distance");
  });

  it("shows customer text as text, never as markup", () => {
    expect(renderToStaticMarkup(<CustomerReportDocument report={report} locale="te" />)).toContain("Fake &lt;Shop&gt;");
  });

  it("allows photo previews from storage and the admin map's pictures in the site's security policy, and nothing wider", () => {
    const policy = /Content-Security-Policy = "([^"]+)"/.exec(readFileSync("netlify.toml", "utf8"))![1];
    const images = policy.split(";").map((part) => part.trim()).find((part) => part.startsWith("img-src"));
    expect(images).toBe("img-src 'self' data: blob: https://*.supabase.co https://tile.openstreetmap.org");
    expect(policy).toContain("script-src 'self' https://challenges.cloudflare.com;");
  });
});

describe("public page text", () => {
  const leaves = (value: unknown, at = ""): [string, string][] => {
    if (typeof value === "string") return [[at, value]];
    if (typeof value === "function") return [[at, (value as (step: number) => string)(1)]];
    return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => leaves(item, at + "." + key));
  };
  it("has Telugu for every piece of English text", () => {
    const telugu = new Map(leaves(publicText.te));
    const missing = leaves(publicText.en).map(([key]) => key).filter((key) => key !== ".language" && !/[\u0C00-\u0C7F]/.test(telugu.get(key) ?? ""));
    expect(missing).toEqual([]);
  });
  it("shows form messages in Telugu, with a safe message for anything unknown", () => {
    expect(localMessage("City or town is required.", "te")).toMatch(/[\u0C00-\u0C7F]/);
    expect(localMessage("Unexpected server text", "te")).toBe(publicText.te.form.failed);
    expect(localMessage("City or town is required.", "en")).toBe("City or town is required.");
  });
});
