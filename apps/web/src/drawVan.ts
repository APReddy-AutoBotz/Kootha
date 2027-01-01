import { calls, clamp, vanProjection } from "./heroMotion";

type Projection = ReturnType<typeof vanProjection>;
type Context = CanvasRenderingContext2D;
type Artwork = Record<"van" | "shadow" | "bird" | "front" | "rear" | "frontSpin" | "rearSpin", HTMLImageElement>;
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));

// Only the moving part of the street needs a drawing surface. Its origin in
// the original photo is (720, 200), with room above the roof for both calls.
const left = 720, top = 200;
const wheels = [
  ["rear", 36.4, 421.7, 62, 0.355],
  ["front", 150.7, 465, 75, 0.363]
] as const;

function shadow(ctx: Context, x: number, y: number, w: number, h: number, alpha: number, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(w, h);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  gradient.addColorStop(0, `rgba(34,15,6,${alpha})`);
  gradient.addColorStop(0.48, `rgba(36,17,5,${alpha * 0.66})`);
  gradient.addColorStop(1, "rgba(28,12,4,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}

function drawShadows(ctx: Context, p: Projection, image: HTMLImageElement) {
  const { scaleAt, screenX: x, screenY: y } = p;
  const s = scaleAt(230);
  shadow(ctx, x(242), y(242, 470), 278 * s, 49 * s, 0.47, 0.095);
  shadow(ctx, x(167), y(167, 487), 202 * s, 23 * s, 0.48, 0.15);
  ctx.globalAlpha = 0.73;
  ctx.drawImage(image, x(0), y(185, 0), x(550) - x(0), 560 * s);
  ctx.globalAlpha = 1;
  for (const [u, v, width] of [[38, 471, 36], [152, 521, 47], [379, 484, 57]]) {
    shadow(ctx, x(u), y(u, v), width * scaleAt(u), 8 * scaleAt(u), 0.85, 0.02);
  }
}

function drawDetails(ctx: Context, p: Projection, images: Artwork) {
  const { screenX: x, screenY: y, scaleAt, stretch, bounce, speed } = p;
  // Centre the ivory bird on the sloping orange panel above the grille.
  const centre = 321, height = 323.5;
  const s = scaleAt(centre), width = stretch(centre);
  const slope = (y(centre + 4, height) - y(centre - 4, height)) / 8;
  ctx.save();
  ctx.transform(width, slope + s * (p.pitch - 0.021), 0.21 * width, s, x(centre), y(centre, height + bounce(centre)));
  const { bird } = images;
  ctx.globalAlpha = 0.945;
  ctx.drawImage(bird, -bird.naturalWidth / 8, -bird.naturalHeight / 8, bird.naturalWidth / 4, bird.naturalHeight / 4);
  ctx.restore();

  if (speed === 0) return;
  for (const [name, u, v, size, ratio] of wheels) {
    const radius = size / 2;
    ctx.save();
    ctx.translate(x(u), y(u, v));
    ctx.scale(stretch(u) * ratio, scaleAt(u));
    ctx.rotate(p.turn * Math.PI / 180);
    ctx.globalAlpha = clamp(speed * 10);
    ctx.drawImage(images[name], -radius, -radius, size, size);
    ctx.globalAlpha *= clamp(speed * 1.5 - 0.49);
    ctx.drawImage(images[`${name}Spin`], -radius, -radius, size, size);
    ctx.restore();
  }
}

function drawCalls(ctx: Context, p: Projection, seconds: number) {
  ctx.save();
  ctx.lineCap = "round";
  for (const [pass, at] of calls.entries()) {
    for (let ring = 0; ring < 3; ring++) {
      const life = (seconds - at - ring * 0.146) / 0.898;
      if (life < 0 || life >= 1) continue;
      ctx.globalAlpha = (pass ? 0.94 : 1) * smooth(life / 0.14) * (1 - smooth((life - 0.38) / 0.62));
      for (const side of [-1, 1]) {
        const u = side < 0 ? 197 : 262;
        const angle = -Math.PI / 2 + side * (0.99 - 0.06 * life);
        const spread = 0.48 + 0.065 * life;
        const radius = (38 + 77 * life - 10 * life ** 2) * p.scaleAt(u);
        ctx.beginPath();
        ctx.arc(p.screenX(u), p.screenY(u, 57 + p.bounce(u)), radius, angle - spread, angle + spread);
        ctx.strokeStyle = "rgba(96,36,4,.28)";
        ctx.lineWidth = 8 - 2 * life;
        ctx.stroke();
        ctx.strokeStyle = "#fff5d9";
        ctx.lineWidth = 4.9 - 1.05 * life;
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

// Light the source once per frame before projecting its two faces. The
// change in light fades out as the vehicle reaches the parked position.
function lightBody(body: Context, image: HTMLImageElement, p: Projection) {
  body.clearRect(0, 0, 550, 560);
  body.drawImage(image, 0, 0, 550, 560);
  body.save();
  body.globalCompositeOperation = "source-atop";
  body.globalAlpha = clamp(p.remaining * 16);
  const shadeAt = 455 - p.distance * 612;
  const shade = body.createLinearGradient(shadeAt - 120, 0, shadeAt + 180, 0);
  for (const [position, alpha] of [[0, 0], [0.4, 0.108], [0.7, 0.01], [0.8, 0.048], [1, 0]]) {
    shade.addColorStop(position, `rgba(0,0,0,${alpha})`);
  }
  body.fillStyle = shade;
  body.fillRect(0, 0, 550, 560);
  body.beginPath();
  body.moveTo(145, 161);
  body.lineTo(345, 161);
  body.lineTo(395, 295);
  body.lineTo(170, 295);
  body.closePath();
  body.clip();
  body.transform(1, 0, -0.42, 1, p.distance * 530 - 15, 0);
  const reflection = body.createLinearGradient(-72, 0, 72, 0);
  reflection.addColorStop(0, "rgba(255,235,175,0)");
  reflection.addColorStop(0.5, "rgba(255,235,175,0.13)");
  reflection.addColorStop(1, "rgba(255,235,175,0)");
  body.fillStyle = reflection;
  body.fillRect(-72, 160, 144, 136);
  body.restore();
}

// Map each visible column back to the artwork. Whole destination pixels
// prevent seams. The tyres stay on the ground while the suspension moves.
function drawBody(ctx: Context, body: Context, p: Projection) {
  const { screenX: x, screenY: y } = p;
  let column = 0, start = x(0), end = x(1);
  const limit = Math.round(x(495));
  for (let dx = Math.round(start); dx < limit; dx++) {
    while (dx + 0.5 > end) {
      column++;
      start = end;
      end = x(column + 1);
    }
    const u = column + (dx + 0.5 - start) / (end - start);
    const roof = y(u, p.bounce(u));
    ctx.drawImage(body.canvas, u - 0.5, 0, 1, 535, dx, roof, 1, y(u, 535) - roof);
  }
}

export function createVanRenderer(canvas: HTMLCanvasElement, images: Artwork) {
  const ctx = canvas.getContext("2d");
  const buffer = document.createElement("canvas");
  buffer.width = 550;
  buffer.height = 560;
  const body = buffer.getContext("2d");
  if (!ctx || !body) return null;

  return (seconds: number) => {
    const p = vanProjection(seconds);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(-left, -top);
    drawShadows(ctx, p, images.shadow);
    if (seconds >= 4.5) {
      ctx.drawImage(images.van, 930, 300, 550, 560);
    } else {
      lightBody(body, images.van, p);
      drawBody(ctx, body, p);
    }
    drawDetails(ctx, p, images);
    drawCalls(ctx, p, seconds);
    ctx.restore();
  };
}
