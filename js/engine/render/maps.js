/* ==========================================================================
   POKETATO · Dibujo: mapas y marco de la arena
   ========================================================================== */
import { App } from '../../core/state.js';
import { PIX, TAU, bayer, drawState, hexA, seeded, sp, staticGround } from './pixel.js';
import { TILE, arenaBox } from '../waves.js';

/* ---------------------------------------------------------------- mapas */
export const THEMES = {
  forest: { base: '#7fae5c', dark: '#5f9146', light: '#a2cb73', speck: ['#6e9f4f', '#8dbb63', '#a6cd78', '#5f8f45'], vignette: 'rgba(16, 36, 18, 0.5)', sun: 'rgba(255,240,190,0.16)' },
  beach:  { base: '#ead49a', dark: '#d7ba7c', light: '#f8ecc4', speck: ['#dcc289', '#f3e3b0', '#cfb27a', '#fff3cf'], vignette: 'rgba(80, 56, 12, 0.32)', sun: 'rgba(255,236,170,0.24)' },
  cave:   { base: '#5a625e', dark: '#414946', light: '#737c77', speck: ['#4e5652', '#66706b', '#7a837d', '#3f4744'], vignette: 'rgba(6, 10, 14, 0.45)', sun: null }
};

export function scheduleGroundPaint(run) {
  clearTimeout(drawState.groundTimer);
  drawState.groundTimer = setTimeout(() => { if (App.run === run) { paintGround(run); run.frozenDrawn = false; } }, 120);
}

/* Reduce cada canal a pocos niveles con tramado ordenado: el aspecto de las consolas de 16 bits. */
export function posterize(c, levels) {
  const g = c.getContext('2d');
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data, step = 255 / (levels - 1), W = c.width;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const x = p % W, y = (p / W) | 0;
    const b = bayer(x, y) * step;
    d[i] = Math.max(0, Math.min(255, Math.round((d[i] + b) / step) * step));
    d[i + 1] = Math.max(0, Math.min(255, Math.round((d[i + 1] + b) / step) * step));
    d[i + 2] = Math.max(0, Math.min(255, Math.round((d[i + 2] + b) / step) * step));
    d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
}

/* Sombra de nube: silueta tramada al 50 %, generada a resolución de píxel. */
export function makeCloud(R, s) {
  const w = Math.round(130 * s), h = Math.round(75 * s);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const blobs = [[0.31, 0.53, 0.23], [0.5, 0.43, 0.27], [0.71, 0.55, 0.21], [0.46, 0.67, 0.21]].map(([x, y, r]) => [x * w + (R() - 0.5) * 8, y * h, r * w]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = blobs.some(([bx, by, br]) => (x - bx) ** 2 + ((y - by) * 1.15) ** 2 < br * br);
      if (inside && bayer(x, y) < 0.05) img.data[(y * w + x) * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

export function paintGround(run) {
  const W = run.width, H = run.height;
  staticGround.width = Math.max(1, Math.ceil(W / PIX));
  staticGround.height = Math.max(1, Math.ceil(H / PIX));
  const g = staticGround.getContext('2d');
  g.setTransform(1 / PIX, 0, 0, 1 / PIX, 0, 0);
  g.imageSmoothingEnabled = false;
  const R = seeded(run.seed);
  const theme = THEMES[run.arena] || THEMES.forest;
  run.scenery = { tufts: [], glows: [], shore: 0 };

  g.fillStyle = theme.base;
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 28; i++) softBlob(g, R() * W, R() * H, 70 + R() * 170, R() < 0.5 ? theme.dark : theme.light, 0.3);
  const specks = Math.round(W * H / 110);
  for (let i = 0; i < specks; i++) {
    g.fillStyle = theme.speck[(R() * theme.speck.length) | 0];
    g.fillRect(sp(R() * W), sp(R() * H), PIX, PIX);
  }

  if (run.arena === 'beach') paintBeach(g, run, R, W, H);
  else if (run.arena === 'cave') paintCave(g, run, R, W, H);
  else paintForest(g, run, R, W, H);
  paintArenaFrame(g, run, R, W, H);

  /* Luz del sol y viñeta, horneadas en el suelo para que también se tramen */
  if (theme.sun) {
    const sun = g.createLinearGradient(0, 0, W * 0.6, H * 0.6);
    sun.addColorStop(0, theme.sun); sun.addColorStop(1, 'rgba(255,240,190,0)');
    g.fillStyle = sun; g.fillRect(0, 0, W, H);
  }
  const vig = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.58);
  vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, theme.vignette);
  g.fillStyle = vig; g.fillRect(0, 0, W, H);

  posterize(staticGround, 9);

  /* Ambiente (hojas, polvo, brisa) */
  const count = Math.round(Math.min(70, Math.max(24, W * H / 26000)));
  run.ambient = Array.from({ length: count }, () => ({
    x: R() * W, y: R() * H, s: 0.6 + R() * 0.9, p: R() * TAU, v: 0.6 + R() * 0.8,
    c: ['#a6cd6f', '#d3d46a', '#e5b65a', '#7fb45a'][(R() * 4) | 0]
  }));
  run.clouds = run.arena === 'cave' ? [] : Array.from({ length: 3 }, (_, i) => {
    const s = 1.4 + R() * 1.4;
    return { x: R() * (W + 400), y: R() * H, s, v: 10 + R() * 8 + i * 3, c: makeCloud(R, s) };
  });
  run.darkness = null;
  run.livingStep = -1;   // el suelo vivo se rehace con el nuevo suelo fijo
}

/* ---------------------------------------------------------------- marco de la arena
   Casillas de 16×16 píxeles como en las rutas de los juegos de Game Boy Advance:
   dentro, la ruta en cuadrícula; fuera, una muralla de árboles, mar o roca. */
export const TILE_ART = {
  pine: { pal: { o: '#183a22', d: '#2c6b3b', m: '#3f8f49', l: '#79c45e', t: '#7a5230' }, rows: [
    '......oooo......', '.....ollmmo.....', '....ollmmmdo....', '...olmmmmmmdo...',
    '...ommmmmmddo...', '..olmmmmmmmddo..', '..ommmmmmmmddo..', '.olmmmmmmmmmddo.',
    '.ommmmmmmmmdddo.', 'olmmmmmmmmmmdddo', 'ommmmmmmmmmddddo', 'oddmmmmmmdddddo.',
    '.ooddddddddddoo.', '...ooootttooo...', '.......tt.......', '.......oo.......'] },
  wave: { pal: { w: '#bfeaf5', s: '#2a86c2' }, rows: [
    '................', '................', '..ww............', '.w..w...........',
    '.....ww.........', '................', '................', '................',
    '..........ww....', '.........w..w...', '.............ww.', '................',
    '................', '...s............', '..s.s...........', '................'] },
  rock: { pal: { o: '#1e2422', d: '#363e3b', m: '#4c5552', l: '#6c7672' }, rows: [
    'oooooooooooooooo', 'ollllllmoolllllo', 'olmmmmmdoolmmmdo', 'olmmmmmdoolmmmdo',
    'oddddddooodddddo', 'oooooooooooooooo', 'olllooollllllllo', 'olmdoolmmmmmmmdo',
    'olmdoolmmmmmmmdo', 'olmdoolmmmmmmmdo', 'oddooodddddddddo', 'oooooooooooooooo',
    'ollllllllolllllo', 'olmmmmmmdolmmmdo', 'odddddddooddddo.', 'oooooooooooooooo'] }
};
export const tileCache = {};
export function tileSprite(name) {
  if (tileCache[name]) return tileCache[name];
  const { pal, rows } = TILE_ART[name];
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d');
  rows.forEach((row, y) => [...row].forEach((ch, x) => { if (pal[ch]) { g.fillStyle = pal[ch]; g.fillRect(x, y, 1, 1); } }));
  return (tileCache[name] = c);
}
export function stamp(g, name, x, y) { g.drawImage(tileSprite(name), x, y, TILE, TILE); }

export function paintArenaFrame(g, run, R, W, H) {
  const box = arenaBox(run);
  const outside = new Path2D();
  outside.rect(-TILE, -TILE, W + TILE * 2, H + TILE * 2);
  outside.rect(box.l, box.t, box.r - box.l, box.b - box.t);

  /* Suelo de casillas: un damero muy suave que marca la cuadrícula de la ruta */
  for (let y = box.t; y < box.b; y += TILE) {
    for (let x = box.l; x < box.r; x += TILE) {
      if (((x - box.l) / TILE + (y - box.t) / TILE) % 2) { g.fillStyle = run.arena === 'cave' ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.05)'; g.fillRect(x, y, TILE, TILE); }
    }
  }

  g.save();
  g.clip(outside, 'evenodd');
  if (run.arena === 'beach') {
    g.fillStyle = '#3a9fd3'; g.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += TILE) for (let x = 0; x < W; x += TILE) {
      g.fillStyle = (x / TILE + y / TILE) % 2 ? '#3597cc' : '#40a7da'; g.fillRect(x, y, TILE, TILE);
      if (R() < 0.6) stamp(g, 'wave', x, y);
    }
  } else if (run.arena === 'cave') {
    for (let y = 0; y < H + TILE; y += TILE) for (let x = 0; x < W + TILE; x += TILE) stamp(g, 'rock', x, y);
  } else {
    g.fillStyle = '#245a31'; g.fillRect(0, 0, W, H);
    /* Muralla de pinos, filas solapadas y desplazadas como en las rutas */
    for (let row = 0, y = -TILE / 2; y < H + TILE; y += TILE * 0.75, row++) {
      for (let x = (row % 2 ? -TILE / 2 : 0); x < W + TILE; x += TILE) stamp(g, 'pine', x, y);
    }
  }
  g.restore();

  /* Borde de la arena: saliente de la ruta (orilla, cornisa o roca) */
  const edge = run.arena === 'beach' ? ['#fff3cf', '#d7ba7c'] : run.arena === 'cave' ? ['#7a837d', '#1e2422'] : ['#a9d27a', '#183a22'];
  g.fillStyle = edge[1];
  g.fillRect(box.l - 4, box.t - 4, box.r - box.l + 8, 4);
  g.fillRect(box.l - 4, box.b, box.r - box.l + 8, 6);
  g.fillRect(box.l - 4, box.t, 4, box.b - box.t);
  g.fillRect(box.r, box.t, 4, box.b - box.t);
  g.fillStyle = edge[0];
  g.fillRect(box.l, box.t, box.r - box.l, 2);
  g.fillRect(box.l, box.t, 2, box.b - box.t);
  /* Sombra interior bajo el borde superior */
  g.fillStyle = 'rgba(0,0,0,0.16)';
  g.fillRect(box.l, box.t + 2, box.r - box.l, 6);

  /* Cartel de ruta en la esquina (solo decorativo) */
  if (run.arena !== 'cave') {
    const sx = box.l + 18, sy = box.t + 14;
    g.fillStyle = '#5a3a1e'; g.fillRect(sx + 10, sy + 14, 4, 12);
    g.fillStyle = '#3b2412'; g.fillRect(sx - 2, sy - 2, 28, 18);
    g.fillStyle = '#c79a5b'; g.fillRect(sx, sy, 24, 14);
    g.fillStyle = '#8a6234'; g.fillRect(sx + 4, sy + 4, 16, 2); g.fillRect(sx + 4, sy + 8, 12, 2);
  }
}

export function softBlob(g, x, y, r, color, alpha) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, hexA(color, alpha));
  grad.addColorStop(1, hexA(color, 0));
  g.fillStyle = grad;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}
export function ellipse(g, x, y, rx, ry, color) { g.fillStyle = color; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fill(); }
export function circle(g, x, y, r, color) { g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }

export function tree(g, x, y, r, R) {
  ellipse(g, x + r * 0.35, y + r * 0.6, r * 1.1, r * 0.45, 'rgba(18, 40, 20, 0.28)');
  circle(g, x, y, r, '#2d6640');
  for (let i = 0; i < 6; i++) circle(g, x + (R() - 0.5) * r * 1.1, y + (R() - 0.6) * r * 0.9, r * (0.42 + R() * 0.3), '#3c7f47');
  for (let i = 0; i < 5; i++) circle(g, x - r * 0.25 + (R() - 0.5) * r * 0.8, y - r * 0.35 + (R() - 0.5) * r * 0.6, r * (0.22 + R() * 0.18), '#58a055');
  for (let i = 0; i < 4; i++) circle(g, x - r * 0.35 + (R() - 0.5) * r * 0.6, y - r * 0.5 + (R() - 0.5) * r * 0.4, r * (0.08 + R() * 0.08), '#86c867');
}

export function paintForest(g, run, R, W, H) {
  /* Camino de tierra serpenteante */
  const y0 = 110 + R() * (H - 220), y1 = 110 + R() * (H - 220);
  const c1 = { x: W * 0.33, y: y0 + (R() - 0.5) * 320 }, c2 = { x: W * 0.66, y: y1 + (R() - 0.5) * 320 };
  const bez = t => {
    const u = 1 - t;
    return {
      x: u * u * u * -40 + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * (W + 40),
      y: u * u * u * y0 + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * y1
    };
  };
  const path = new Path2D();
  path.moveTo(-40, y0);
  path.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, W + 40, y1);
  g.lineCap = 'round';
  g.strokeStyle = '#5f8a43'; g.lineWidth = 66; g.stroke(path);
  g.strokeStyle = '#b89a66'; g.lineWidth = 56; g.stroke(path);
  g.strokeStyle = '#ccb17c'; g.lineWidth = 44; g.stroke(path);
  g.strokeStyle = '#dbc290'; g.lineWidth = 18; g.stroke(path);
  const pathPoints = Array.from({ length: 48 }, (_, i) => bez(i / 47));
  for (let i = 0; i < 90; i++) {
    const p = bez(R());
    const x = p.x + (R() - 0.5) * 44, y = p.y + (R() - 0.5) * 44;
    ellipse(g, x, y + 1, 3 + R() * 2, 2 + R(), '#8d7550');
    ellipse(g, x - 0.5, y, 2.5 + R() * 1.5, 1.6, '#e7d3a6');
  }
  const nearPath = (x, y, gap) => pathPoints.some(p => Math.abs(p.x - x) < gap && Math.abs(p.y - y) < gap);

  /* Hierba alta (zonas oscuras con briznas) */
  for (let i = 0; i < 7; i++) {
    const x = R() * W, y = 90 + R() * (H - 90);
    if (nearPath(x, y, 70)) continue;
    softBlob(g, x, y, 60 + R() * 40, '#4b7f3b', 0.45);
    for (let j = 0; j < 16; j++) run.scenery.tufts.push({ x: x + (R() - 0.5) * 90, y: y + (R() - 0.5) * 60, s: 1 + R() * 0.6, c: R() < 0.5 ? '#3f7a3a' : '#4f8c42' });
  }
  /* Matas de hierba y flores */
  const tufts = Math.round(W * H / 1700);
  for (let i = 0; i < tufts; i++) {
    const x = Math.round(R() * W), y = Math.round(R() * H);
    if (nearPath(x, y, 34)) continue;
    const s = 0.7 + R() * 0.7;
    g.fillStyle = R() < 0.5 ? '#548c45' : '#4a7f40';
    g.fillRect(x, y - 5 * s, 2, 5 * s); g.fillRect(x - 3, y - 3 * s, 2, 3 * s); g.fillRect(x + 3, y - 4 * s, 2, 4 * s);
    g.fillStyle = '#a9d27a'; g.fillRect(x, y - 5 * s, 2, 2);
  }
  const petals = ['#fff6dc', '#f7b2c4', '#c9b6f5', '#ffe17a'];
  for (let i = 0; i < Math.round(W * H / 14000); i++) {
    const cx = R() * W, cy = 80 + R() * (H - 80);
    if (nearPath(cx, cy, 40)) continue;
    const petal = petals[(R() * petals.length) | 0];
    for (let j = 0; j < 3 + R() * 4; j++) {
      const x = Math.round(cx + (R() - 0.5) * 30), y = Math.round(cy + (R() - 0.5) * 22);
      g.fillStyle = '#3f7a3a'; g.fillRect(x, y + 2, 1, 4);
      g.fillStyle = petal; g.fillRect(x - 2, y, 2, 2); g.fillRect(x + 2, y, 2, 2); g.fillRect(x, y - 2, 2, 2); g.fillRect(x, y + 2, 2, 2);
      g.fillStyle = '#f2c94c'; g.fillRect(x, y, 2, 2);
    }
  }
  /* Rocas con musgo */
  for (let i = 0; i < 6; i++) {
    const x = R() * W, y = 100 + R() * (H - 120);
    if (nearPath(x, y, 50)) continue;
    const r = 7 + R() * 9;
    ellipse(g, x + 3, y + r * 0.5, r * 1.1, r * 0.4, 'rgba(20,40,20,0.25)');
    ellipse(g, x, y, r, r * 0.75, '#8d958c');
    ellipse(g, x - r * 0.25, y - r * 0.25, r * 0.55, r * 0.35, '#b3bbb0');
    ellipse(g, x + r * 0.2, y - r * 0.45, r * 0.5, r * 0.2, '#5f9a4a');
  }
  /* Árboles en los bordes del bosque */
  for (let x = -20; x < W + 60; x += 70 + R() * 40) tree(g, x, 8 + R() * 26, 34 + R() * 16, R);
  for (let y = 120; y < H + 40; y += 90 + R() * 60) {
    tree(g, -18 + R() * 24, y, 30 + R() * 16, R);
    tree(g, W + 18 - R() * 24, y + 40, 30 + R() * 16, R);
  }
  for (let x = 40; x < W; x += 140 + R() * 120) tree(g, x, H + 14 - R() * 10, 30 + R() * 14, R);
}

export function paintBeach(g, run, R, W, H) {
  /* Mar arriba: la orilla queda justo bajo el marcador */
  const shore = 78 + R() * 18;
  run.scenery.shore = shore;
  const sea = g.createLinearGradient(0, 0, 0, shore);
  sea.addColorStop(0, '#2478b8'); sea.addColorStop(0.6, '#3a9fd3'); sea.addColorStop(1, '#68c6e0');
  g.fillStyle = sea;
  g.fillRect(0, 0, W, shore);
  g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 2;
  for (let i = 0; i < W / 30; i++) {
    const x = R() * W, y = 8 + R() * (shore - 26);
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 9, y - 4, x + 18, y); g.stroke();
  }
  const wet = g.createLinearGradient(0, shore - 6, 0, shore + 46);
  wet.addColorStop(0, 'rgba(150,120,70,0.55)'); wet.addColorStop(1, 'rgba(150,120,70,0)');
  g.fillStyle = wet;
  g.fillRect(0, shore - 6, W, 52);
  /* Ondas en la arena */
  g.lineWidth = 2;
  for (let i = 0; i < W * H / 4000; i++) {
    const x = R() * W, y = shore + 40 + R() * (H - shore - 40), w = 14 + R() * 22;
    g.strokeStyle = 'rgba(255,248,220,0.55)';
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - 4, x + w, y); g.stroke();
    g.strokeStyle = 'rgba(180,150,95,0.35)';
    g.beginPath(); g.moveTo(x, y + 2); g.quadraticCurveTo(x + w / 2, y - 2, x + w, y + 2); g.stroke();
  }
  /* Charcas */
  for (let i = 0; i < 4; i++) {
    const x = R() * W, y = shore + 80 + R() * (H - shore - 120), rx = 26 + R() * 30;
    ellipse(g, x, y, rx + 4, rx * 0.45 + 3, '#c9ad73');
    ellipse(g, x, y, rx, rx * 0.45, '#6cc3dc');
    ellipse(g, x - rx * 0.3, y - rx * 0.12, rx * 0.4, rx * 0.1, 'rgba(255,255,255,0.45)');
  }
  /* Conchas, estrellas y guijarros */
  for (let i = 0; i < W * H / 9000; i++) {
    const x = R() * W, y = shore + 20 + R() * (H - shore - 20), kind = R();
    if (kind < 0.35) {
      g.fillStyle = ['#f7d9c4', '#fbe9d0', '#f0c1a8'][(R() * 3) | 0];
      g.beginPath(); g.arc(x, y, 5, Math.PI, TAU); g.closePath(); g.fill();
      g.strokeStyle = '#d29a7d'; g.lineWidth = 1;
      for (let j = -2; j <= 2; j++) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + j * 2.2, y - 4.5); g.stroke(); }
    } else if (kind < 0.55) {
      g.fillStyle = R() < 0.5 ? '#e8845a' : '#e9a24f';
      g.beginPath();
      for (let j = 0; j < 10; j++) {
        const a = -Math.PI / 2 + j * Math.PI / 5, rr = j % 2 ? 2.4 : 6;
        g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      g.closePath(); g.fill();
    } else {
      ellipse(g, x, y, 2.5 + R() * 2, 1.8 + R(), ['#a7a28a', '#c5b99b', '#8f8a78'][(R() * 3) | 0]);
    }
  }
  /* Sombras de palmeras en las esquinas inferiores */
  [[-10, H - 20], [W + 10, H - 30], [R() * W, H + 10]].forEach(([x, y]) => {
    g.strokeStyle = 'rgba(70,60,30,0.22)'; g.lineWidth = 10; g.lineCap = 'round';
    for (let j = 0; j < 7; j++) {
      const a = j * TAU / 7 + R() * 0.3, len = 60 + R() * 40;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * len * 0.6, y + Math.sin(a) * len * 0.6 - 10, x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
    }
  });
}

export function paintCave(g, run, R, W, H) {
  /* Losas del suelo */
  const cell = 64;
  for (let y = 0; y < H + cell; y += cell) {
    for (let x = (y / cell) % 2 ? -cell / 2 : 0; x < W + cell; x += cell) {
      const jx = x + (R() - 0.5) * 8, jy = y + (R() - 0.5) * 8;
      g.fillStyle = R() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
      g.fillRect(jx + 2, jy + 2, cell - 4, cell - 4);
      g.strokeStyle = 'rgba(20,24,22,0.4)'; g.lineWidth = 2;
      g.strokeRect(jx + 1, jy + 1, cell - 2, cell - 2);
      g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(jx + 3, jy + 3, cell - 8, 2);
    }
  }
  /* Grietas */
  g.strokeStyle = 'rgba(18,22,20,0.55)'; g.lineWidth = 1.5;
  for (let i = 0; i < W * H / 30000; i++) {
    let x = R() * W, y = R() * H;
    g.beginPath(); g.moveTo(x, y);
    for (let j = 0; j < 5; j++) { x += (R() - 0.5) * 30; y += (R() - 0.5) * 30; g.lineTo(x, y); }
    g.stroke();
  }
  /* Charcos */
  for (let i = 0; i < 5; i++) {
    const x = R() * W, y = 100 + R() * (H - 120), rx = 20 + R() * 34;
    ellipse(g, x, y, rx, rx * 0.4, '#2c3a42');
    ellipse(g, x - rx * 0.25, y - rx * 0.1, rx * 0.45, rx * 0.08, 'rgba(160,210,230,0.35)');
  }
  /* Rocas */
  const rock = (x, y, r) => {
    ellipse(g, x + 4, y + r * 0.55, r * 1.1, r * 0.4, 'rgba(0,0,0,0.3)');
    g.fillStyle = '#434b48';
    g.beginPath();
    for (let j = 0; j < 7; j++) { const a = j * TAU / 7, rr = r * (0.75 + R() * 0.3); g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.8); }
    g.closePath(); g.fill();
    ellipse(g, x - r * 0.25, y - r * 0.3, r * 0.45, r * 0.25, '#6d7672');
  };
  for (let i = 0; i < W * H / 40000; i++) rock(R() * W, 90 + R() * (H - 90), 8 + R() * 12);
  /* Paredes de roca en los bordes */
  for (let x = -20; x < W + 40; x += 40 + R() * 30) { rock(x, 10 + R() * 24, 30 + R() * 20); rock(x + 20, H + 10 - R() * 14, 26 + R() * 18); }
  for (let y = 60; y < H + 40; y += 50 + R() * 30) { rock(-10 + R() * 14, y, 26 + R() * 18); rock(W + 10 - R() * 14, y + 20, 26 + R() * 18); }
  /* Cristales que brillan */
  const palette = ['#8fe3d0', '#b48cf0', '#7ac0f0', '#f0a8d8'];
  for (let i = 0; i < Math.max(6, W * H / 70000); i++) {
    const x = 30 + R() * (W - 60), y = 110 + R() * (H - 140), color = palette[(R() * palette.length) | 0];
    softBlob(g, x, y, 46, color, 0.18);
    for (let j = 0; j < 3 + R() * 3; j++) {
      const h = 10 + R() * 16, w = 4 + R() * 3, ox = (R() - 0.5) * 18, lean = (R() - 0.5) * 0.6;
      g.save(); g.translate(x + ox, y); g.rotate(lean);
      g.fillStyle = hexA(color, 0.95);
      g.beginPath(); g.moveTo(-w, 0); g.lineTo(-w, -h); g.lineTo(0, -h - w); g.lineTo(w, -h); g.lineTo(w, 0); g.closePath(); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(-w + 1, -h, 2, h - 2);
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(1, -h, w - 1, h);
      g.restore();
    }
    run.scenery.glows.push({ x, y: y - 10, color, p: R() * TAU });
  }
}
