import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { businessLabels } from "@kootha/shared";
import { isDriverProblemMessage } from "../apps/driver/src/messageTone";
import { translateDriverText } from "../apps/driver/src/translate";

const app = readFileSync(path.resolve("apps/driver/App.tsx"), "utf8");
const hasTelugu = (text: string) => /[\u0C00-\u0C7F]/.test(text);

describe("driver app in Telugu", () => {
  it("has Telugu for every fixed phrase the app shows through t()", () => {
    const phrases = [...app.matchAll(/\b(?:t|translateDriverText)\("((?:[^"\\]|\\.)+)"(?:, locale)?\)/g)].map((match) => match[1].replace(/\\"/g, '"'));
    expect(phrases.length).toBeGreaterThan(50);
    expect(phrases.filter((phrase) => !hasTelugu(translateDriverText(phrase, "te")))).toEqual([]);
  });

  it("has Telugu for every message the app sets", () => {
    const messages = [...app.matchAll(/set(?:Work|Location|Status)Message\("([^"]+)"\)/g)].map((match) => match[1])
      .concat([...app.matchAll(/toDriverErrorMessage\(error, "([^"]+)"\)/g)].map((match) => match[1]))
      .concat([...app.matchAll(/Error\("([A-Z][^"]+)"/g)].map((match) => match[1]))
      .concat([...app.matchAll(/(?:Message ?= ?|const message = )"([^"]+)"/g)].map((match) => match[1]));
    expect(messages.length).toBeGreaterThan(15);
    expect(messages.filter((message) => !hasTelugu(translateDriverText(message, "te")))).toEqual([]);
  });

  it("has Telugu for the labels used on buttons", () => {
    const used = [...new Set([...app.matchAll(/t\(driverLabels\.(\w+)\)/g)].map((match) => match[1]))] as (keyof typeof businessLabels.driver)[];
    expect(used.filter((key) => !hasTelugu(translateDriverText(businessLabels.driver[key], "te")))).toEqual([]);
  });

  it("translates joined sentences, leaves English alone and never hides an unknown message", () => {
    expect(translateDriverText("Location Permission Needed. Location Proof stopped on this phone.", "te")).toMatch(/\. /);
    expect(hasTelugu(translateDriverText("Application Sent. Waiting for Approval.", "te"))).toBe(true);
    expect(translateDriverText("Work update saved.", "en")).toBe("Work update saved.");
    expect(translateDriverText("Something new happened. Try later.", "te")).toBe("Something new happened. Try later.");
  });

  it("keeps the Work Code only encrypted, and only while the work runs", () => {
    expect(app).toContain("AsyncStorage.setItem(driverMobileStorageKey");
    expect(app).not.toMatch(/AsyncStorage\.setItem\([^)]*workCode/i);
    expect(app).toMatch(/\["running", "on_break", "issue_reported"\]\.includes\(currentStatus\)\) \{\s+void keepOpenWork\([^\n]+\);\s+\} else \{\s+void forgetOpenWork\(\);/);
    expect(app.slice(app.indexOf("function handleChangeWorkCode"), app.indexOf("function handleChangeWorkCode") + 200)).toContain("forgetOpenWork()");
    const openWork = readFileSync(path.resolve("apps/driver/src/openWork.ts"), "utf8");
    expect(openWork).toContain('from "expo-secure-store"');
    expect(openWork).not.toContain("AsyncStorage");
  });

  it("shows a failure as a problem and never as good news", () => {
    const failures = [...app.matchAll(/Error\("([A-Z][^"]+)"/g)].map((match) => match[1])
      .concat([...app.matchAll(/toDriverErrorMessage\(error, "([^"]+)"\)/g)].map((match) => match[1]))
      .concat("Invalid work code or mobile number.", "Completion note is required.", "Location Proof stopped because active work authorization changed.");
    expect(failures.length).toBeGreaterThan(20);
    expect(failures.filter((message) => !isDriverProblemMessage(message))).toEqual([]);
    for (const good of ["Assigned Work opened.", "Work update saved.", "Proof Sent.", "Location update saved.", "The team can see that you are free."]) {
      expect(isDriverProblemMessage(good)).toBe(false);
    }
  });

  it("shows work messages on every work tab", () => {
    const workTab = app.slice(app.indexOf('workPanel === "work" ? ('), app.indexOf('workPanel === "proof" ? ('));
    expect(workTab.match(/<DriverMessage message=\{workMessage\}/g)).toHaveLength(2);
  });

  it("never stops location with the Back button", () => {
    const start = app.indexOf('BackHandler.addEventListener("hardwareBackPress"');
    const back = app.slice(start, app.indexOf("return () => subscription.remove()", start));
    expect(back).toContain("goToBackground()");
    expect(back).not.toContain("stopKeepingLocationOn");
    expect(app).not.toContain("exitApp");
  });
});
