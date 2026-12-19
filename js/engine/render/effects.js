/* ==========================================================================
   POKETATO · Dibujo: efectos, luz y FPS
   ========================================================================== */
import { TYPE_COLORS } from '../../data.js';
import { ctx, rand, settings } from '../core.js';
import { FEET, drawGround } from './ground.js';
import { PIX, TAU, bayer, glow, drawState, pixelText, pxDiamond, pxDisc, pxEllipse, pxLine, pxRect, pxRing, sp, world } from './pixel.js';
import { TRAINER_FEET, TRAINER_H, TRAINER_W, syncSprites } from './sprites.js';

/* ---------------------------------------------------------------- efectos y luz */
export function updateAmbient(run, dt) {
  const W = run.width, H = run.height;
  for (const a of run.ambient || []) {
    a.p += dt * a.v * 2;
    if (run.arena === 'forest') {
      a.x += (14 + Math.sin(a.p) * 22) * a.s * dt;
      a.y += 22 * a.s * dt;
    } else if (run.arena === 'beach') {
      a.x += 90 * a.s * dt;
      a.y += Math.sin(a.p) * 6 * dt;
    } else {
      a.x += Math.sin(a.p) * 8 * dt;
      a.y -= 7 * a.s * dt;
    }
    if (a.y > H + 10) { a.y = -10; a.x = Math.random() * W; }
    if (a.y < -10) { a.y = H + 10; a.x = Math.random() * W; }
    if (a.x > W + 20) { a.x = -20; a.y = Math.random() * H; }
  }
}

export function drawAmbient(run) {
  const list = run.ambient || [];
  if (run.arena === 'forest') {
    /* Hojas: dos fotogramas (plana o de canto) según giran */
    for (const a of list) {
      ctx.fillStyle = a.c;
      if (Math.cos(a.p * 1.3) > 0) pxRect(ctx, a.x, a.y, PIX * (a.s > 1 ? 3 : 2), PIX);
      else pxRect(ctx, a.x, a.y, PIX, PIX * (a.s > 1 ? 2 : 1));
    }
  } else if (run.arena === 'beach') {
    ctx.fillStyle = '#ffffff'; ctx.globalAlpha = 0.3;
    for (const a of list) pxRect(ctx, a.x - 26 * a.s, a.y, 26 * a.s, PIX);
    ctx.globalAlpha = 1;
  } else {
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#bfe9ff';
    for (const a of list) { ctx.globalAlpha = 0.35 + Math.sin(a.p * 2) * 0.2; pxRect(ctx, a.x, a.y, PIX, PIX); }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }
}

/* Oscuridad de la cueva: máscara tramada con un hueco de luz, generada una vez
   (doble del tamaño de la pantalla) y desplazada con el jugador. */
export function cavern(run) {
  const W = run.width, H = run.height;
  const key = `${W}x${H}`;
  if (run.darkness && run.darkness.key === key) return run.darkness.c;
  const w = Math.ceil(W * 2 / PIX), h = Math.ceil(H * 2 / PIX);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const r0 = 70 / PIX, r1 = Math.max(320, Math.min(run.viewW || W, run.viewH || H) * 0.55) / PIX;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - w / 2, y - h / 2);
      let v = Math.min(1, Math.max(0, (d - r0) / (r1 - r0)));
      v = v * v * (3 - 2 * v) + bayer(x, y) * 0.18;
      const level = Math.max(0, Math.min(4, Math.round(v * 4)));
      if (!level) continue;
      const i = (y * w + x) * 4;
      img.data[i] = 6; img.data[i + 1] = 10; img.data[i + 2] = 14; img.data[i + 3] = Math.round(level / 4 * 0.7 * 255);
    }
  }
  g.putImageData(img, 0, 0);
  run.darkness = { key, c };
  return c;
}

export function drawLighting(run, t) {
  if (run.arena !== 'cave') return;
  const p = run.player, W = run.width, H = run.height;
  ctx.drawImage(cavern(run), sp(p.x) - sp(W), sp(p.y) - sp(H), Math.ceil(W * 2 / PIX) * PIX, Math.ceil(H * 2 / PIX) * PIX);
  ctx.globalCompositeOperation = 'lighter';
  for (const c of run.scenery ? run.scenery.glows : []) {
    ctx.globalAlpha = 0.32 + Math.sin(t * 2 + c.p) * 0.16;
    glow(ctx, c.color, c.x, c.y, 52);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

export function drawShot(s, t) {
  const c = s.member.color, style = s.member.style, g = ctx;
  if (style === 'pierce') {
    const sp2 = Math.hypot(s.vx, s.vy) || 1, dx = s.vx / sp2, dy = s.vy / sp2, L = s.r * 2.6;
    g.fillStyle = c; pxLine(g, s.x - dx * L, s.y - dy * L, s.x + dx * L, s.y + dy * L, s.r * 1.4);
    g.fillStyle = '#ffffff'; pxLine(g, s.x - dx * L * 0.2, s.y - dy * L * 0.2, s.x + dx * L, s.y + dy * L, PIX);
  } else if (style === 'slow') {
    /* Cristal de hielo que gira: alterna entre vertical y horizontal */
    const vertical = Math.floor(t * 12) % 2 === 0;
    const rw = vertical ? s.r : s.r * 1.5, rh = vertical ? s.r * 1.5 : s.r;
    g.fillStyle = c; pxDiamond(g, s.x, s.y, rw + PIX, rh + PIX);
    g.fillStyle = '#eafcff'; pxDiamond(g, s.x, s.y, rw, rh);
  } else if (style === 'splash') {
    const wob = 1 + Math.sin(t * 22 + s.x * 0.1) * 0.2;
    g.fillStyle = c; pxEllipse(g, s.x, s.y, s.r * wob, s.r / wob);
    g.fillStyle = '#ffffff'; pxRect(g, s.x - s.r * 0.4, s.y - s.r * 0.5, PIX, PIX);
  } else if (style === 'chain') {
    g.fillStyle = c;
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * TAU, l = s.r * (2 + Math.random() * 1.5);
      const mx = s.x + Math.cos(a + 0.5) * l * 0.5, my = s.y + Math.sin(a + 0.5) * l * 0.5;
      pxLine(g, s.x, s.y, mx, my); pxLine(g, mx, my, s.x + Math.cos(a) * l, s.y + Math.sin(a) * l);
    }
    g.fillStyle = '#ffffff'; pxDisc(g, s.x, s.y, s.r);
  } else {
    g.fillStyle = c; pxDisc(g, s.x, s.y, s.r);
    g.fillStyle = '#ffffff'; pxDisc(g, s.x - 1, s.y - 1, s.r * 0.5);
  }
}

/* Contador de FPS (opcional): fotogramas contados cada medio segundo */
export const fps = { el: null, frames: 0, since: 0 };
export function tickFps(time) {
  fps.el = fps.el || document.getElementById('fps-counter');
  const on = settings().showFps;
  if (fps.el.hidden === on) fps.el.hidden = !on;
  if (!on) return;
  fps.frames++;
  if (!fps.since) fps.since = time;
  const elapsed = time - fps.since;
  if (elapsed >= 500) {
    const value = Math.round(fps.frames * 1000 / elapsed);
    fps.el.textContent = `${value} FPS`;
    fps.el.dataset.level = value >= 50 ? 'good' : value >= 30 ? 'ok' : 'bad';
    fps.frames = 0;
    fps.since = time;
  }
}

export function draw(run, time) {
  tickFps(time);
  const W = run.width, H = run.height, t = run.time;
  const dt = drawState.lastDrawTime ? Math.min(0.05, (time - drawState.lastDrawTime) / 1000) : 0;
  drawState.lastDrawTime = time;
  if (!run.paused && !run.upgrading) updateAmbient(run, dt);

  /* Cámara: temblor + golpe del impulso, siempre en pasos de píxel */
  let camX = run.kick.x, camY = run.kick.y;
  if (run.shake > 0) { camX += rand(-run.shake, run.shake) * 0.5; camY += rand(-run.shake, run.shake) * 0.5; }
  /* Cámara que sigue al entrenador, sin salirse del mundo */
  const vw = run.viewW || W, vh = run.viewH || H;
  const follow = (pos, view, size) => size <= view ? (view - size) / 2 : -Math.max(0, Math.min(size - view, pos - view / 2));
  camX = sp(camX + follow(run.player.x, vw, W)); camY = sp(camY + follow(run.player.y, vh, H));
  const shake = camX || camY ? `translate(${camX}px,${camY}px)` : '';
  if (world.style.transform !== shake) world.style.transform = shake;

  drawGround(run, time);
  syncSprites(run, time);

  ctx.clearRect(0, 0, W + PIX, H + PIX);
  drawLighting(run, t);
  drawAmbient(run);

  /* Anillos de onda / explosión */
  ctx.globalCompositeOperation = 'lighter';
  for (const r of run.rings) {
    const k = Math.max(0, r.life / 0.35);
    ctx.globalAlpha = Math.min(1, k * 1.1);
    ctx.fillStyle = r.color;
    pxRing(ctx, r.x, r.y, r.r, r.r, k > 0.55 ? PIX * 2 : PIX);
  }
  /* Impulso: brillo, imágenes residuales y líneas de velocidad */
  const pl = run.player;
  if (pl.dashTime > 0) { ctx.globalAlpha = 0.45; glow(ctx, '#c9f15b', pl.x - pl.dashDir.x * 10, pl.y - pl.dashDir.y * 10, 40); }
  for (const gh of run.ghosts) { ctx.globalAlpha = Math.max(0, gh.life / gh.max) * 0.5; glow(ctx, '#c9f15b', gh.x, gh.y, 20); }
  ctx.globalCompositeOperation = 'source-over';
  for (const gh of run.ghosts) {
    const k = Math.max(0, gh.life / gh.max);
    const fadeIn = Math.min(1, (gh.max - gh.life) / 0.07);   // la recién creada está encima del entrenador: no lo tapa
    ctx.globalAlpha = k * 0.7 * fadeIn;
    ctx.drawImage(gh.c, sp(gh.x) - TRAINER_W, sp(gh.y + FEET) - TRAINER_FEET * PIX, TRAINER_W * PIX, TRAINER_H * PIX);
  }
  for (const s of run.streaks) {
    const k = Math.max(0, s.life / s.max);
    const v = Math.hypot(s.vx, s.vy) || 1, len = s.len * (0.4 + k * 0.6);
    ctx.globalAlpha = k;
    ctx.fillStyle = s.color;
    pxLine(ctx, s.x, s.y, s.x - s.vx / v * len, s.y - s.vy / v * len, s.w > 2.5 ? PIX * 2 : PIX);
  }
  ctx.globalAlpha = 1;

  /* Rayos en cadena (zigzag de píxeles) */
  for (const b of run.beams) {
    ctx.globalAlpha = Math.max(0, b.life / 0.15);
    const pts = [[b.x1, b.y1]];
    for (let i = 1; i < 4; i++) { const k = i / 4; pts.push([b.x1 + (b.x2 - b.x1) * k + rand(-9, 9), b.y1 + (b.y2 - b.y1) * k + rand(-9, 9)]); }
    pts.push([b.x2, b.y2]);
    for (let i = 1; i < pts.length; i++) {
      ctx.fillStyle = b.color; pxLine(ctx, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], PIX * 2);
      ctx.fillStyle = '#ffffff'; pxLine(ctx, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], PIX);
    }
  }
  ctx.globalAlpha = 1;

  /* Aviso de disparo enemigo: el brillo crece antes de atacar */
  ctx.globalCompositeOperation = 'lighter';
  for (const e of run.enemies) {
    if (!(e.kind === 'shooter' || e.boss) || e.shootTimer > 0.6 || run.countdown > 0) continue;
    const k = 1 - Math.max(0, e.shootTimer) / 0.6;
    const top = e.y + e.r * 0.55 - (e.sprite ? e.sprite.h : e.r * 2.8) * 0.55;
    glow(ctx, TYPE_COLORS[e.types[0]], e.x, top, (e.boss ? 18 : 8) + k * (e.boss ? 26 : 12));
  }
  /* Estelas y brillo de los proyectiles */
  for (const s of run.shots) {
    const trail = s.trail;
    if (trail) for (let i = 0; i < trail.length; i += 2) {
      const k = (i + 1) / (trail.length + 1);
      ctx.globalAlpha = k * 0.6;
      glow(ctx, s.member.color, trail[i].x, trail[i].y, s.r * (0.8 + k) * 1.6);
    }
    ctx.globalAlpha = 0.85;
    glow(ctx, s.member.color, s.x, s.y, s.r * 3.2);
  }
  for (const s of run.enemyShots) {
    ctx.globalAlpha = 0.6 + Math.sin(t * 14 + s.x) * 0.2;
    glow(ctx, s.color, s.x, s.y, s.r * 2.8);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  for (const s of run.shots) drawShot(s, t);
  for (const s of run.enemyShots) {
    ctx.fillStyle = '#17201d'; pxDisc(ctx, s.x, s.y, s.r + PIX);
    ctx.fillStyle = s.color; pxDisc(ctx, s.x, s.y, s.r);
    ctx.fillStyle = '#ffffff'; pxRect(ctx, s.x - s.r * 0.4, s.y - s.r * 0.4, PIX, PIX);
  }

  /* Partículas: cuadrados de píxel que se encogen al apagarse */
  ctx.globalCompositeOperation = 'lighter';
  for (const pt of run.particles) {
    const k = Math.max(0, pt.life / pt.max);
    const size = Math.max(PIX, sp(pt.size * (0.4 + k * 0.6)));
    ctx.globalAlpha = Math.min(1, k * 1.3);
    ctx.fillStyle = pt.color;
    ctx.fillRect(sp(pt.x - size / 2), sp(pt.y - size / 2), size, size);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  /* Barras de vida sobre la cabeza */
  for (const e of run.enemies) {
    if (e.boss || e.hp >= e.maxHp) continue;
    const w = sp(Math.max(18, e.r * 1.6));
    const x = sp(e.x - w / 2), y = sp(e.y + e.r * 0.55 - (e.sprite ? e.sprite.h : e.r * 2.8) - 10);
    const fill = sp(w * Math.max(0, e.hp / e.maxHp));
    ctx.fillStyle = '#17201d'; ctx.fillRect(x - PIX, y - PIX, w + PIX * 2, PIX * 4);
    ctx.fillStyle = '#4a2b26'; ctx.fillRect(x, y, w, PIX * 2);
    ctx.fillStyle = e.kind === 'tank' ? '#f2c550' : '#ed6b55'; ctx.fillRect(x, y, fill, PIX * 2);
    ctx.fillStyle = '#ffffff66'; ctx.fillRect(x, y, fill, PIX);
  }

  /* Textos flotantes con la fuente de píxeles (dan un saltito al aparecer) */
  for (const tx of run.texts) {
    const age = tx.max - tx.life;
    const scale = (tx.size >= 14 ? 2 : 1) + (age < 0.1 ? 1 : 0);
    ctx.globalAlpha = Math.min(1, tx.life / tx.max * 1.6);
    pixelText(ctx, tx.text, tx.x, tx.y, scale, tx.color);
  }
  ctx.globalAlpha = 1;
}
