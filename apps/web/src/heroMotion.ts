// Drives the announcement van up the street to where it stands in the photo.
// The van moves along its own line of travel, so its size and place on the road
// follow real perspective: scale is 1 / distance.
const driveSeconds = 4.8;
const callSeconds = 4.2;
const startDistance = 2; // in units of the final distance
const cruiseShare = 0.42; // part of the drive before it begins to slow down
const wheelTurns = 5;

export type HeroMotionState = "waiting" | "driving" | "calling" | "still";

export type HeroMotionFrame = {
  scale: number;
  turn: number; // degrees the wheels have turned
  speed: number; // 0 to 1
  lift: number; // small up and down movement, in percent of the van's height
  pitch: number; // nose dip while braking, in degrees
};

function speedAt(share: number): number {
  if (share <= 0 || share >= 1) return share <= 0 ? 1 : 0;
  if (share < cruiseShare) return 1;
  return 0.5 * (1 + Math.cos((Math.PI * (share - cruiseShare)) / (1 - cruiseShare)));
}

/** Share of the road covered, from 0 to 1. */
function travelledAt(share: number): number {
  const u = Math.min(1, Math.max(0, share));
  const total = cruiseShare + (1 - cruiseShare) / 2;
  if (u <= cruiseShare) return u / total;
  const w = 1 - cruiseShare;
  const x = u - cruiseShare;
  return (cruiseShare + 0.5 * (x + (w / Math.PI) * Math.sin((Math.PI * x) / w))) / total;
}

export function heroFrameAt(seconds: number): HeroMotionFrame {
  const share = seconds / driveSeconds;
  const travelled = travelledAt(share);
  const speed = speedAt(share);
  const settle = Math.max(0, seconds - driveSeconds);
  const braking = share > cruiseShare && share < 1 ? Math.sin((Math.PI * (share - cruiseShare)) / (1 - cruiseShare)) : 0;
  const rebound = settle > 0 && settle < 1.4 ? -Math.sin(settle * 9) * Math.exp(-settle * 4.2) : 0;
  return {
    scale: 1 / (startDistance - (startDistance - 1) * travelled),
    turn: travelled * wheelTurns * 360,
    speed,
    lift: speed * (0.22 * Math.sin(seconds * 13) + 0.14 * Math.sin(seconds * 21 + 1)),
    pitch: 0.55 * braking + 0.32 * rebound
  };
}

export function startHeroMotion(root: HTMLElement, onState: (state: HeroMotionState) => void): () => void {
  let clock = 0;
  let last = 0;
  let handle = 0;
  let state: HeroMotionState = "waiting";
  const set = (next: HeroMotionState) => { if (next !== state) { state = next; onState(next); } };
  const draw = (frame: HeroMotionFrame) => {
    root.style.setProperty("--van-scale", frame.scale.toFixed(5));
    root.style.setProperty("--van-lift", frame.lift.toFixed(3) + "%");
    root.style.setProperty("--van-pitch", frame.pitch.toFixed(3) + "deg");
    root.style.setProperty("--wheel-turn", frame.turn.toFixed(1) + "deg");
    root.style.setProperty("--wheel-show", Math.min(1, frame.speed * 6).toFixed(3));
    root.style.setProperty("--wheel-blur", Math.min(1, Math.max(0, frame.speed * 1.5 - 0.35)).toFixed(3));
  };
  const step = (now: number) => {
    // A hidden tab stops the clock, so the drive is never skipped.
    clock += Math.min(0.05, last ? (now - last) / 1000 : 0);
    last = now;
    draw(heroFrameAt(clock));
    if (clock < driveSeconds) set("driving");
    else if (clock < driveSeconds + callSeconds) set("calling");
    else { finish(); return; }
    handle = requestAnimationFrame(step);
  };
  const finish = () => { cancelAnimationFrame(handle); draw(heroFrameAt(driveSeconds + 10)); set("still"); };
  draw(heroFrameAt(0));
  handle = requestAnimationFrame(step);
  return finish;
}
