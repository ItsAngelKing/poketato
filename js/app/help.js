/* ==========================================================================
   POKETATO · Guía rápida
   ========================================================================== */
import { $, $$, App } from '../core/state.js';
import { closeModal, openModal } from '../ui/dialogs.js';
import { commit } from '../ui/save.js';

/* ---------------------------------------------------------------------------
   GUÍA RÁPIDA
   ------------------------------------------------------------------------ */
let helpStep = 0;
export function helpPrev() { helpStep = Math.max(0, helpStep - 1); renderHelp(); }
export function helpNext() {
  if (helpStep >= $$('.help-step').length - 1) return finishHelp();
  helpStep++;
  renderHelp();
}
export function openHelp(step = 0) { helpStep = step; renderHelp(); openModal('help-modal'); }
export function renderHelp() {
  const steps = $$('.help-step');
  steps.forEach((s, i) => { s.hidden = i !== helpStep; });
  $('#help-step-label').textContent = `${helpStep + 1} / ${steps.length}`;
  $('#help-dots').innerHTML = steps.map((_, i) => `<i class="${i === helpStep ? 'active' : ''}"></i>`).join('');
  $('#help-prev').disabled = helpStep === 0;
  $('#help-next').textContent = helpStep === steps.length - 1 ? '¡A jugar!' : 'Siguiente →';
}
export function finishHelp() {
  closeModal('help-modal');
  if (App.profile && !App.profile.seenTutorial) { App.profile.seenTutorial = true; commit('settings', { seenTutorial: true }); }
}
