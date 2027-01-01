// Version B. The road and van are measured in the street photo's 1672 x 941 coordinates.
const driveSeconds = 3.55;
export const calls = [3.27, 4.39];
export const motionSeconds = 5.6;
export const clamp = (x: number) => Math.min(1, Math.max(0, x));

export function heroFrameAt(seconds: number) {
  // Integrate a constant cruise followed by a cosine brake. Distance, not
  // elapsed time, drives the wheels and small bumps in the road.
  const time = clamp(seconds / driveSeconds);
  const cruise = 0.49;
  const brake = 1 - cruise;
  const q = clamp((time - cruise) / brake);
  const speed = 0.5 + 0.5 * Math.cos(Math.PI * q);
  const distance = (Math.min(time, cruise) + brake * (q + Math.sin(Math.PI * q) / Math.PI) / 2) / (cruise + brake / 2);
  const road = 20 * distance;
  const settle = Math.max(0, seconds - driveSeconds + 0.12);
  const lift = speed * (1.04 * Math.sin(road) + 0.56 * Math.sin(2.1 * road + 0.2) + 0.36 * Math.sin(3.68 * road - 1));
  const pitch = seconds >= 4.5 ? 0 : 0.008 * Math.sin(q * Math.PI) - 0.0038 * Math.sin(12 * settle) * Math.exp(-5 * settle);
  const remaining = 1.02 * (1 - distance);
  return {
    distance, remaining, speed, lift, pitch,
    scale: 1 / (1 + remaining),
    // The rolling wheel overlays fade away to reveal the parked wheels.
    turn: speed ? distance * 4.1 * 360 : 0
  };
}

export function vanProjection(seconds: number) {
  const frame = heroFrameAt(seconds);
  const { remaining, lift, pitch } = frame;
  const lane = -293 * remaining + 70 * remaining ** 2;
  // The side and front meet at column 164. Each recedes at its own angle.
  const depth = (x: number) => x < 164 ? 1.255 - 0.00172 * x : 0.973 + 0.000163 * (x - 164);
  const scaleAt = (x: number) => depth(x) / (depth(x) + remaining);
  const screenX = (x: number) => 836 + ((94 + x) * depth(x) + lane) / (depth(x) + remaining);
  const screenY = (x: number, y: number) => 505 + scaleAt(x) * (y - 205);
  const bounce = (x: number) => lift + (x - 48) * pitch;
  const stretch = (x: number) => (screenX(x + 2) - screenX(x - 2)) / 4;
  return { ...frame, scaleAt, screenX, screenY, bounce, stretch };
}
