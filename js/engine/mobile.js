/* ==========================================================================
   POKETATO · Móvil: pantalla completa, pantalla encendida y vibración
   ========================================================================== */
import { App } from '../core/state.js';
import { settings } from './core.js';

/* ---------------------------------------------------------------- móvil (Android / iOS)
   Vibración (solo Android: iOS no la ofrece a las webs), pantalla siempre
   encendida durante la partida y pantalla completa en el navegador de Android. */
export const isTouchUi = () => document.body.classList.contains('touch-ui');
export function haptic(pattern) {
  if (!isTouchUi() || settings().haptics === false || !navigator.vibrate) return;
  try { navigator.vibrate(pattern); } catch (e) { /* no disponible */ }
}
export let wakeLock = null;
export async function keepAwake(on) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      const lock = wakeLock;
      wakeLock = null;
      await lock.release();
    }
  } catch (e) { /* sin permiso o no disponible */ }
}
/* El sistema suelta el bloqueo al cambiar de app: se recupera al volver */
document.addEventListener('visibilitychange', () => { if (!document.hidden && App.run && !App.run.ended) keepAwake(true); });
export let wentFullscreen = false;
export function enterFullscreen() {
  const el = document.documentElement;
  const standalone = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone;
  if (!isTouchUi() || standalone || document.fullscreenElement || !el.requestFullscreen) return;
  el.requestFullscreen({ navigationUI: 'hide' }).then(() => { wentFullscreen = true; }).catch(() => {});
}
export function leaveFullscreen() {
  if (wentFullscreen && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
  wentFullscreen = false;
}

/* Filtra una lista en el sitio (sin crear un array nuevo en cada fotograma). */
export function compact(list, keep) {
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (keep(item)) list[n++] = item;
  }
  list.length = n;
}
