import type Phaser from 'phaser';
import type { ObstacleKind, Special } from '../../core/types';

/** Every texture is drawn on a 128-unit grid; `paint` scales it up so it stays sharp on dense screens. */
const SIZE = 128;
const TAU = Math.PI * 2;
const SPECIALS: readonly Special[] = ['lightning-row', 'lightning-column', 'butterfly', 'bomb', 'rainbow'];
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

function drawOrb(ctx: CanvasRenderingContext2D): void {
  const ring = typeof ctx.createConicGradient === 'function'
    ? ctx.createConicGradient(-0.65, 64, 64)
    : ctx.createLinearGradient(17, 32, 110, 96);
  for (const [offset, color] of ['#9d7dff', '#39dbf0', '#4dffc4', '#fff5a7', '#ff818d', '#c971ff', '#9d7dff'].entries()) {
    ring.addColorStop(offset / 6, color);
  }
  circle(ctx, 64, 64, 50, '#221842');
  circle(ctx, 64, 62, 47, ring);
  const glass = ctx.createRadialGradient(44, 42, 1, 62, 62, 48);
  glass.addColorStop(0, '#fff6ff');
  glass.addColorStop(0.17, 'rgba(255,249,255,.56)');
  glass.addColorStop(0.65, 'rgba(38,24,107,.04)');
  glass.addColorStop(1, 'rgba(37,20,84,.63)');
  circle(ctx, 64, 62, 43, glass);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#fff1ff';
  ctx.beginPath();
  ctx.ellipse(64, 64, 53, 15, -0.51, 0.19, 2.75);
  ctx.stroke();
  for (const [x, y, r] of [[39, 32, 6], [83, 53, 3], [27, 96, 4], [97, 25, 3]]) circle(ctx, x, y, r, '#fffaf1');
}

function drawSpecial(ctx: CanvasRenderingContext2D, kind: Special, scale: number): void {
  if (kind === 'rainbow') {
    drawOrb(ctx);
    return;
  }
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = '#21112c';
  // Shadow blur ignores the canvas transform, so it follows the paint scale by hand.
  ctx.shadowBlur = 12 * scale;
  if (kind === 'lightning-row' || kind === 'lightning-column') {
    ctx.translate(64, 63);
    if (kind === 'lightning-column') ctx.rotate(Math.PI / 2);
    ctx.translate(-64, -63);
    ctx.beginPath();
    ctx.moveTo(9, 72);
    ctx.lineTo(70, 30);
    ctx.lineTo(66, 55);
    ctx.lineTo(119, 49);
    ctx.lineTo(53, 96);
    ctx.lineTo(61, 69);
    ctx.closePath();
    ctx.strokeStyle = '#102052';
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = gradient(ctx, '#fffaf0', '#ecf9ff', '#30a8fb');
    ctx.fill();
    path(ctx, [[20, 68], [64, 40], [60, 59], [107, 54]], '#fff9ef', 3);
  } else if (kind === 'butterfly') {
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(64, 63);
      ctx.scale(side, 1);
      ctx.beginPath();
      ctx.moveTo(4, 2);
      ctx.bezierCurveTo(18, -36, 55, -44, 51, -22);
      ctx.bezierCurveTo(49, -9, 39, 1, 19, 7);
      ctx.bezierCurveTo(47, 8, 40, 34, 25, 34);
      ctx.bezierCurveTo(13, 34, 5, 20, 4, 2);
      ctx.strokeStyle = '#3b164b';
      ctx.lineWidth = 9;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.fillStyle = gradient(ctx, '#fff8b2', '#f6a731', '#e45acb');
      ctx.fill();
      path(ctx, [[10, 4], [27, -13], [41, -22]], '#fff1a5', 3.8);
      circle(ctx, 30, 21, 5.5, '#aa49c9');
      ctx.restore();
    }
    ctx.shadowBlur = 0;
    path(ctx, [[53, 37], [64, 55], [75, 37]], '#fff4dd', 5);
    path(ctx, [[64, 51], [64, 91]], '#fff4dd', 8);
  } else {
    path(ctx, [[76, 42], [85, 23], [104, 21]], '#211135', 17);
    circle(ctx, 57, 76, 42, '#211135');
    ctx.shadowBlur = 0;
    path(ctx, [[76, 42], [85, 23], [104, 21]], '#ffb458', 7);
    circle(ctx, 57, 73, 37, gradient(ctx, '#ffc583', '#d85263', '#67216c'));
    circle(ctx, 57, 73, 29, gradient(ctx, '#8e537c', '#52295c', '#252050'));
    circle(ctx, 44, 57, 8, '#f2b98b');
    circle(ctx, 62, 81, 10, '#ff724e');
    circle(ctx, 60, 78, 5, '#ffdb80');
    path(ctx, [[105, 8], [105, 32]], '#fff1a6', 4);
    path(ctx, [[94, 20], [117, 20]], '#fff1a6', 4);
    circle(ctx, 105, 20, 6, '#fff7d3');
  }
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
  for (const special of SPECIALS) paint(textures, `mm-special-${special}`, scale, (ctx) => drawSpecial(ctx, special, scale));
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
