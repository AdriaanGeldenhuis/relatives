import type Phaser from 'phaser';
import { GEM_COLORS } from '../../core/types';
import type { GemColor, ObstacleKind } from '../../core/types';

/** Every texture is drawn on a 128-unit grid; `paint` scales it up so it stays sharp on dense screens. */
const SIZE = 128;
const TAU = Math.PI * 2;
const BLOCKERS: readonly ObstacleKind[] = ['ice', 'crate', 'stone', 'vines', 'chain', 'treasure', 'barrier'];

function paint(
  textures: Phaser.Textures.TextureManager,
  key: string,
  scale: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): void {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE * scale;
  canvas.height = SIZE * scale;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.scale(scale, scale);
    draw(ctx);
    textures.addCanvas(key, canvas);
  }
}

function gradient(
  ctx: CanvasRenderingContext2D,
  light: string,
  mid: string,
  dark: string,
): CanvasGradient {
  const fill = ctx.createLinearGradient(16, 8, 99, 117);
  fill.addColorStop(0, light);
  fill.addColorStop(0.42, mid);
  fill.addColorStop(1, dark);
  return fill;
}

function roundedRectangle(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, corner: number): void {
  const radius = Math.min(corner, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function frame(ctx: CanvasRenderingContext2D, fill: string | CanvasGradient, edge: string, x = 11, y = 11, w = 106, h = 106, radius = 14): void {
  ctx.fillStyle = fill;
  ctx.strokeStyle = edge;
  ctx.lineWidth = 3;
  roundedRectangle(ctx, x, y, w, h, radius);
  ctx.fill();
  ctx.stroke();
}

function path(ctx: CanvasRenderingContext2D, points: readonly [number, number][], color: string, width: number): void {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, fill: string | CanvasGradient): void {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

/** Texture keys shared by the board scene and its effects. */
export const ART = {
  arrowRow: 'mm-special-lightning-row',
  arrowColumn: 'mm-special-lightning-column',
  wings: 'mm-special-butterfly',
  orb: 'mm-special-rainbow',
  glass: 'mm-orb-glass',
  glint: 'mm-fx-glint',
  spark: 'mm-fx-spark',
  glow: 'mm-fx-glow',
  head: 'mm-fx-head',
} as const;
export const bombArt = (color: GemColor): string => `mm-special-bomb-${color}`;

/**
 * Where the bomb art puts its emblem recess and its fuse tip, in texture units from the centre of
 * the 128-unit grid; the scene scales these to the displayed size.
 */
export const BOMB_EMBLEM = { x: -3, y: 10, radius: 36 };
export const BOMB_FUSE = { x: 49, y: -56 };

const BOMB_TONES: Record<GemColor, readonly [string, string, string]> = {
  ruby: ['#ffb3c3', '#f0345e', '#6a0c2c'],
  sapphire: ['#bde5ff', '#2b8ff5', '#0d3075'],
  gold: ['#fff6bf', '#f7c128', '#7a4c08'],
  emerald: ['#c0ffe0', '#1cc27d', '#07492f'],
  amethyst: ['#efd3ff', '#a04af0', '#3d1170'],
  amber: ['#ffd3aa', '#fb7d24', '#77300a'],
};
const OUTLINE = '#1a0b26';

/**
 * Arrow: a bold double-headed arrow across the whole gem, with a dark outline, a warm glow and a
 * white-to-gold core, so it reads on every gem colour. Drawn across; columns turn it upright.
 */
function drawArrow(ctx: CanvasRenderingContext2D, upright: boolean, scale: number): void {
  if (upright) {
    ctx.translate(64, 64);
    ctx.rotate(Math.PI / 2);
    ctx.translate(-64, -64);
  }
  const shaft = 7.5;
  const head = 29;
  ctx.beginPath();
  ctx.moveTo(5, 64);
  ctx.lineTo(36, 64 - head);
  ctx.lineTo(36, 64 - shaft);
  ctx.lineTo(92, 64 - shaft);
  ctx.lineTo(92, 64 - head);
  ctx.lineTo(123, 64);
  ctx.lineTo(92, 64 + head);
  ctx.lineTo(92, 64 + shaft);
  ctx.lineTo(36, 64 + shaft);
  ctx.lineTo(36, 64 + head);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(255, 214, 110, 0.95)';
  // Shadow blur ignores the canvas transform, so it follows the paint scale by hand.
  ctx.shadowBlur = 9 * scale;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 9;
  ctx.stroke();
  ctx.shadowBlur = 0;
  const core = ctx.createLinearGradient(0, 64 - head, 0, 64 + head);
  core.addColorStop(0, '#ffffff');
  core.addColorStop(0.45, '#fff8d6');
  core.addColorStop(0.62, '#ffe27a');
  core.addColorStop(1, '#ffb52e');
  ctx.fillStyle = core;
  ctx.fill();
  // The shaft's core is see-through, so a narrow gem under an upright Arrow (the Sapphire Crystal) keeps its colour.
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
  ctx.fillRect(38, 64 - shaft + 1.5, 52, (shaft - 1.5) * 2);
  ctx.restore();
  ctx.lineCap = 'round';
  path(ctx, [[18, 64], [110, 64]], 'rgba(255, 255, 255, 0.95)', 3.2);
}

/** Bomb: a round body in the gem's colour, a dark recess for the gem emblem, and a short fuse. */
function drawBomb(ctx: CanvasRenderingContext2D, color: GemColor, scale: number): void {
  const [light, mid, dark] = BOMB_TONES[color];
  const cx = 61;
  const cy = 71;
  const radius = 49;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // The fuse cord and its metal cap sit behind the body's outline.
  ctx.beginPath();
  ctx.moveTo(92, 34);
  ctx.quadraticCurveTo(101, 13, 64 + BOMB_FUSE.x, 64 + BOMB_FUSE.y);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.strokeStyle = '#d9b27a';
  ctx.lineWidth = 4.5;
  ctx.stroke();
  ctx.save();
  ctx.translate(93, 36);
  ctx.rotate(0.66);
  roundedRectangle(ctx, -11, -8, 22, 15, 4);
  ctx.fillStyle = OUTLINE;
  ctx.fill();
  roundedRectangle(ctx, -8, -5.5, 16, 10, 3);
  const metal = ctx.createLinearGradient(-8, -6, 8, 6);
  metal.addColorStop(0, '#fff3cf');
  metal.addColorStop(0.5, '#c3a170');
  metal.addColorStop(1, '#6d5233');
  ctx.fillStyle = metal;
  ctx.fill();
  ctx.restore();
  ctx.shadowColor = 'rgba(12, 4, 22, 0.8)';
  ctx.shadowBlur = 6 * scale;
  circle(ctx, cx, cy, radius + 4, OUTLINE);
  ctx.shadowBlur = 0;
  const body = ctx.createRadialGradient(cx - 17, cy - 21, 3, cx, cy, radius);
  body.addColorStop(0, light);
  body.addColorStop(0.38, mid);
  body.addColorStop(0.8, mid);
  body.addColorStop(1, dark);
  circle(ctx, cx, cy, radius, body);
  // A rim light along the lower right and a gloss highlight at the upper left.
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 4, 0.15, 1.45);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.save();
  ctx.translate(cx - 22, cy - 29);
  ctx.rotate(-0.62);
  ctx.beginPath();
  ctx.ellipse(0, 0, 11.5, 6, 0, 0, TAU);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  ctx.fill();
  ctx.restore();
  const x = 64 + BOMB_EMBLEM.x;
  const y = 64 + BOMB_EMBLEM.y;
  const recess = ctx.createRadialGradient(x, y - 4, 6, x, y, BOMB_EMBLEM.radius);
  recess.addColorStop(0, 'rgba(255, 248, 232, 0.55)');
  recess.addColorStop(0.6, 'rgba(255, 240, 220, 0.18)');
  recess.addColorStop(1, 'rgba(14, 5, 24, 0.55)');
  circle(ctx, x, y, BOMB_EMBLEM.radius, recess);
  ctx.beginPath();
  ctx.arc(x, y, BOMB_EMBLEM.radius, 0, TAU);
  ctx.strokeStyle = 'rgba(26, 11, 38, 0.7)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
}

/** Butterfly wings that sit behind a smaller gem; the scene flaps them by squeezing them sideways. */
function drawWings(ctx: CanvasRenderingContext2D, scale: number): void {
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(64, 0);
    ctx.scale(side, 1);
    ctx.translate(-64, 0);
    const upper = new Path2D();
    upper.moveTo(66, 56);
    upper.bezierCurveTo(76, 18, 112, 2, 122, 22);
    upper.bezierCurveTo(129, 40, 110, 62, 70, 64);
    upper.closePath();
    const lower = new Path2D();
    lower.moveTo(68, 66);
    lower.bezierCurveTo(98, 64, 122, 80, 113, 104);
    lower.bezierCurveTo(104, 124, 76, 108, 67, 72);
    lower.closePath();
    ctx.shadowColor = 'rgba(255, 196, 240, 0.9)';
    ctx.shadowBlur = 7 * scale;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 7;
    ctx.stroke(lower);
    ctx.stroke(upper);
    ctx.shadowBlur = 0;
    const top = ctx.createLinearGradient(70, 60, 120, 10);
    top.addColorStop(0, '#ff4fb4');
    top.addColorStop(0.5, '#ffa13a');
    top.addColorStop(1, '#fff7a8');
    ctx.fillStyle = top;
    ctx.fill(upper);
    const bottom = ctx.createLinearGradient(70, 68, 112, 112);
    bottom.addColorStop(0, '#ff63a8');
    bottom.addColorStop(1, '#a24dff');
    ctx.fillStyle = bottom;
    ctx.fill(lower);
    path(ctx, [[74, 56], [96, 34], [114, 22]], 'rgba(255, 248, 205, 0.85)', 2.6);
    circle(ctx, 112, 30, 6.5, '#fffbea');
    circle(ctx, 103, 98, 5.5, '#fffbea');
    circle(ctx, 112, 30, 3, '#ff4fb4');
    ctx.restore();
  }
  for (const side of [-1, 1]) {
    const antenna: [number, number][] = [[64 + side * 5, 30], [64 + side * 10, 16], [64 + side * 17, 9]];
    path(ctx, antenna, OUTLINE, 5);
    path(ctx, antenna, '#ffe7a3', 2);
    circle(ctx, 64 + side * 18, 8, 5, OUTLINE);
    circle(ctx, 64 + side * 18, 8, 3, '#fff2b8');
  }
}

/** Rainbow Orb: the spinning colour ring. Its glass highlight is a separate, still texture. */
function drawOrb(ctx: CanvasRenderingContext2D): void {
  const ring = typeof ctx.createConicGradient === 'function'
    ? ctx.createConicGradient(-0.65, 64, 64)
    : ctx.createLinearGradient(17, 32, 110, 96);
  const colors = ['#ff4d6d', '#ffad3b', '#fff36b', '#4dff9a', '#3bd5ff', '#7c6bff', '#ff5ce1', '#ff4d6d'];
  for (const [offset, color] of colors.entries()) ring.addColorStop(offset / (colors.length - 1), color);
  circle(ctx, 64, 64, 54, OUTLINE);
  circle(ctx, 64, 64, 50, ring);
  const core = ctx.createRadialGradient(64, 64, 2, 64, 64, 30);
  core.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  core.addColorStop(0.4, 'rgba(255, 252, 240, 0.5)');
  core.addColorStop(1, 'rgba(255, 255, 255, 0)');
  circle(ctx, 64, 64, 30, core);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  for (let spoke = 0; spoke < 3; spoke++) {
    ctx.beginPath();
    ctx.arc(64, 64, 30, spoke * TAU / 3, spoke * TAU / 3 + 1.1);
    ctx.stroke();
  }
}

function drawGlass(ctx: CanvasRenderingContext2D): void {
  const shade = ctx.createRadialGradient(50, 46, 8, 64, 64, 52);
  shade.addColorStop(0, 'rgba(255, 255, 255, 0)');
  shade.addColorStop(0.75, 'rgba(40, 20, 90, 0)');
  shade.addColorStop(1, 'rgba(30, 12, 70, 0.42)');
  circle(ctx, 64, 64, 50, shade);
  ctx.save();
  ctx.translate(46, 40);
  ctx.rotate(-0.7);
  ctx.beginPath();
  ctx.ellipse(0, 0, 17, 9, 0, 0, TAU);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(255, 246, 255, 0.85)';
  ctx.beginPath();
  ctx.ellipse(64, 64, 55, 15, -0.51, 0.19, 2.75);
  ctx.stroke();
  for (const [x, y, r] of [[83, 53, 3], [30, 92, 3.5], [96, 28, 3]]) circle(ctx, x, y, r, '#fffaf1');
}

/** A soft white streak that runs along an Arrow. */
function drawGlint(ctx: CanvasRenderingContext2D): void {
  ctx.translate(64, 64);
  ctx.scale(1, 0.32);
  const fill = ctx.createRadialGradient(0, 0, 0, 0, 0, 60);
  fill.addColorStop(0, 'rgba(255, 255, 255, 1)');
  fill.addColorStop(0.4, 'rgba(255, 246, 210, 0.55)');
  fill.addColorStop(1, 'rgba(255, 230, 160, 0)');
  circle(ctx, 0, 0, 60, fill);
}

/** A four-pointed spark: the bomb's lit fuse and the butterfly's trail. */
function drawSpark(ctx: CanvasRenderingContext2D): void {
  const halo = ctx.createRadialGradient(64, 64, 0, 64, 64, 46);
  halo.addColorStop(0, 'rgba(255, 250, 220, 0.95)');
  halo.addColorStop(0.35, 'rgba(255, 190, 80, 0.55)');
  halo.addColorStop(1, 'rgba(255, 120, 40, 0)');
  circle(ctx, 64, 64, 46, halo);
  ctx.beginPath();
  for (let point = 0; point < 8; point++) {
    const angle = point * Math.PI / 4 - Math.PI / 2;
    const reach = point % 2 ? 9 : 40;
    ctx.lineTo(64 + Math.cos(angle) * reach, 64 + Math.sin(angle) * reach);
  }
  ctx.closePath();
  ctx.fillStyle = '#fffbe8';
  ctx.fill();
}

function drawGlow(ctx: CanvasRenderingContext2D): void {
  const fill = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  fill.addColorStop(0, 'rgba(255, 252, 240, 1)');
  fill.addColorStop(0.3, 'rgba(255, 226, 150, 0.6)');
  fill.addColorStop(0.65, 'rgba(255, 170, 90, 0.18)');
  fill.addColorStop(1, 'rgba(255, 150, 80, 0)');
  circle(ctx, 64, 64, 64, fill);
}

/** A flying arrowhead with a fading tail, pointing right. */
function drawHead(ctx: CanvasRenderingContext2D, scale: number): void {
  const tail = ctx.createLinearGradient(0, 0, 84, 0);
  tail.addColorStop(0, 'rgba(255, 220, 120, 0)');
  tail.addColorStop(1, 'rgba(255, 246, 210, 0.9)');
  ctx.beginPath();
  ctx.moveTo(0, 62);
  ctx.lineTo(76, 51);
  ctx.lineTo(76, 77);
  ctx.lineTo(0, 66);
  ctx.closePath();
  ctx.fillStyle = tail;
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(120, 64);
  ctx.lineTo(64, 27);
  ctx.lineTo(80, 64);
  ctx.lineTo(64, 101);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(255, 214, 110, 1)';
  ctx.shadowBlur = 10 * scale;
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.shadowBlur = 0;
  const core = ctx.createLinearGradient(0, 24, 0, 104);
  core.addColorStop(0, '#ffffff');
  core.addColorStop(0.5, '#fff3c0');
  core.addColorStop(1, '#ffb52e');
  ctx.fillStyle = core;
  ctx.fill();
}

function drawPod(ctx: CanvasRenderingContext2D): void {
  const halo = ctx.createRadialGradient(64, 61, 14, 64, 64, 58);
  halo.addColorStop(0, '#e7fdff');
  halo.addColorStop(0.6, 'rgba(130,235,255,.49)');
  halo.addColorStop(1, 'rgba(137,204,255,0)');
  circle(ctx, 64, 64, 58, halo);
  ctx.beginPath();
  ctx.moveTo(64, 13);
  ctx.bezierCurveTo(74, 36, 104, 42, 104, 79);
  ctx.bezierCurveTo(104, 105, 69, 117, 64, 117);
  ctx.bezierCurveTo(49, 115, 24, 104, 24, 79);
  ctx.bezierCurveTo(24, 44, 55, 34, 64, 13);
  ctx.fillStyle = gradient(ctx, '#fff3af', '#aaf4ef', '#3d9dbe');
  ctx.strokeStyle = '#e9ffdb';
  ctx.lineWidth = 4;
  ctx.fill();
  ctx.stroke();
  circle(ctx, 51, 74, 5, '#39265a');
  circle(ctx, 77, 74, 5, '#39265a');
  circle(ctx, 49, 72, 1.5, '#fdfcff');
  circle(ctx, 75, 72, 1.5, '#fdfcff');
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(64, 80, 9, 0.37, Math.PI - 0.37);
  ctx.strokeStyle = '#42718a';
  ctx.lineWidth = 3;
  ctx.stroke();
}

function drawWood(ctx: CanvasRenderingContext2D, treasure: boolean): void {
  frame(ctx, gradient(ctx, '#be8752', '#75452b', '#321e26'), treasure ? '#e6bb68' : '#8c5838');
  for (const x of [34, 62, 91]) path(ctx, [[x, 14], [x + 2, 63], [x, 113]], '#3d2429', 4);
  const metal = treasure ? '#e9bd67' : '#bc814d';
  if (treasure) {
    frame(ctx, gradient(ctx, '#55321f', '#582b2d', '#2b1828'), metal, 12, 39, 104, 73, 10);
    path(ctx, [[13, 61], [115, 61]], '#f6cb79', 7);
    frame(ctx, gradient(ctx, '#fcec99', '#e7ac58', '#81503c'), '#ffe2a0', 46, 46, 36, 43, 7);
    circle(ctx, 64, 65, 5, '#47243e');
    path(ctx, [[64, 67], [64, 76]], '#47243e', 4);
  } else {
    path(ctx, [[18, 20], [110, 107]], '#46282a', 17);
    path(ctx, [[17, 19], [110, 106]], '#a76d42', 11);
    path(ctx, [[19, 106], [109, 19]], '#412828', 17);
    path(ctx, [[18, 105], [109, 18]], metal, 11);
    for (const [x, y] of [[19, 19], [109, 19], [19, 107], [109, 107]]) circle(ctx, x, y, 3, '#f3bc76');
  }
}

function drawStone(ctx: CanvasRenderingContext2D, layered: boolean): void {
  const bright = layered ? '#866fac' : '#768599';
  const mid = layered ? '#4c376f' : '#46536c';
  const dark = layered ? '#241931' : '#222c42';
  frame(ctx, dark, bright, 9, 9, 110, 110, 15);
  const bricks = [[13, 13, 50, 30], [66, 13, 49, 30], [13, 47, 27, 32], [43, 47, 72, 32], [13, 83, 57, 31], [74, 83, 41, 31]];
  for (const [x, y, width, height] of bricks) {
    frame(ctx, gradient(ctx, bright, mid, dark), dark, x, y, width, height, 7);
  }
  path(ctx, [[73, 12], [58, 41], [80, 58], [55, 93], [65, 115]], '#171526', 4);
  if (layered) {
    path(ctx, [[23, 66], [64, 29], [103, 66], [64, 102], [23, 66]], '#e3b1ff', 3);
    path(ctx, [[50, 70], [64, 53], [78, 70], [64, 84], [50, 70]], '#c683fa', 5);
  }
}

function drawIce(ctx: CanvasRenderingContext2D): void {
  frame(ctx, gradient(ctx, 'rgba(220,250,255,.45)', 'rgba(121,216,246,.12)', 'rgba(75,148,249,.38)'), '#9ee7fa', 9, 9, 110, 110, 12);
  path(ctx, [[12, 47], [28, 24], [56, 21], [72, 10]], '#ecfcff', 4);
  path(ctx, [[115, 62], [96, 83], [101, 100], [74, 118]], '#e6faff', 3);
  path(ctx, [[29, 24], [36, 39], [22, 54]], '#c9f5ff', 3);
  path(ctx, [[96, 83], [77, 82], [68, 102]], '#a6e4ff', 3);
}

function drawVines(ctx: CanvasRenderingContext2D): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  path(ctx, [[6, 43], [16, 19], [49, 12], [66, 25], [97, 20], [116, 43]], '#143f38', 10);
  path(ctx, [[10, 85], [19, 111], [60, 116], [86, 103], [117, 91], [122, 66]], '#164034', 10);
  path(ctx, [[6, 41], [16, 19], [49, 12], [66, 25], [97, 20], [116, 43]], '#7cba63', 5);
  path(ctx, [[10, 85], [19, 111], [60, 116], [86, 103], [117, 91], [122, 66]], '#71b862', 5);
  for (const [x, y, rotation] of [[28, 18, 0.43], [65, 30, 0.94], [104, 29, -0.62], [25, 103, -0.31], [59, 106, -0.81], [98, 96, 0.46]]) {
    ctx.beginPath();
    ctx.ellipse(x, y, 12, 5, rotation, 0, TAU);
    ctx.fillStyle = '#bcdf79';
    ctx.fill();
  }
}

function drawChain(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.translate(64, 64);
  ctx.rotate(-Math.PI / 4);
  for (const x of [-68, -39, -10, 19, 48]) {
    roundedRectangle(ctx, x, -9, 36, 18, 9);
    ctx.strokeStyle = '#1a2340';
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.strokeStyle = '#b7c3dc';
    ctx.lineWidth = 6;
    ctx.stroke();
  }
  ctx.restore();
  frame(ctx, gradient(ctx, '#fff1a7', '#c78d50', '#775331'), '#f5d991', 50, 49, 28, 31, 6);
  circle(ctx, 64, 63, 4, '#3b2642');
}

/** `scale` 2 paints 256 px textures for high quality; 1 keeps 128 px for the low-quality canvas renderer. */
export function installBoardTextures(textures: Phaser.Textures.TextureManager, scale = 2): void {
  paint(textures, 'mm-delivery', scale, drawPod);
  paint(textures, ART.arrowRow, scale, (ctx) => drawArrow(ctx, false, scale));
  paint(textures, ART.arrowColumn, scale, (ctx) => drawArrow(ctx, true, scale));
  for (const color of GEM_COLORS) paint(textures, bombArt(color), scale, (ctx) => drawBomb(ctx, color, scale));
  paint(textures, ART.wings, scale, (ctx) => drawWings(ctx, scale));
  paint(textures, ART.orb, scale, drawOrb);
  paint(textures, ART.glass, scale, drawGlass);
  paint(textures, ART.head, scale, (ctx) => drawHead(ctx, scale));
  // Soft, small or fast-moving art needs only half the resolution.
  const soft = Math.max(1, scale / 2);
  paint(textures, ART.glint, soft, drawGlint);
  paint(textures, ART.spark, soft, drawSpark);
  paint(textures, ART.glow, soft, drawGlow);
  for (const kind of BLOCKERS) {
    paint(textures, `mm-obstacle-${kind}`, scale, (ctx) => {
      switch (kind) {
        case 'ice': drawIce(ctx); break;
        case 'crate': drawWood(ctx, false); break;
        case 'stone': drawStone(ctx, false); break;
        case 'vines': drawVines(ctx); break;
        case 'chain': drawChain(ctx); break;
        case 'treasure': drawWood(ctx, true); break;
        case 'barrier': drawStone(ctx, true); break;
      }
    });
  }
}
