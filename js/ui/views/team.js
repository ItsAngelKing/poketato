/* ==========================================================================
   POKETATO · Pantalla de equipo
   ========================================================================== */
import { Sound } from '../../core/audio.js';
import { $, App } from '../../core/state.js';
import { TEAM_SIZE, TYPE_COLORS, TYPE_NAMES } from '../../data.js';
import { toast } from '../dialogs.js';
import { renderView } from '../nav.js';
import { dex, pad3, pokemonLevel, pokemonPower, rarityChip, renderSynergy, spriteImg, typeChips, typeName } from '../pokemon.js';
import { commit } from '../save.js';
import { renderTraining } from './training.js';
import { enableTeamDrag } from '../fx.js';

/* ---------------------------------------------------------------------------
   EQUIPO
   ------------------------------------------------------------------------ */
export function renderTeam() {
  const p = App.profile;
  const slots = [];
  for (let i = 0; i < TEAM_SIZE; i++) {
    const id = p.team[i];
    if (id) {
      const data = dex(id);
      slots.push(`<div class="team-slot filled" style="--type:${TYPE_COLORS[data.types[0]]}">
        <button class="slot-main" data-pokemon="${id}" aria-label="Ver ficha de ${data.name}">
          <span class="slot-index">${i + 1}</span>${spriteImg(id, '', false)}
          <b>${data.name}</b><small>Nv ${pokemonLevel(id).level} · ${typeName(data.types[0])}</small>
        </button>
        <button class="slot-remove" data-remove="${id}" aria-label="Quitar a ${data.name} del equipo" title="Quitar del equipo">×</button>
      </div>`);
    } else {
      slots.push(`<div class="team-slot empty"><span class="empty-plus">+</span><small>Hueco libre</small></div>`);
    }
  }
  $('#team-slots').innerHTML = slots.join('');
  renderSynergy($('#team-synergy'));
  renderTraining();

  const typeSelect = $('#type-filter');
  if (typeSelect.options.length <= 1) {
    Object.keys(TYPE_NAMES).forEach(t => typeSelect.add(new Option(TYPE_NAMES[t], t)));
  }
  const { search, type, sort } = App.filters;
  const query = search.trim().toLowerCase();
  const rarityOrder = { legendary: 0, rare: 1, uncommon: 2, common: 3 };
  let list = p.collection.filter(id => {
    const data = dex(id);
    if (type && !data.types.includes(type)) return false;
    if (!query) return true;
    return data.name.toLowerCase().includes(query) || pad3(id).includes(query.replace('#', '')) || data.types.some(t => typeName(t).toLowerCase().includes(query));
  });
  const sorters = {
    number: (a, b) => a - b,
    level: (a, b) => pokemonLevel(b).level - pokemonLevel(a).level || a - b,
    rarity: (a, b) => rarityOrder[dex(a).rarity] - rarityOrder[dex(b).rarity] || a - b,
    power: (a, b) => pokemonPower(b) - pokemonPower(a) || a - b,
    name: (a, b) => dex(a).name.localeCompare(dex(b).name)
  };
  list = list.sort(sorters[sort] || sorters.number);
  $('#collection-count').textContent = `${p.collection.length}`;
  $('#collection-empty').hidden = list.length > 0;
  const full = p.team.length >= TEAM_SIZE;
  const owned = new Set(p.collection);
  $('#collection-grid').innerHTML = list.map(id => {
    const data = dex(id);
    const inTeam = p.team.includes(id);
    const lvl = pokemonLevel(id);
    const canEvolve = data.evolvesTo.length && lvl.level >= data.evolveLevel && data.evolvesTo.some(t => !owned.has(t));
    return `<div class="mon-tile${inTeam ? ' in-team' : ''}" style="--type:${TYPE_COLORS[data.types[0]]}">
      <button class="mon-main" data-pokemon="${id}" aria-label="Ver ficha de ${data.name}">
        <span class="mon-top">${rarityChip(data.rarity)}<span class="mon-number">#${pad3(id)}</span></span>
        ${spriteImg(id)}
        <b>${data.name}</b>
        <span class="mon-types">${typeChips(data.types)}</span>
        <span class="mon-level">Nv ${lvl.level}${canEvolve ? ' · <em>¡Puede evolucionar!</em>' : ''}</span>
      </button>
      <button class="mon-toggle" data-toggle="${id}" ${!inTeam && full ? 'data-full="1"' : ''} aria-label="${inTeam ? 'Quitar del equipo' : 'Añadir al equipo'}" title="${inTeam ? 'Quitar del equipo' : full ? 'Equipo lleno: quita uno primero' : 'Añadir al equipo'}">${inTeam ? '✓' : '+'}</button>
    </div>`;
  }).join('');
  enableTeamDrag();
}

export function toggleTeam(id) {
  const team = App.profile.team;
  const index = team.indexOf(id);
  if (index >= 0) {
    team.splice(index, 1);
    toast(`${dex(id).name} ha vuelto a la caja.`);
  } else if (team.length >= TEAM_SIZE) {
    Sound.play('error');
    toast('Tu equipo ya tiene 6 Pokémon. Quita uno primero (botón ×).', 'warning');
    return false;
  } else {
    team.push(id);
    Sound.play('click');
    toast(`¡${dex(id).name} se une al equipo!`, 'success');
  }
  commit('team', { team });
  renderView();
  return true;
}

/* Equipo recomendado: los más poderosos, evitando repetir tipo principal cuando es posible. */
export function recommendedTeam() {
  const sorted = [...App.profile.collection].sort((a, b) => pokemonPower(b) - pokemonPower(a) || a - b);
  const team = [];
  const usedTypes = new Set();
  sorted.forEach(id => { if (team.length < TEAM_SIZE && !usedTypes.has(dex(id).types[0])) { team.push(id); usedTypes.add(dex(id).types[0]); } });
  sorted.forEach(id => { if (team.length < TEAM_SIZE && !team.includes(id)) team.push(id); });
  return team;
}
