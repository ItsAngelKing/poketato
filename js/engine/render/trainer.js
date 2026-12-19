/* ==========================================================================
   POKETATO · Dibujo: entrenador en pixel art
   ========================================================================== */
import { TRAINER_FEET, TRAINER_H, TRAINER_W } from './sprites.js';

/* ---------------------------------------------------------------- entrenador (pixel art)
   14×20 píxeles mirando a la derecha. Paleta: K contorno, H gorra, L visera,
   S piel, E ojo, J chaqueta, R camiseta, P pantalón, W zapatillas. */
export const TRAINER_PALETTE = { K: '#1c2622', H: '#303c34', L: '#c9f15b', S: '#e8b88b', E: '#1c2622', J: '#477d71', R: '#ed6b55', P: '#283c44', W: '#e7e6d9', B: '#f6d2a8' };
export const TRAINER_TOP = [
  '....KKKKK.....',
  '...KHHHHHK....',
  '..KHHHHHHHK...',
  '..KHHHHHHLLLK.',
  '..KKKKKKKKKKK.',
  '..KSSBSSSSK...',
  '..KSSSSSESK...',
  '..KSSSSSSSK...',
  '...KSSSSSK....',
  '..KJJRRRJJK...',
  '.KJJJRRRJJJK..',
  '.KJJJRRRJJJK..',
  '.KSJJRRRJJSK..',
  '..KJJJJJJJK...'
];
export const TRAINER_LEGS = {
  idle: ['..KPPPKPPPK...', '..KPPK.KPPK...', '..KPPK.KPPK...', '..KWWK.KWWK...', '..KKKK.KKKK...', '..............'],
  a:    ['..KPPPKPPPK...', '.KPPK..KPPK...', '.KWWK..KPPK...', '.KKKK..KWWK...', '.......KKKK...', '..............'],
  b:    ['..KPPPKPPPK...', '..KPPK..KPPK..', '..KPPK..KWWK..', '..KWWK..KKKK..', '..KKKK........', '..............']
};
export function drawRows(g, rows, ox, oy) {
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === '.') continue;
      g.fillStyle = TRAINER_PALETTE[ch];
      g.fillRect(ox + x, oy + y, 1, 1);
    }
  }
}
/* Lienzo de TRAINER_W×TRAINER_H; los pies quedan en la fila TRAINER_FEET.
   Cada pose (dirección, piernas, impulso, agachado, respiración) se pinta una sola vez
   y se guarda: en cada fotograma solo se copia si la pose ha cambiado. */
export const trainerFrames = new Map();
export function trainerPose(player, now) {
  const dashing = player.dashTime > 0;
  const walking = player.moving && !dashing;
  const legs = walking ? (Math.floor(now / 110) % 2 ? 'a' : 'b') : 'idle';
  const crouch = !dashing && player.land > 0 ? 1 : 0;
  const breathe = !player.moving && !dashing && Math.sin(now / 420) > 0.55 ? 1 : 0;
  return `${player.facing < 0 ? 'L' : 'R'}${legs}${dashing ? 1 : 0}${crouch}${breathe}`;
}
export function trainerFrame(pose) {
  let c = trainerFrames.get(pose);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = TRAINER_W; c.height = TRAINER_H;
  const g = c.getContext('2d');
  if (pose[0] === 'L') { g.translate(TRAINER_W, 0); g.scale(-1, 1); }
  const legs = TRAINER_LEGS[pose.slice(1, -3)];
  /* Impulso: el cuerpo se adelanta y las piernas se quedan atrás. Frenada: se agacha. */
  const dashing = pose[pose.length - 3] === '1';
  const crouch = +pose[pose.length - 2], breathe = +pose[pose.length - 1];
  const left = 3, top = TRAINER_FEET - 20;
  drawRows(g, legs, left - (dashing ? 1 : 0), top + 14);
  drawRows(g, TRAINER_TOP, left + (dashing ? 2 : 0), top + crouch + breathe);
  trainerFrames.set(pose, c);
  return c;
}
