/* ==========================================================================
   POKETATO · Acceso y sesión
   ========================================================================== */
import { openHelp } from './help.js';
import { Sound } from '../core/audio.js';
import { $, $$, App } from '../core/state.js';
import { Store } from '../core/store.js';
import { ADMIN_USERNAME, GUEST_ID } from '../data.js';
import { toast, topModal } from '../ui/dialogs.js';
import { closeAccountMenu, setView } from '../ui/nav.js';
import { persist } from '../ui/save.js';

/* ---------------------------------------------------------------------------
   ACCESO: un único formulario. Detecta si el nombre existe, es nuevo o
   necesita configurar contraseña, y se adapta solo.
   ------------------------------------------------------------------------ */
export const Auth = (() => {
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
export async function enterApp(user, isNew = false) {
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
  document.body.dataset.screen = 'app';
  document.body.classList.toggle('is-guest', user.key === GUEST_ID);
  setView('home');
  toast(isNew ? `¡Perfil creado! Bienvenido, ${user.username}.` : `¡Hola, ${user.username}!`, 'success');

  if (loaded.fresh) persist();
  if (!App.profile.seenTutorial) setTimeout(() => { if (App.profile && !App.profile.seenTutorial && !App.run && !topModal()) openHelp(0); }, 350);
}

export async function logout() {
  if (App.run) return;
  closeAccountMenu();
  if (App.account !== GUEST_ID) await Store.logout();   // todo está ya en el servidor
  App.account = null;
  App.profile = null;
  document.body.dataset.screen = 'auth';
  document.body.classList.remove('is-guest');
  Auth.refresh(true);
  setTimeout(() => $('#auth-username').focus(), 50);
}
