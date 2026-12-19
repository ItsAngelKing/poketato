/* ==========================================================================
   POKETATO · Oleadas y rivales
   ========================================================================== */
import { Sound } from '../core/audio.js';
import { $, App } from '../core/state.js';
import { RARITIES, WAVE_COINS } from '../data.js';
import { addMp } from './combat.js';
import { ENEMY_KINDS, WAVE_BREAK, rand } from './core.js';
import { finish } from './finish.js';
import { banner } from './hud.js';
import { haptic } from './mobile.js';
import { coinMultiplier, enemyPool, mpMultiplier, report } from './team.js';
import { renderHeader } from '../ui/header.js';
import { dex } from '../ui/pokemon.js';
import { BOSS_STYLES, bossStyle, chooseBoss, maxWaves, mod, pickFrom, rngFor } from './special.js';

/* ---------------------------------------------------------------- oleadas */
export function isBossWave(wave) { return wave % 5 === 0; }

export function nextWave(run) {
  run.wave++;
  run.quota = Math.round(8 + run.wave * 3 + Math.max(0, run.wave - 20) * 2);
  if (isBossWave(run.wave)) run.quota = Math.round(run.quota * 0.6);
  run.spawned = 0;
  run.spawnTimer = 1.2;
  run.mpWave = 0;
  if (isBossWave(run.wave)) {
    spawnBoss(run);
    banner(`¡JEFE! · ${dex(run.boss.id).name.toUpperCase()} · ${BOSS_STYLES[run.boss.style].name.toUpperCase()}`, 'boss');
    Sound.play('boss');
    haptic([60, 50, 60, 50, 120]);
  } else {
    banner(`OLEADA ${run.wave}`);
    if (run.wave > 1) Sound.play('wave');
  }
}

export function completeWave(run) {
  const p = App.profile;
  const earned = Math.round(WAVE_COINS(run.wave) * run.diff.reward * coinMultiplier(run));
  run.coins += earned;
  p.coins += earned;
  p.totalWaves++;
  p.bestWave = Math.max(p.bestWave, run.wave);
  report(run, 'run-wave', { wave: run.wave, pickups: run.pickupCoins || 0 });
  run.pickupCoins = 0;
  renderHeader();
  if (run.wave >= maxWaves(run)) return finish(true);
  const bonus = Math.round((4 + run.wave) * mpMultiplier(run));
  addMp(run, bonus);
  run.player.hp = Math.min(run.player.maxHp, run.player.hp + 10);
  banner(`¡OLEADA ${run.wave} SUPERADA! +${earned} ✦ · +${bonus} MP`, 'good');
  Sound.play('coin');
  haptic([20, 40, 20]);
  run.waveBreak = WAVE_BREAK;
}

export function kindFor(data, wave) {
  const t = data.types;
  if (t.some(x => ['rock', 'steel'].includes(x)) || (t[0] === 'ground' && wave > 2)) return 'tank';
  if (wave >= 4 && ['psychic', 'ghost', 'fire', 'dragon', 'ice'].includes(t[0])) return 'shooter';
  if (t.some(x => ['flying', 'electric', 'bug'].includes(x))) return 'runner';
  return 'walker';
}

/* Arena cerrada (estilo Brotato): un rectángulo de casillas de 32 px rodeado por
   el borde de la ruta (árboles, mar o roca). Bajo el marcador queda hueco. */
export const TILE = 32;
export function arenaBox(run) {
  const W = run.width, H = run.height;
  const cached = run.box;
  if (cached && cached.W === W && cached.H === H) return cached;
  const side = TILE * 3;
  return (run.box = { W, H, l: side, t: side, r: Math.floor((W - side) / TILE) * TILE, b: Math.floor((H - side) / TILE) * TILE });
}
export function keepInside(run, e) {
  const box = arenaBox(run);
  e.x = Math.max(box.l + e.r * 0.6, Math.min(box.r - e.r * 0.6, e.x));
  e.y = Math.max(box.t + e.r * 0.6, Math.min(box.b - e.r * 0.3, e.y));
}
/* Los rivales aparecen en cualquier punto de la arena a cierta distancia del
   entrenador (cerca del borde de la vista), nunca encima de él. */
export function spawnPoint(run, margin) {
  const b = arenaBox(run), m = Math.min(margin, 30), p = run.player;
  const reach = Math.max(220, Math.min(run.viewW || 600, run.viewH || 600) * 0.55);
  let pt = null;
  for (let i = 0; i < 8; i++) {
    const a = Math.random() * Math.PI * 2, d = reach * (0.85 + Math.random() * 0.5);
    pt = { x: Math.max(b.l + m, Math.min(b.r - m, p.x + Math.cos(a) * d)), y: Math.max(b.t + m, Math.min(b.b - m, p.y + Math.sin(a) * d)) };
    if (Math.hypot(pt.x - p.x, pt.y - p.y) > 180) break;
  }
  return pt;
}

export function enemyHp(run) {
  return (4 + run.wave * 1.1 + run.wave * run.wave * 0.03) * run.diff.hp;
}

export function spawnEnemy(run) {
  const rng = rngFor(run, `rival:${run.wave}:${run.spawned}`);
  const data = pickFrom(rng, enemyPool(run.wave));
  const kind = kindFor(data, run.wave);
  const k = ENEMY_KINDS[kind];
  const rarity = RARITIES[data.rarity];
  const r = 13 + Math.min(run.wave * 0.12, 6) + k.size + rarity.enemySize * 0.6;
  const pos = spawnPoint(run, r + 6);
  const hp = enemyHp(run) * k.hp * rarity.enemyHp * mod(run, 'enemyHp');
  run.enemies.push({
    id: data.id, types: data.types, kind, rarity: data.rarity, x: pos.x, y: pos.y, r, hp, maxHp: hp,
    speed: (44 + Math.random() * 16 + run.wave * 1.4) * k.speed * rarity.enemySpeed * run.diff.speed * mod(run, 'enemySpeed'),
    dmg: rarity.enemyDamage, mp: k.mp * rarity.enemyMp,
    flash: 0, slow: 0, slowPct: 0, shootTimer: rand(1.5, 3), facing: 1, wobble: Math.random() * 6
  });
}

export function spawnBoss(run) {
  const id = run.nextBoss || chooseBoss(run, run.wave);
  run.nextBoss = null;
  const data = dex(id);
  const hp = (70 + run.wave * 28 + run.wave * run.wave * 0.6) * run.diff.hp * mod(run, 'enemyHp');
  run.boss = {
    id, types: data.types, kind: 'boss', boss: true, x: run.player.x, y: Math.max(arenaBox(run).t + 40, run.player.y - Math.min(260, (run.viewH || 600) * 0.38)), r: 34, hp, maxHp: hp,
    speed: (34 + run.wave * 0.6) * run.diff.speed * mod(run, 'enemySpeed'), dmg: 1, mp: 3,
    flash: 0, slow: 0, slowPct: 0, shootTimer: 2.5, facing: 1, wobble: 0, phase: 0,
    style: bossStyle(id), special: 4, charging: 0, dashing: 0, dashX: 0, dashY: 0
  };
  run.enemies.push(run.boss);
  $('#boss-name').textContent = `${data.name.toUpperCase()} · ${BOSS_STYLES[run.boss.style].name.toUpperCase()}`;
  $('#boss-bar').hidden = false;
}
