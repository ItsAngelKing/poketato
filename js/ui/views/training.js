/* ==========================================================================
   POKETATO · Entrenamiento permanente
   ========================================================================== */
import { Sound } from '../../core/audio.js';
import { $, App } from '../../core/state.js';
import { LINE_TRAINING, lineMembers, lineRoot, lineTrainingCost } from '../../data.js';
import { closeModal, toast } from '../dialogs.js';
import { renderHeader } from '../header.js';
import { renderView } from '../nav.js';
import { dex, fmt, pokemonLevel, spriteImg } from '../pokemon.js';
import { checkAchievements, commit } from '../save.js';
import { showReveal } from './gacha.js';

/* ---------------------------------------------------------------------------
   ENTRENAMIENTO PERMANENTE (fichas)
   ------------------------------------------------------------------------ */
export function trainButton({ action, icon, name, now, next, rank, max, cost }) {
  const maxed = rank >= max;
  const afford = App.profile.coins >= cost;
  const pips = Array.from({ length: max }, (_, i) => `<i class="${i < rank ? 'on' : ''}"></i>`).join('');
  return `<button class="train-item${maxed ? ' maxed' : ''}" data-train="${action}" ${maxed || !afford ? 'disabled' : ''}>
    <span class="train-icon">${icon}</span>
    <span class="train-text"><b>${name}</b><small>${maxed ? now : `${now} → <em>${next}</em>`}</small><span class="train-pips">${pips}</span></span>
    <span class="train-cost">${maxed ? 'MÁX.' : `✦ ${fmt(cost)}`}</span>
  </button>`;
}
/* Líneas evolutivas que tienes (al menos un Pokémon registrado) */
export function ownedLines() {
  const roots = new Set(App.profile.collection.map(lineRoot));
  return [...roots].sort((a, b) => a - b);
}
export function lineButton(root) {
  const p = App.profile, rank = p.training.lines[root] || 0, step = LINE_TRAINING.step * 100;
  const members = lineMembers(root);
  const name = members.map(id => dex(id).name).join(' → ');
  return trainButton({ action: `l:${root}`, icon: '✹', name: `Daño · ${dex(root).name}${members.length > 1 ? ` (línea de ${members.length})` : ''}`,
    now: rank ? `+${rank * step} % de daño` : 'Sin entrenar', next: `+${(rank + 1) * step} % de daño`, rank, max: LINE_TRAINING.max, cost: lineTrainingCost(root, rank) })
    .replace('<span class="train-icon">✹</span>', `<span class="train-icon train-line" title="${name}">${members.slice(0, 3).map(id => spriteImg(id, '', false)).join('')}</span>`);
}
export function renderTraining() {
  const grid = $('#training-grid');
  if (!grid) return;
  $('#training-coins').textContent = fmt(App.profile.coins);
  /* Primero las líneas de tu equipo */
  const teamRoots = new Set(App.profile.team.map(lineRoot));
  const roots = ownedLines().sort((a, b) => Number(teamRoots.has(b)) - Number(teamRoots.has(a)));
  grid.innerHTML = roots.map(lineButton).join('');
}
export function renderMonTraining(id, owned) {
  const box = $('#pm-train');
  if (!box) return;
  if (!owned) { box.innerHTML = ''; return; }
  const root = lineRoot(id);
  box.innerHTML = `<small>Entrenamiento de toda la línea (${lineMembers(root).map(i => dex(i).name).join(', ')}) · tienes ✦ ${fmt(App.profile.coins)}</small>` + lineButton(root);
}
export function buyTraining(action) {
  const p = App.profile;
  const root = Number(action.split(':')[1]);
  if (!p.collection.some(id => lineRoot(id) === root)) return;
  const rank = p.training.lines[root] || 0;
  if (rank >= LINE_TRAINING.max) return;
  const cost = lineTrainingCost(root, rank);
  if (p.coins < cost) { Sound.play('error'); return toast(`Necesitas ${fmt(cost)} fichas.`, 'warning'); }
  p.coins -= cost;
  p.training.lines[root] = rank + 1;
  commit('train', { root });
  renderHeader();
  Sound.play('level');
  toast(`Daño de la línea de ${dex(root).name}: rango ${rank + 1}/${LINE_TRAINING.max}.`, 'success');
  renderTraining();
  const open = $('#pokemon-modal');
  if (open && !open.hidden) renderMonTraining(root, true);
}

export function evolvePokemon(fromId, toId) {
  const p = App.profile;
  const data = dex(fromId);
  if (!p.collection.includes(fromId) || p.collection.includes(toId) || pokemonLevel(fromId).level < data.evolveLevel) return;
  p.collection.push(toId);
  p.levels[toId] = { level: pokemonLevel(fromId).level, xp: 0 };
  const teamIndex = p.team.indexOf(fromId);
  if (teamIndex >= 0) p.team[teamIndex] = toId;
  p.stats.evolutions++;
  commit('evolve', { from: fromId, to: toId });
  Sound.play('rare');
  closeModal('pokemon-modal');
  showReveal([toId], { kicker: 'EVOLUCIÓN', title: `¡${data.name} evolucionó!`, note: teamIndex >= 0 ? `${dex(toId).name} ocupa su lugar en el equipo. ${data.name} sigue en tu caja.` : `${data.name} sigue en tu caja.` });
  checkAchievements();
  renderView();
}
