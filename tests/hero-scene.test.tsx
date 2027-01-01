// @vitest-environment jsdom
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HeroScene } from "../apps/web/src/HeroScene";
import { createVanRenderer } from "../apps/web/src/drawVan";
import { motionSeconds } from "../apps/web/src/heroMotion";

vi.mock("../apps/web/src/drawVan", () => ({ createVanRenderer: vi.fn() }));

async function setup(reduced = false) {
  const draw = vi.fn();
  vi.mocked(createVanRenderer).mockReturnValue(draw);
  vi.stubGlobal("matchMedia", () => ({ matches: reduced, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  // jsdom has no image decoder.
  Object.defineProperty(HTMLImageElement.prototype, "decode", { configurable: true, value: async () => {} });
  const audio = document.createElement("audio");
  const play = vi.spyOn(audio, "play").mockResolvedValue(undefined);
  const pause = vi.spyOn(audio, "pause").mockImplementation(() => {});
  const load = vi.fn(() => audio);
  vi.stubGlobal("Audio", load);
  let frame: FrameRequestCallback;
  vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => { frame = callback; return 1; }));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const view = render(<HeroScene playLabel="Replay" stopLabel="Stop" hearLabel="Hear the van" muteLabel="Mute" />);
  const hear = await screen.findByRole("button", { name: "Hear the van" });
  return { draw, audio, load, play, pause, view, hear, advance: () => frame(performance.now()) };
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLImageElement.prototype, "decode");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("homepage van playback", () => {
  it("starts and replays silently, follows the opt-in recording and stops it on request", async () => {
    const { draw, audio, load, play, pause, view, hear, advance } = await setup();
    expect(view.container.querySelector(".hero-scene")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByRole("button", { name: "Stop" })).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(hear);
    expect(load).toHaveBeenCalledWith("/assets/hero/van-announcement.mp3");
    expect(play).toHaveBeenCalledOnce();
    audio.currentTime = 3.75;
    act(advance);
    expect(draw).toHaveBeenLastCalledWith(3.75);
    fireEvent.click(screen.getByRole("button", { name: "Mute" }));
    expect(audio.muted).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(pause).toHaveBeenCalledOnce();
    expect(draw).toHaveBeenLastCalledWith(motionSeconds);
    fireEvent.click(screen.getByRole("button", { name: "Replay" }));
    expect(play).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();
  });

  it("lets visitors hear both greetings without motion when reduced motion is set", async () => {
    const { draw, hear, audio } = await setup(true);
    expect(draw).toHaveBeenLastCalledWith(motionSeconds);
    fireEvent.click(hear);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    fireEvent.ended(audio);
    expect(screen.getByRole("button", { name: "Hear the van" })).toBeTruthy();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
  });

  it("releases the recording when leaving the homepage", async () => {
    const { hear, pause, view } = await setup();
    fireEvent.click(hear);
    view.unmount();
    expect(pause).toHaveBeenCalledOnce();
  });
});
