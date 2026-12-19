/* ==========================================================================
   POKETATO · Terreno decorativo de las arenas
   ========================================================================== */
import { App } from '../core/state.js';
import { ARENAS } from '../data.js';

/* ---------------------------------------------------------------------------
   Terreno de las arenas (baldosas decorativas)
   ------------------------------------------------------------------------ */
export function renderTerrain(target, arena) {
  target.dataset.arena = arena;
  const width = target.clientWidth || window.innerWidth;
  const height = target.clientHeight || window.innerHeight;
  const columns = Math.ceil(width / 32) + 1;
  const rows = Math.ceil(height / 32) + 1;
  const features = ARENAS[arena].features;
  const effects = App.profile ? App.profile.settings.effects : true;
  /* Son miles de baldosas: no se reconstruyen si nada ha cambiado. */
  const key = `${arena}|${columns}x${rows}|${effects}`;
  if (target.dataset.terrainKey === key) return;
  target.dataset.terrainKey = key;
  let html = '';
  for (let index = 0; index < columns * rows; index++) {
    const row = Math.floor(index / columns);
    let cls = `terrain-tile tile-${(index * 7 + row * 3) % 4}`;
    const sample = (index * 17 + row * 11) % 23;
    if (effects && sample < 4) cls += ` feature-${features[sample % features.length]}`;
    html += `<span class="${cls}"></span>`;
  }
  target.style.setProperty('--cols', columns);
  target.innerHTML = html;
}
