/* ==========================================================================
   POKETATO · Bucle principal
   ========================================================================== */
import { Sound } from '../core/audio.js';
import { $, App } from '../core/state.js';
import { addMp, bossSpecial, collect, damageEnemy, enemyShoot, hurtPlayer, onShotHit } from './combat.js';
import { dist, dist2, anim } from './core.js';
import { dashEnd, dashReady, dashTick, ghostPool } from './dash.js';
import { finish } from './finish.js';
import { updateHud } from './hud.js';
import { compact } from './mobile.js';
import { draw } from './render/effects.js';
import { openShop } from './shop.js';
import { completeWave, keepInside, spawnEnemy } from './waves.js';
import { hasRelic } from './special.js';
import { mpMultiplier } from './team.js';

/* ---------------------------------------------------------------- bucle */
export function loop(time) {
  const run = App.run;
  if (!run || run.ended) return;
  /* El primer fotograma puede traer una marca de tiempo anterior a lastTime:
     sin el límite inferior, el tiempo iría hacia atrás. */
  const delta = Math.max(0, Math.min((time - run.lastTime) / 1000, 0.05));
  run.lastTime = time;
  if (run.countdown > 0 && !run.paused) {
    run.countdown -= delta;
    if (run.countdown <= 0) $('#countdown').hidden = true;
  } else if (!run.paused && !run.upgrading) {
    update(run, delta);
  }
  if (run.ended) return;
  /* En pausa o en el Centro Pokémon no se mueve nada: basta con un fotograma */
  const frozen = run.paused || run.upgrading;
  if (!frozen || !run.frozenDrawn) { draw(run, time); updateHud(run); }
  run.frozenDrawn = frozen;
  anim.frame = requestAnimationFrame(loop);
}

export function inputVector(run) {
  let x = 0, y = 0;
  const k = run.keys;
  if (k.has('arrowup') || k.has('w')) y--;
  if (k.has('arrowdown') || k.has('s')) y++;
  if (k.has('arrowleft') || k.has('a')) x--;
  if (k.has('arrowright') || k.has('d')) x++;
  if (run.touch.active) {
    const dx = run.touch.x - run.touch.ox;
    const dy = run.touch.y - run.touch.oy;
    const length = Math.hypot(dx, dy);
    if (length > 6) { const strength = Math.min(1, length / 45); x = dx / length * strength; y = dy / length * strength; }
  }
  const length = Math.hypot(x, y);
  if (length > 1) { x /= length; y /= length; }
  return { x, y };
}

export function fireShot(run, m, origin, target, spread = 0) {
  const atk = m.atk;
  const angle = Math.atan2(target.y - origin.y, target.x - origin.x) + spread;
  run.shots.push({ x: origin.x, y: origin.y, vx: Math.cos(angle) * atk.speed, vy: Math.sin(angle) * atk.speed, member: m, atk, target, life: 1.6, hits: new Set(), pierce: atk.pierce, r: atk.radius, homing: m.style !== 'pierce' });
}

export function update(run, dt) {
  const player = run.player;
  const up = run.upgrades;
  run.time += dt;

  /* Movimiento e impulso */
  const input = inputVector(run);
  player.moving = Math.hypot(input.x, input.y) > 0.05;
  if (player.moving) { run.lastDir = { x: input.x, y: input.y }; if (Math.abs(input.x) > 0.1) player.facing = Math.sign(input.x); }
  const speed = player.speed * (1 + (up.move || 0) * 0.1);
  let vx = input.x * speed, vy = input.y * speed;
  if (player.dashTime > 0) {
    player.dashTime -= dt;
    vx = player.dashDir.x * speed * 3.4;
    vy = player.dashDir.y * speed * 3.4;
    dashTick(run, dt);
  }
  const cooling = player.dashCd > 0;
  player.dashCd = Math.max(0, player.dashCd - dt);
  if (cooling && player.dashCd <= 0) dashReady(run);
  player.land = Math.max(0, (player.land || 0) - dt);
  player.invuln = Math.max(0, player.invuln - dt);
  player.x += vx * dt;
  player.y += vy * dt;
  keepInside(run, player);
  if (run.dashing) {
    const trail = run.trails[run.trails.length - 1];
    if (trail) { trail.x2 = player.x; trail.y2 = player.y + 14; }
    if (player.dashTime <= 0) dashEnd(run);
  }
  const settle = Math.exp(-dt * 14);
  run.kick.x *= settle; run.kick.y *= settle;
  const regen = (up.regen || 0) * 0.8;
  if (regen) player.hp = Math.min(player.maxHp, player.hp + regen * dt);
  if (hasRelic(run, 'fury') && player.hp > 1) player.hp = Math.max(1, player.hp - dt);

  /* Aparición de rivales y paso al Centro Pokémon */
  if (run.waveBreak > 0) {
    run.waveBreak -= dt;
    /* Se abre la tienda y se corta el fotograma: si siguiera, la comprobación
       del final volvería a dar la oleada por completada una segunda vez. */
    if (run.waveBreak <= 0) { openShop(run); return; }
  } else {
    run.spawnTimer -= dt;
    if (run.spawnTimer <= 0 && run.spawned < run.quota && run.enemies.length < 70) {
      const burst = run.wave > 3 && Math.random() < 0.25 ? 3 : Math.random() < 0.3 ? 2 : 1;
      for (let i = 0; i < burst && run.spawned < run.quota; i++) { spawnEnemy(run); run.spawned++; }
      run.spawnTimer = Math.max(0.28, 0.85 - run.wave * 0.025);
    }
  }

  /* Ataques del equipo */
  const now = performance.now();
  run.members.forEach((m, index) => {
    m.kick = Math.max(0, m.kick - dt);
    if (!run.enemies.length) m.face = player.facing;
    m.timer -= dt;
    if (m.timer > 0) return;
    const atk = m.atk;
    const origin = memberPosition(run, index, now);
    if (m.style === 'aura') {
      const targets = [];
      for (const e of run.enemies) { const reach = atk.area + e.r; if (dist2(e, player) < reach * reach) targets.push(e); }
      if (!targets.length) { m.timer = 0.2; return; }
      run.rings.push({ x: player.x, y: player.y, r: 10, max: atk.area, life: 0.35, color: m.color });
      targets.forEach(e => damageEnemy(run, e, m));
      m.kick = 0.18;
      m.timer = atk.cooldown;
      return;
    }
    let target = null, best = atk.range * atk.range;
    for (const e of run.enemies) { const d = dist2(e, origin); if (d < best) { best = d; target = e; } }
    if (!target) { m.timer = 0.15; return; }
    m.kick = 0.18;
    m.face = target.x >= origin.x ? 1 : -1;
    fireShot(run, m, origin, target);
    if (atk.double && Math.random() < atk.double) fireShot(run, m, origin, target, 0.18);   // Técnica de Disparo: ráfaga
    m.timer = atk.cooldown;
  });

  /* Proyectiles del equipo */
  compact(run.shots, shot => {
    shot.life -= dt;
    if (shot.life <= 0) return false;
    if (shot.homing && !shot.target.dead) {
      const angle = Math.atan2(shot.target.y - shot.y, shot.target.x - shot.x);
      const s = Math.hypot(shot.vx, shot.vy);
      shot.vx = Math.cos(angle) * s; shot.vy = Math.sin(angle) * s;
    }
    if (!shot.trail) shot.trail = [];
    shot.trail.push({ x: shot.x, y: shot.y });
    if (shot.trail.length > 6) shot.trail.shift();
    shot.x += shot.vx * dt; shot.y += shot.vy * dt;
    if (shot.x < -20 || shot.y < -20 || shot.x > run.width + 20 || shot.y > run.height + 20) return false;
    for (const e of run.enemies) {
      if (e.dead || shot.hits.has(e) || dist(e, shot) > e.r + shot.r) continue;
      shot.hits.add(e);
      onShotHit(run, shot, e);
      shot.pierce--;
      if (shot.pierce <= 0) return false;
    }
    return true;
  });

  /* Rivales */
  const armor = 1 - Math.min(0.6, (up.armor || 0) * 0.1);
  const contact = 7 * run.diff.damage * (1 + run.wave * 0.03) * armor;
  run.enemies.forEach(e => {
    e.flash = Math.max(0, e.flash - dt);
    e.slow = Math.max(0, e.slow - dt);
    const slowMult = e.slow > 0 ? 1 - e.slowPct : 1;
    const dx = player.x - e.x, dy = player.y - e.y;
    const d = Math.hypot(dx, dy) || 1;
    if (Math.abs(dx) > 2) e.facing = Math.sign(dx);
    let move = 1;
    if (e.kind === 'shooter') move = d > 210 ? 1 : d < 150 ? -0.7 : 0.15;
    if (e.boss) {
      e.phase = e.hp < e.maxHp * 0.5 ? 1 : 0;
      move = d > 120 ? 1 : 0.3;
      bossSpecial(run, e, dt, dx / d, dy / d);
      if (e.charging > 0) move = 0;
      if (e.dashing > 0) {
        move = 0;
        e.x += e.dashX * 430 * dt;
        e.y += e.dashY * 430 * dt;
      }
    }
    const speed = e.speed * slowMult * (e.boss && e.phase ? 1.3 : 1);
    e.x += (dx / d) * speed * move * dt + Math.sin(run.time * 3 + e.wobble) * 8 * dt;
    e.y += (dy / d) * speed * move * dt;
    keepInside(run, e);
    if (e.kind === 'shooter' || e.boss) {
      e.shootTimer -= dt * slowMult;
      if (e.shootTimer <= 0) enemyShoot(run, e, armor);
    }
    if (d < player.r + e.r - 3 && player.invuln <= 0 && player.dashTime <= 0) hurtPlayer(run, contact * e.dmg * (e.boss ? 1.8 : 1));
  });
  separateEnemies(run);

  /* Proyectiles enemigos */
  compact(run.enemyShots, s => {
    s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
    if (s.life <= 0 || s.x < -10 || s.y < -10 || s.x > run.width + 10 || s.y > run.height + 10) return false;
    if (dist(s, player) < player.r + s.r && player.invuln <= 0 && player.dashTime <= 0) { hurtPlayer(run, s.damage); return false; }
    return true;
  });

  /* Recogida de MP y objetos (al acabar la oleada, todo vuela hacia ti) */
  const magnet = 70 * (1 + (up.magnet || 0) * 0.4);
  compact(run.gems, g => {
    const d = dist(g, player);
    if (d < magnet || run.waveBreak > 0) { const pull = Math.max(260, 600 - d); g.x += (player.x - g.x) / (d || 1) * pull * dt; g.y += (player.y - g.y) / (d || 1) * pull * dt; }
    if (d < player.r + 8) { addMp(run, Math.max(1, Math.round(g.value * mpMultiplier(run)))); Sound.play('pickup'); return false; }
    return true;
  });
  compact(run.pickups, item => {
    item.life -= dt;
    if (item.life <= 0) return false;
    const d = dist(item, player);
    if (d < magnet * 0.6 || run.waveBreak > 0) { item.x += (player.x - item.x) / (d || 1) * 300 * dt; item.y += (player.y - item.y) / (d || 1) * 300 * dt; }
    if (d < player.r + 10) { collect(run, item); return false; }
    return true;
  });

  /* Efectos */
  compact(run.particles, pt => { pt.life -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; return pt.life > 0; });
  compact(run.texts, t => { t.life -= dt; t.y -= 34 * dt; return t.life > 0; });
  compact(run.beams, b => { b.life -= dt; return b.life > 0; });
  const ringGrow = Math.min(1, dt * 14);
  compact(run.rings, r => { r.life -= dt; r.r += (r.max - r.r) * ringGrow; return r.life > 0; });
  run.shake = Math.max(0, run.shake - dt * 30);
  /* Efectos del impulso */
  compact(run.streaks, s => { s.life -= dt; s.x += s.vx * dt; s.y += s.vy * dt; return s.life > 0; });
  const drag = Math.exp(-dt * 6);
  compact(run.puffs, pf => { pf.life -= dt; pf.x += pf.vx * dt; pf.y += pf.vy * dt; pf.vx *= drag; pf.vy *= drag; pf.r += pf.grow * dt; return pf.life > 0; });
  compact(run.trails, tr => { if (!tr.active) tr.life -= dt; return tr.life > 0; });
  compact(run.ghosts, gh => { gh.life -= dt; if (gh.life > 0) return true; ghostPool.push(gh.c); return false; });

  if (player.hp <= 0) return finish(false);
  if (run.waveBreak <= 0 && run.spawned >= run.quota && run.enemies.length === 0) completeWave(run);
}

export function separateEnemies(run) {
  const list = run.enemies;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const min = (a.r + b.r) * 0.8;
      if (dx > min || dx < -min || dy > min || dy < -min) continue;   // lejos: descarte rápido
      const d2 = dx * dx + dy * dy;
      if (d2 > 0 && d2 < min * min) {
        const d = Math.sqrt(d2);
        const push = (min - d) / 2;
        const wa = a.boss ? 0.1 : 1, wb = b.boss ? 0.1 : 1;
        a.x -= dx / d * push * wa; a.y -= dy / d * push * wa;
        b.x += dx / d * push * wb; b.y += dy / d * push * wb;
      }
    }
  }
}

/* La órbita usa el tiempo de la partida: se detiene en pausa y en el Centro Pokémon. */
export function memberPosition(run, index) {
  const count = run.members.length;
  const angle = run.time / 0.9 +index * Math.PI * 2 / Math.max(1, count);
  const orbit = count > 1 ? 66 : 0;
  return { x: run.player.x + Math.cos(angle) * orbit, y: run.player.y + Math.sin(angle) * orbit * 0.75 };
}
