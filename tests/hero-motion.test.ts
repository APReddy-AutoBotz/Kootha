import { describe, expect, it } from "vitest";
import { calls, heroFrameAt, motionSeconds, vanProjection } from "../apps/web/src/heroMotion";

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

  it("keeps the front bird above the grille and both calls within the animation", () => {
    const parked = vanProjection(motionSeconds);
    expect(parked.screenX(321)).toBeCloseTo(1251);
    expect(parked.screenY(321, 323.5)).toBeCloseTo(623.5);
    expect(calls).toEqual([3.27, 4.39]);
    expect(calls[1] + 2 * 0.146 + 0.898).toBeLessThanOrEqual(motionSeconds);
    expect(heroFrameAt(3.55).speed).toBe(0);
  });
});
