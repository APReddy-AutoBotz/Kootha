import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleReport } from "../apps/web/src/sample-report";

const admin = readFileSync("apps/web/src/admin.tsx", "utf8");

async function homePage(env: Record<string, string>) {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const { PublicWebsite } = await import("../apps/web/src/PublicWebsite");
  return renderToStaticMarkup(<PublicWebsite />);
}

describe("getting in touch from the home page", () => {
  beforeEach(() => vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined }));
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("shows the phone number and WhatsApp, not a form that cannot be sent, while the form is not set up", async () => {
    const page = await homePage({ VITE_CONTACT_PHONE: "+910000000000", VITE_CONTACT_PHONE_DISPLAY: "", VITE_TURNSTILE_SITE_KEY: "" });
    expect(page).not.toContain("<form");
    expect(page).toContain("Call +91 00000 00000");
    expect(page).toContain("https://wa.me/910000000000?text=");
    expect(page).not.toContain("Send enquiry");
  });

  it("shows the form once its human check is set up", async () => {
    const page = await homePage({ VITE_CONTACT_PHONE: "+910000000000", VITE_TURNSTILE_SITE_KEY: "fake-site-key" });
    expect(page).toContain("<form");
    expect(page).toContain("Send enquiry");
    expect(page).not.toContain("contact-panel");
  });

  it("never links to a placeholder number", async () => {
    const page = await homePage({ VITE_CONTACT_PHONE: "replace-with-public-contact-number", VITE_TURNSTILE_SITE_KEY: "" });
    expect(page).not.toContain("tel:");
    expect(page).not.toContain("wa.me");
  });
});

describe("sample report", () => {
  it("promises only what reports include by default, and shows missed areas too", () => {
    for (const report of Object.values(sampleReport)) {
      expect(report.locationIncluded).toBe(false);
      expect(report.approxDistanceMeters).toBeNull();
      expect(report.areas.some((area) => area.status === "missed")).toBe(true);
      expect(report.photos).toHaveLength(report.days.reduce((total, day) => total + day.photosApproved, 0));
    }
  });
});

describe("admin menu", () => {
  it("keeps every section reachable, with the less used ones behind More", () => {
    const views = /type AdminView = ([^;]+);/.exec(admin)![1].match(/"(\w+)"/g)!.map((view) => view.slice(1, -1));
    const items = (name: string) => [...admin.slice(admin.indexOf("const " + name), admin.indexOf("];", admin.indexOf("const " + name))).matchAll(/id: "(\w+)"/g)].map((match) => match[1]);
    const daily = items("dailyNavItems");
    const more = items("moreNavItems");
    expect([...daily, ...more].sort()).toEqual(views.sort());
    expect(daily).toEqual(expect.arrayContaining(["liveMap", "devices"]));
    expect(daily).toHaveLength(10);
  });
});

describe("the map", () => {
  it("is only in the admin pages, and only from OpenStreetMap", () => {
    const publicSide = ["apps/web/src/PublicWebsite.tsx", "apps/web/src/CustomerReportPage.tsx", "apps/driver/App.tsx", "apps/driver/package.json"].map((file) => readFileSync(file, "utf8")).join("\n").toLowerCase();
    expect(publicSide).not.toContain("leaflet");
    expect(publicSide).not.toContain("openstreetmap");
    const map = readFileSync("apps/web/src/admin-live-map.tsx", "utf8");
    expect(map).toContain("OpenStreetMap</a> contributors");
    expect(map).not.toMatch(/google|mapbox/i);
  });
});
