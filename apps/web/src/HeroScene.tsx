import { useCallback, useEffect, useRef, useState } from "react";
import { Pause, RotateCcw } from "lucide-react";
import { startHeroMotion } from "./heroMotion";
import type { HeroMotionState } from "./heroMotion";
import "./hero-scene.css";

const asset = (name: string) => `/assets/hero/${name}.webp`;

function CallWaves({ side }: { side: "left" | "right" }) {
  return <svg className={`hero-waves hero-waves-${side}`} viewBox="0 0 100 100" focusable="false">
    {[35, 48, 61].map((r) => <path key={r} d={`M ${50 - r * 0.6} ${50 - r * 0.8} A ${r} ${r} 0 0 1 ${50 + r * 0.6} ${50 - r * 0.8}`} />)}
  </svg>;
}

export function HeroScene({ playLabel, stopLabel }: { playLabel: string; stopLabel: string }) {
  const root = useRef<HTMLDivElement>(null);
  const stop = useRef<(() => void) | null>(null);
  const [state, setState] = useState<HeroMotionState>("waiting");

  const play = useCallback(() => {
    if (!root.current) return;
    stop.current?.();
    stop.current = startHeroMotion(root.current, setState);
  }, []);

  useEffect(() => {
    const element = root.current;
    if (!element) return undefined;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      element.style.setProperty("--van-scale", "1");
      setState("still");
      return undefined;
    }
    let active = true;
    const pictures = [...element.querySelectorAll("img")].map((image) => image.decode?.().catch(() => undefined));
    void Promise.all(pictures).then(() => { if (active) play(); });
    return () => { active = false; stop.current?.(); stop.current = null; };
  }, [play]);

  const moving = state === "driving" || state === "calling";
  return <>
    <div className="hero-scene" ref={root} data-state={state} aria-hidden="true">
      <div className="hero-stage">
        <img className="hero-street" src={asset("street")} alt="" {...{ fetchpriority: "high" }} />
        <div className="hero-van">
          <img src={asset("van-shadow")} alt="" />
          <div className="hero-van-body">
            <img src={asset("van")} alt="" />
            {(["front", "rear"] as const).map((wheel) => <span className={`hero-wheel hero-wheel-${wheel}`} key={wheel}>
              <img src={asset(`wheel-${wheel}`)} alt="" /><img className="hero-wheel-spin" src={asset(`wheel-${wheel}-spin`)} alt="" />
            </span>)}
            <CallWaves side="left" /><CallWaves side="right" />
          </div>
        </div>
      </div>
    </div>
    {state !== "waiting" && <button className="hero-motion-button" type="button" onClick={() => moving ? stop.current?.() : play()} aria-label={moving ? stopLabel : playLabel} title={moving ? stopLabel : playLabel}>
      {moving ? <Pause size={18} /> : <RotateCcw size={18} />}
    </button>}
  </>;
}
