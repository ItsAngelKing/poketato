/* ==========================================================================
   POKETATO · Arranque, acceso y eventos
   ========================================================================== */

/* ---------------------------------------------------------------------------
   ACCESO: un único formulario. Detecta si el nombre existe, es nuevo o
   necesita configurar contraseña, y se adapta solo.
   ------------------------------------------------------------------------ */
const Auth = (() => {
  let mode = 'neutral';
  let accountName = '';
  let checkSeq = 0;
  let checkTimer = 0;
  const NAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

  /* Pregunta al servidor (con una espera breve) por el nombre escrito. */
  function refresh(immediate = false) {
    clearTimeout(checkTimer);
    const name = $('#auth-username').value.trim();
    if (!NAME_RE.test(name)) { checkSeq++; apply('neutral', name); return Promise.resolve(mode); }
    const seq = ++checkSeq;
    return new Promise(resolve => {
      checkTimer = setTimeout(async () => {
        try {
          const result = await Store.check(name);
          if (seq === checkSeq) apply(result.status === 'invalid' ? 'neutral' : result.status, result.username || name);
        } catch (error) {
          if (seq === checkSeq) { apply('neutral', name); feedback(error.message); }
        }
        resolve(mode);
      }, immediate ? 0 : 280);
    });
  }

  function apply(next, name) {
    mode = next;
    accountName = name;
    const texts = {
      neutral:  ['¡Hola, entrenador!', 'Escribe tu nombre para entrar. Si es nuevo, crearemos tu perfil al momento.', 'Continuar'],
      login:    [`¡Hola de nuevo, ${name}!`, 'Escribe tu contraseña para continuar tu aventura.', 'Entrar'],
      register: ['¡Bienvenido a Kanto!', `«${name}» es un nombre nuevo. Elige una contraseña para crear tu perfil.`, 'Crear perfil y jugar'],
      setup:    ['Elige una contraseña', `La cuenta ${name} necesita una contraseña nueva. Escribe el código de configuración y tu nueva contraseña. Tu progreso se conserva.`, 'Guardar y entrar']
    }[mode];
    $('#auth-heading').textContent = texts[0];
    $('#auth-copy').textContent = texts[1];
    $('#auth-submit span').textContent = texts[2];
    const needsConfirm = mode === 'register' || mode === 'setup';
    $('#confirm-field').hidden = !needsConfirm;
    $('#code-field').hidden = mode !== 'setup';
    $('#code-hint').textContent = name.toLowerCase() === ADMIN_USERNAME
      ? 'Aparece en la consola (ventana negra) del servidor al arrancarlo.'
      : 'Te lo da el administrador al restablecer tu contraseña.';
    $('#auth-password').autocomplete = needsConfirm ? 'new-password' : 'current-password';
    $('#name-hint').textContent = mode === 'neutral' ? '3–20 caracteres: letras, números o guion bajo.' : mode === 'login' ? '✓ Cuenta encontrada' : mode === 'register' ? '✦ Nombre disponible: se creará una cuenta nueva' : '⚑ Contraseña pendiente de configurar';
    $('#name-hint').className = `field-hint hint-${mode}`;
  }

  function feedback(message, field) {
    $('#auth-feedback').textContent = message;
    $$('#auth-form input').forEach(i => i.removeAttribute('aria-invalid'));
    if (field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
    if (message) Sound.play('error');
  }

  async function submit(event) {
    event.preventDefault();
    const nameInput = $('#auth-username');
    const passInput = $('#auth-password');
    const confirmInput = $('#auth-confirm');
    const codeInput = $('#auth-code');
    const name = nameInput.value.trim();
    if (!NAME_RE.test(name)) return feedback('El nombre debe tener 3–20 caracteres: letras, números o guion bajo (sin espacios).', nameInput);
    const button = $('#auth-submit');
    button.disabled = true;
    try {
      await refresh(true);
      if (mode === 'neutral') return;
      if (mode === 'setup' && !codeInput.value.trim()) return feedback('Escribe el código de configuración.', codeInput);
      if (passInput.value.length < 8) return feedback('La contraseña debe tener al menos 8 caracteres.', passInput);
      if ((mode === 'register' || mode === 'setup') && passInput.value !== confirmInput.value) return feedback('Las dos contraseñas no coinciden.', confirmInput);
      $('#auth-submit span').textContent = 'Un momento…';
      let result;
      if (mode === 'register') result = await Store.register(name, passInput.value);
      else if (mode === 'setup') result = await Store.setup(name, codeInput.value.trim(), passInput.value);
      else result = await Store.login(name, passInput.value);
      $('#auth-form').reset();
      await enterApp(result.user, Boolean(result.isNew));
    } catch (error) {
      const field = error.status === 401 ? (mode === 'setup' && /código/i.test(error.message) ? codeInput : passInput) : null;
      feedback(error.message, field);
    } finally {
      button.disabled = false;
      if (document.body.dataset.screen === 'auth') apply(mode, accountName || name);
    }
  }

  return { refresh, submit, feedback };
})();

/* Entra en la aplicación con el usuario que devuelve el servidor (o invitado). */
async function enterApp(user, isNew = false) {
  App.account = user.key;
  App.displayName = user.username;
  App.role = user.role || 'user';
  App.unseenAchievements = 0;
  let loaded;
  try {
    loaded = await Store.loadProfile(user.key);
  } catch (error) {
    App.account = null;
    document.body.dataset.screen = 'auth';
    Auth.feedback(`No se pudo cargar tu progreso: ${error.message}`);
    return;
  }
  App.profile = loaded.profile;
  if (App.carry && App.carry.key === user.key) { App.profile = App.carry.profile; persist(); loaded.fresh = false; }
  App.carry = null;
  document.body.dataset.screen = 'app';
  document.body.classList.toggle('is-guest', user.key === GUEST_ID);
  setView('home');
  toast(isNew ? `¡Perfil creado! Bienvenido, ${user.username}.` : `¡Hola, ${user.username}!`, 'success');

  /* Progreso de la versión anterior guardado en este navegador: ofrecer subirlo. */
  const legacy = user.key !== GUEST_ID && loaded.fresh ? Store.legacyProfile(user.key) : null;
  if (legacy) {
    persist();
    confirmDialog({
      title: 'Hemos encontrado progreso antiguo',
      copy: `Este navegador tiene una partida de la versión anterior: <b>${legacy.collection.length} Pokémon</b>, <b>${fmt(legacy.coins)} fichas</b> y mejor oleada <b>${legacy.bestWave}</b>. ¿Quieres subirla a tu cuenta del servidor?`,
      okText: 'Subir al servidor',
      cancelText: 'Empezar de cero',
      danger: false,
      onConfirm: () => {
        App.profile = legacy;
        persist();
        Store.clearLegacy(user.key);
        renderView();
        toast('Progreso subido al servidor.', 'success');
        return true;
      }
    });
    return;
  }
  if (loaded.fresh) persist();
  if (!App.profile.seenTutorial) setTimeout(() => { if (App.profile && !App.profile.seenTutorial && !App.run && !topModal()) openHelp(0); }, 350);
}

async function logout() {
  if (App.run) return;
  closeAccountMenu();
  if (App.account !== GUEST_ID && App.syncStatus === 'expired') {
    /* Sesión caducada: el servidor ya no acepta guardados. Se sale igualmente y el
       progreso pendiente se conserva para subirlo al volver a entrar con esta cuenta. */
    App.carry = { key: App.account, profile: App.profile };
    await Store.logout();
  } else if (App.account !== GUEST_ID) {
    const saved = await Store.flushNow();
    if (!saved) {
      toast('No se pudo guardar el último progreso. Revisa la conexión con el servidor e inténtalo de nuevo.', 'error', 4500);
      return;
    }
    await Store.logout();
  }
  App.account = null;
  App.profile = null;
  document.body.dataset.screen = 'auth';
  document.body.classList.remove('is-guest');
  Auth.refresh(true);
  setTimeout(() => $('#auth-username').focus(), 50);
}

/* ---------------------------------------------------------------------------
   GUÍA RÁPIDA
   ------------------------------------------------------------------------ */
let helpStep = 0;
function openHelp(step = 0) { helpStep = step; renderHelp(); openModal('help-modal'); }
function renderHelp() {
  const steps = $$('.help-step');
  steps.forEach((s, i) => { s.hidden = i !== helpStep; });
  $('#help-step-label').textContent = `${helpStep + 1} / ${steps.length}`;
  $('#help-dots').innerHTML = steps.map((_, i) => `<i class="${i === helpStep ? 'active' : ''}"></i>`).join('');
  $('#help-prev').disabled = helpStep === 0;
  $('#help-next').textContent = helpStep === steps.length - 1 ? '¡A jugar!' : 'Siguiente →';
}
function finishHelp() {
  closeModal('help-modal');
  if (App.profile && !App.profile.seenTutorial) { App.profile.seenTutorial = true; persist(); }
}

/* ---------------------------------------------------------------------------
   AJUSTES Y DATOS
   ------------------------------------------------------------------------ */
function updateSetting(key, value) {
  App.profile.settings[key] = value;
  persist();
  if (key === 'effects') { const hero = $('#hero'); if (hero.dataset.arena) renderTerrain($('#hero-tiles'), hero.dataset.arena); }
  if (key === 'touch' && App.run) Engine.updateTouchUi();
  renderHeader();
}

function exportProgress() {
  const data = JSON.stringify({ app: 'poketato', version: 2, account: App.displayName, exportedAt: new Date().toISOString(), profile: App.profile }, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `poketato-${App.displayName.toLowerCase()}-${todayKey()}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Copia de seguridad descargada.', 'success');
}

function importProgress(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let parsed;
    try { parsed = JSON.parse(reader.result); } catch (e) { return toast('Ese archivo no es una copia válida de Poketato.', 'error'); }
    const profile = Store.normalize(parsed && parsed.profile ? parsed.profile : parsed);
    confirmDialog({
      title: '¿Importar este progreso?',
      copy: `Contiene <b>${profile.collection.length} Pokémon</b>, <b>${fmt(profile.coins)} fichas</b> y mejor oleada <b>${profile.bestWave}</b>. Reemplazará el progreso actual de esta cuenta.`,
      okText: 'Importar',
      danger: false,
      onConfirm: () => { App.profile = profile; persist(); renderView(); toast('Progreso importado.', 'success'); return true; }
    });
  };
  reader.readAsText(file);
}

function changePassword() {
  confirmDialog({
    title: 'Cambiar contraseña',
    copy: 'Escribe tu contraseña actual y la nueva (mínimo 8 caracteres).',
    okText: 'Guardar',
    danger: false,
    extra: `<label class="mini-field">Contraseña actual<input type="password" id="cp-old" autocomplete="current-password" /></label>
            <label class="mini-field">Nueva contraseña<input type="password" id="cp-new" autocomplete="new-password" /></label>
            <label class="mini-field">Repite la nueva<input type="password" id="cp-again" autocomplete="new-password" /></label>`,
    onConfirm: async () => {
      const oldPass = $('#cp-old').value, newPass = $('#cp-new').value;
      if (newPass.length < 8) return 'La nueva contraseña debe tener al menos 8 caracteres.';
      if (newPass !== $('#cp-again').value) return 'Las contraseñas nuevas no coinciden.';
      try {
        await Store.changePassword(oldPass, newPass);
      } catch (error) {
        return error.message;
      }
      toast('Contraseña actualizada. Se han cerrado tus otras sesiones.', 'success');
      return true;
    }
  });
}

function resetProgress() {
  confirmDialog({
    title: '¿Reiniciar todo el progreso?',
    copy: 'Perderás tus Pokémon, fichas, niveles y logros de esta cuenta. <b>No se puede deshacer.</b> Si quieres, exporta antes una copia de seguridad.',
    okText: 'Sí, reiniciar',
    onConfirm: () => {
      const settings = App.profile.settings;
      App.profile = Store.defaultProfile();
      App.profile.settings = settings;
      App.profile.seenTutorial = true;
      persist();
      setView('home');
      toast('Progreso reiniciado. ¡Nueva aventura!', 'success');
      return true;
    }
  });
}

/* ---------------------------------------------------------------------------
   EVENTOS
   ------------------------------------------------------------------------ */
/* Conecta un evento a un elemento. Si el elemento no existe en el HTML, avisa en
   la consola pero no interrumpe el resto de conexiones (antes, un solo elemento
   que faltaba dejaba sin teclado, táctil ni botones a toda la partida). */
function on(selector, type, handler, options) {
  const el = $(selector);
  if (!el) { console.warn(`[Poketato] No existe ${selector} en index.html: se omite su evento "${type}".`); return; }
  el.addEventListener(type, handler, options);
}

function bindEvents() {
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
  on('#daily-button', 'click', () => {
    if (App.profile.lastDaily === todayKey()) return;
    App.profile.lastDaily = todayKey();
    addCoins(DAILY_REWARD);
    persist();
    Sound.play('coin');
    toast(`+${DAILY_REWARD} fichas. ¡Hasta mañana!`, 'success');
    renderHome();
  });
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
    persist();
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
  on('#help-prev', 'click', () => { helpStep = Math.max(0, helpStep - 1); renderHelp(); });
  on('#help-next', 'click', () => {
    if (helpStep >= $$('.help-step').length - 1) return finishHelp();
    helpStep++;
    renderHelp();
  });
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
    if (document.hidden) { autoPause(); Store.flush(); }
  });

  /* Guardado en el servidor: no perder cambios al cerrar la pestaña */
  window.addEventListener('pagehide', () => Store.flushOnExit());
  window.addEventListener('beforeunload', event => {
    if (App.account && App.account !== GUEST_ID && Store.hasUnsaved()) { event.preventDefault(); event.returnValue = ''; }
  });
  Store.onStatus(renderSyncStatus);
  on('#sync-status', 'click', () => {
    if (['offline', 'saving'].includes(App.syncStatus)) Store.flush();
    if (App.syncStatus === 'expired') confirmDialog({
      title: 'Tu sesión ha caducado',
      copy: 'Vuelve a entrar para seguir guardando en el servidor. Tu partida actual sigue en pantalla mientras tanto.',
      okText: 'Entrar de nuevo', danger: false,
      onConfirm: () => {
        App.carry = { key: App.account, profile: App.profile };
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

/* ---------------------------------------------------------------------------
   ARRANQUE
   ------------------------------------------------------------------------ */
async function boot() {
  bindEvents();
  $('#auth-party').innerHTML = STARTERS.map((id, i) => `<span style="--i:${i}">${spriteImg(id, '', false)}</span>`).join('');
  if (location.protocol === 'file:') {
    $('#server-notice').hidden = false;
    $('#auth-form').hidden = true;
    return;
  }
  /* Si ya hay una sesión abierta (cookie), entrar directamente. */
  document.body.classList.add('booting');
  try {
    const user = await Store.me();
    await enterApp(user);
  } catch (error) {
    if (error.offline) Auth.feedback(error.message);
    $('#auth-username').focus();
  } finally {
    document.body.classList.remove('booting');
  }
}

boot();
