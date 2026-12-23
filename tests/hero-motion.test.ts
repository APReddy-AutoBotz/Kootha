import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { heroFrameAt } from "../apps/web/src/heroMotion";

const scene = readFileSync(path.resolve("apps/web/src/HeroScene.tsx"), "utf8");
const css = readFileSync(path.resolve("apps/web/src/hero-scene.css"), "utf8");

describe("moving van on the home page", () => {
  it("drives towards the viewer without jumping back and stops where the photo has it", () => {
    let last = heroFrameAt(0);
    expect(last.scale).toBeCloseTo(0.5);
    for (let t = 1 / 60; t < 6; t += 1 / 60) {
      const next = heroFrameAt(t);
      expect(next.scale).toBeGreaterThanOrEqual(last.scale - 1e-9);
      expect(next.scale - last.scale).toBeLessThan(0.01);
      last = next;
    }
    const parked = heroFrameAt(30);
    expect(parked).toMatchObject({ scale: 1, speed: 0, lift: 0, pitch: 0 });
    expect(parked.turn % 360).toBeCloseTo(0);
  });

  it("can be stopped, stays still for people who ask for less motion, and is hidden from screen readers", () => {
    expect(scene).toContain("prefers-reduced-motion: reduce");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(scene).toContain("aria-label={moving ? stopLabel : playLabel}");
    expect(scene).toContain('aria-hidden="true"');
  });
});
