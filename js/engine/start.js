/* ==========================================================================
   POKETATO · Inicio de la partida
   ========================================================================== */
import { Sound } from '../core/audio.js';
import { $, $$, App } from '../core/state.js';
import { ARENAS, DIFFICULTIES, GUEST_ID, madridDate, textHash, weeklyRule } from '../data.js';
import { anim, canvas, ctx, pick, settings } from './core.js';
import { renderHudTeam } from './hud.js';
import { loop } from './loop.js';
import { enterFullscreen, keepAwake } from './mobile.js';
import { paintGround, scheduleGroundPaint } from './render/maps.js';
import { PIX, drawState, gctx, groundCanvas, seeded, world } from './render/pixel.js';
import { clearSprites } from './render/sprites.js';
import { START_MP, openShop } from './shop.js';
import { makeMember, refreshTeam } from './team.js';
import { keepInside } from './waves.js';
import { toast } from '../ui/dialogs.js';
import { setView } from '../ui/nav.js';
import { synergyInfo } from '../ui/pokemon.js';
import { commit } from '../ui/save.js';
import { maxWaves, mod, pickFrom } from './special.js';

/* ---------------------------------------------------------------- inicio */
/* La arena es un mundo fijo, mayor que la pantalla del móvil: la cámara sigue al
   entrenador. Si la pantalla es aún mayor, el mundo crece hasta llenarla. */
export const WORLD_W = 1280, WORLD_H = 960;
export function worldRect() {
  const stage = document.getElementById('stage');
  const view = (stage || canvas).getBoundingClientRect();
  const width = Math.max(WORLD_W, Math.ceil(view.width)), height = Math.max(WORLD_H, Math.ceil(view.height));
  world.style.width = `${width}px`;
  world.style.height = `${height}px`;
  world.style.right = 'auto';
  world.style.bottom = 'auto';
  return { width, height, viewW: view.width, viewH: view.height };
}
export function resize() {
  const rect = worldRect();
  /* Pixel art: los lienzos se pintan a 1/PIX de resolución y el CSS los amplía
     sin suavizado; se sigue dibujando en coordenadas de pantalla. */
  for (const [c, g] of [[canvas, ctx], [groundCanvas, gctx]]) {
    c.width = Math.max(1, Math.ceil(rect.width / PIX));
    c.height = Math.max(1, Math.ceil(rect.height / PIX));
    g.setTransform(1 / PIX, 0, 0, 1 / PIX, 0, 0);
    g.imageSmoothingEnabled = false;
  }
  const run = App.run;
  if (run) {
    const sized = run.width !== rect.width || run.height !== rect.height;
    run.width = rect.width;
    run.height = rect.height;
    run.viewW = rect.viewW;
    run.viewH = rect.viewH;
    if (sized) scheduleGroundPaint(run);
    run.frozenDrawn = false;   // el lienzo se ha borrado: redibujar aunque esté en pausa
    keepInside(run, run.player);
    run.enemies.forEach(e => keepInside(run, e));
  }
}

export function createRun() {
  const p = App.profile;
  const rect = worldRect();
  /* Empiezas solo con el primer Pokémon de tu equipo; el resto se compra en la tienda */
  const mode = p.settings.mode;
  const fixedSeed = mode === 'daily' ? textHash(`semilla:${madridDate()}`) : null;
  const rule = mode === 'weekly' ? weeklyRule() : null;
  const diffKey = ['daily', 'weekly'].includes(mode) ? 'normal' : p.settings.difficulty;
  const members = [makeMember(p.team[0], p.team[0])];
  const synergy = synergyInfo(members.map(m => m.id));
  const run = {
    mode, diff: DIFFICULTIES[diffKey], diffKey, fixedSeed, rule, relics: [], relicOffer: null, merges: 0, bestStars: 0, nextBoss: null,
    arena: fixedSeed == null ? pick(Object.keys(ARENAS)) : pickFrom(seeded(fixedSeed ^ textHash('arena')), Object.keys(ARENAS)), seed: (Math.random() * 2 ** 31) | 0, width: rect.width, height: rect.height, viewW: rect.viewW, viewH: rect.viewH,
    time: 0, paused: false, upgrading: false, ended: false, countdown: 1.8, lastTime: performance.now(),
    player: { x: rect.width / 2, y: rect.height / 2 + 20, r: 14, hp: 100, maxHp: 100, speed: 190, invuln: 0, dashCd: 0, dashTime: 0, dashDir: { x: 1, y: 0 }, facing: 1, moving: false },
    members, synergy,
    enemies: [], shots: [], enemyShots: [], gems: [], pickups: [], particles: [], texts: [], beams: [], rings: [],
    ghosts: [], streaks: [], puffs: [], trails: [], kick: { x: 0, y: 0 }, ghostTimer: 0, dashing: false,
    wave: 0, quota: 0, spawned: 0, spawnTimer: 0, waveBreak: 0, boss: null,
    kills: 0, bossesDefeated: 0, coins: 0, upgrades: {}, shake: 0, prevBest: p.bestWave,
    mp: rule && rule.startMp ? rule.startMp : START_MP, mpWave: 0, mpTotal: 0, purchases: 0, shopTab: 'team', offers: [], rerolls: 0,
    keys: new Set(), touch: { active: false, x: 0, y: 0, ox: 0, oy: 0, id: null }
  };
  const hp = Math.round(100 * mod(run, 'playerHp'));
  run.player.hp = run.player.maxHp = hp;
  refreshTeam(run);
  return run;
}

export function start() {
  const p = App.profile;
  if (!p.team.length) { toast('Añade al menos un Pokémon a tu equipo.', 'warning'); setView('team'); return; }
  Sound.unlock();
  document.body.classList.add('playing');
  updateTouchUi();
  enterFullscreen();
  keepAwake(true);
  $('#stage').hidden = false;
  $$('#stage .overlay').forEach(o => { o.hidden = true; });
  resize();
  clearSprites();
  world.style.transform = '';
  drawState.lastDrawTime = 0;
  App.run = createRun();
  /* Con cuenta, la partida se abre en el servidor: cada oleada y el final se validan allí, en orden */
  if (App.account !== GUEST_ID) {
    const run = App.run;
    run.sync = commit('run-start').then(d => { run.serverId = d && d.runId; });
  }
  const run = App.run;
  $('#stage').dataset.arena = run.arena;
  paintGround(run);
  $('#hud-wave-total').textContent = Number.isFinite(maxWaves(run)) ? `/ ${maxWaves(run)}` : '';
  $('#boss-bar').hidden = true;
  updateTouchUi();
  renderHudTeam();
  /* Preparación: con un solo Pokémon, la tienda se abre antes de la oleada 1 */
  run.countdown = 0;
  openShop(run);
  cancelAnimationFrame(anim.frame);
  run.lastTime = performance.now();
  anim.frame = requestAnimationFrame(loop);
}

export function updateTouchUi() {
  const mode = settings().touch;
  const touch = mode === 'on' || (mode === 'auto' && window.matchMedia('(pointer: coarse)').matches);
  $('#dash-button').hidden = !touch;
  $('#touch-hint').hidden = !touch;
  document.body.classList.toggle('touch-ui', touch);
}
