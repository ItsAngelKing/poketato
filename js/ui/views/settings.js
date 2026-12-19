/* ==========================================================================
   POKETATO · Ajustes
   ========================================================================== */
import { $, App } from '../../core/state.js';
import { DIFFICULTIES, GUEST_ID } from '../../data.js';

/* ---------------------------------------------------------------------------
   AJUSTES
   ------------------------------------------------------------------------ */
export function renderSettings() {
  const s = App.profile.settings;
  const select = $('#set-difficulty');
  if (!select.options.length) Object.entries(DIFFICULTIES).forEach(([key, d]) => select.add(new Option(d.name, key)));
  select.value = s.difficulty;
  $('#set-sound').checked = s.sound;
  $('#set-volume').value = Math.round(s.volume * 100);
  $('#volume-label').textContent = `${Math.round(s.volume * 100)} %`;
  $('#set-effects').checked = s.effects;
  $('#set-damage').checked = s.damageNumbers;
  $('#set-fps').checked = s.showFps;
  $('#set-shake').checked = s.shake;
  $('#set-touch').value = s.touch;
  $('#set-haptics').checked = s.haptics !== false;
  $('#haptics-row').hidden = !('vibrate' in navigator);   // iOS no permite vibrar desde la web
  $('#password-row').hidden = App.account === GUEST_ID;
}
