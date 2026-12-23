import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { businessLabels } from "@kootha/shared";
import { translateDriverText } from "../apps/driver/src/translate";

const app = readFileSync(path.resolve("apps/driver/App.tsx"), "utf8");
const hasTelugu = (text: string) => /[\u0C00-\u0C7F]/.test(text);

describe("driver app in Telugu", () => {
  it("has Telugu for every fixed phrase the app shows through t()", () => {
    const phrases = [...app.matchAll(/\bt\("((?:[^"\\]|\\.)+)"\)/g)].map((match) => match[1].replace(/\\"/g, '"'));
    expect(phrases.length).toBeGreaterThan(50);
    expect(phrases.filter((phrase) => !hasTelugu(translateDriverText(phrase, "te")))).toEqual([]);
  });

  it("has Telugu for every message the app sets", () => {
    const messages = [...app.matchAll(/set(?:Work|Location|Status)Message\("([^"]+)"\)/g)].map((match) => match[1])
      .concat([...app.matchAll(/toDriverErrorMessage\(error, "([^"]+)"\)/g)].map((match) => match[1]))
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

  it("remembers the mobile number but never the Work Code", () => {
    expect(app).toContain("AsyncStorage.setItem(driverMobileStorageKey");
    expect(app).not.toMatch(/AsyncStorage\.setItem\([^)]*workCode/i);
  });
});
