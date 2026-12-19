/* ==========================================================================
   POKETATO · Progreso
   ========================================================================== */
import { $, App } from '../../core/state.js';
import { ACHIEVEMENTS, DEX_SIZE, POKEDEX } from '../../data.js';
import { Meta } from '../meta.js';
import { fmt, formatTime, pad3, spriteImg } from '../pokemon.js';
import { statTiles } from './home.js';

/* ---------------------------------------------------------------------------
   PROGRESO
   ------------------------------------------------------------------------ */
export function renderProgress() {
  const p = App.profile;
  const levels = Object.values(p.levels).map(l => l.level);
  $('#progress-stats').innerHTML = statTiles([
    ['PARTIDAS', p.stats.runs, `${p.stats.wins} victorias en Reto`],
    ['MEJOR OLEADA', p.bestWave, `${fmt(p.totalWaves)} oleadas superadas`],
    ['DERROTADOS', fmt(p.stats.kills), `${p.stats.bosses} jefes`],
    ['TIEMPO JUGADO', formatTime(p.stats.playTime), 'en la arena'],
    ['EVOLUCIONES', p.stats.evolutions, `Nivel más alto: ${Math.max(1, ...levels)}`],
    ['INVOCACIONES', p.stats.pulls, 'en el Gacha']
  ]);
  const ready = ACHIEVEMENTS.filter(a => p.achievements.includes(a.id) && !p.claimed.includes(a.id));
  $('#achievement-count').textContent = `${p.achievements.length}/${ACHIEVEMENTS.length}`;
  const claimAll = ready.length > 1 ? `<button class="btn btn-primary btn-block ach-claim-all" data-claim="all">✦ Reclamar todo (+${fmt(ready.reduce((n, a) => n + a.reward, 0))} fichas)</button>` : '';
  /* Primero los que tienen recompensa pendiente */
  const order = a => (ready.includes(a) ? 0 : p.achievements.includes(a.id) ? 2 : 1);
  $('#achievement-list').innerHTML = claimAll + [...ACHIEVEMENTS].sort((a, b) => order(a) - order(b)).map(a => {
    const done = p.achievements.includes(a.id), claimable = ready.includes(a);
    const right = claimable ? `<button class="btn btn-primary btn-small ach-claim" data-claim="${a.id}">Reclamar +${a.reward} ✦</button>` : `<em>${done ? '✓ Cobrado' : `+${a.reward} ✦`}</em>`;
    return `<div class="achievement${done ? ' done' : ''}${claimable ? ' claimable' : ''}"><span class="ach-icon">${done ? a.icon : '?'}</span><span><b>${a.name}</b><small>${a.text}</small></span>${right}</div>`;
  }).join('');
  Meta.renderDexGoals();
  $('#dex-count').textContent = `${p.collection.length}/${DEX_SIZE}`;
  const collection = new Set(p.collection);
  $('#dex-grid').innerHTML = POKEDEX.map(d => {
    const owned = collection.has(d.id);
    return `<button class="dex-entry${owned ? ' owned' : ''}" ${owned ? `data-pokemon="${d.id}"` : 'disabled'} title="${owned ? d.name : `#${pad3(d.id)} · sin registrar`}">${spriteImg(d.id)}<small>#${pad3(d.id)}</small></button>`;
  }).join('');
}
