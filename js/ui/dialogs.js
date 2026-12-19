/* ==========================================================================
   POKETATO · Avisos, ventanas modales y confirmaciones
   ========================================================================== */
import { Sound } from '../core/audio.js';
import { $, App } from '../core/state.js';
import { renderGacha } from './views/gacha.js';

/* ---------------------------------------------------------------------------
   Avisos, ventanas modales y confirmaciones
   ------------------------------------------------------------------------ */
export function toast(html, kind = 'info', duration = 2800) {
  const stack = $('#toast-stack');
  const item = document.createElement('div');
  item.className = `toast toast-${kind}`;
  item.innerHTML = html;
  stack.append(item);
  while (stack.children.length > 4) stack.firstElementChild.remove();
  requestAnimationFrame(() => item.classList.add('show'));
  setTimeout(() => { item.classList.remove('show'); setTimeout(() => item.remove(), 300); }, duration);
}

export const modalStack = [];
export function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal.hidden) return;
  modal.hidden = false;
  modalStack.push({ id, focus: document.activeElement });
  requestAnimationFrame(() => {
    const target = modal.querySelector('[autofocus], .btn-primary, button:not([data-close]), input');
    if (target) target.focus({ preventScroll: true });
  });
}
export function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  const index = modalStack.findIndex(m => m.id === id);
  if (index >= 0) {
    const [entry] = modalStack.splice(index, 1);
    if (entry.focus && entry.focus.focus) entry.focus.focus({ preventScroll: true });
  }
  if (id === 'reveal-modal') { App.gachaBusy = false; renderGacha(); }
}
export const topModal = () => (modalStack.length ? modalStack[modalStack.length - 1].id : null);

/* Confirmación dentro de la página (los diálogos nativos no siempre están disponibles). */
export function confirmDialog({ title, copy, okText = 'Confirmar', cancelText = 'Cancelar', danger = true, extra = '', onConfirm }) {
  $('#confirm-cancel').hidden = cancelText === null;
  $('#confirm-cancel').textContent = cancelText || 'Cancelar';
  $('#confirm-title').textContent = title;
  $('#confirm-copy').innerHTML = copy;
  $('#confirm-extra').innerHTML = extra;
  $('#confirm-feedback').textContent = '';
  const ok = $('#confirm-ok');
  ok.textContent = okText;
  ok.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  ok.disabled = false;
  ok.onclick = async () => {
    ok.disabled = true;
    let result = true;
    try { result = onConfirm ? await onConfirm() : true; } catch (e) { console.error(e); result = 'No se pudo completar la acción.'; }
    ok.disabled = false;
    if (typeof result === 'string') { $('#confirm-feedback').textContent = result; Sound.play('error'); return; }
    closeModal('confirm-modal');
  };
  openModal('confirm-modal');
  const firstInput = $('#confirm-extra input');
  if (firstInput) setTimeout(() => firstInput.focus(), 30);
}
