/* ==========================================================================
   POKETATO · Dibujo: suelo animado
   ========================================================================== */
import { TYPE_COLORS } from '../../data.js';
import { memberPosition } from '../loop.js';
import { PIX, gctx, glow, pxDiamond, pxDisc, pxEllipse, pxLine, pxRect, pxRing, sp, staticGround } from './pixel.js';

/* ---------------------------------------------------------------- suelo animado */
export const FEET = 24;   // de la posición del entrenador a sus pies, en píxeles de pantalla
export const waveRuns = [];   // tramos de la orilla (x, ancho, y), reutilizado en cada fotograma

/* Mata de hierba alta: 3 briznas dobladas según el viento. Se guarda cada
   combinación (color, tamaño, inclinación) ya dibujada y se copia de una vez. */
export const TUFT_W = 40, TUFT_H = 32, TUFT_OX = 20, TUFT_OY = 28;
export const tuftCache = new Map();
export function tuftSprite(color, s, sway) {
  s = Math.round(s * 5) / 5;
  sway = Math.round(sway * 2) / 2;
  const key = `${color}|${s}|${sway}`;
  let c = tuftCache.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = TUFT_W / PIX; c.height = TUFT_H / PIX;
  const g = c.getContext('2d');
  g.setTransform(1 / PIX, 0, 0, 1 / PIX, 0, 0);
  g.fillStyle = color;
  const x = TUFT_OX, y = TUFT_OY;
  for (const b of [-4, 0, 4]) {
    const mx = x + b * 1.2 + sway * 0.3, my = y - 7 * s;
    pxLine(g, x + b, y, mx, my);
    pxLine(g, mx, my, x + b * 1.6 + sway, y - (13 - Math.abs(b)) * s);
  }
  if (tuftCache.size > 400) tuftCache.clear();
  tuftCache.set(key, c);
  return c;
}

/* Suelo vivo (orilla, hierba alta y sombras de nubes): se repinta a 15 fps sobre
   una copia del suelo fijo. Animar "a saltos" es propio del pixel art y así cada
   fotograma solo copia una imagen en vez de cientos de trazos. */
export const LIVING_FPS = 15;
export const livingGround = document.createElement('canvas');
export function paintLiving(run, t) {
  const W = run.width, c = livingGround, g = c.getContext('2d');
  if (c.width !== staticGround.width || c.height !== staticGround.height) { c.width = staticGround.width; c.height = staticGround.height; }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.imageSmoothingEnabled = false;
  g.drawImage(staticGround, 0, 0);
  g.setTransform(1 / PIX, 0, 0, 1 / PIX, 0, 0);

  /* Orilla: columnas de agua, espuma y destellos */
  if (run.arena === 'beach' && run.scenery) {
    const shore = run.scenery.shore, tide = Math.sin(t * 0.7) * 6;
    const wave = (x, phase) => shore + tide + Math.sin(x / 47 + t * 1.6 + phase) * 3 + Math.sin(x / 19 - t * 2.3) * 1.2;
    /* Las columnas seguidas a la misma altura se juntan en un solo rectángulo:
       decenas de llamadas en vez de más de mil. */
    const top = sp(shore - 14);
    waveRuns.length = 0;
    let runX = 0, runY = sp(wave(0, 0));
    for (let x = PIX; x < W + PIX * 2; x += PIX) {
      const y = x < W + PIX ? sp(wave(x, 0)) : NaN;
      if (y !== runY) { waveRuns.push(runX, x - runX, runY); runX = x; runY = y; }
    }
    g.fillStyle = '#5fc0de';
    for (let i = 0; i < waveRuns.length; i += 3) g.fillRect(waveRuns[i], top, waveRuns[i + 1], Math.max(0, waveRuns[i + 2] - top));
    g.fillStyle = '#ffffff';
    for (let i = 0; i < waveRuns.length; i += 3) g.fillRect(waveRuns[i], waveRuns[i + 2] - PIX, waveRuns[i + 1], PIX * 2);
    g.globalAlpha = 0.5;
    g.beginPath();
    for (let x = 0; x < W + PIX; x += PIX) if ((x / PIX) % 3) g.rect(x, sp(wave(x, 2) - 9), PIX, PIX);
    g.fill();
    g.globalAlpha = 1;
    for (let i = 0; i < 16; i++) {
      const a = Math.sin(t * 2.2 + i * 1.7);
      if (a < 0.6) continue;
      const x = (i * 0.618 * W * 7) % W, y = 10 + ((i * 37) % Math.max(10, shore - 30));
      pxRect(g, x - PIX, y, PIX * 3, PIX); pxRect(g, x, y - PIX, PIX, PIX * 3);
    }
  }

  /* Hierba alta que se mece (a saltos de píxel) */
  if (run.scenery && run.scenery.tufts.length) {
    for (const tf of run.scenery.tufts) {
      const sway = Math.sin(t * 1.8 + tf.x * 0.05) * 3 * tf.s;
      g.drawImage(tuftSprite(tf.c, tf.s, sway), sp(tf.x) - TUFT_OX, sp(tf.y) - TUFT_OY, TUFT_W, TUFT_H);
    }
  }

  /* Sombras de nubes (tramadas) */
  if (run.clouds) {
    g.fillStyle = '#000'; g.globalAlpha = run.arena === 'beach' ? 0.08 : 0.11;
    for (const c of run.clouds) {
      const cw = c.c.width * PIX;
      const x = ((c.x + t * c.v) % (W + cw + 200)) - cw;
      g.drawImage(c.c, sp(x), sp(c.y - c.c.height * PIX / 2), cw, c.c.height * PIX);
    }
    g.globalAlpha = 1;
  }
}

export function drawGround(run, now) {
  const t = now / 1000, g = gctx;
  const step = Math.floor(now * LIVING_FPS / 1000);
  if (step !== run.livingStep) { run.livingStep = step; paintLiving(run, step / LIVING_FPS); }
  g.drawImage(livingGround, 0, 0, livingGround.width * PIX, livingGround.height * PIX);

  /* Sombras de los Pokémon y del entrenador, en el suelo */
  g.fillStyle = 'rgba(16,24,20,0.3)';
  for (const e of run.enemies) pxEllipse(g, e.x, e.y + e.r * 0.55, e.r * (e.boss ? 1.3 : 0.95), e.r * 0.32);
  run.members.forEach((m, i) => { const pos = memberPosition(run, i, now); pxEllipse(g, pos.x, pos.y + 16, 12, 4); });
  pxEllipse(g, run.player.x, run.player.y + FEET - 2, 11, 4);

  /* Resplandor del jefe bajo sus pies */
  if (run.boss) {
    const b = run.boss;
    g.globalAlpha = 0.5 + Math.sin(t * 4) * 0.2;
    glow(g, b.phase ? '#ed6b55' : TYPE_COLORS[b.types[0]], b.x, b.y + b.r * 0.5, b.r * 2.6);
    g.globalAlpha = 1;
  }
  /* Ralentizados: anillo helado */
  g.fillStyle = '#a0ebf0';
  for (const e of run.enemies) if (e.slow > 0) pxRing(g, e.x, e.y + e.r * 0.55, e.r * 1.1, e.r * 0.4);

  /* Radio de la onda (aura), discontinuo y girando */
  const auraMember = run.members.find(m => m.style === 'aura');
  if (auraMember) {
    g.fillStyle = auraMember.color; g.globalAlpha = 0.45;
    pxRing(g, run.player.x, run.player.y, auraMember.atk.area, auraMember.atk.area, PIX, 3, Math.floor(t * 8));
    g.globalAlpha = 1;
  }

  /* Impulso: estela marcada en el suelo (se aviva hacia el final) y polvo */
  for (const tr of run.trails) {
    const k = tr.active ? 1 : tr.life / tr.max;
    if (tr.x1 === tr.x2 && tr.y1 === tr.y2) continue;
    for (let s = 0; s < 6; s++) {
      const a = s / 6, b = (s + 1) / 6;
      g.fillStyle = s >= 4 ? '#ffffff' : '#c9f15b';
      g.globalAlpha = (0.15 + 0.6 * b) * k;
      pxLine(g, tr.x1 + (tr.x2 - tr.x1) * a, tr.y1 + (tr.y2 - tr.y1) * a, tr.x1 + (tr.x2 - tr.x1) * b, tr.y1 + (tr.y2 - tr.y1) * b, PIX * (1 + Math.round(3 * k * b)));
    }
  }
  for (const pf of run.puffs) {
    g.globalAlpha = Math.max(0, pf.life / pf.max) * 0.8;
    g.fillStyle = pf.color;
    pxDisc(g, pf.x, pf.y, pf.r);
  }
  g.globalAlpha = 1;

  /* Esferas de MP: rombos que flotan y brillan */
  for (const gem of run.gems) {
    const big = gem.value >= 3, size = big ? 6 : 4, color = gem.value >= 8 ? '#c58cf5' : big ? '#5ad1e6' : '#b6e04e';
    const y = gem.y + sp(Math.sin(t * 5 + gem.x) * 2);
    g.fillStyle = 'rgba(0,0,0,0.25)'; pxEllipse(g, gem.x, gem.y + size + 3, size * 0.8, PIX);
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.45;
    glow(g, color, gem.x, y, size * 2.6);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.fillStyle = '#17201d'; pxDiamond(g, gem.x, y, size + PIX, size + PIX);
    g.fillStyle = color; pxDiamond(g, gem.x, y, size, size);
    g.fillStyle = '#ffffff'; pxRect(g, gem.x - PIX, y - size + PIX, PIX, PIX * 2);
  }

  /* Bayas y monedas */
  for (const item of run.pickups) {
    if (item.life < 3 && Math.floor(now / 120) % 2 === 0) continue;
    const bob = sp(Math.sin(now / 200 + item.x) * 3);
    g.fillStyle = 'rgba(0,0,0,0.25)'; pxEllipse(g, item.x, item.y + 9, 6, PIX);
    const y = item.y + bob - 3;
    if (item.kind === 'berry') {
      g.fillStyle = '#17201d'; pxDisc(g, item.x, y, 8);
      g.fillStyle = '#e8483a'; pxDisc(g, item.x, y, 6);
      g.fillStyle = '#b8352b'; pxDisc(g, item.x + 2, y + 2, 3);
      g.fillStyle = '#5a9b3e'; pxRect(g, item.x - 1, y - 11, PIX, PIX * 2); pxRect(g, item.x + 1, y - 11, PIX * 2, PIX);
      g.fillStyle = '#ffffff'; pxRect(g, item.x - 4, y - 4, PIX, PIX);
    } else {
      const squash = Math.abs(Math.cos(now / 260 + item.x));
      const rx = Math.max(PIX, 7 * squash);
      g.fillStyle = '#17201d'; pxEllipse(g, item.x, y, rx + PIX, 8);
      g.fillStyle = '#9e7a14'; pxEllipse(g, item.x, y, rx, 7);
      g.fillStyle = '#f2c550'; pxEllipse(g, item.x, y, Math.max(PIX / 2, rx - PIX), 5);
      if (squash > 0.5) { g.fillStyle = '#fff4c2'; pxRect(g, item.x - 1, y - 3, PIX, PIX * 3); }
    }
  }
}
