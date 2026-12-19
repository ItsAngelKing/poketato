/* ==========================================================================
   POKETATO · Combate
   ========================================================================== */
import { Sound } from '../core/audio.js';
import { $, App } from '../core/state.js';
import { TYPE_COLORS } from '../data.js';
import { dist, dist2, rand, settings } from './core.js';
import { burst, dashStart } from './dash.js';
import { banner } from './hud.js';
import { inputVector } from './loop.js';
import { haptic } from './mobile.js';
import { killSprite } from './render/sprites.js';
import { coinMultiplier, dashCooldown } from './team.js';
import { keepInside, spawnEnemy } from './waves.js';
import { effectiveness } from '../ui/pokemon.js';
import { hasRelic } from './special.js';

/* ---------------------------------------------------------------- combate */
export function damageEnemy(run, enemy, m, scale = 1) {
  if (enemy.dead) return;
  const eff = effectiveness(m.type, enemy.types);
  const crit = Math.random() < (run.upgrades.crit || 0) * 0.08;
  const amount = m.atk.damage * (1 + run.synergy.bonus) * (1 + run.wave * 0.02) * scale * eff * (crit ? 2 : 1);
  enemy.hp -= amount;
  enemy.flash = 0.1;
  m.damage += amount;
  if (settings().damageNumbers) {
    const label = Math.max(1, Math.round(amount)).toString() + (crit ? '!' : '');
    run.texts.push({ x: enemy.x + rand(-8, 8), y: enemy.y - enemy.r, text: label, life: 0.7, max: 0.7, color: crit ? '#ffd23f' : eff > 1 ? '#c9f15b' : eff < 1 ? '#b8c0b8' : '#ffffff', size: crit || eff > 1 ? 15 : 12 });
  }
  if (eff > 1 && Math.random() < 0.12) run.texts.push({ x: enemy.x, y: enemy.y - enemy.r - 16, text: '¡Súper eficaz!', life: 0.9, max: 0.9, color: '#c9f15b', size: 12 });
  Sound.play(crit ? 'crit' : 'hit');
  if (enemy.hp <= 0) defeatEnemy(run, enemy, m);
}

export function onShotHit(run, shot, enemy) {
  const m = shot.member;
  const atk = shot.atk;
  burst(run, enemy.x, enemy.y, m.color, 4, 60);
  damageEnemy(run, enemy, m);
  if (atk.slow && !enemy.dead) { enemy.slow = atk.slow; enemy.slowPct = atk.slowPct; }
  if (atk.area) {
    run.rings.push({ x: enemy.x, y: enemy.y, r: 6, max: atk.area, life: 0.3, color: m.color });
    const area2 = atk.area * atk.area;
    run.enemies.filter(e => e !== enemy && dist2(e, enemy) < area2).forEach(e => damageEnemy(run, e, m, 0.6));
  }
  if (atk.jumps) {
    let from = enemy;
    const hit = new Set([enemy]);
    for (let j = 0; j < atk.jumps; j++) {
      let next = null, best = 130;
      for (const e of run.enemies) {
        if (e.dead || hit.has(e)) continue;
        const d = dist(e, from);
        if (d < best) { best = d; next = e; }
      }
      if (!next) break;
      run.beams.push({ x1: from.x, y1: from.y, x2: next.x, y2: next.y, life: 0.15, color: m.color });
      hit.add(next);
      damageEnemy(run, next, m, 0.7);
      from = next;
    }
  }
}

export function defeatEnemy(run, enemy, member) {
  enemy.dead = true;
  run.enemies = run.enemies.filter(e => e !== enemy);
  killSprite(enemy);
  run.rings.push({ x: enemy.x, y: enemy.y, r: 4, max: enemy.r * (enemy.boss ? 4 : 2.4), life: 0.3, color: '#ffffff' });
  run.kills++;
  if (member) member.kills++;
  burst(run, enemy.x, enemy.y, '#c9f15b', enemy.boss ? 40 : 8, enemy.boss ? 260 : 110);
  Sound.play('defeat');
  /* Esferas de MP: los rivales raros sueltan más */
  const orbs = enemy.boss ? 12 : 1;
  const spread = enemy.boss ? 40 : 0;
  for (let i = 0; i < orbs; i++) run.gems.push({ x: enemy.x + rand(-spread, spread), y: enemy.y + rand(-spread, spread), value: enemy.mp });
  const roll = Math.random();
  if (enemy.boss) {
    run.pickups.push({ x: enemy.x - 20, y: enemy.y, kind: 'berry', life: 30 }, { x: enemy.x + 20, y: enemy.y, kind: 'coin', value: 25, life: 30 });
    run.boss = null;
    run.bossesDefeated++;
    $('#boss-bar').hidden = true;
    if (settings().shake) run.shake = 14;
    banner('¡JEFE DERROTADO! Recoge sus esferas de MP', 'good');
    haptic([40, 40, 40, 40, 150]);
  } else if (roll < 0.035) run.pickups.push({ x: enemy.x, y: enemy.y, kind: 'berry', life: 12 });
  else if (roll < 0.085) run.pickups.push({ x: enemy.x, y: enemy.y, kind: 'coin', value: 3, life: 12 });
}

/* Ataques especiales de cada jefe */
export function bossSpecial(run, e, dt, nx, ny) {
  e.charging = Math.max(0, e.charging - dt);
  e.dashing = Math.max(0, e.dashing - dt);
  if (e.charging > 0 && e.charging - dt <= 0) { e.dashing = 0.65; Sound.play('wave'); }
  e.special -= dt;
  if (e.special > 0) return;
  if (e.style === 'charge') {
    e.charging = 0.9;          // se para y brilla: aviso antes de cargar
    e.flash = 0.9;
    e.dashX = nx; e.dashY = ny;
    e.special = e.phase ? 3.6 : 5;
  } else if (e.style === 'summon') {
    const count = e.phase ? 4 : 3;
    for (let i = 0; i < count; i++) {
      spawnEnemy(run);
      const minion = run.enemies[run.enemies.length - 1];
      const a = i * Math.PI * 2 / count;
      minion.x = e.x + Math.cos(a) * 60; minion.y = e.y + Math.sin(a) * 60;
      keepInside(run, minion);
    }
    run.rings.push({ x: e.x, y: e.y, r: 10, max: 90, life: 0.4, color: TYPE_COLORS[e.types[0]] });
    e.special = e.phase ? 5 : 7;
  } else {
    const color = TYPE_COLORS[e.types[0]];
    const dmg = 6 * run.diff.damage * (1 + run.wave * 0.025);
    for (let arm = 0; arm < 3; arm++) for (let i = 0; i < 6; i++) {
      const a = run.time * 0.8 + arm * Math.PI * 2 / 3 + i * 0.16;
      const v = 90 + i * 16;
      run.enemyShots.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 6, damage: dmg * 1.2, life: 6, color });
    }
    e.special = e.phase ? 4 : 5.5;
  }
}

export function enemyShoot(run, e, armor) {
  const player = run.player;
  const dmg = 6 * run.diff.damage * (1 + run.wave * 0.025) * armor * e.dmg;
  const color = TYPE_COLORS[e.types[0]];
  if (e.boss) {
    const count = e.phase ? 14 : 10;
    const offset = run.time;
    for (let i = 0; i < count; i++) {
      const a = offset + i * Math.PI * 2 / count;
      run.enemyShots.push({ x: e.x, y: e.y, vx: Math.cos(a) * 130, vy: Math.sin(a) * 130, r: 7, damage: dmg * 1.4, life: 6, color });
    }
    const aim = Math.atan2(player.y - e.y, player.x - e.x);
    run.enemyShots.push({ x: e.x, y: e.y, vx: Math.cos(aim) * 190, vy: Math.sin(aim) * 190, r: 8, damage: dmg * 1.6, life: 6, color });
    e.shootTimer = e.phase ? 1.8 : 2.6;
  } else {
    const aim = Math.atan2(player.y - e.y, player.x - e.x);
    run.enemyShots.push({ x: e.x, y: e.y, vx: Math.cos(aim) * 150, vy: Math.sin(aim) * 150, r: 5, damage: dmg, life: 5, color });
    e.shootTimer = rand(2.4, 3.4);
  }
}

export function hurtPlayer(run, amount) {
  const player = run.player;
  player.hp -= amount * (hasRelic(run, 'boots') ? 1.2 : 1);
  player.invuln = 0.6;
  if (settings().shake) run.shake = 7;
  burst(run, player.x, player.y, '#ed6b55', 6, 120);
  Sound.play('hurt');
  haptic(amount >= 15 ? 70 : 35);
}

export function addMp(run, amount) {
  run.mp += amount;
  run.mpWave += amount;
  run.mpTotal += amount;
}

export function collect(run, item) {
  const player = run.player;
  if (item.kind === 'berry') {
    const heal = Math.round(player.maxHp * 0.2);
    player.hp = Math.min(player.maxHp, player.hp + heal);
    run.texts.push({ x: player.x, y: player.y - 24, text: `+${heal} PS`, life: 1, max: 1, color: '#7ee08a', size: 14 });
    Sound.play('heal');
  } else {
    const value = Math.round(item.value * coinMultiplier(run));
    run.coins += value;
    run.pickupCoins = (run.pickupCoins || 0) + value;
    App.profile.coins += value;
    run.texts.push({ x: player.x, y: player.y - 24, text: `+${value} ✦`, life: 1, max: 1, color: '#ffd23f', size: 14 });
    Sound.play('coin');
  }
}

export function dash() {
  const run = App.run;
  if (!run || run.paused || run.upgrading || run.ended || run.countdown > 0) return;
  const player = run.player;
  if (player.dashCd > 0) return;
  const dir = inputVector(run);
  const length = Math.hypot(dir.x, dir.y);
  player.dashDir = length > 0.1 ? { x: dir.x / length, y: dir.y / length } : (run.lastDir ? { ...run.lastDir } : { x: player.facing, y: 0 });
  const l2 = Math.hypot(player.dashDir.x, player.dashDir.y) || 1;
  player.dashDir.x /= l2; player.dashDir.y /= l2;
  if (Math.abs(player.dashDir.x) > 0.1) player.facing = Math.sign(player.dashDir.x);
  player.dashTime = 0.16;
  player.invuln = Math.max(player.invuln, 0.3);
  player.dashCd = dashCooldown(run);
  dashStart(run);
  Sound.play('dash');
  haptic(14);
}
