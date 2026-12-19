/* ==========================================================================
   POKETATO · Guardado, fichas y logros
   ========================================================================== */
import { Sound } from '../core/audio.js';
import { $, App } from '../core/state.js';
import { Store } from '../core/store.js';
import { ACHIEVEMENTS, GUEST_ID, MAX_POKEMON_LEVEL } from '../data.js';
import { toast } from './dialogs.js';
import { renderHeader } from './header.js';
import { renderView } from './nav.js';
import { fmt, pokemonLevel, xpForLevel } from './pokemon.js';
import { celebrateAchievements } from './fx.js';

/* ---------------------------------------------------------------------------
   Guardado, fichas y logros
   ------------------------------------------------------------------------ */
export function persist() { Store.saveGuest(App.profile); }

/* Guarda un cambio. Invitado: en este navegador. Cuenta: el servidor comprueba la
   acción y su perfil sustituye al local, así que el navegador no puede inventarse
   fichas, Pokémon ni niveles. Devuelve la respuesta del servidor ({} si es invitado). */
export let commitQueue = Promise.resolve();
export function commit(action, body = {}) {
  if (App.account === GUEST_ID) { persist(); return Promise.resolve({}); }
  const account = App.account;
  const result = commitQueue.then(() => (App.account === account ? sendCommit(action, body, account) : null));
  commitQueue = result.catch(() => {});
  return result;
}
export async function sendCommit(action, body, account) {
  try {
    const data = await Store.act(action, body);
    if (App.account === account) { App.profile = data.profile; renderHeader(); if (!App.run) renderView(); }
    return data;
  } catch (error) {
    toast(error.message, 'error');
    if (App.account === account && error.status !== 401) {
      try { App.profile = (await Store.loadProfile(account)).profile; renderHeader(); if (!App.run) renderView(); } catch (e) { /* sin conexión */ }
    }
    return null;
  }
}

export function addCoins(amount) {
  App.profile.coins = Math.max(0, Math.round(App.profile.coins + amount));
  renderHeader();
}

export function claimAchievement(which) {
  const p = App.profile;
  const list = ACHIEVEMENTS.filter(a => p.achievements.includes(a.id) && !p.claimed.includes(a.id) && (which === 'all' || a.id === which));
  if (!list.length) return 0;
  const total = list.reduce((n, a) => n + a.reward, 0);
  list.forEach(a => p.claimed.push(a.id));
  p.coins += total;
  commit('claim', { id: which });
  renderHeader();
  Sound.play('coin');
  toast(`+${fmt(total)} fichas de ${list.length > 1 ? `${list.length} logros` : `«${list[0].name}»`}.`, 'success');
  return total;
}

export function checkAchievements() {
  const unlocked = [];
  ACHIEVEMENTS.forEach(a => {
    if (App.profile.achievements.includes(a.id)) return;
    let done = false;
    try { done = a.check(App.profile); } catch (e) { done = false; }
    if (done) {
      App.profile.achievements.push(a.id);   // la recompensa se reclama en Progreso
      unlocked.push(a);
    }
  });
  if (unlocked.length) {
    App.unseenAchievements += unlocked.length;
    persist();
    unlocked.forEach((a, i) => setTimeout(() => {
      toast(`<b>¡Logro desbloqueado!</b> ${a.icon} ${a.name} · reclama +${a.reward} fichas en Progreso`, 'success');
      Sound.play('coin');
    }, 400 + i * 700));
    renderHeader();
  }
  celebrateAchievements(unlocked);
  return unlocked;
}

/* Experiencia permanente: devuelve los niveles subidos. */
export function grantPokemonXp(id, amount) {
  const entry = { ...pokemonLevel(id) };
  const start = entry.level;
  entry.xp += Math.round(amount);
  while (entry.level < MAX_POKEMON_LEVEL && entry.xp >= xpForLevel(entry.level)) {
    entry.xp -= xpForLevel(entry.level);
    entry.level++;
  }
  if (entry.level >= MAX_POKEMON_LEVEL) entry.xp = 0;
  App.profile.levels[id] = entry;
  return { from: start, to: entry.level };
}

/* Indicador de guardado en el servidor (cabecera). */
export const SYNC_LABELS = {
  idle:    ['', ''],
  saved:   ['☁ Guardado', 'Tu progreso está guardado en el servidor.'],
  saving:  ['☁ Guardando…', 'Enviando tu progreso al servidor.'],
  offline: ['⚠ Sin conexión', 'No se puede contactar con el servidor. Se reintentará solo; pulsa para reintentar ya.'],
  expired: ['⚠ Sesión caducada', 'Pulsa para volver a entrar y seguir guardando.'],
  local:   ['◌ Solo en este equipo', 'Modo invitado: el progreso no se guarda en el servidor. Crea una cuenta para guardarlo.']
};
export function renderSyncStatus(status) {
  App.syncStatus = status;
  const el = $('#sync-status');
  const [label, title] = SYNC_LABELS[status] || SYNC_LABELS.idle;
  el.hidden = !label;
  el.textContent = label;
  el.title = title;
  el.dataset.status = status;
}
