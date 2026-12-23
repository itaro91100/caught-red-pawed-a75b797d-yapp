// Caught Red-Pawed — a guilty dog beside a ruined Christmas dinner.
// The whole picture is drawn procedurally at runtime (no assets, no network)
// into a supersampled pixel buffer, downsampled for smooth edges, and
// encoded as a 1024x1024 PNG written to the output directory.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || join(HERE, "output");
const SIZE = 1024;
const SS = 2; // supersampling factor
const W = SIZE * SS;
const H = SIZE * SS;
const px = new Uint8Array(W * H * 4);

type RGBA = [number, number, number, number];
const C = (hex: string, a = 255): RGBA => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
  a,
];
const INK = C("#3a2418");

function blend(x: number, y: number, col: RGBA): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  const a = col[3] / 255;
  px[i] = Math.round(col[0] * a + px[i] * (1 - a));
  px[i + 1] = Math.round(col[1] * a + px[i + 1] * (1 - a));
  px[i + 2] = Math.round(col[2] * a + px[i + 2] * (1 - a));
  px[i + 3] = 255;
}

// All shape helpers take coordinates in the 1024x1024 design space.
function fillRect(x: number, y: number, w: number, h: number, col: RGBA): void {
  const x0 = Math.round(x * SS), y0 = Math.round(y * SS);
  const x1 = Math.round((x + w) * SS), y1 = Math.round((y + h) * SS);
  for (let yy = y0; yy < y1; yy++)
    for (let xx = x0; xx < x1; xx++) blend(xx, yy, col);
}

function ellipse(cx: number, cy: number, rx: number, ry: number, col: RGBA, rot = 0): void {
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const ext = Math.max(rx, ry) + 2;
  const x0 = Math.floor((cx - ext) * SS), x1 = Math.ceil((cx + ext) * SS);
  const y0 = Math.floor((cy - ext) * SS), y1 = Math.ceil((cy + ext) * SS);
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const dx = xx / SS - cx, dy = yy / SS - cy;
      const u = (dx * cos + dy * sin) / rx;
      const v = (-dx * sin + dy * cos) / ry;
      if (u * u + v * v <= 1) blend(xx, yy, col);
    }
  }
}

function circle(cx: number, cy: number, r: number, col: RGBA): void {
  ellipse(cx, cy, r, r, col);
}

function poly(pts: Array<[number, number]>, col: RGBA): void {
  let minY = 1e9, maxY = -1e9;
  for (const p of pts) { minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  const y0 = Math.floor(minY * SS), y1 = Math.ceil(maxY * SS);
  for (let yy = y0; yy < y1; yy++) {
    const y = yy / SS;
    const nodes: number[] = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y)) nodes.push(xi + ((y - yi) / (yj - yi)) * (xj - xi));
    }
    nodes.sort((a, b) => a - b);
    for (let k = 0; k + 1 < nodes.length; k += 2) {
      const xa = Math.round(nodes[k] * SS), xb = Math.round(nodes[k + 1] * SS);
      for (let xx = xa; xx < xb; xx++) blend(xx, yy, col);
    }
  }
}

function capsule(x1: number, y1: number, x2: number, y2: number, width: number, col: RGBA): void {
  const r = width / 2;
  const minX = Math.min(x1, x2) - r - 2, maxX = Math.max(x1, x2) + r + 2;
  const minY = Math.min(y1, y2) - r - 2, maxY = Math.max(y1, y2) + r + 2;
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  for (let yy = Math.floor(minY * SS); yy < Math.ceil(maxY * SS); yy++) {
    for (let xx = Math.floor(minX * SS); xx < Math.ceil(maxX * SS); xx++) {
      const x = xx / SS, y = yy / SS;
      let t = ((x - x1) * dx + (y - y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const ex = x - (x1 + t * dx), ey = y - (y1 + t * dy);
      if (ex * ex + ey * ey <= r * r) blend(xx, yy, col);
    }
  }
}

function strokePoly(pts: Array<[number, number]>, width: number, col: RGBA, close = true): void {
  const n = close ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    capsule(a[0], a[1], b[0], b[1], width, col);
  }
}

function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, width: number, col: RGBA): void {
  const steps = Math.max(12, Math.floor(Math.abs(a1 - a0) * 40));
  let prev: [number, number] | null = null;
  for (let i = 0; i <= steps; i++) {
    const t = a0 + ((a1 - a0) * i) / steps;
    const p: [number, number] = [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
    if (prev) capsule(prev[0], prev[1], p[0], p[1], width, col);
    prev = p;
  }
}

function ellipseOutline(cx: number, cy: number, rx: number, ry: number, width: number, col: RGBA, rot = 0): void {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 64; i++) {
    const t = (i / 64) * Math.PI * 2;
    const u = rx * Math.cos(t), v = ry * Math.sin(t);
    pts.push([cx + u * Math.cos(rot) - v * Math.sin(rot), cy + u * Math.sin(rot) + v * Math.cos(rot)]);
  }
  strokePoly(pts, width, col);
}

function roundedRect(x: number, y: number, w: number, h: number, r: number, col: RGBA): void {
  fillRect(x + r, y, w - 2 * r, h, col);
  fillRect(x, y + r, w, h - 2 * r, col);
  circle(x + r, y + r, r, col);
  circle(x + w - r, y + r, r, col);
  circle(x + r, y + h - r, r, col);
  circle(x + w - r, y + h - r, r, col);
}

// Tiny 5x7 bitmap font for the caption and the wall sign.
const GLYPHS: Record<string, string[]> = {
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  C: [".####", "#....", "#....", "#....", "#....", "#....", ".####"],
  E: ["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
  H: ["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  I: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "#####"],
  M: ["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
  R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  T: ["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
  W: ["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
  Y: ["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
  ".": [".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
  "!": ["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
  " ": [".....", ".....", ".....", ".....", ".....", ".....", "....."],
};

function textWidth(s: string, scale: number): number {
  return s.length * 6 * scale - scale;
}

function drawText(s: string, cx: number, cy: number, scale: number, col: RGBA): void {
  let x = cx - textWidth(s, scale) / 2;
  const y = cy - (7 * scale) / 2;
  for (const ch of s.toUpperCase()) {
    const g = GLYPHS[ch] || GLYPHS[" "];
    for (let row = 0; row < 7; row++)
      for (let colI = 0; colI < 5; colI++)
        if (g[row][colI] === "#") fillRect(x + colI * scale, y + row * scale, scale, scale, col);
    x += 6 * scale;
  }
}

// ---- Scene: room, tilted tree, ruined table, unimpressed cat ----
function drawRoom(): void {
  for (let y = 0; y < 720; y++) {
    const t = y / 720;
    const col: RGBA = [
      Math.round(250 - 34 * t), Math.round(226 - 52 * t), Math.round(186 - 58 * t), 255,
    ];
    fillRect(0, y, SIZE, 1, col);
  }
  // Floorboards
  fillRect(0, 720, SIZE, 304, C("#9a5a33"));
  for (let i = 0; i < 7; i++) {
    fillRect(0, 720 + i * 44, SIZE, 4, C("#7c4525"));
    fillRect((i * 173) % SIZE, 720 + i * 44, 4, 44, C("#7c4525"));
  }
  fillRect(0, 712, SIZE, 12, C("#6e3f22"));
  // Rug under the crime scene
  ellipse(520, 905, 430, 92, C("#a83232"));
  ellipse(520, 905, 392, 78, C("#c0453e"));
  ellipse(520, 905, 330, 60, C("#a83232"));
  // Window with snow, top right
  roundedRect(742, 56, 224, 252, 14, C("#5d3a22"));
  roundedRect(758, 72, 192, 220, 8, C("#20365e"));
  circle(900, 128, 30, C("#f6ead2"));
  circle(888, 120, 26, C("#20365e"));
  const snow: Array<[number, number, number]> = [
    [790, 110, 5], [830, 160, 4], [790, 210, 6], [860, 240, 4], [920, 200, 5],
    [810, 262, 4], [930, 262, 6], [850, 100, 4], [905, 165, 3], [775, 155, 3],
  ];
  for (const [x, y, r] of snow) circle(x, y, r, C("#ffffff"));
  ellipse(854, 292, 90, 24, C("#eef4fb"));
  fillRect(848, 72, 10, 220, C("#5d3a22"));
  fillRect(758, 176, 192, 10, C("#5d3a22"));
  // String lights sagging across the top
  const bulbCols = ["#e23b3b", "#f2b134", "#3fae5a", "#3b7de2", "#e23b8f"];
  for (let s = 0; s < 3; s++) {
    const x0 = s * 350 - 20;
    arc(x0 + 175, -118, 190, 210, Math.PI * 0.18, Math.PI * 0.82, 4, C("#4a3423"));
    for (let i = 0; i < 7; i++) {
      const t = Math.PI * (0.24 + i * 0.085);
      const bx = x0 + 175 + 190 * Math.cos(t);
      const by = -118 + 210 * Math.sin(t);
      circle(bx, by + 13, 15, C(bulbCols[(i + s) % bulbCols.length], 70));
      ellipse(bx, by + 13, 8, 11, C(bulbCols[(i + s) % bulbCols.length]));
      circle(bx - 3, by + 9, 3, C("#ffffff"));
    }
  }
  // Crooked MERRY CHRISTMAS sign, knocked askew, over the lights
  const sign: Array<[number, number]> = [[336, 78], [664, 54], [672, 130], [344, 154]];
  poly(sign, C("#7a2d2d"));
  strokePoly(sign, 7, C("#5d3a22"));
  drawText("MERRY CHRISTMAS", 504, 104, 3.3, C("#ffe9b8"));
}

function drawTree(): void {
  // Leaning hard to the right, star dangling by one point
  ellipse(168, 688, 118, 24, C("#000000", 55));
  poly([[128, 612], [208, 612], [196, 690], [140, 690]], C("#8a4b2a"));
  fillRect(122, 600, 92, 20, C("#6e3f22"));
  capsule(168, 620, 196, 470, 26, C("#5d3a22"));
  const layers: Array<[number, number, number]> = [
    [196, 520, 150], [214, 430, 128], [232, 345, 104], [248, 268, 78], [262, 198, 52],
  ];
  for (const [cx, cy, half] of layers) {
    poly([[cx - half, cy + 62], [cx + half, cy + 62], [cx + 16, cy - 78]], C("#1f6b3a"));
    poly([[cx - half + 18, cy + 52], [cx + half - 26, cy + 52], [cx + 12, cy - 58]], C("#2a8448"));
  }
  // Tinsel swags + baubles, a few already on the floor
  arc(205, 400, 108, 66, Math.PI * 0.08, Math.PI * 0.92, 7, C("#f2b134"));
  arc(222, 300, 82, 52, Math.PI * 0.08, Math.PI * 0.92, 6, C("#e23b3b"));
  const baubles: Array<[number, number, string]> = [
    [150, 540, "#e23b3b"], [238, 556, "#f2b134"], [196, 468, "#3b7de2"],
    [272, 440, "#e23b8f"], [168, 392, "#f2b134"], [252, 356, "#e23b3b"],
    [224, 292, "#3fae5a"], [282, 272, "#f2b134"], [118, 470, "#e23b8f"],
  ];
  for (const [x, y, col] of baubles) {
    circle(x, y, 14, C(col));
    circle(x - 5, y - 5, 4, C("#ffffff"));
  }
  circle(96, 716, 13, C("#e23b3b"));
  circle(292, 726, 12, C("#3b7de2"));
  circle(322, 700, 10, C("#f2b134"));
  // Star, slipped sideways
  const star: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 34 : 15;
    const t = -Math.PI / 2 + 0.7 + (i * Math.PI) / 5;
    star.push([292 + r * Math.cos(t), 128 + r * Math.sin(t)]);
  }
  poly(star, C("#ffd34d"));
  strokePoly(star, 4, C("#d99a1f"));
}

function drawTable(): void {
  // The ruined Christmas dinner, behind and to the right of the dog
  ellipse(790, 742, 250, 30, C("#000000", 55));
  fillRect(612, 618, 26, 122, C("#5d3a22"));
  fillRect(946, 618, 26, 122, C("#5d3a22"));
  // Tablecloth dragged half off, hanging toward the dog
  poly([[556, 560], [1004, 560], [1004, 636], [900, 620], [760, 644], [640, 618], [556, 648]], C("#f7f0dd"));
  poly([[556, 560], [640, 618], [556, 648]], C("#e8dcc0"));
  fillRect(556, 548, 448, 20, C("#fffaf0"));
  strokePoly([[556, 560], [1004, 560]], 5, C("#cbba96"), false);
  // Gravy lake + cranberry splat across the cloth
  ellipse(700, 572, 86, 15, C("#8a5a2b"));
  ellipse(880, 584, 70, 13, C("#a81f2d"));
  ellipse(612, 596, 34, 10, C("#a81f2d"));
  // Turkey upside down, legs in the air, one drumstick missing
  ellipse(786, 566, 108, 22, C("#d9d9d9"));
  ellipse(786, 560, 108, 22, C("#f2f2f2"));
  ellipse(786, 512, 92, 58, C("#b06a2e"), -0.12);
  ellipse(762, 492, 62, 36, C("#c97f3d"), -0.12);
  capsule(742, 470, 712, 404, 30, C("#a55f28"));
  capsule(828, 466, 864, 398, 30, C("#a55f28"));
  circle(706, 396, 17, C("#fff6e6"));
  circle(724, 388, 15, C("#fff6e6"));
  circle(870, 390, 17, C("#fff6e6"));
  circle(852, 382, 15, C("#fff6e6"));
  arc(786, 512, 70, 40, Math.PI * 0.15, Math.PI * 0.85, 6, C("#8a4b1e"));
  // Bite taken out of the turkey
  circle(884, 500, 26, C("#f7f0dd"));
  circle(868, 478, 20, C("#f7f0dd"));
  // Toppled candle, spilled peas, broken plates, fallen goblet
  capsule(648, 540, 606, 556, 18, C("#c22f2f"));
  ellipse(600, 560, 20, 9, C("#f2b134"));
  const peas: Array<[number, number]> = [
    [640, 586], [668, 596], [700, 590], [930, 600], [958, 588], [906, 612],
    [660, 700], [700, 724], [760, 706], [820, 730], [610, 742],
  ];
  for (const [x, y] of peas) circle(x, y, 8, C("#4da653"));
  poly([[916, 540], [968, 528], [960, 562], [922, 566]], C("#ffffff"));
  poly([[928, 546], [952, 540], [946, 556]], C("#d9d9d9"));
  poly([[586, 668], [646, 650], [652, 682], [600, 694]], C("#ffffff"));
  poly([[604, 668], [632, 660], [634, 678]], C("#d9d9d9"));
  capsule(962, 640, 922, 676, 10, C("#c9a227"));
  ellipse(916, 682, 24, 10, C("#e8c84a"), 0.7);
  ellipse(884, 700, 40, 10, C("#7a1f3d"));
  // Crackers pulled, paper crown on the floor
  poly([[560, 760], [610, 736], [626, 766], [578, 788]], C("#ffd34d"));
  strokePoly([[560, 760], [610, 736], [626, 766], [578, 788]], 4, C("#d99a1f"));
}

function drawCat(): void {
  // The cat: spotless, on a chair, pointing one paw at the dog
  fillRect(856, 470, 18, 250, C("#5d3a22"));
  fillRect(968, 470, 18, 250, C("#5d3a22"));
  fillRect(846, 452, 150, 24, C("#7a4a2a"));
  fillRect(856, 330, 16, 132, C("#5d3a22"));
  fillRect(970, 330, 16, 132, C("#5d3a22"));
  fillRect(846, 318, 150, 22, C("#7a4a2a"));
  // Tail curled primly around the chair leg
  arc(958, 560, 52, 96, Math.PI * 0.1, Math.PI * 1.25, 20, C("#8d99ae"));
  arc(958, 560, 52, 96, Math.PI * 0.1, Math.PI * 0.55, 20, C("#6b7686"));
  // Body + head
  ellipse(921, 404, 56, 58, C("#8d99ae"));
  ellipse(921, 424, 34, 36, C("#dfe5ee"));
  poly([[884, 300], [892, 252], [922, 288]], C("#8d99ae"));
  poly([[958, 300], [950, 252], [920, 288]], C("#8d99ae"));
  poly([[891, 292], [895, 268], [912, 288]], C("#f2b8c6"));
  poly([[951, 292], [947, 268], [930, 288]], C("#f2b8c6"));
  circle(921, 316, 52, C("#9aa7ba"));
  ellipse(921, 338, 30, 20, C("#dfe5ee"));
  // Stripes
  capsule(900, 272, 902, 290, 6, C("#6b7686"));
  capsule(921, 268, 921, 288, 6, C("#6b7686"));
  capsule(942, 272, 940, 290, 6, C("#6b7686"));
  // Unimpressed half-lidded eyes, looking at the dog
  ellipse(900, 316, 13, 11, C("#ffffff"));
  ellipse(942, 316, 13, 11, C("#ffffff"));
  circle(894, 318, 6, C("#20303f"));
  circle(936, 318, 6, C("#20303f"));
  fillRect(884, 300, 32, 12, C("#9aa7ba"));
  fillRect(926, 300, 32, 12, C("#9aa7ba"));
  capsule(886, 313, 914, 313, 5, INK);
  capsule(928, 313, 956, 313, 5, INK);
  poly([[915, 334], [927, 334], [921, 342]], C("#e27a93"));
  arc(921, 340, 12, 8, Math.PI * 0.1, Math.PI * 0.9, 4, INK);
  // Accusing paw, extended toward the dog; other paw tucked clean
  capsule(884, 392, 812, 420, 24, C("#8d99ae"));
  circle(806, 422, 17, C("#dfe5ee"));
  capsule(792, 414, 778, 408, 7, C("#dfe5ee"));
  ellipse(946, 448, 20, 13, C("#dfe5ee"));
}

// ---- The dog: huge, stuffed, side-eyeing the cat, one paw literally red ----
function pawPrint(x: number, y: number, s: number, rot: number): void {
  const col = C("#a81f2d", 215);
  ellipse(x, y, 15 * s, 12 * s, col, rot);
  for (const [dx, dy] of [[-16, -13], [-6, -18], [6, -18], [16, -13]] as Array<[number, number]>) {
    const rx = dx * Math.cos(rot) - dy * Math.sin(rot);
    const ry = dx * Math.sin(rot) + dy * Math.cos(rot);
    circle(x + rx * s, y + ry * s, 6 * s, col);
  }
}

function drawDog(): void {
  ellipse(405, 918, 270, 42, C("#000000", 60));
  // Thumping tail, motion arcs on the left
  arc(196, 820, 92, 64, Math.PI * 0.75, Math.PI * 1.45, 34, C("#c9853d"));
  arc(172, 800, 116, 86, Math.PI * 0.88, Math.PI * 1.32, 9, C("#8a5a24", 130));
  arc(152, 782, 138, 104, Math.PI * 0.92, Math.PI * 1.28, 7, C("#8a5a24", 80));
  // Sitting body, belly round and stuffed
  ellipse(400, 752, 212, 178, C("#d99a4e"));
  ellipse(400, 752, 212, 178, C("#000000", 0));
  ellipseOutline(400, 752, 212, 178, 7, C("#8a5a24"));
  ellipse(400, 792, 132, 124, C("#f3d9ae"));
  arc(400, 792, 132, 124, Math.PI * 0.05, Math.PI * 0.95, 5, C("#d9b57e"));
  // Hind paws splayed at the base
  for (const sx of [218, 582]) {
    ellipse(sx, 902, 72, 34, C("#e8b06a"));
    ellipseOutline(sx, 902, 72, 34, 6, C("#8a5a24"));
    capsule(sx - 26, 884, sx - 26, 906, 6, C("#8a5a24"));
    capsule(sx + 4, 880, sx + 4, 906, 6, C("#8a5a24"));
    capsule(sx + 34, 884, sx + 34, 906, 6, C("#8a5a24"));
  }
  // Left front leg planted, trying to look casual
  capsule(302, 700, 292, 862, 74, C("#d99a4e"));
  capsule(268, 716, 258, 852, 8, C("#8a5a24"));
  capsule(338, 716, 330, 852, 8, C("#8a5a24"));
  ellipse(292, 884, 56, 30, C("#e8b06a"));
  ellipseOutline(292, 884, 56, 30, 6, C("#8a5a24"));
  capsule(268, 866, 268, 890, 6, C("#8a5a24"));
  capsule(298, 864, 298, 892, 6, C("#8a5a24"));
  // Droopy guilty ears
  ellipse(212, 500, 62, 148, C("#8a5a24"), 0.28);
  ellipse(228, 516, 38, 116, C("#a56c2e"), 0.28);
  ellipse(592, 492, 60, 140, C("#8a5a24"), -0.3);
  ellipse(576, 508, 36, 108, C("#a56c2e"), -0.3);
  // Head
  ellipse(402, 462, 208, 184, C("#e0a556"));
  ellipseOutline(402, 462, 208, 184, 7, C("#8a5a24"));
  ellipse(402, 392, 150, 96, C("#eab26a"));
  // Sauce smear across one cheek
  ellipse(262, 540, 40, 20, C("#c1272d", 200), 0.5);
  ellipse(548, 528, 30, 15, C("#8a5a2b", 210), -0.4);
  // Muzzle
  ellipse(402, 552, 118, 80, C("#f7e3bc"));
  ellipseOutline(402, 552, 118, 80, 5, C("#c99a58"));
  ellipse(402, 514, 46, 33, C("#33302e"));
  ellipse(388, 504, 15, 9, C("#6b6660"), -0.4);
  circle(384, 520, 7, C("#17151a"));
  circle(420, 520, 7, C("#17151a"));
  // One pea stuck on the nose
  circle(438, 492, 11, C("#4da653"));
  circle(434, 488, 4, C("#8fd694"));
  // Wavy guilty mouth, gravy drip on the chin
  arc(362, 584, 40, 22, Math.PI * 0.08, Math.PI * 0.92, 7, INK);
  arc(442, 584, 40, 22, Math.PI * 0.08, Math.PI * 0.92, 7, INK);
  capsule(402, 546, 402, 566, 7, INK);
  capsule(388, 612, 386, 640, 12, C("#8a5a2b"));
  circle(386, 646, 8, C("#8a5a2b"));
  // Crumbs all over the muzzle
  const crumbs: Array<[number, number, number]> = [
    [322, 548, 7], [346, 586, 6], [462, 560, 7], [486, 592, 6], [356, 612, 6],
    [452, 614, 7], [306, 580, 5], [500, 548, 5], [402, 622, 6],
  ];
  for (const [x, y, r] of crumbs) circle(x, y, r, C("#a56c2e"));
  // The missing drumstick, bone sticking out of the mouth corner
  capsule(486, 588, 566, 632, 17, C("#fff6e6"));
  circle(574, 622, 18, C("#fff6e6"));
  circle(566, 646, 17, C("#fff6e6"));
  ellipseOutline(574, 622, 18, 18, 4, C("#d9c9a8"));
  ellipseOutline(566, 646, 17, 17, 4, C("#d9c9a8"));
  ellipse(492, 584, 30, 22, C("#b06a2e"), 0.5);

  // Wide eyes, pupils slid hard toward the cat: pure side-eye
  for (const ex of [322, 482]) {
    ellipse(ex, 438, 52, 60, C("#ffffff"));
    ellipseOutline(ex, 438, 52, 60, 6, INK);
    circle(ex + 30, 428, 21, C("#5d3a1a"));
    circle(ex + 30, 428, 12, C("#17151a"));
    circle(ex + 38, 420, 6, C("#ffffff"));
    circle(ex + 22, 438, 3, C("#ffffff"));
  }
  // Raised worried brows
  arc(322, 376, 52, 26, Math.PI * 1.08, Math.PI * 1.78, 11, C("#8a5a24"));
  arc(482, 376, 52, 26, Math.PI * 1.22, Math.PI * 1.92, 11, C("#8a5a24"));
  // Sweat drop of pure innocence
  poly([[588, 330], [606, 368], [570, 368]], C("#7ec8e3"));
  circle(588, 366, 18, C("#7ec8e3"));
  circle(582, 360, 5, C("#ffffff"));

  // Santa hat slipped sideways, pompom dangling over one ear
  poly([[268, 330], [330, 196], [452, 238], [508, 322], [392, 356]], C("#c1272d"));
  poly([[330, 196], [452, 238], [420, 300], [330, 286]], C("#a81f2d"));
  capsule(262, 336, 512, 318, 44, C("#ffffff"));
  capsule(262, 350, 512, 332, 8, C("#d9d9d9"));
  capsule(330, 196, 252, 252, 30, C("#c1272d"));
  circle(238, 264, 34, C("#ffffff"));
  circle(226, 252, 12, C("#eef4fb"));
  // Collar with a bell, tag flipped from the struggle
  arc(402, 636, 150, 62, Math.PI * 0.12, Math.PI * 0.88, 30, C("#c1272d"));
  circle(402, 700, 24, C("#f2b134"));
  circle(394, 692, 7, C("#ffe9b8"));
  capsule(388, 708, 416, 708, 6, C("#b97e14"));
  // Right front leg raised in a "stop, wasn't me" gesture, in front of all
  capsule(520, 712, 632, 646, 74, C("#d99a4e"));
  capsule(540, 742, 640, 682, 8, C("#8a5a24"));
  capsule(528, 680, 622, 616, 8, C("#8a5a24"));
  // The raised paw, pad to camera, dripping cranberry sauce: red-pawed
  ellipse(668, 622, 60, 68, C("#f3d9ae"), 0.25);
  ellipseOutline(668, 622, 60, 68, 7, C("#8a5a24"), 0.25);
  ellipse(670, 644, 31, 25, C("#c1272d"), 0.25);
  for (const [tx, ty] of [[626, 582], [657, 567], [690, 570], [716, 589]] as Array<[number, number]>)
    ellipse(tx, ty, 13, 17, C("#c1272d"), 0.25);
  capsule(656, 668, 652, 700, 11, C("#c1272d"));
  circle(651, 708, 9, C("#c1272d"));
  capsule(690, 664, 692, 688, 9, C("#c1272d"));
  circle(693, 694, 7, C("#c1272d"));
}

function drawCaption(): void {
  // Foreground wreckage: smashed plate, gravy puddle, spilled goblet
  ellipse(842, 884, 92, 22, C("#8a5a2b", 220));
  poly([[768, 862], [842, 842], [850, 878], [786, 894]], C("#ffffff"));
  poly([[792, 862], [828, 854], [830, 876]], C("#d9d9d9"));
  poly([[856, 884], [916, 868], [922, 894], [874, 904]], C("#ffffff"));
  capsule(952, 838, 916, 872, 10, C("#c9a227"));
  ellipse(910, 880, 26, 11, C("#e8c84a"), 0.7);
  ellipse(876, 902, 44, 11, C("#7a1f3d"));
  for (const [x, y] of [[742, 906], [786, 916], [946, 912]] as Array<[number, number]>)
    circle(x, y, 8, C("#4da653"));
  // Cranberry paw-print trail from the table straight to the dog
  pawPrint(700, 796, 1.0, -0.7);
  pawPrint(636, 836, 1.0, -0.5);
  pawPrint(566, 866, 1.05, -0.35);
  // Caption banner: the dog's official statement
  roundedRect(202, 930, 620, 74, 30, C("#7a1f2b"));
  roundedRect(214, 940, 596, 54, 22, C("#8f2434"));
  drawText("IT WAS THE CAT!", 512, 968, 6.4, C("#fff6e6"));
}

// ---- PNG encoding (downsample, filter-none scanlines, zlib) ----
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(): Buffer {
  const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));
  let o = 0;
  for (let y = 0; y < SIZE; y++) {
    raw[o++] = 0;
    for (let x = 0; x < SIZE; x++) {
      for (let ch = 0; ch < 4; ch++) {
        let sum = 0;
        for (let dy = 0; dy < SS; dy++)
          for (let dx = 0; dx < SS; dx++)
            sum += px[(((y * SS + dy) * W) + x * SS + dx) * 4 + ch];
        raw[o++] = Math.round(sum / (SS * SS));
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

drawRoom();
drawTree();
drawTable();
drawCat();
drawDog();
drawCaption();
mkdirSync(OUT_DIR, { recursive: true });
const outPath = join(OUT_DIR, "entry.png");
writeFileSync(outPath, encodePng(), { mode: 0o644 });
console.log(`wrote ${outPath}`);
