/* ==========================================================================
   POKETATO · Ficha de Pokémon
   ========================================================================== */
import { $, App } from '../../core/state.js';
import { ATTACK_STYLES, EVOLVES_FROM, MAX_POKEMON_LEVEL, TEAM_SIZE, TYPE_CHART, TYPE_COLORS, allyStats } from '../../data.js';
import { openModal } from '../dialogs.js';
import { attackStyle, dex, lineRank, pad3, pokemonLevel, pokemonPower, rarityChip, spriteImg, typeChips, xpForLevel } from '../pokemon.js';
import { toggleTeam } from './team.js';
import { renderMonTraining } from './training.js';
import { tagPokemonCry } from '../fx.js';

/* ---------------------------------------------------------------------------
   FICHA DE POKÉMON
   ------------------------------------------------------------------------ */
export function openPokemon(id) {
  const p = App.profile;
  const data = dex(id);
  const owned = p.collection.includes(id);
  const lvl = pokemonLevel(id);
  const style = ATTACK_STYLES[attackStyle(id)];
  $('#pm-sprite').innerHTML = spriteImg(id, '', false);
  $('#pm-sprite').style.setProperty('--type', TYPE_COLORS[data.types[0]]);
  $('#pm-number').textContent = `N.º ${pad3(id)} · ${owned ? 'EN TU CAJA' : 'NO REGISTRADO'}`;
  $('#pm-name').textContent = data.name;
  $('#pm-tags').innerHTML = rarityChip(data.rarity) + typeChips(data.types);
  const maxed = lvl.level >= MAX_POKEMON_LEVEL;
  $('#pm-level').textContent = `Nivel ${lvl.level}${maxed ? ' (máx.)' : ''}`;
  $('#pm-xp').style.width = maxed ? '100%' : `${(lvl.xp / xpForLevel(lvl.level)) * 100}%`;
  $('#pm-xp-text').textContent = maxed ? 'Nivel máximo' : `${lvl.xp} / ${xpForLevel(lvl.level)} EXP`;
  $('#pm-stats').innerHTML = `
    <div><dt>Poder</dt><dd>${pokemonPower(id)}</dd></div>
    <div><dt>Daño</dt><dd>${allyStats(id, lvl.level, undefined, lineRank(id)).damage.toFixed(1).replace('.', ',')} por golpe</dd></div>
    <div><dt>Ataque</dt><dd>${style.name}</dd></div>
    <div><dt>Efecto</dt><dd>${style.text}</dd></div>`;
  renderMonTraining(id, owned);
  const strong = TYPE_CHART[data.types[0]][0];
  $('#pm-matchups').innerHTML = `<small>Súper eficaz contra</small><div>${strong.length ? typeChips(strong) : '<span class="muted">Ningún tipo en especial</span>'}</div>`;

  const evolve = $('#pm-evolve');
  evolve.innerHTML = '';
  if (owned && data.evolvesTo.length) {
    const ready = lvl.level >= data.evolveLevel;
    const options = data.evolvesTo.map(target => {
      const already = p.collection.includes(target);
      return `<button class="btn ${ready && !already ? 'btn-dark' : 'btn-light'} btn-small" data-evolve="${id}:${target}" ${!ready || already ? 'disabled' : ''}>${spriteImg(target, 'evo-sprite', false)} ${already ? `${dex(target).name} (ya registrado)` : `Evolucionar a ${dex(target).name}`}</button>`;
    }).join('');
    evolve.innerHTML = `<small>${ready ? '¡Listo para evolucionar! Conservarás también a ' + data.name + '.' : `Evoluciona al nivel ${data.evolveLevel} (faltan ${data.evolveLevel - lvl.level}). Sube de nivel jugando con él en el equipo.`}</small><div>${options}</div>`;
  } else if (owned && EVOLVES_FROM[id]) {
    evolve.innerHTML = `<small>Evoluciona de ${dex(EVOLVES_FROM[id]).name}.</small>`;
  }

  const button = $('#pm-team-button');
  const inTeam = p.team.includes(id);
  button.hidden = !owned;
  button.textContent = inTeam ? 'Quitar del equipo' : p.team.length >= TEAM_SIZE ? 'Equipo lleno (quita uno primero)' : 'Añadir al equipo';
  button.className = `btn ${inTeam ? 'btn-light' : 'btn-primary'} btn-block`;
  button.disabled = !inTeam && p.team.length >= TEAM_SIZE;
  button.onclick = () => { if (toggleTeam(id)) openPokemon(id); };
  openModal('pokemon-modal');
  tagPokemonCry(id);
}
