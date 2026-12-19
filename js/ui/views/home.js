/* ==========================================================================
   POKETATO · Pantalla de inicio
   ========================================================================== */
import { $, App } from '../../core/state.js';
import { ACHIEVEMENTS, ARENAS, DEX_SIZE, DIFFICULTIES, GACHA_COST, MODES, TEAM_SIZE, TIPS } from '../../data.js';
import { Meta } from '../meta.js';
import { fmt, pokemonLevel, spriteImg } from '../pokemon.js';
import { renderTerrain } from '../terrain.js';
import { tagHeroCries } from '../fx.js';

/* ---------------------------------------------------------------------------
   INICIO
   ------------------------------------------------------------------------ */
export function nextGoal() {
  const p = App.profile;
  const pending = ACHIEVEMENTS.filter(a => !p.achievements.includes(a.id));
  if (!pending.length) return null;
  const progressOf = a => {
    const table = {
      'first-run': [p.stats.runs, 1], 'wave-5': [p.bestWave, 5], 'wave-10': [p.bestWave, 10], 'challenge': [p.stats.wins, 1], 'wave-30': [p.bestWave, 30],
      'kills-100': [p.stats.kills, 100], 'kills-1000': [p.stats.kills, 1000], 'bosses-3': [p.stats.bosses, 3], 'dex-20': [p.collection.length, 20], 'dex-75': [p.collection.length, 75],
      'dex-151': [p.collection.length, DEX_SIZE], 'legendary': [0, 1], 'evolve': [p.stats.evolutions, 1], 'level-20': [Math.max(1, ...Object.values(p.levels).map(l => l.level)), 20], 'full-team': [p.stats.synergy, 3]
    };
    const [value, goal] = table[a.id] || [0, 1];
    return { value: Math.min(value, goal), goal };
  };
  return pending.map(a => ({ a, ...progressOf(a) })).sort((x, y) => (y.value / y.goal) - (x.value / x.goal))[0];
}

export function statTiles(items) {
  return items.map(([label, value, hint]) => `<div class="stat"><small>${label}</small><b>${value}</b>${hint ? `<span>${hint}</span>` : ''}</div>`).join('');
}

export function renderHome() {
  const p = App.profile;
  $('#hero-greeting').textContent = `HOLA, ${App.displayName.toUpperCase()}`;
  $('#hero-meta').innerHTML = `Modo <b>${MODES[p.settings.mode].name}</b> · Dificultad <b>${DIFFICULTIES[p.settings.difficulty].name}</b> · ${p.team.length} Pokémon`;
  $('#hero-party').innerHTML = p.team.map((id, i) => `<div class="hero-mon" style="--i:${i}">${spriteImg(id, '', false)}<span>Nv ${pokemonLevel(id).level}</span></div>`).join('');
  const hero = $('#hero');
  if (!hero.dataset.arena) {
    const keys = Object.keys(ARENAS);
    hero.dataset.arena = keys[Math.floor(Math.random() * keys.length)];
  }
  renderTerrain($('#hero-tiles'), hero.dataset.arena);

  $('#home-stats').innerHTML = statTiles([
    ['MEJOR OLEADA', p.bestWave, p.stats.wins ? `${p.stats.wins} reto(s) completado(s)` : 'Récord personal'],
    ['POKÉDEX', `${p.collection.length}<i>/${DEX_SIZE}</i>`, `${Math.round(p.collection.length / DEX_SIZE * 100)} % completada`],
    ['FICHAS', fmt(p.coins), p.coins >= GACHA_COST ? '¡Puedes invocar!' : `Faltan ${GACHA_COST - p.coins} para invocar`],
    ['PARTIDAS', p.stats.runs, `${fmt(p.stats.kills)} rivales derrotados`]
  ]);

  Meta.renderDaily();
  Meta.renderMissions();

  const goal = nextGoal();
  if (goal) {
    $('#goal-title').textContent = `${goal.a.icon} ${goal.a.name}`;
    $('#goal-copy').textContent = goal.a.text;
    $('#goal-fill').style.width = `${(goal.value / goal.goal) * 100}%`;
    $('#goal-meta').textContent = `${fmt(goal.value)} / ${fmt(goal.goal)} · Recompensa: ${goal.a.reward} fichas`;
  } else {
    $('#goal-title').textContent = '★ ¡Todo completado!';
    $('#goal-copy').textContent = 'Has conseguido todos los logros. Eres una leyenda.';
    $('#goal-fill').style.width = '100%';
    $('#goal-meta').textContent = '';
  }
  $('#tip-copy').textContent = TIPS[App.tipIndex % TIPS.length];
  $('#shortcut-team').textContent = p.team.length ? `${p.team.length} de ${TEAM_SIZE} Pokémon elegidos` : '¡Tu equipo está vacío!';
  $('#shortcut-gacha').textContent = p.collection.length >= DEX_SIZE ? '¡Pokédex completa!' : `Tienes ${fmt(p.coins)} fichas · cuesta ${GACHA_COST}`;
  $('#shortcut-dex').textContent = `${p.collection.length} / ${DEX_SIZE} registrados · ${p.achievements.length} logros`;
  tagHeroCries();
}
