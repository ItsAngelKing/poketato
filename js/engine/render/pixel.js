/* ==========================================================================
   POKETATO · Dibujo: capas, primitivas de píxel y fuente
   ========================================================================== */
import { canvas } from '../core.js';

/* ================================================================ dibujo
   Todo es pixel art sobre una misma rejilla: cada píxel del mundo mide PIX×PIX
   píxeles de pantalla. Los lienzos se pintan a resolución reducida y se amplían
   sin suavizado; las figuras se dibujan con primitivas de píxel (sin bordes
   suavizados) y el mapa se reduce a una paleta con tramado ordenado.
   Tres capas, de abajo arriba:
     #ground        el mapa (pintado una vez) + lo que está a ras de suelo y se mueve
     #sprite-layer  Pokémon animados (GIF, a tamaño natural exacto) y entrenador
     #arena         proyectiles, partículas, barras, luz, ambiente y textos
   ================================================================ */
export const TAU = Math.PI * 2;
export const PIX = 2;
export function ensureLayer(id, tag, className) {
  let el = document.getElementById(id);
  if (!el) { el = document.createElement(tag); el.id = id; el.className = className; canvas.before(el); }
  return el;
}
export const groundCanvas = ensureLayer('ground', 'canvas', '');
export const gctx = groundCanvas.getContext('2d');
export const layer = ensureLayer('sprite-layer', 'div', 'sprite-layer');
export const world = document.getElementById('world') || canvas.parentElement;
export const staticGround = document.createElement('canvas');
export const drawState = { groundTimer: 0, lastDrawTime: 0 };   // compartido por varios módulos de dibujo

export const hexA = (hex, a) => `${hex}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0')}`;
export const rgbOf = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
/* Matriz de Bayer 4×4 (tramado ordenado), centrada en 0: de -0,47 a +0,47 */
export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16 - 0.5);
export const bayer = (x, y) => BAYER[(y & 3) * 4 + (x & 3)];

/* Números aleatorios con semilla: el mismo mapa al cambiar el tamaño de la ventana. */
export function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------------------------------------------------------- primitivas de píxel
   Coordenadas en píxeles de pantalla (CSS); todo se ajusta a la rejilla de PIX. */
export const sp = v => Math.round(v / PIX) * PIX;
export function pxRect(g, x, y, w, h) { g.fillRect(sp(x), sp(y), Math.max(PIX, sp(w)), Math.max(PIX, sp(h))); }
export function pxEllipse(g, cx, cy, rx, ry) {
  cx = sp(cx); cy = sp(cy);
  rx = Math.max(PIX / 2, rx); ry = Math.max(PIX / 2, ry);
  const top = sp(ry);
  for (let dy = -top; dy <= top; dy += PIX) {
    const f = 1 - (dy * dy) / (ry * ry);
    if (f < 0) continue;
    const hw = sp(rx * Math.sqrt(f));
    g.fillRect(cx - hw, cy + dy, Math.max(PIX, hw * 2), PIX);
  }
}
export const pxDisc = (g, cx, cy, r) => pxEllipse(g, cx, cy, r, r);
export function pxRing(g, cx, cy, rx, ry = rx, thick = PIX, dash = 0, offset = 0) {
  const n = Math.max(8, Math.ceil(TAU * Math.max(rx, ry) / PIX));
  const t = Math.max(PIX, sp(thick)), half = t / 2;
  for (let i = 0; i < n; i++) {
    if (dash && Math.floor((i + offset) / dash) % 2) continue;
    const a = i / n * TAU;
    g.fillRect(sp(cx + Math.cos(a) * rx - half), sp(cy + Math.sin(a) * ry - half), t, t);
  }
}
export function pxLine(g, x1, y1, x2, y2, w = PIX) {
  const t = Math.max(PIX, sp(w)), half = t / 2;
  const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / PIX));
  let lx = NaN, ly = NaN;
  for (let i = 0; i <= n; i++) {
    const x = sp(x1 + (x2 - x1) * i / n - half), y = sp(y1 + (y2 - y1) * i / n - half);
    if (x === lx && y === ly) continue;
    lx = x; ly = y;
    g.fillRect(x, y, t, t);
  }
}
/* Rombo (gemas, cristales de hielo) */
export function pxDiamond(g, cx, cy, rw, rh) {
  cx = sp(cx); cy = sp(cy);
  const top = sp(rh);
  for (let dy = -top; dy <= top; dy += PIX) {
    const hw = sp(rw * (1 - Math.abs(dy) / Math.max(PIX, rh)));
    g.fillRect(cx - hw, cy + dy, Math.max(PIX, hw * 2), PIX);
  }
}

/* Halo en bandas con tramado (sustituye al degradado suave). Se cachea por color y tamaño. */
export const glowCache = new Map();
export function pixelGlow(color, R) {
  const key = `${color}|${R}`;
  let c = glowCache.get(key);
  if (c) return c;
  const n = Math.max(2, Math.round(R * 2 / PIX));
  c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d');
  const img = g.createImageData(n, n);
  const [r, gr, b] = rgbOf(color);
  const ALPHA = [0, 70, 150, 255];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2);
      if (d >= 1) continue;
      const v = Math.pow(1 - d, 1.4) + bayer(x, y) * 0.22;
      const level = v > 0.62 ? 3 : v > 0.32 ? 2 : v > 0.1 ? 1 : 0;
      if (!level) continue;
      const i = (y * n + x) * 4;
      img.data[i] = r; img.data[i + 1] = gr; img.data[i + 2] = b; img.data[i + 3] = ALPHA[level];
    }
  }
  g.putImageData(img, 0, 0);
  if (glowCache.size > 900) glowCache.clear();
  glowCache.set(key, c);
  return c;
}
export function glow(g, color, x, y, radius) {
  const R = Math.max(PIX * 2, Math.round(radius / (PIX * 2)) * PIX * 2);
  g.drawImage(pixelGlow(color, R), sp(x) - R, sp(y) - R, R * 2, R * 2);
}

/* ---------------------------------------------------------------- fuente de píxeles 3×5 */
export const GLYPHS = {
  '0': '111101101101111', '1': '010110010010111', '2': '111001111100111', '3': '111001111001111', '4': '101101111001001',
  '5': '111100111001111', '6': '111100111101111', '7': '111001001001001', '8': '111101111101111', '9': '111101111001111',
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
  F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
  K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
  P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
  Z: '111001010100111', '!': '010010010000010', '¡': '010000010010010', '+': '000010111010000', '-': '000000111000000',
  '%': '101001010100101', '.': '000000000000010', ':': '000010000010000', '/': '001001010100100', '✦': '010010111010010',
  '×': '000101010101000', ' ': '000000000000000'
};
export const textCache = new Map();
export function textSprite(text, color) {
  const key = `${text}|${color}`;
  let c = textCache.get(key);
  if (c) return c;
  const chars = [...text.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()].map(ch => GLYPHS[ch] || GLYPHS[' ']);
  const w = Math.max(1, chars.length * 4 - 1) + 2, h = 7;
  c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const lit = [];
  chars.forEach((glyph, gi) => {
    for (let p = 0; p < 15; p++) if (glyph[p] === '1') lit.push([1 + gi * 4 + (p % 3), 1 + Math.floor(p / 3)]);
  });
  g.fillStyle = '#17201d';
  for (const [x, y] of lit) g.fillRect(x - 1, y - 1, 3, 3);   // contorno de 1 píxel
  g.fillStyle = color;
  for (const [x, y] of lit) g.fillRect(x, y, 1, 1);
  if (textCache.size > 500) textCache.clear();
  textCache.set(key, c);
  return c;
}
export function pixelText(g, text, x, y, scale, color) {
  const c = textSprite(text, color);
  const u = PIX * scale, w = c.width * u, h = c.height * u;
  g.drawImage(c, sp(x - w / 2), sp(y - h / 2), w, h);
}
