/* ==========================================================================
   POKETATO · Animación del impulso
   ========================================================================== */
import { Sound } from '../core/audio.js';
import { rand, settings } from './core.js';
import { TAU } from './render/pixel.js';

/* ---------------------------------------------------------------- animación del impulso
   Arranque: golpe de cámara, doble onda, estallido de líneas y polvo.
   Durante: imágenes residuales, líneas de velocidad, chispas y estela en el suelo.
   Final: polvo de frenada y aplastamiento. Recarga lista: pulso de luz. */
export const DUST = { forest: '#cdbb8a', beach: '#c9ab6c', cave: '#8a938e' };
export const DASH_COLORS = ['#c9f15b', '#5ad1e6'];
export const ghostPool = [];

export function dashStart(run) {
  const p = run.player, d = p.dashDir;
  run.dashing = true;
  if (settings().shake) { run.kick.x = d.x * 8; run.kick.y = d.y * 8; }
  run.rings.push(
    { x: p.x, y: p.y, r: 4, max: 62, life: 0.32, color: '#c9f15b' },
    { x: p.x, y: p.y, r: 2, max: 36, life: 0.22, color: '#ffffff' }
  );
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * TAU + rand(-0.12, 0.12), s = rand(340, 560);
    run.streaks.push({ x: p.x + Math.cos(a) * 12, y: p.y + Math.sin(a) * 12, vx: Math.cos(a) * s, vy: Math.sin(a) * s, len: rand(10, 22), w: 2, life: 0.18, max: 0.18, color: i % 2 ? '#ffffff' : '#c9f15b' });
  }
  dustPuffs(run, p.x - d.x * 10, p.y + 16 - d.y * 4, 8, -d.x, -d.y);
  run.trails.push({ x1: p.x, y1: p.y + 14, x2: p.x, y2: p.y + 14, life: 0.55, max: 0.55, active: true });
  run.ghostTimer = 0;
}

export function dashTick(run, dt) {
  const p = run.player, d = p.dashDir;
  run.ghostTimer -= dt;
  if (run.ghostTimer <= 0) { addGhost(run, DASH_COLORS[run.ghosts.length % 2]); run.ghostTimer = 0.028; }
  for (let i = 0; i < 3; i++) {
    const side = rand(-18, 18);
    run.streaks.push({
      x: p.x - d.x * 16 - d.y * side + rand(-6, 6), y: p.y - d.y * 16 + d.x * side + rand(-12, 8),
      vx: -d.x * 280, vy: -d.y * 280, len: rand(24, 46), w: rand(1.5, 3), life: 0.16, max: 0.16,
      color: Math.random() < 0.5 ? '#ffffff' : '#c9f15b'
    });
  }
  if (Math.random() < 0.6) {
    const a = Math.atan2(-d.y, -d.x) + rand(-0.8, 0.8), s = rand(60, 160);
    run.particles.push({ x: p.x + rand(-8, 8), y: p.y + rand(-14, 10), vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.15, 0.3), max: 0.3, size: rand(2, 4), color: DASH_COLORS[(Math.random() * 2) | 0] });
  }
}

export function dashEnd(run) {
  const p = run.player, d = p.dashDir;
  run.dashing = false;
  const trail = run.trails[run.trails.length - 1];
  if (trail) trail.active = false;
  p.land = 0.14;
  dustPuffs(run, p.x + d.x * 6, p.y + 16, 7, d.x, d.y);
  run.rings.push({ x: p.x, y: p.y + 12, r: 6, max: 30, life: 0.2, color: '#ffffff' });
}

export function dashReady(run) {
  const p = run.player;
  run.rings.push({ x: p.x, y: p.y, r: 30, max: 14, life: 0.3, color: '#c9f15b' });
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU;
    run.particles.push({ x: p.x + Math.cos(a) * 26, y: p.y + Math.sin(a) * 26, vx: -Math.cos(a) * 60, vy: -Math.sin(a) * 60 - 20, life: 0.3, max: 0.3, size: 3, color: '#c9f15b' });
  }
  Sound.play('ready');
}

export function dustPuffs(run, x, y, count, dx = 0, dy = 0) {
  const color = DUST[run.arena] || DUST.forest;
  const directed = dx !== 0 || dy !== 0;
  const base = Math.atan2(dy, dx);
  for (let i = 0; i < count; i++) {
    const a = directed ? base + rand(-1.1, 1.1) : rand(0, TAU);
    const s = directed ? rand(50, 130) : rand(20, 70);
    run.puffs.push({ x: x + rand(-5, 5), y: y + rand(-3, 3), vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.45, r: rand(3, 6), grow: rand(18, 32), life: rand(0.35, 0.55), max: 0.55, color });
  }
}

/* Copia teñida (silueta) del entrenador en ese instante: la "imagen residual". */
export function addGhost(run, color) {
  const tr = run.trainer;
  if (!tr) return;
  const src = tr.g.canvas;
  const c = ghostPool.pop() || document.createElement('canvas');
  if (c.width !== src.width || c.height !== src.height) { c.width = src.width; c.height = src.height; }
  const g = c.getContext('2d');
  g.globalCompositeOperation = 'copy';
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, c.width, c.height);
  g.globalCompositeOperation = 'source-over';
  run.ghosts.push({ c, x: run.player.x, y: run.player.y, life: 0.34, max: 0.34 });
}

export function burst(run, x, y, color, count, speed) {
  if (run.particles.length > 260) return;
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = rand(speed * 0.3, speed);
    run.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.2, 0.45), max: 0.45, size: rand(2, 4.5), color });
  }
}
