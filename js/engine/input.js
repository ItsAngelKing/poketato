/* ==========================================================================
   POKETATO · Entrada: teclado, ratón y táctil
   ========================================================================== */
import { $, App } from '../core/state.js';
import { dash } from './combat.js';
import { settings } from './core.js';
import { togglePause } from './finish.js';

/* ---------------------------------------------------------------- entrada */
export function key(event, down) {
  const run = App.run;
  if (!run) return;
  if (!event.key) return;
  const k = event.key.toLowerCase();
  /* En el Centro Pokémon el teclado maneja los botones (Tab, Enter, Espacio) */
  if (run.upgrading) { run.keys.clear(); return; }
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) event.preventDefault();
  if (down) {
    if (event.repeat && (k === ' ' || k === 'shift' || k === 'escape' || k === 'p')) return;
    if (k === 'escape' || k === 'p') { if (!run.ended) togglePause(); return; }
    if (k === ' ' || k === 'shift') { dash(); return; }
    run.keys.add(k);
  } else run.keys.delete(k);
}

export function pointerDown(event) {
  const run = App.run;
  if (!run || run.paused || run.upgrading || run.ended) return;
  if (event.target.closest('button, .overlay')) return;
  if (event.pointerType === 'mouse' && settings().touch !== 'on') return;
  /* Un segundo dedo no roba el joystick: tocar con él hace un impulso */
  if (run.touch.active && event.pointerId !== run.touch.id) { dash(); return; }
  run.touch ={ active: true, id: event.pointerId, ox: event.clientX, oy: event.clientY, x: event.clientX, y: event.clientY };
  const stick = $('#joystick');
  stick.style.left = `${event.clientX}px`;
  stick.style.top = `${event.clientY}px`;
  $('#joystick-knob').style.transform = 'translate(-50%, -50%)';
  stick.hidden = false;
  $('#touch-hint').hidden = true;
}
export let knob = null;
export function pointerMove(event) {
  const run = App.run;
  if (!run || !run.touch.active || event.pointerId !== run.touch.id) return;
  run.touch.x = event.clientX;
  run.touch.y = event.clientY;
  const dx = run.touch.x - run.touch.ox, dy = run.touch.y - run.touch.oy;
  const length = Math.hypot(dx, dy) || 1;
  const clamped = Math.min(length, 45);
  knob = knob || $('#joystick-knob');
  knob.style.transform = `translate(calc(-50% + ${dx / length * clamped}px), calc(-50% + ${dy / length * clamped}px))`;
}
export function pointerUp(event) {
  const run = App.run;
  if (!run || event.pointerId !== run.touch.id) return;
  run.touch.active = false;
  $('#joystick').hidden = true;
}
