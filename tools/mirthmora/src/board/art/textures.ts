import type Phaser from 'phaser';
import type { ObstacleKind, Special } from '../../core/types';

const SIZE = 128;
const TAU = Math.PI * 2;
const SPECIALS: readonly Special[] = ['lightning-row', 'lightning-column', 'butterfly', 'bomb', 'rainbow'];
const BLOCKERS: readonly ObstacleKind[] = ['ice', 'crate', 'stone', 'vines', 'chain', 'treasure', 'barrier'];

function paint(
  textures: Phaser.Textures.TextureManager,
  key: string,
  draw: (ctx: CanvasRenderingContext2D) => void,
): void {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx) {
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
  const ring = ctx.createConicGradient(-0.65, 64, 64);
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

function drawSpecial(ctx: CanvasRenderingContext2D, kind: Special): void {
  if (kind === 'rainbow') {
    drawOrb(ctx);
    return;
  }
  circle(ctx, 64, 68, 52, '#1a1030');
  circle(ctx, 64, 63, 50, gradient(ctx, '#fff7cf', '#d8abff', '#9e70df'));
  circle(ctx, 64, 63, 44, gradient(ctx, '#533a86', '#2b2054', '#170d2d'));
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (kind === 'lightning-row' || kind === 'lightning-column') {
    ctx.translate(64, 63);
    if (kind === 'lightning-column') ctx.rotate(Math.PI / 2);
    ctx.translate(-64, -63);
    ctx.beginPath();
    ctx.moveTo(23, 70);
    ctx.lineTo(67, 39);
    ctx.lineTo(64, 58);
    ctx.lineTo(104, 54);
    ctx.lineTo(55, 88);
    ctx.lineTo(61, 67);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, '#fffaf0', '#ecf9ff', '#80cdfb');
    ctx.strokeStyle = '#b2e9fc';
    ctx.lineWidth = 4;
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'butterfly') {
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(64, 63);
      ctx.scale(side, 1);
      ctx.beginPath();
      ctx.moveTo(4, 1);
      ctx.bezierCurveTo(17, -28, 37, -26, 35, -11);
      ctx.bezierCurveTo(34, -5, 28, 2, 15, 5);
      ctx.bezierCurveTo(33, 7, 30, 24, 17, 22);
      ctx.bezierCurveTo(11, 21, 5, 14, 4, 1);
      ctx.fillStyle = gradient(ctx, '#fff6de', '#fce698', '#d98aff');
      ctx.fill();
      ctx.restore();
    }
    path(ctx, [[56, 43], [64, 55], [72, 43]], '#fff4dd', 4);
    path(ctx, [[64, 52], [64, 82]], '#fff4dd', 5);
  } else {
    const rays = Array.from({ length: 16 }, (_, index) => {
      const angle = index * Math.PI / 8 - Math.PI / 2;
      const radius = index % 2 ? 15 : 34;
      return [64 + Math.cos(angle) * radius, 64 + Math.sin(angle) * radius] as const;
    });
    ctx.beginPath();
    ctx.moveTo(...rays[0]);
    for (const point of rays.slice(1)) ctx.lineTo(...point);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, '#fff7b2', '#ff983c', '#ff58ae');
    ctx.strokeStyle = '#ffedc5';
    ctx.lineWidth = 3;
    ctx.fill();
    ctx.stroke();
    circle(ctx, 63, 64, 9, '#fff4d1');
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

export function installBoardTextures(textures: Phaser.Textures.TextureManager): void {
  paint(textures, 'mm-shadow', (ctx) => {
    ctx.save();
    ctx.translate(64, 64);
    ctx.scale(1, 0.55);
    const fill = ctx.createRadialGradient(0, 0, 8, 0, 0, 58);
    fill.addColorStop(0, 'rgba(2,3,12,.74)');
    fill.addColorStop(0.55, 'rgba(2,3,12,.49)');
    fill.addColorStop(1, 'rgba(2,3,12,0)');
    circle(ctx, 0, 0, 58, fill);
    ctx.restore();
  });
  paint(textures, 'mm-delivery', drawPod);
  for (const special of SPECIALS) paint(textures, `mm-special-${special}`, (ctx) => drawSpecial(ctx, special));
  for (const kind of BLOCKERS) {
    paint(textures, `mm-obstacle-${kind}`, (ctx) => {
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
