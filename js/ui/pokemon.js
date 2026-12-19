/* ==========================================================================
   POKETATO · Utilidades de Pokémon
   ========================================================================== */
import { App } from '../core/state.js';
import { LINE_TRAINING, POKEDEX, RARITIES, SPRITES, TYPE_ATTACK, TYPE_CHART, TYPE_COLORS, TYPE_NAMES, lineRoot } from '../data.js';
import { Meta } from './meta.js';

/* ---------------------------------------------------------------------------
   Utilidades de Pokémon
   ------------------------------------------------------------------------ */
export const dex = id => POKEDEX[id - 1];
export const pad3 = id => String(id).padStart(3, '0');
export const spriteUrl = id => SPRITES.menu(id);
export const typeName = type => TYPE_NAMES[type] || type;
export const attackStyle = id => TYPE_ATTACK[dex(id).types[0]] || 'bolt';

export function spriteImg(id, className = '', lazy = true) {
  const data = dex(id);
  const shiny = Meta.isShiny(id) ? ' shiny' : '';
  return `<img class="sprite${shiny} ${className}" src="${spriteUrl(id)}" alt="${data.name}${shiny ? ' (variocolor)' : ''}" ${lazy ? 'loading="lazy"' : ''} onerror="this.classList.add('sprite-missing')" />`;
}
export function typeChips(types) {
  return types.map(t => `<span class="type-chip" style="--type:${TYPE_COLORS[t]}">${typeName(t)}</span>`).join('');
}
export function rarityChip(rarity) {
  return `<span class="rarity-chip rarity-${rarity}">${RARITIES[rarity].name}</span>`;
}

export function pokemonLevel(id) {
  return App.profile.levels[id] || { level: 1, xp: 0 };
}
export const xpForLevel = level => 10 + level * 6;

/* Poder: valor orientativo que combina rareza y nivel permanente. */
export function pokemonPower(id, level = pokemonLevel(id).level) {
  return Math.round(100 * RARITIES[dex(id).rarity].power * (1 + (level - 1) * 0.04) * (1 + lineRank(id) * LINE_TRAINING.step));
}

/* Multiplicador de tipo de un ataque contra los tipos del defensor. */
export function effectiveness(attackType, defenderTypes) {
  const chart = TYPE_CHART[attackType];
  if (!chart) return 1;
  let mult = 1;
  defenderTypes.forEach(t => {
    if (chart[0].includes(t)) mult *= 2;
    else if (chart[1].includes(t)) mult *= 0.5;
  });
  if (mult >= 2) return 1.6;
  if (mult < 1) return 0.7;
  return 1;
}

export function synergyInfo(team = App.profile.team) {
  const counts = new Map();
  team.forEach(id => dex(id).types.forEach(t => counts.set(t, (counts.get(t) || 0) + 1)));
  const [type, count] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] || [null, 0];
  const bonus = count >= 2 ? (count - 1) * 0.06 : 0;
  const covered = new Set();
  team.forEach(id => {
    const chart = TYPE_CHART[dex(id).types[0]];
    if (chart) chart[0].forEach(t => covered.add(t));
  });
  return { type, count, bonus, coverage: covered.size };
}

export function renderSynergy(target, team = App.profile.team) {
  const info = synergyInfo(team);
  if (!team.length) { target.innerHTML = '<span class="synergy-icon">!</span><span><b>Tu equipo está vacío</b><small>Añade al menos un Pokémon para poder jugar.</small></span>'; target.className = 'synergy synergy-warning'; return; }
  const synergyText = info.count >= 2
    ? `<b>Sinergia ${typeName(info.type)} ×${info.count}</b><small>+${Math.round(info.bonus * 100)} % de daño para todo el equipo</small>`
    : '<b>Sin sinergia</b><small>Junta 2 o más Pokémon del mismo tipo para ganar daño extra.</small>';
  target.className = `synergy${info.count >= 2 ? ' synergy-active' : ''}`;
  target.innerHTML = `<span class="synergy-icon">✳</span><span>${synergyText}</span><span class="synergy-coverage"><b>${info.coverage}</b><small>tipos cubiertos<br />con súper eficaz</small></span>`;
}

export function formatTime(seconds) {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
export const fmt = n => Math.round(n).toLocaleString('es');
/* Fecha local (no UTC): la recompensa diaria se renueva a la medianoche del jugador. */
/* Fecha de hoy en Madrid (AAAA-MM-DD), igual que el servidor, para la recompensa diaria */
export const todayKey = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

export const lineRank = id => (App.profile && App.profile.training && App.profile.training.lines[lineRoot(id)]) || 0;
