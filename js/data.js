/* ==========================================================================
   POKETATO · Datos estáticos del juego
   Pokédex de Kanto integrada (no depende de la red para nombres ni tipos),
   tabla de tipos, mejoras, logros y constantes de equilibrio.
   ========================================================================== */

const SAVE_KEY = 'poketato-save-v1';
const ACCOUNTS_KEY = 'poketato-accounts-v1';
const LAST_USER_KEY = 'poketato-last-user';
const ADMIN_USERNAME = 'its_angel_king';
const ADMIN_DISPLAY = 'Its_Angel_King';
const GUEST_ID = '__guest';

const STARTERS = [1, 4, 7, 25, 39, 133];
const TEAM_SIZE = 6;
/* Economía (fichas). Una partida Normal completa (20 oleadas) da ~750 fichas;
   una derrota en la oleada 8, ~180. Invocar sigue siendo el gasto principal,
   y las mejoras permanentes son el sumidero a largo plazo. */
const GACHA_COST = 120;
const GACHA_MULTI = 5;
const GACHA_MULTI_COST = 540;
const MAX_POKEMON_LEVEL = 30;
const CHALLENGE_WAVES = 20;
const DAILY_REWARD = 80;
const WAVE_COINS = wave => Math.min(40, 8 + wave * 1.2);   // por oleada superada (con tope para Sin límite)
const END_COINS = { victory: 200, perWave: 4 };

const ARENAS = {
  forest: { name: 'Bosque Verde', short: 'BOSQUE', features: ['grass', 'flower', 'bush', 'leaf'] },
  beach:  { name: 'Playa Celeste', short: 'PLAYA', features: ['shell', 'pebble', 'tide'] },
  cave:   { name: 'Cueva Diglett', short: 'CUEVA', features: ['rock', 'crystal', 'moss'] }
};

const DIFFICULTIES = {
  easy:   { name: 'Fácil',   hp: 0.75, speed: 0.85, damage: 0.6, reward: 0.8, text: 'Rivales lentos. Ideal para aprender.' },
  normal: { name: 'Normal',  hp: 1,    speed: 1,    damage: 1,   reward: 1,   text: 'La experiencia equilibrada.' },
  hard:   { name: 'Difícil', hp: 1.45, speed: 1.15, damage: 1.35, reward: 1.5, text: 'Rivales duros. +50 % de fichas.' }
};

const MODES = {
  challenge: { name: 'Reto', icon: '◷', text: `Supera ${CHALLENGE_WAVES} oleadas y derrota al jefe final.` },
  endless:   { name: 'Sin límite', icon: '∞', text: 'Sobrevive todo lo que puedas. Sin final.' }
};

/* ---------------------------------------------------------------------------
   EQUILIBRIO POR RAREZA
   Aliados: los raros pegan más fuerte y más rápido, pero mejorarlos con MP
   cuesta más. Así un común bien mejorado sigue siendo útil.
   Rivales: los raros aguantan y golpean más, y sueltan más MP.
   ------------------------------------------------------------------------ */
const RARITIES = {
  common:    { name: 'Común',      weight: 55, color: '#7d8a80', power: 1.00, rate: 1.00, range: 1.00, cost: 0.70, costLabel: 'Barato',
               enemyHp: 1.00, enemyDamage: 1.00, enemySpeed: 1.00, enemyMp: 1, enemySize: 0 },
  uncommon:  { name: 'Poco común', weight: 28, color: '#3f8f6b', power: 1.22, rate: 1.06, range: 1.05, cost: 0.90, costLabel: 'Normal',
               enemyHp: 1.40, enemyDamage: 1.15, enemySpeed: 0.97, enemyMp: 2, enemySize: 2 },
  rare:      { name: 'Raro',       weight: 14, color: '#4a6fd1', power: 1.50, rate: 1.12, range: 1.10, cost: 1.20, costLabel: 'Caro',
               enemyHp: 2.00, enemyDamage: 1.30, enemySpeed: 0.93, enemyMp: 4, enemySize: 5 },
  legendary: { name: 'Legendario', weight: 3,  color: '#c48a12', power: 1.90, rate: 1.20, range: 1.20, cost: 1.60, costLabel: 'Muy caro',
               enemyHp: 2.80, enemyDamage: 1.50, enemySpeed: 0.90, enemyMp: 8, enemySize: 8 }
};

/* Sprites de la partida: pixel art animado de Pokémon Negro/Blanco (los de Showdown
   eran modelos 3D renderizados), con la imagen fija de la misma generación de reserva. */
const SPRITE_BASE = 'https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon';
const SPRITES = {
  anim: id => `${SPRITE_BASE}/versions/generation-v/black-white/animated/${id}.gif`,
  still: id => `${SPRITE_BASE}/versions/generation-v/black-white/${id}.png`
};

const TYPE_NAMES = {normal:'Normal',fire:'Fuego',water:'Agua',electric:'Eléctrico',grass:'Planta',ice:'Hielo',fighting:'Lucha',poison:'Veneno',ground:'Tierra',flying:'Volador',psychic:'Psíquico',bug:'Bicho',rock:'Roca',ghost:'Fantasma',dragon:'Dragón',dark:'Siniestro',steel:'Acero',fairy:'Hada'};
const TYPE_COLORS = {normal:'#a8a77a',fire:'#ee8130',water:'#6390f0',electric:'#e9c21b',grass:'#7ac74c',ice:'#79cfcb',fighting:'#c22e28',poison:'#a33ea1',ground:'#d9b151',flying:'#a98ff3',psychic:'#f95587',bug:'#a6b91a',rock:'#b6a136',ghost:'#735797',dragon:'#6f35fc',dark:'#705746',steel:'#9f9fbd',fairy:'#d685ad'};

/* Estilo de ataque según el tipo principal del Pokémon. */
/* Cada estilo tiene números base y una "Técnica" que se mejora con MP. */
const ATTACK_STYLES = {
  bolt:   { name: 'Disparo',    text: 'Proyectil rápido a un objetivo.',         cooldown: 0.85, damage: 3.0, speed: 430, radius: 5,
            tech: 'Ráfaga',      techText: r => `${r * 20} % de probabilidad de disparar dos veces` },
  pierce: { name: 'Perforante', text: 'Atraviesa a varios rivales en línea.',    cooldown: 1.10, damage: 2.7, speed: 470, radius: 6, pierce: 2,
            tech: 'Perforación', techText: r => `Atraviesa ${2 + r} rivales` },
  chain:  { name: 'Cadena',     text: 'Salta a rivales cercanos.',               cooldown: 1.25, damage: 2.5, speed: 520, radius: 4, jumps: 2,
            tech: 'Conducción',  techText: r => `Salta a ${2 + r} rivales más` },
  splash: { name: 'Explosión',  text: 'Daño en área al impactar.',               cooldown: 1.35, damage: 3.3, speed: 340, radius: 7, area: 60,
            tech: 'Onda expansiva', techText: r => `Área ${Math.round(60 * (1 + r * 0.18))} px` },
  slow:   { name: 'Ralentiza',  text: 'Frena al objetivo durante un momento.',   cooldown: 1.00, damage: 2.6, speed: 390, radius: 5, slow: 1.5,
            tech: 'Congelación', techText: r => `Frena ${(1.5 + r * 0.4).toFixed(1)} s y un ${40 + r * 6} %` },
  aura:   { name: 'Onda',       text: 'Pulso de daño alrededor del entrenador.', cooldown: 1.75, damage: 2.4, area: 95,
            tech: 'Resonancia',  techText: r => `Radio ${Math.round(95 * (1 + r * 0.14))} px` }
};

/* Líneas de mejora de cada Pokémon en el Centro Pokémon (entre oleadas). */
const POKEMON_TRACKS = [
  { id: 'power', icon: '✹', name: 'Daño',      max: 10, base: 10, text: '+18 % de daño en esta partida' },
  { id: 'speed', icon: '➤', name: 'Velocidad', max: 8,  base: 12, text: '+12 % de cadencia' },
  { id: 'tech',  icon: '✦', name: 'Técnica',   max: 5,  base: 18, text: 'Mejora su estilo de ataque' }
];
const trackCost = (track, rarity, rank) => Math.round(track.base * RARITIES[rarity].cost * (rank + 1) * (1 + rank * 0.15));

/* Estadísticas de un aliado según rareza, nivel permanente y mejoras de la partida. */
function allyStats(id, permLevel = 1, ranks = { power: 0, speed: 0, tech: 0 }, trained = lineRank(id)) {
  const data = POKEDEX[id - 1];
  const rarity = RARITIES[data.rarity];
  const style = ATTACK_STYLES[TYPE_ATTACK[data.types[0]] || 'bolt'];
  const damage = style.damage * rarity.power * (1 + (permLevel - 1) * 0.04) * (1 + trained * LINE_TRAINING.step) * (1 + ranks.power * 0.18);
  const cooldown = style.cooldown / (rarity.rate * (1 + ranks.speed * 0.12));
  return { damage, cooldown, dps: damage / cooldown, range: 320 * rarity.range };
}
const TYPE_ATTACK = {
  normal:'bolt', flying:'bolt', fairy:'bolt', dark:'bolt',
  water:'pierce', dragon:'pierce', steel:'pierce',
  electric:'chain', psychic:'chain',
  fire:'splash', rock:'splash', ground:'splash',
  ice:'slow', grass:'slow', bug:'slow',
  fighting:'aura', poison:'aura', ghost:'aura'
};

/* Tabla de tipos ofensiva: [súper eficaz], [poco eficaz]. Inmunidades = poco eficaz (más amable). */
const TYPE_CHART = {
  normal:   [[], ['rock','steel','ghost']],
  fire:     [['grass','ice','bug','steel'], ['fire','water','rock','dragon']],
  water:    [['fire','ground','rock'], ['water','grass','dragon']],
  electric: [['water','flying'], ['electric','grass','dragon','ground']],
  grass:    [['water','ground','rock'], ['fire','grass','poison','flying','bug','dragon','steel']],
  ice:      [['grass','ground','flying','dragon'], ['fire','water','ice','steel']],
  fighting: [['normal','ice','rock','dark','steel'], ['poison','flying','psychic','bug','fairy','ghost']],
  poison:   [['grass','fairy'], ['poison','ground','rock','ghost','steel']],
  ground:   [['fire','electric','poison','rock','steel'], ['grass','bug','flying']],
  flying:   [['grass','fighting','bug'], ['electric','rock','steel']],
  psychic:  [['fighting','poison'], ['psychic','steel','dark']],
  bug:      [['grass','psychic','dark'], ['fire','fighting','poison','flying','ghost','steel','fairy']],
  rock:     [['fire','ice','flying','bug'], ['fighting','ground','steel']],
  ghost:    [['psychic','ghost'], ['dark','normal']],
  dragon:   [['dragon'], ['steel','fairy']],
  dark:     [['psychic','ghost'], ['fighting','dark','fairy']],
  steel:    [['ice','rock','fairy'], ['fire','water','electric','steel']],
  fairy:    [['fighting','dragon','dark'], ['fire','poison','steel']]
};

/* Pokédex de Kanto: nombre|tipos|etapa (b = básico, m = intermedio, f = final, s = sin evolución, l = legendario). */
const DEX_RAW = 'bulbasaur|grass,poison|b;ivysaur|grass,poison|m;venusaur|grass,poison|f;charmander|fire|b;charmeleon|fire|m;charizard|fire,flying|f;squirtle|water|b;wartortle|water|m;blastoise|water|f;caterpie|bug|b;metapod|bug|m;butterfree|bug,flying|f;weedle|bug,poison|b;kakuna|bug,poison|m;beedrill|bug,poison|f;pidgey|normal,flying|b;pidgeotto|normal,flying|m;pidgeot|normal,flying|f;rattata|normal|b;raticate|normal|f;spearow|normal,flying|b;fearow|normal,flying|f;ekans|poison|b;arbok|poison|f;pikachu|electric|b;raichu|electric|f;sandshrew|ground|b;sandslash|ground|f;nidoran-f|poison|b;nidorina|poison|m;nidoqueen|poison,ground|f;nidoran-m|poison|b;nidorino|poison|m;nidoking|poison,ground|f;clefairy|fairy|b;clefable|fairy|f;vulpix|fire|b;ninetales|fire|f;jigglypuff|normal,fairy|b;wigglytuff|normal,fairy|f;zubat|poison,flying|b;golbat|poison,flying|f;oddish|grass,poison|b;gloom|grass,poison|m;vileplume|grass,poison|f;paras|bug,grass|b;parasect|bug,grass|f;venonat|bug,poison|b;venomoth|bug,poison|f;diglett|ground|b;dugtrio|ground|f;meowth|normal|b;persian|normal|f;psyduck|water|b;golduck|water|f;mankey|fighting|b;primeape|fighting|f;growlithe|fire|b;arcanine|fire|f;poliwag|water|b;poliwhirl|water|m;poliwrath|water,fighting|f;abra|psychic|b;kadabra|psychic|m;alakazam|psychic|f;machop|fighting|b;machoke|fighting|m;machamp|fighting|f;bellsprout|grass,poison|b;weepinbell|grass,poison|m;victreebel|grass,poison|f;tentacool|water,poison|b;tentacruel|water,poison|f;geodude|rock,ground|b;graveler|rock,ground|m;golem|rock,ground|f;ponyta|fire|b;rapidash|fire|f;slowpoke|water,psychic|b;slowbro|water,psychic|f;magnemite|electric,steel|b;magneton|electric,steel|f;farfetchd|normal,flying|s;doduo|normal,flying|b;dodrio|normal,flying|f;seel|water|b;dewgong|water,ice|f;grimer|poison|b;muk|poison|f;shellder|water|b;cloyster|water,ice|f;gastly|ghost,poison|b;haunter|ghost,poison|m;gengar|ghost,poison|f;onix|rock,ground|s;drowzee|psychic|b;hypno|psychic|f;krabby|water|b;kingler|water|f;voltorb|electric|b;electrode|electric|f;exeggcute|grass,psychic|b;exeggutor|grass,psychic|f;cubone|ground|b;marowak|ground|f;hitmonlee|fighting|s;hitmonchan|fighting|s;lickitung|normal|s;koffing|poison|b;weezing|poison|f;rhyhorn|ground,rock|b;rhydon|ground,rock|f;chansey|normal|s;tangela|grass|s;kangaskhan|normal|s;horsea|water|b;seadra|water|f;goldeen|water|b;seaking|water|f;staryu|water|b;starmie|water,psychic|f;mr-mime|psychic,fairy|s;scyther|bug,flying|s;jynx|ice,psychic|s;electabuzz|electric|s;magmar|fire|s;pinsir|bug|s;tauros|normal|s;magikarp|water|b;gyarados|water,flying|f;lapras|water,ice|s;ditto|normal|s;eevee|normal|b;vaporeon|water|f;jolteon|electric|f;flareon|fire|f;porygon|normal|s;omanyte|rock,water|b;omastar|rock,water|f;kabuto|rock,water|b;kabutops|rock,water|f;aerodactyl|rock,flying|s;snorlax|normal|s;articuno|ice,flying|l;zapdos|electric,flying|l;moltres|fire,flying|l;dratini|dragon|b;dragonair|dragon|m;dragonite|dragon,flying|f;mewtwo|psychic|l;mew|psychic|l';

const SPECIAL_NAMES = { 'nidoran-f': 'Nidoran♀', 'nidoran-m': 'Nidoran♂', 'mr-mime': 'Mr. Mime', farfetchd: "Farfetch'd" };
const STAGE_RARITY = { b: 'common', s: 'uncommon', m: 'uncommon', f: 'rare', l: 'legendary' };
const EVOLVE_LEVEL = { b: 8, m: 16 };

const POKEDEX = DEX_RAW.split(';').map((entry, index) => {
  const [slug, types, stage] = entry.split('|');
  const id = index + 1;
  const name = SPECIAL_NAMES[slug] || slug.charAt(0).toUpperCase() + slug.slice(1);
  const evolvesTo = id === 133 ? [134, 135, 136] : (stage === 'b' || stage === 'm') ? [id + 1] : [];
  return { id, slug, name, types: types.split(','), stage, rarity: STAGE_RARITY[stage], evolvesTo, evolveLevel: EVOLVE_LEVEL[stage] || null };
});
const DEX_SIZE = POKEDEX.length;
const EVOLVES_FROM = {};
POKEDEX.forEach(p => p.evolvesTo.forEach(target => { EVOLVES_FROM[target] = p.id; }));

/* Mejoras del entrenador en el Centro Pokémon (se pagan con MP). */
const UPGRADES = [
  { id: 'damage',   icon: '✹', name: 'Daño',          text: '+10 % de daño de todo el equipo',      max: 10, base: 14 },
  { id: 'haste',    icon: '➤', name: 'Cadencia',      text: '+8 % de velocidad de ataque del equipo', max: 6, base: 14 },
  { id: 'health',   icon: '♥', name: 'Vitalidad',     text: '+25 PS máximos y te cura 25 PS',      max: 10, base: 14 },
  { id: 'armor',    icon: '⛨', name: 'Armadura',      text: 'Recibes un 10 % menos de daño',        max: 5,  base: 20 },
  { id: 'regen',    icon: '✚', name: 'Regeneración',  text: 'Recupera +0,8 PS por segundo',         max: 5,  base: 18 },
  { id: 'move',     icon: '⌁', name: 'Zancada',       text: '+10 % de velocidad de movimiento',     max: 5,  base: 12 },
  { id: 'range',    icon: '◎', name: 'Alcance',       text: '+12 % de alcance de todo el equipo',   max: 5,  base: 16 },
  { id: 'crit',     icon: '✦', name: 'Golpe crítico', text: '+8 % de probabilidad de crítico (×2)', max: 5,  base: 22 },
  { id: 'magnet',   icon: '⊙', name: 'Imán',          text: '+40 % de radio para recoger MP',       max: 4,  base: 10 },
  { id: 'dash',     icon: '»', name: 'Impulso',       text: 'El impulso se recarga un 20 % antes',  max: 3,  base: 15 },
  { id: 'fortune',  icon: '¤', name: 'Fortuna',       text: '+15 % de fichas y +10 % de MP',        max: 5,  base: 20 }
];
/* ---------------------------------------------------------------------------
   ENTRENAMIENTO FUERA DE COMBATE (fichas): Daño de una línea evolutiva entera.
   Entrenar a Charmander también mejora a Charmeleon y Charizard.
   ------------------------------------------------------------------------ */
const LINE_TRAINING = { max: 10, base: 40, step: 0.08 };   // +8 % de daño por rango
const trainingCost = (base, rank) => Math.round(base * Math.pow(rank + 1, 1.35) / 5) * 5;
/* Fichas que costaban las antiguas mejoras permanentes del entrenador (se devuelven) */
const LEGACY_TRAINER_BASE = { health: 40, armor: 70, regen: 60, move: 50, range: 50, crit: 70, magnet: 35, dash: 60, startMp: 45, fortune: 90 };

/* ---------------------------------------------------------------------------
   TIENDA DE LA PARTIDA (MP), estilo Brotato
   Ofrece Pokémon de las líneas de tu equipo. Comprar uno que ya tienes los
   fusiona: dos Charmander = un Charmeleon. Las formas finales suben de ★.
   ------------------------------------------------------------------------ */
const SHOP_SLOTS = 4;
const MON_PRICE = { common: 18, uncommon: 34, rare: 60, legendary: 95 };
const monPrice = (id, wave) => Math.round(MON_PRICE[POKEDEX[id - 1].rarity] * (1 + wave * 0.07));
const rerollCost = (wave, rerolls) => 2 + Math.floor(wave / 2) + rerolls * 2;
const STAR_MAX = 2;            // ★★ como máximo en formas finales
const STAR_POWER = 0.3;        // +30 % de daño por ★
const STAGE_TECH = { b: 0, m: 1, f: 2, s: 1, l: 2 };   // la Técnica del ataque crece al evolucionar

const upgradeCost = (upgrade, rank) => Math.round(upgrade.base * (rank + 1) * (1 + rank * 0.15));
const potionCost = wave => 12 + wave * 3;

/* Logros: comprobados al terminar partidas, invocar o evolucionar. */
const ACHIEVEMENTS = [
  { id: 'first-run',   icon: '▶', name: 'Primer paso',        text: 'Juega tu primera partida.',            reward: 50,  check: s => s.stats.runs >= 1 },
  { id: 'wave-5',      icon: '⚑', name: 'Calentando',          text: 'Llega a la oleada 5.',                 reward: 60,  check: s => s.bestWave >= 5 },
  { id: 'wave-10',     icon: '⚑', name: 'Superviviente',       text: 'Llega a la oleada 10.',                reward: 100, check: s => s.bestWave >= 10 },
  { id: 'challenge',   icon: '♛', name: 'Campeón de Kanto',    text: 'Completa el modo Reto.',               reward: 300, check: s => s.stats.wins >= 1 },
  { id: 'wave-30',     icon: '∞', name: 'Leyenda viva',        text: 'Llega a la oleada 30 en Sin límite.',  reward: 400, check: s => s.bestWave >= 30 },
  { id: 'kills-100',   icon: '✹', name: 'Cien combates',       text: 'Derrota a 100 Pokémon en total.',      reward: 80,  check: s => s.stats.kills >= 100 },
  { id: 'kills-1000',  icon: '✹', name: 'Mil combates',        text: 'Derrota a 1000 Pokémon en total.',     reward: 250, check: s => s.stats.kills >= 1000 },
  { id: 'bosses-3',    icon: '☠', name: 'Cazajefes',           text: 'Derrota a 3 jefes.',                   reward: 150, check: s => s.stats.bosses >= 3 },
  { id: 'dex-20',      icon: '▦', name: 'Coleccionista',       text: 'Registra 20 Pokémon.',                 reward: 100, check: s => s.collection.length >= 20 },
  { id: 'dex-75',      icon: '▦', name: 'Investigador',        text: 'Registra 75 Pokémon.',                 reward: 300, check: s => s.collection.length >= 75 },
  { id: 'dex-151',     icon: '★', name: 'Maestro Pokémon',     text: 'Registra los 151 Pokémon.',            reward: 1000, check: s => s.collection.length >= DEX_SIZE },
  { id: 'legendary',   icon: '◆', name: 'Encuentro legendario', text: 'Consigue un Pokémon legendario.',     reward: 150, check: s => s.collection.some(id => POKEDEX[id - 1].rarity === 'legendary') },
  { id: 'evolve',      icon: '⇪', name: 'Evolución',           text: 'Evoluciona a un Pokémon.',             reward: 80,  check: s => s.stats.evolutions >= 1 },
  { id: 'level-20',    icon: '⇧', name: 'Entrenamiento duro',  text: 'Sube un Pokémon al nivel 20.',         reward: 150, check: s => Object.values(s.levels).some(l => l.level >= 20) },
  { id: 'full-team',   icon: '✳', name: 'Sinergia',            text: 'Juega con 3 Pokémon del mismo tipo.',   reward: 60,  check: s => s.stats.synergy >= 3 }
];

const TIPS = [
  'Tu equipo ataca solo: tú solo tienes que moverte y esquivar.',
  'Pulsa ESPACIO (o el botón ⚡ en móvil) para hacer un impulso y atravesar enemigos sin recibir daño.',
  'Los ataques súper eficaces hacen un 60 % más de daño. Mezcla tipos para cubrir más rivales.',
  'Dos o más Pokémon del mismo tipo activan una sinergia con bonus de daño.',
  'Cada 5 oleadas aparece un jefe. ¡Mantén la distancia!',
  'Los Pokémon de tu equipo ganan experiencia permanente y pueden evolucionar.',
  'Las bayas rojas que sueltan algunos rivales te curan.',
  'Recoge las esferas de MP: al final de cada oleada podrás gastarlas en el Centro Pokémon.',
  'Los Pokémon comunes son baratos de mejorar con MP. ¡Uno bien entrenado puede superar a un raro!',
  'Los rivales raros aguantan más, pero sueltan el doble o más de MP.',
  'La Técnica cambia cómo ataca cada Pokémon: más saltos, más área, más perforación…'
];

/* Líneas evolutivas */
function lineRoot(id) { while (EVOLVES_FROM[id]) id = EVOLVES_FROM[id]; return id; }
function lineMembers(root) {
  const out = [], queue = [root];
  while (queue.length) { const id = queue.shift(); out.push(id); queue.push(...POKEDEX[id - 1].evolvesTo); }
  return out;
}
const lineRank = id => (typeof App !== 'undefined' && App.profile && App.profile.training && App.profile.training.lines[lineRoot(id)]) || 0;
const lineTrainingCost = (root, rank) => trainingCost(LINE_TRAINING.base * RARITIES[POKEDEX[root - 1].rarity].cost * (lineMembers(root).length > 1 ? 1 : 1.5), rank);
