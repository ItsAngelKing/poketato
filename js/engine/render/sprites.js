/* ==========================================================================
   POKETATO · Dibujo: sprites
   ========================================================================== */
import { SPRITES, TYPE_COLORS } from '../../data.js';
import { memberPosition } from '../loop.js';
import { FEET } from './ground.js';
import { PIX, layer, rgbOf, sp } from './pixel.js';
import { trainerFrame, trainerPose } from './trainer.js';
import { dex } from '../../ui/pokemon.js';

/* ---------------------------------------------------------------- sprites */
export const stillUrl = id => SPRITES.still(id);
export const animUrl = id => SPRITES.anim(id);

/* Los sprites son pixel art: se muestran a su tamaño natural EXACTO (escala 1),
   nunca a escalas fraccionarias, que deforman los píxeles. */
export function createMon(id, kind, r) {
  const el = document.createElement('div');
  el.className = `mon mon-${kind}`;
  el.innerHTML = '<div class="mon-body"><img alt="" draggable="false" /></div>';
  const img = el.querySelector('img');
  const sprite = { el, img, h: kind === 'boss' ? 110 : kind === 'member' ? 50 : r * 2.8, z: NaN, tf: '', hit: false };
  /* Primero la imagen fija (ligera y casi siempre en caché), para que el
     Pokémon nunca sea invisible; en cuanto llega el GIF animado, se cambia. */
  /* Si la imagen no llega (sin conexión, red lenta), se reintenta una vez y si no,
     un muñeco de píxeles del color de su tipo: un rival nunca puede ser invisible. */
  let retried = false;
  img.onerror = () => {
    if (img.dataset.still === '1' && !retried) {
      retried = true;
      setTimeout(() => { if (el.isConnected && img.dataset.still === '1') img.src = `${stillUrl(id)}?reintento`; }, 900);
      return;
    }
    if (img.dataset.still !== 'ph') { img.dataset.still = 'ph'; img.src = placeholderSprite(id); }
  };
  /* Escala entera (sin deformar los píxeles): el jefe se ve al doble, con píxeles
     del mismo tamaño que los del mapa y el entrenador. */
  const scale = kind === 'boss' ? PIX : 1;
  img.onload = () => {
    const still = img.dataset.still === '1';
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    img.style.width = `${w}px`;
    img.style.height = `${h}px`;
    img.style.marginLeft = `${-sp(w / 2)}px`;
    /* La imagen fija (96×96) tiene margen transparente bajo los pies */
    img.style.marginBottom = still ? `${-sp(h * 0.2)}px` : '';
    sprite.h = still ? h * 0.6 : h;
    el.classList.add('ready');
  };
  img.dataset.still = '1';
  img.src = stillUrl(id);
  const anim = new Image();
  anim.onload = () => { if (el.isConnected) { img.dataset.still = ''; img.src = anim.src; } };
  anim.src = animUrl(id);
  layer.append(el);
  return sprite;
}

/* Muñeco de respaldo (22×22 píxeles del mundo, ampliado ×PIX): bola del color del tipo con ojos. */
export const placeholderCache = new Map();
export function placeholderSprite(id) {
  const data = dex(id);
  const color = TYPE_COLORS[data.types[0]] || '#a8a77a';
  if (placeholderCache.has(color)) return placeholderCache.get(color);
  const n = 22, c = document.createElement('canvas');
  c.width = c.height = n * PIX;
  const g = c.getContext('2d');
  const [r, gr, b] = rgbOf(color);
  const dark = `rgb(${r * 0.55 | 0},${gr * 0.55 | 0},${b * 0.55 | 0})`;
  const dot = (x, y, fill) => { g.fillStyle = fill; g.fillRect(x * PIX, y * PIX, PIX, PIX); };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x + 0.5 - 11, (y + 0.5 - 12) * 1.1);
      if (d < 8.6) dot(x, y, d > 7.6 ? '#17201d' : y > 15 ? dark : color);
    }
  }
  [[7, 9], [13, 9]].forEach(([x, y]) => { dot(x, y, '#17201d'); dot(x, y + 1, '#17201d'); dot(x + 1, y, '#ffffff'); });
  dot(6, 6, '#ffffff'); dot(7, 5, '#ffffff');
  const url = c.toDataURL();
  placeholderCache.set(color, url);
  return url;
}

/* Posición y salto ajustados a la rejilla: el movimiento va "a píxeles", como en las consolas. */
export function placeMon(s, x, y, flip, lift) {
  const px = sp(x), py = sp(y);
  if (py !== s.z) { s.z = py; s.el.style.zIndex = String(py); }
  /* Solo se toca el estilo si la posición cambia de píxel: menos recálculos de estilo */
  if (px !== s.x || py !== s.y) { s.x = px; s.y = py; s.el.style.transform = `translate3d(${px}px,${py}px,0)`; }
  const tf = `translateY(${-sp(lift)}px) scaleX(${flip})`;
  if (tf !== s.tf) { s.tf = tf; s.img.style.transform = tf; }
}
export function setMonClass(s, cls, on) {
  if (s[cls] === on) return;
  s[cls] = on;
  s.el.classList.toggle(cls, on);
}

export function killSprite(entity) {
  const s = entity.sprite;
  if (!s) return;
  entity.sprite = null;
  s.el.classList.remove('hit');
  s.el.classList.add('dying');
  setTimeout(() => s.el.remove(), 480);
}
export function clearSprites() { layer.replaceChildren(); }

export function syncSprites(run, now) {
  const t = run.time;
  for (const e of run.enemies) {
    if (!e.sprite) e.sprite = createMon(e.id, e.boss ? 'boss' : 'enemy', e.r);
    const hop = Math.abs(Math.sin(t * (e.boss ? 5 : e.kind === 'tank' ? 6 : e.kind === 'runner' ? 13 : 9) + e.wobble));
    const lift = hop * (e.boss ? 4 : e.kind === 'tank' ? 2 : 6) + (e.flash > 0 ? PIX : 0);
    placeMon(e.sprite, e.x, e.y + e.r * 0.55, e.facing > 0 ? -1 : 1, lift);
    setMonClass(e.sprite, 'hit', e.flash > 0);
    setMonClass(e.sprite, 'slowed', e.slow > 0);
    if (e.boss) setMonClass(e.sprite, 'enraged', Boolean(e.phase));
  }
  run.members.forEach((m, i) => {
    if (!m.sprite) { m.sprite = createMon(m.id, 'member', 14); if (m.shiny) m.sprite.el.classList.add('shiny'); }
    const pos = memberPosition(run, i, now);
    const bob = (Math.sin(t * 4 + i * 1.3) + 1) * 2;
    const kick = m.kick > 0 ? m.kick / 0.18 : 0;
    placeMon(m.sprite, pos.x, pos.y + 16, m.face > 0 ? -1 : 1, bob + kick * 6);
  });
  syncTrainer(run, now);
}

/* El entrenador vive en un lienzo de 20×26 píxeles del mundo, ampliado ×PIX sin suavizado */
export const TRAINER_W = 20, TRAINER_H = 26, TRAINER_FEET = 24;
export function syncTrainer(run, now) {
  const p = run.player;
  if (!run.trainer) {
    const el = document.createElement('div');
    el.className = 'mon mon-trainer';
    const c = document.createElement('canvas');
    c.width = TRAINER_W; c.height = TRAINER_H;
    el.append(c);
    layer.append(el);
    run.trainer = { el, g: c.getContext('2d'), z: NaN, x: NaN, faded: null, pose: '' };
  }
  const tr = run.trainer;
  const faded = p.invuln > 0 && p.dashTime <= 0 && Math.floor(now / 80) % 2 === 0;
  if (faded !== tr.faded) { tr.faded = faded; tr.el.style.opacity = faded ? '0.3' : '1'; }
  const feet = sp(p.y + FEET), x = sp(p.x);
  if (feet !== tr.z) { tr.z = feet; tr.el.style.zIndex = String(feet); }
  if (feet !== tr.y || x !== tr.x) { tr.y = feet; tr.x = x; tr.el.style.transform = `translate3d(${x}px,${feet}px,0)`; }
  const pose = trainerPose(p, now);
  if (pose !== tr.pose) {
    tr.pose = pose;
    tr.g.globalCompositeOperation = 'copy';
    tr.g.drawImage(trainerFrame(pose), 0, 0);
    tr.g.globalCompositeOperation = 'source-over';
  }
}
