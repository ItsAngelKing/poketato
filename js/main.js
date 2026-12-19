/* ==========================================================================
   POKETATO · Arranque
   ========================================================================== */
import { Auth, enterApp } from './app/auth.js';
import { bindEvents } from './app/events.js';
import { $ } from './core/state.js';
import { Store } from './core/store.js';
import { STARTERS } from './data.js';
import { spriteImg } from './ui/pokemon.js';

/* ---------------------------------------------------------------------------
   ARRANQUE
   ------------------------------------------------------------------------ */
export async function boot() {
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
