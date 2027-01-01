import { useEffect, useRef, useState } from "react";
import { Pause, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { createVanRenderer } from "./drawVan";
import { motionSeconds } from "./heroMotion";
import "./hero-scene.css";

const asset = (file: string) => `/assets/hero/${file}`;
const image = (name: string) => {
  const img = new Image();
  img.src = asset(name);
  return img;
};

type Labels = { playLabel: string; stopLabel: string; hearLabel: string; muteLabel: string };
type Controls = { play: (withSound: boolean) => void; stop: () => void; mute: () => void };

export function HeroScene({ playLabel, stopLabel, hearLabel, muteLabel }: Labels) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const street = useRef<HTMLImageElement>(null);
  const controls = useRef<Controls | null>(null);
  const [state, setState] = useState<"waiting" | "still" | "moving" | "fallback">("waiting");
  const [audible, setAudible] = useState(false);

  useEffect(() => {
    const surface = canvas.current;
    const background = street.current;
    if (!surface || !background) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const images = {
      van: image("van.webp"), shadow: image("van-shadow.webp"), bird: image("bird.png"),
      front: image("wheel-front.webp"), frontSpin: image("wheel-front-spin.webp"),
      rear: image("wheel-rear.webp"), rearSpin: image("wheel-rear-spin.webp")
    };
    let disposed = false;
    let frame = 0;
    let audio: HTMLAudioElement | null = null;
    let draw: ReturnType<typeof createVanRenderer> = null;

    function stop() {
      cancelAnimationFrame(frame);
      if (audio) {
        audio.pause();
        audio = null;
      }
      setAudible(false);
      draw?.(motionSeconds);
      setState(draw ? "still" : "fallback");
    }

    function play(withSound: boolean) {
      stop();
      // Only a click on Hear the van requests audio. Use its playback clock
      // for the two calls, including when media is slow to start or buffering.
      if (withSound) {
        const clip = new Audio(asset("van-announcement.mp3"));
        audio = clip;
        setAudible(true);
        clip.onended = () => { if (audio === clip) stop(); };
        clip.onpause = () => { if (audio === clip && clip.paused) stop(); };
        void clip.play().catch(() => { if (audio === clip) stop(); });
        if (reduced?.matches || !draw) return;
      }
      if (!draw) return;
      setState("moving");
      const start = performance.now();
      const tick = (now: number) => {
        const seconds = audio ? audio.currentTime : (now - start) / 1000;
        if (seconds >= motionSeconds) {
          draw?.(motionSeconds);
          if (!audio) setState("still");
          return;
        }
        draw?.(Math.max(0, seconds));
        frame = requestAnimationFrame(tick);
      };
      tick(start);
    }

    function mute() {
      if (audio) audio.muted = true;
      setAudible(false);
    }

    const prepare = async () => {
      try {
        await Promise.all([background, ...Object.values(images)].map(img => img.decode()));
        if (disposed) return;
        draw = createVanRenderer(surface, images);
      } catch {
        if (disposed) return;
      }
      controls.current = { play, stop, mute };
      if (!draw || reduced?.matches || document.hidden) stop();
      else play(false);
    };
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", hide);
    reduced?.addEventListener("change", stop);
    void prepare();
    return () => {
      disposed = true;
      controls.current = null;
      document.removeEventListener("visibilitychange", hide);
      reduced?.removeEventListener("change", stop);
      cancelAnimationFrame(frame);
      audio?.pause();
      audio = null;
    };
  }, []);

  const moving = state === "moving";
  return <>
    <div className="hero-scene" data-state={state} aria-hidden="true">
      <div className="hero-stage">
        <img ref={street} className="hero-street" src={asset("street.webp")} alt="" {...{ fetchpriority: "high" }} />
        <canvas ref={canvas} width={768} height={704} className="hero-van" />
        {state === "fallback" && <div className="hero-parked">
          <img src={asset("van-shadow.webp")} alt="" />
          <img src={asset("van.webp")} alt="" />
          <img className="hero-bird" src={asset("bird.png")} alt="" />
        </div>}
      </div>
    </div>
    {state !== "waiting" && <div className="hero-controls">
      <button type="button" className="hero-sound-button" onClick={() => audible ? controls.current?.mute() : controls.current?.play(true)}>
        {audible ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
        {audible ? muteLabel : hearLabel}
      </button>
      {state !== "fallback" && <button className="hero-motion-button" type="button" onClick={() => moving ? controls.current?.stop() : controls.current?.play(false)} aria-label={moving ? stopLabel : playLabel} title={moving ? stopLabel : playLabel}>
        {moving ? <Pause size={18} /> : <RotateCcw size={18} />}
      </button>}
    </div>}
  </>;
}
