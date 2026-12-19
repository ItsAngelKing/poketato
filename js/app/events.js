/* ==========================================================================
   POKETATO · Eventos de la interfaz
   ========================================================================== */
import { Auth, enterApp, logout } from './auth.js';
import { finishHelp, helpNext, helpPrev, openHelp } from './help.js';
import { changePassword, exportProgress, importProgress, resetProgress, updateSetting } from './settings.js';
import { Sound } from '../core/audio.js';
import { $, $$, App } from '../core/state.js';
import { Store } from '../core/store.js';
import { GACHA_MULTI, GUEST_ID, TIPS } from '../data.js';
import { closeModal, confirmDialog, toast, topModal } from '../ui/dialogs.js';
import { Meta } from '../ui/meta.js';
import { closeAccountMenu, renderView, setView } from '../ui/nav.js';
import { claimAchievement, commit, renderSyncStatus } from '../ui/save.js';
import { renderTerrain } from '../ui/terrain.js';
import { pullGacha } from '../ui/views/gacha.js';
import { renderPlay } from '../ui/views/play.js';
import { openPokemon } from '../ui/views/pokemon.js';
import { recommendedTeam, renderTeam, toggleTeam } from '../ui/views/team.js';
import { buyTraining, evolvePokemon } from '../ui/views/training.js';
import { Engine } from '../engine/index.js';

/* ---------------------------------------------------------------------------
   EVENTOS
   ------------------------------------------------------------------------ */
/* Conecta un evento a un elemento. Si el elemento no existe en el HTML, avisa en
   la consola pero no interrumpe el resto de conexiones (antes, un solo elemento
   que faltaba dejaba sin teclado, táctil ni botones a toda la partida). */
export function on(selector, type, handler, options) {
  const el = $(selector);
  if (!el) { console.warn(`[Poketato] No existe ${selector} en index.html: se omite su evento "${type}".`); return; }
  el.addEventListener(type, handler, options);
}

export function bindEvents() {
  /* Acceso */
  on('#auth-form', 'submit', Auth.submit);
  on('#auth-username', 'input', () => { Auth.feedback(''); Auth.refresh(); });
  $$('#auth-form input').forEach(i => i.addEventListener('input', () => { i.removeAttribute('aria-invalid'); $('#auth-feedback').textContent = ''; }));
  on('#password-toggle', 'click', event => {
    const input = $('#auth-password');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('#auth-confirm').type = input.type;
    event.currentTarget.textContent = show ? 'Ocultar' : 'Ver';
    event.currentTarget.setAttribute('aria-pressed', String(show));
    event.currentTarget.setAttribute('aria-label', show ? 'Ocultar contraseña' : 'Mostrar contraseña');
  });
  on('#guest-button', 'click', () => enterApp({ key: GUEST_ID, username: 'Invitado', role: 'user' }));

  /* Navegación global (delegada): vistas, fichas de Pokémon, cerrar modales */
  document.addEventListener('click', event => {
    const viewTarget = event.target.closest('[data-view]');
    if (viewTarget && !viewTarget.closest('[data-view-panel] .choice') && viewTarget.tagName !== 'BODY') {
      if (viewTarget.closest('.modal')) closeModal(viewTarget.closest('.modal').id);
      setView(viewTarget.dataset.view);
      Sound.play('click');
      return;
    }
    const pokemonTarget = event.target.closest('[data-pokemon]');
    if (pokemonTarget) { openPokemon(Number(pokemonTarget.dataset.pokemon)); return; }
    const closeTarget = event.target.closest('[data-close]');
    if (closeTarget) { const modal = closeTarget.closest('.modal'); if (modal.id === 'help-modal') finishHelp(); else closeModal(modal.id); return; }
    if (event.target.classList.contains('modal')) { if (event.target.id === 'help-modal') finishHelp(); else closeModal(event.target.id); return; }
    if (!event.target.closest('.account')) closeAccountMenu();
  });

  /* Cabecera */
  on('#account-button', 'click', () => {
    const menu = $('#account-menu');
    menu.hidden = !menu.hidden;
    $('#account-button').setAttribute('aria-expanded', String(!menu.hidden));
  });
  on('#logout-button', 'click', logout);
  on('#help-button', 'click', () => openHelp(0));
  on('#sound-toggle', 'click', () => {
    updateSetting('sound', !App.profile.settings.sound);
    toast(App.profile.settings.sound ? 'Sonido activado ♫' : 'Sonido desactivado');
    Sound.play('click');
  });

  /* Inicio */
  on('#quick-play', 'click', () => Engine.start());
  on('#daily-button', 'click', () => Meta.claimDaily());
  Meta.bind();
  on('#tip-next', 'click', () => { App.tipIndex++; $('#tip-copy').textContent = TIPS[App.tipIndex % TIPS.length]; });

  /* Preparar partida */
  on('#mode-choices', 'click', event => {
    const choice = event.target.closest('[data-mode]');
    if (!choice) return;
    updateSetting('mode', choice.dataset.mode);
    Sound.play('click');
    renderPlay();
  });
  on('#difficulty-choices', 'click', event => {
    const choice = event.target.closest('[data-difficulty]');
    if (!choice) return;
    updateSetting('difficulty', choice.dataset.difficulty);
    Sound.play('click');
    renderPlay();
  });
  on('#start-button', 'click', () => Engine.start());

  /* Equipo */
  on('#team-slots', 'click', event => {
    const remove = event.target.closest('[data-remove]');
    if (remove) { event.stopPropagation(); toggleTeam(Number(remove.dataset.remove)); }
  }, true);
  on('#collection-grid', 'click', event => {
    const toggle = event.target.closest('[data-toggle]');
    if (toggle) { event.stopPropagation(); toggleTeam(Number(toggle.dataset.toggle)); }
  }, true);
  on('#pokemon-search', 'input', event => { App.filters.search = event.target.value; renderTeam(); });
  on('#type-filter', 'change', event => { App.filters.type = event.target.value; renderTeam(); });
  on('#sort-select', 'change', event => { App.filters.sort = event.target.value; renderTeam(); });
  on('#auto-team', 'click', () => {
    const team = recommendedTeam();
    App.profile.team = team;
    commit('team', { team });
    renderTeam();
    Sound.play('level');
    toast('Equipo recomendado listo: los más fuertes y con tipos variados.', 'success');
  });
  document.addEventListener('click', event => {
    const claim = event.target.closest('[data-claim]');
    if (!claim) return;

    claimAchievement(claim.dataset.claim);
    renderView();
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-train]');
    if (button && !button.disabled) buyTraining(button.dataset.train);
  });
  on('#pm-evolve', 'click', event => {
    const button = event.target.closest('[data-evolve]');
    if (!button) return;
    const [from, to] = button.dataset.evolve.split(':').map(Number);
    evolvePokemon(from, to);
  });

  /* Gacha */
  on('#gacha-one', 'click', () => pullGacha(1));
  on('#gacha-five', 'click', () => pullGacha(GACHA_MULTI));
  on('#reveal-confirm', 'click', () => closeModal('reveal-modal'));

  /* Ajustes */
  on('#set-difficulty', 'change', e => updateSetting('difficulty', e.target.value));
  on('#set-sound', 'change', e => updateSetting('sound', e.target.checked));
  /* Al arrastrar solo se actualiza el valor; se guarda al soltar el control. */
  on('#set-volume', 'input', e => { App.profile.settings.volume = Number(e.target.value) / 100; $('#volume-label').textContent = `${e.target.value} %`; });
  on('#set-volume', 'change', e => { updateSetting('volume', Number(e.target.value) / 100); Sound.play('coin'); });
  on('#set-effects', 'change', e => updateSetting('effects', e.target.checked));
  on('#set-damage', 'change', e => updateSetting('damageNumbers', e.target.checked));
  on('#set-fps', 'change', e => updateSetting('showFps', e.target.checked));
  on('#set-shake', 'change', e => updateSetting('shake', e.target.checked));
  on('#set-touch', 'change', e => updateSetting('touch', e.target.value));
  on('#set-haptics', 'change', e => { updateSetting('haptics', e.target.checked); if (e.target.checked && navigator.vibrate) navigator.vibrate(30); });
  on('#export-button', 'click', exportProgress);
  on('#import-input', 'change', e => { if (e.target.files[0]) importProgress(e.target.files[0]); e.target.value = ''; });
  on('#change-password', 'click', changePassword);
  on('#reset-button', 'click', resetProgress);

  /* Ventanas */
  on('#help-prev', 'click', helpPrev);
  on('#help-next', 'click', helpNext);
  on('#confirm-cancel', 'click', () => closeModal('confirm-modal'));

  /* Partida */
  on('#pause-button', 'click', () => Engine.togglePause());
  on('#resume-button', 'click', () => Engine.togglePause(false));
  on('#abandon-button', 'click', () => Engine.finish(false, true));
  on('#pause-sound', 'change', e => updateSetting('sound', e.target.checked));
  on('#pause-damage', 'change', e => updateSetting('damageNumbers', e.target.checked));
  /* Centro Pokémon (entre oleadas) */
  on('#shop-overlay', 'click', Engine.shopClick);
  on('#potion-button', 'click', () => Engine.buyPotion());
  on('#next-wave-button', 'click', () => Engine.closeShop());
  on('#again-button', 'click', () => { Engine.exit(true); Engine.start(); });
  on('#menu-button', 'click', () => { Engine.exit(); setView('home'); });
  on('#dash-button', 'pointerdown', event => { event.preventDefault(); Engine.dash(); });
  const stage = $('#stage');
  stage.addEventListener('pointerdown', Engine.pointerDown);
  window.addEventListener('pointermove', Engine.pointerMove);
  window.addEventListener('pointerup', Engine.pointerUp);
  window.addEventListener('pointercancel', Engine.pointerUp);
  /* Móvil: en la arena no hay menú de pulsación larga, lupa ni zoom con dos dedos (iOS) */
  stage.addEventListener('contextmenu', event => event.preventDefault());
  ['gesturestart', 'gesturechange'].forEach(type => stage.addEventListener(type, event => event.preventDefault()));
  /* iOS y Android solo dejan sonar el audio después de un toque del usuario */
  const unlockAudio = () => Sound.unlock();
  ['pointerdown', 'touchend', 'keydown'].forEach(type => window.addEventListener(type, unlockAudio, { passive: true }));

  /* Teclado */
  window.addEventListener('keydown', event => {
    if (App.run) {
      if (!App.run.ended) Engine.key(event, true);
      return;
    }
    if (event.key === 'Escape') {
      const modal = topModal();
      if (modal) { if (modal === 'help-modal') finishHelp(); else closeModal(modal); }
      else closeAccountMenu();
    }
  });
  window.addEventListener('keyup', event => { if (App.run) Engine.key(event, false); });

  /* Pausa automática al cambiar de pestaña o ventana */
  const autoPause = () => { if (App.run && !App.run.ended && !App.run.paused && !App.run.upgrading) Engine.togglePause(true); };
  window.addEventListener('blur', autoPause);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) autoPause();
  });
  Store.onStatus(renderSyncStatus);
  on('#sync-status', 'click', () => {
    if (App.syncStatus === 'expired') confirmDialog({
      title: 'Tu sesión ha caducado',
      copy: 'Vuelve a entrar para seguir guardando en el servidor. Tu partida actual sigue en pantalla mientras tanto.',
      okText: 'Entrar de nuevo', danger: false,
      onConfirm: () => {
        App.account = null; App.profile = null;
        document.body.dataset.screen = 'auth';
        $('#auth-username').value = App.displayName;
        Auth.refresh(true);
        return true;
      }
    });
  });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    if (App.run) Engine.resize();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (App.profile && !App.run && App.view === 'home') renderTerrain($('#hero-tiles'), $('#hero').dataset.arena);
    }, 200);
  });
}
