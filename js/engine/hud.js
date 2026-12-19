/* ==========================================================================
   POKETATO · Marcador (HUD)
   ========================================================================== */
import { $, $$, App } from '../core/state.js';
import { dashCooldown } from './team.js';
import { formatTime, spriteImg } from '../ui/pokemon.js';

/* ---------------------------------------------------------------- HUD */
export function banner(text, kind = '') {
  const el = $('#banner');
  el.textContent = text;
  el.className = 'banner';
  void el.offsetWidth;
  el.className = `banner show ${kind}`;
}

export function renderHudTeam() {
  const run = App.run;
  if (!run) return;
  $('#hud-team').innerHTML = run.members.map((m, i) => {
    return `<span class="hud-mon" style="--type:${m.color}" title="${m.data.name} · ${m.styleDef.name}">${spriteImg(m.id, '', false)}<b>${'★'.repeat(m.stars)}</b><i class="cd" data-cd="${i}"></i></span>`;
  }).join('');
  cdElements = $$('#hud-team [data-cd]');
  cdElements.forEach((el, i) => hudCache.delete(`cd${i}|--cd`));
}

/* El HUD se actualiza cada fotograma: los nodos se buscan una sola vez y
   solo se escribe en el DOM cuando el valor cambia de verdad. */
export const hudCache = new Map();
export const hudNodes = new Map();
export let cdElements = [];
export const node = id => {
  let el = hudNodes.get(id);
  if (!el) { el = document.getElementById(id); hudNodes.set(id, el); }
  return el;
};
export function changed(key, value) {
  if (hudCache.get(key) === value) return false;
  hudCache.set(key, value);
  return true;
}
export function setText(id, value) { const el = node(id); if (el && changed(id, value)) el.textContent = value; }
export function setStyle(id, prop, value, el = node(id)) { if (el && changed(`${id}|${prop}`, value)) el.style.setProperty(prop, value); }
export function setClass(id, cls, on) { const el = node(id); if (el && changed(`${id}.${cls}`, on)) el.classList.toggle(cls, on); }
export const pct = value => `${value.toFixed(1)}%`;

export function updateHud(run) {
  const player = run.player;
  const remaining = run.enemies.length + Math.max(0, run.quota - run.spawned);
  setText('hud-wave', String(run.wave));
  setText('hud-enemies', String(remaining));
  setText('hud-time', formatTime(run.time));
  setText('hud-mp', String(run.mp));
  setText('hud-coins', `+${run.coins}`);
  setStyle('hp-fill', 'width', pct(Math.max(0, player.hp / player.maxHp * 100)));
  setClass('hp-fill', 'low', player.hp / player.maxHp < 0.3);
  setText('hp-text', `${Math.max(0, Math.ceil(player.hp))}/${player.maxHp}`);
  /* Barra "OLEADA": progreso de la oleada actual */
  setStyle('xp-fill', 'width', pct(run.quota ? Math.min(100, (1 - remaining / run.quota) * 100) : 0));
  const dashReady = player.dashCd <= 0;
  setText('dash-text', dashReady ? 'IMPULSO ✓' : `IMPULSO ${player.dashCd.toFixed(1)}`);
  setClass('dash-text', 'dash-ready', dashReady);
  setClass('dash-button', 'cooling', !dashReady);
  setStyle('dash-button', '--cd', dashReady ? '0' : (player.dashCd / dashCooldown(run)).toFixed(3));
  if (run.boss) setStyle('boss-fill', 'width', pct(Math.max(0, run.boss.hp / run.boss.maxHp * 100)));
  run.members.forEach((m, i) => {
    const el = cdElements[i];
    if (el) setStyle(`cd${i}`, '--cd', Math.max(0, Math.min(1, m.timer / m.atk.cooldown)).toFixed(3), el);
  });
}
