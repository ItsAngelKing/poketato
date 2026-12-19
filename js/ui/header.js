/* ==========================================================================
   POKETATO · Cabecera
   ========================================================================== */
import { $, App } from '../core/state.js';
import { DEX_SIZE, GACHA_COST, GUEST_ID } from '../data.js';
import { Meta } from './meta.js';
import { fmt } from './pokemon.js';
import { animateWallet } from './fx.js';

/* ---------------------------------------------------------------------------
   Cabecera
   ------------------------------------------------------------------------ */
export function renderHeader() {
  if (!App.profile) return;
  const p = App.profile;
  $('#coin-count').textContent = fmt(p.coins);
  $('#current-account').textContent = App.displayName;
  $('#avatar').textContent = App.displayName.charAt(0).toUpperCase();
  $('#account-role').textContent = App.account === GUEST_ID ? 'Invitado' : App.role === 'admin' ? 'Administrador' : 'Entrenador';
  $('#admin-nav').hidden = App.role !== 'admin';
  const canPull = p.coins >= GACHA_COST && p.collection.length < DEX_SIZE;
  $('#gacha-badge').hidden = !canPull;
  $('#progress-badge').hidden = App.unseenAchievements === 0 && !App.profile.achievements.some(id => !App.profile.claimed.includes(id));
  Meta.renderTrainer();
  const sound = $('#sound-toggle');
  sound.classList.toggle('muted', !p.settings.sound);
  sound.setAttribute('aria-label', p.settings.sound ? 'Desactivar sonido' : 'Activar sonido');
  animateWallet();
}
