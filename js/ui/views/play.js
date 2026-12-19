/* ==========================================================================
   POKETATO · Pantalla de preparar partida
   ========================================================================== */
import { $, App } from '../../core/state.js';
import { ATTACK_STYLES, DIFFICULTIES, META, MODES, TEAM_SIZE, madridDate, weeklyRule } from '../../data.js';
import { attackStyle, dex, pokemonLevel, renderSynergy, spriteImg } from '../pokemon.js';

/* ---------------------------------------------------------------------------
   PREPARAR PARTIDA
   ------------------------------------------------------------------------ */
export function renderPlay() {
  const p = App.profile;
  $('#mode-choices').innerHTML = Object.entries(MODES).map(([key, m]) => `
    <button class="choice${p.settings.mode === key ? ' active' : ''}" role="radio" aria-checked="${p.settings.mode === key}" data-mode="${key}">
      <span class="choice-icon">${m.icon}</span><span><b>${m.name}</b><small>${m.text}</small></span>
      ${key === 'challenge' ? `<em>Recompensa final: ${Math.round(250 * DIFFICULTIES[p.settings.difficulty].reward)} fichas</em>` : key === 'weekly' ? `<em>Esta semana: ${weeklyRule().name} · ${META.weeklyWaves} oleadas · +${META.weeklyReward} ✦</em>` : key === 'daily' ? `<em>Semilla ${madridDate()}</em>` : `<em>Récord: oleada ${p.bestWave}</em>`}
    </button>`).join('');
  $('#difficulty-choices').innerHTML = Object.entries(DIFFICULTIES).map(([key, d]) => `
    <button class="choice choice-small${p.settings.difficulty === key ? ' active' : ''}" role="radio" aria-checked="${p.settings.difficulty === key}" data-difficulty="${key}">
      <span><b>${d.name}</b><small>${d.text}</small></span>
    </button>`).join('');
  $('#setup-team').innerHTML = p.team.length
    ? p.team.map(id => `<button class="mini-mon" data-pokemon="${id}" title="Ver ficha">${spriteImg(id, '', false)}<b>${dex(id).name}</b><small>Nv ${pokemonLevel(id).level} · ${ATTACK_STYLES[attackStyle(id)].name}</small></button>`).join('')
      + Array.from({ length: TEAM_SIZE - p.team.length }, () => '<button class="mini-mon mini-empty" data-view="team" title="Añadir Pokémon">+</button>').join('')
    : '<button class="empty-team" data-view="team">Tu equipo está vacío. <b>Toca aquí para elegir Pokémon →</b></button>';
  renderSynergy($('#setup-synergy'));
  const fixed = ['daily', 'weekly'].includes(p.settings.mode);
  $('#launch-summary').innerHTML = `<b>${MODES[p.settings.mode].name}</b> · ${fixed ? 'Normal (fija en este modo)' : DIFFICULTIES[p.settings.difficulty].name} · ${p.team.length} Pokémon`;
  $('#start-button').disabled = !p.team.length;
}
