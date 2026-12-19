/* ==========================================================================
   POKETATO · Modos especiales, objetos arriesgados y jefes
   ========================================================================== */
import { CHALLENGE_WAVES, META, POKEDEX, TEAM_SIZE, textHash } from '../data.js';
import { Sound } from '../core/audio.js';
import { $ } from '../core/state.js';
import { BOSS_IDS } from './core.js';
import { haptic } from './mobile.js';
import { dex, spriteImg } from '../ui/pokemon.js';
import { seeded } from './render/pixel.js';

/* Semilla del día: mapa, rivales, jefes y ofertas salen igual para todos.
   Cada uso tiene su propia "sal", así no depende de lo que hagas en la partida. */
export const rngFor = (run, salt) => (run.fixedSeed == null ? Math.random : seeded(run.fixedSeed ^ textHash(salt)));
export const pickFrom = (rng, list) => list[Math.floor(rng() * list.length)];
export const mod = (run, key, fallback = 1) => (run.rule && run.rule[key] != null ? run.rule[key] : fallback);
export const hasRelic = (run, id) => run.relics.includes(id);
export const teamMax = run => TEAM_SIZE + (hasRelic(run, 'backpack') ? 1 : 0);
export const maxWaves = run => (run.mode === 'challenge' ? CHALLENGE_WAVES : run.mode === 'weekly' ? META.weeklyWaves : Infinity);

/* Objetos arriesgados: aparecen a veces en la tienda; ventaja grande con un precio */
export const RELICS = [
  { id: 'glass',    icon: '◇', name: 'Cañón de cristal', text: '+40 % de daño del equipo, pero −30 PS máximos.', cost: 30 },
  { id: 'backpack', icon: '▣', name: 'Mochila grande',   text: '+1 hueco en el equipo (7), pero −20 % de PS máximos.', cost: 35 },
  { id: 'amulet',   icon: '¤', name: 'Amuleto de MP',    text: '+35 % de MP, pero tu equipo pega un 10 % menos.', cost: 25 },
  { id: 'boots',    icon: '»', name: 'Botas rápidas',    text: '+25 % de velocidad, pero recibes un 20 % más de daño.', cost: 25 },
  { id: 'fury',     icon: '✹', name: 'Furia',            text: '+30 % de cadencia, pero pierdes 1 PS por segundo en combate.', cost: 30 }
];
export const relicCost = (relic, wave) => Math.round(relic.cost * (1 + wave * 0.07));
export function applyRelic(run, id) {
  const player = run.player;
  if (id === 'glass') { player.maxHp = Math.max(20, player.maxHp - 30); }
  if (id === 'backpack') { player.maxHp = Math.max(20, Math.round(player.maxHp * 0.8)); }
  if (id === 'boots') player.speed *= 1.25;
  player.hp = Math.min(player.hp, player.maxHp);
}

/* Jefes con personalidad según su tipo */
export const BOSS_STYLES = {
  charge: { name: 'Embestida', hint: 'Se para, brilla y carga hacia ti. ¡Apártate cuando brille!' },
  summon: { name: 'Llamada', hint: 'Llama a otros Pokémon cada pocos segundos. Acaba rápido con él.' },
  spiral: { name: 'Espiral', hint: 'Lanza espirales de disparos. Busca los huecos entre ellos.' }
};
export function bossStyle(id) {
  const t = dex(id).types;
  if (t.some(x => ['ground', 'rock', 'fighting', 'normal', 'dragon', 'steel'].includes(x))) return 'charge';
  if (t.some(x => ['poison', 'bug', 'ghost', 'grass', 'dark'].includes(x))) return 'summon';
  return 'spiral';
}
export function chooseBoss(run, wave) {
  const options = BOSS_IDS[wave] || POKEDEX.filter(d => d.rarity === 'legendary' || d.stage === 'f').map(d => d.id);
  return pickFrom(rngFor(run, `boss:${wave}`), options);
}

/* Gran momento: fusión o evolución en la tienda */
export function celebrate(m, text) {
  const box = document.createElement('div');
  box.className = `celebrate${m.shiny ? ' is-shiny' : ''}`;
  box.innerHTML = `<div class="celebrate-card" style="--type:${m.color}">${spriteImg(m.id, m.shiny ? 'shiny' : '', false)}<b></b><small>${m.stars ? '★'.repeat(m.stars) : m.data.name}</small></div>`;
  box.querySelector('b').textContent = text;
  $('#shop-overlay').append(box);
  Sound.play('rare');
  haptic([30, 40, 60, 40, 120]);
  setTimeout(() => box.remove(), 1700);
}

