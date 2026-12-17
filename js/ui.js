/* ==========================================================================
   POKETATO · Estado de la aplicación, utilidades y pantallas del menú
   ========================================================================== */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const App = {
  account: null,        // clave interna de la cuenta (minúsculas) o GUEST_ID
  displayName: '',
  role: 'user',
  profile: null,
  view: 'home',
  filters: { search: '', type: '', sort: 'number' },
  run: null,
  gachaBusy: false,
  tipIndex: Math.floor(Math.random() * TIPS.length),
  unseenAchievements: 0
};

/* ---------------------------------------------------------------------------
   Utilidades de Pokémon
   ------------------------------------------------------------------------ */
const dex = id => POKEDEX[id - 1];
const pad3 = id => String(id).padStart(3, '0');
const spriteUrl = id => SPRITES.menu(id);
const typeName = type => TYPE_NAMES[type] || type;
const attackStyle = id => TYPE_ATTACK[dex(id).types[0]] || 'bolt';

function spriteImg(id, className = '', lazy = true) {
  const data = dex(id);
  const shiny = typeof Meta !== 'undefined' && Meta.isShiny(id) ? ' shiny' : '';
  return `<img class="sprite${shiny} ${className}" src="${spriteUrl(id)}" alt="${data.name}${shiny ? ' (variocolor)' : ''}" ${lazy ? 'loading="lazy"' : ''} onerror="this.classList.add('sprite-missing')" />`;
}
function typeChips(types) {
  return types.map(t => `<span class="type-chip" style="--type:${TYPE_COLORS[t]}">${typeName(t)}</span>`).join('');
}
function rarityChip(rarity) {
  return `<span class="rarity-chip rarity-${rarity}">${RARITIES[rarity].name}</span>`;
}

function pokemonLevel(id) {
  return App.profile.levels[id] || { level: 1, xp: 0 };
}
const xpForLevel = level => 10 + level * 6;

/* Poder: valor orientativo que combina rareza y nivel permanente. */
function pokemonPower(id, level = pokemonLevel(id).level) {
  return Math.round(100 * RARITIES[dex(id).rarity].power * (1 + (level - 1) * 0.04) * (1 + lineRank(id) * LINE_TRAINING.step));
}

/* Multiplicador de tipo de un ataque contra los tipos del defensor. */
function effectiveness(attackType, defenderTypes) {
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

function synergyInfo(team = App.profile.team) {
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

function renderSynergy(target, team = App.profile.team) {
  const info = synergyInfo(team);
  if (!team.length) { target.innerHTML = '<span class="synergy-icon">!</span><span><b>Tu equipo está vacío</b><small>Añade al menos un Pokémon para poder jugar.</small></span>'; target.className = 'synergy synergy-warning'; return; }
  const synergyText = info.count >= 2
    ? `<b>Sinergia ${typeName(info.type)} ×${info.count}</b><small>+${Math.round(info.bonus * 100)} % de daño para todo el equipo</small>`
    : '<b>Sin sinergia</b><small>Junta 2 o más Pokémon del mismo tipo para ganar daño extra.</small>';
  target.className = `synergy${info.count >= 2 ? ' synergy-active' : ''}`;
  target.innerHTML = `<span class="synergy-icon">✳</span><span>${synergyText}</span><span class="synergy-coverage"><b>${info.coverage}</b><small>tipos cubiertos<br />con súper eficaz</small></span>`;
}

function formatTime(seconds) {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
const fmt = n => Math.round(n).toLocaleString('es');
/* Fecha local (no UTC): la recompensa diaria se renueva a la medianoche del jugador. */
/* Fecha de hoy en Madrid (AAAA-MM-DD), igual que el servidor, para la recompensa diaria */
const todayKey = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

/* ---------------------------------------------------------------------------
   Guardado, fichas y logros
   ------------------------------------------------------------------------ */
function persist() { Store.saveGuest(App.profile); }

/* Guarda un cambio. Invitado: en este navegador. Cuenta: el servidor comprueba la
   acción y su perfil sustituye al local, así que el navegador no puede inventarse
   fichas, Pokémon ni niveles. Devuelve la respuesta del servidor ({} si es invitado). */
let commitQueue = Promise.resolve();
function commit(action, body = {}) {
  if (App.account === GUEST_ID) { persist(); return Promise.resolve({}); }
  const account = App.account;
  const result = commitQueue.then(() => (App.account === account ? sendCommit(action, body, account) : null));
  commitQueue = result.catch(() => {});
  return result;
}
async function sendCommit(action, body, account) {
  try {
    const data = await Store.act(action, body);
    if (App.account === account) { App.profile = data.profile; renderHeader(); if (!App.run) renderView(); }
    return data;
  } catch (error) {
    toast(error.message, 'error');
    if (App.account === account && error.status !== 401) {
      try { App.profile = (await Store.loadProfile(account)).profile; renderHeader(); if (!App.run) renderView(); } catch (e) { /* sin conexión */ }
    }
    return null;
  }
}

function addCoins(amount) {
  App.profile.coins = Math.max(0, Math.round(App.profile.coins + amount));
  renderHeader();
}

function claimAchievement(which) {
  const p = App.profile;
  const list = ACHIEVEMENTS.filter(a => p.achievements.includes(a.id) && !p.claimed.includes(a.id) && (which === 'all' || a.id === which));
  if (!list.length) return 0;
  const total = list.reduce((n, a) => n + a.reward, 0);
  list.forEach(a => p.claimed.push(a.id));
  p.coins += total;
  commit('claim', { id: which });
  renderHeader();
  Sound.play('coin');
  toast(`+${fmt(total)} fichas de ${list.length > 1 ? `${list.length} logros` : `«${list[0].name}»`}.`, 'success');
  return total;
}

function checkAchievements() {
  const unlocked = [];
  ACHIEVEMENTS.forEach(a => {
    if (App.profile.achievements.includes(a.id)) return;
    let done = false;
    try { done = a.check(App.profile); } catch (e) { done = false; }
    if (done) {
      App.profile.achievements.push(a.id);   // la recompensa se reclama en Progreso
      unlocked.push(a);
    }
  });
  if (unlocked.length) {
    App.unseenAchievements += unlocked.length;
    persist();
    unlocked.forEach((a, i) => setTimeout(() => {
      toast(`<b>¡Logro desbloqueado!</b> ${a.icon} ${a.name} · reclama +${a.reward} fichas en Progreso`, 'success');
      Sound.play('coin');
    }, 400 + i * 700));
    renderHeader();
  }
  return unlocked;
}

/* Experiencia permanente: devuelve los niveles subidos. */
function grantPokemonXp(id, amount) {
  const entry = { ...pokemonLevel(id) };
  const start = entry.level;
  entry.xp += Math.round(amount);
  while (entry.level < MAX_POKEMON_LEVEL && entry.xp >= xpForLevel(entry.level)) {
    entry.xp -= xpForLevel(entry.level);
    entry.level++;
  }
  if (entry.level >= MAX_POKEMON_LEVEL) entry.xp = 0;
  App.profile.levels[id] = entry;
  return { from: start, to: entry.level };
}

/* Indicador de guardado en el servidor (cabecera). */
const SYNC_LABELS = {
  idle:    ['', ''],
  saved:   ['☁ Guardado', 'Tu progreso está guardado en el servidor.'],
  saving:  ['☁ Guardando…', 'Enviando tu progreso al servidor.'],
  offline: ['⚠ Sin conexión', 'No se puede contactar con el servidor. Se reintentará solo; pulsa para reintentar ya.'],
  expired: ['⚠ Sesión caducada', 'Pulsa para volver a entrar y seguir guardando.'],
  local:   ['◌ Solo en este equipo', 'Modo invitado: el progreso no se guarda en el servidor. Crea una cuenta para guardarlo.']
};
function renderSyncStatus(status) {
  App.syncStatus = status;
  const el = $('#sync-status');
  const [label, title] = SYNC_LABELS[status] || SYNC_LABELS.idle;
  el.hidden = !label;
  el.textContent = label;
  el.title = title;
  el.dataset.status = status;
}

/* ---------------------------------------------------------------------------
   Avisos, ventanas modales y confirmaciones
   ------------------------------------------------------------------------ */
function toast(html, kind = 'info', duration = 2800) {
  const stack = $('#toast-stack');
  const item = document.createElement('div');
  item.className = `toast toast-${kind}`;
  item.innerHTML = html;
  stack.append(item);
  while (stack.children.length > 4) stack.firstElementChild.remove();
  requestAnimationFrame(() => item.classList.add('show'));
  setTimeout(() => { item.classList.remove('show'); setTimeout(() => item.remove(), 300); }, duration);
}

const modalStack = [];
function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal.hidden) return;
  modal.hidden = false;
  modalStack.push({ id, focus: document.activeElement });
  requestAnimationFrame(() => {
    const target = modal.querySelector('[autofocus], .btn-primary, button:not([data-close]), input');
    if (target) target.focus({ preventScroll: true });
  });
}
function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  const index = modalStack.findIndex(m => m.id === id);
  if (index >= 0) {
    const [entry] = modalStack.splice(index, 1);
    if (entry.focus && entry.focus.focus) entry.focus.focus({ preventScroll: true });
  }
  if (id === 'reveal-modal') { App.gachaBusy = false; renderGacha(); }
}
const topModal = () => (modalStack.length ? modalStack[modalStack.length - 1].id : null);

/* Confirmación dentro de la página (los diálogos nativos no siempre están disponibles). */
function confirmDialog({ title, copy, okText = 'Confirmar', cancelText = 'Cancelar', danger = true, extra = '', onConfirm }) {
  $('#confirm-cancel').hidden = cancelText === null;
  $('#confirm-cancel').textContent = cancelText || 'Cancelar';
  $('#confirm-title').textContent = title;
  $('#confirm-copy').innerHTML = copy;
  $('#confirm-extra').innerHTML = extra;
  $('#confirm-feedback').textContent = '';
  const ok = $('#confirm-ok');
  ok.textContent = okText;
  ok.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
  ok.disabled = false;
  ok.onclick = async () => {
    ok.disabled = true;
    let result = true;
    try { result = onConfirm ? await onConfirm() : true; } catch (e) { console.error(e); result = 'No se pudo completar la acción.'; }
    ok.disabled = false;
    if (typeof result === 'string') { $('#confirm-feedback').textContent = result; Sound.play('error'); return; }
    closeModal('confirm-modal');
  };
  openModal('confirm-modal');
  const firstInput = $('#confirm-extra input');
  if (firstInput) setTimeout(() => firstInput.focus(), 30);
}

/* ---------------------------------------------------------------------------
   Navegación
   ------------------------------------------------------------------------ */
function setView(view) {
  if (App.run) return;
  if (view === 'admin' && App.role !== 'admin') view = 'home';
  App.view = view;
  document.body.dataset.view = view;
  $$('.nav-link').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $$('[data-view-panel]').forEach(p => { p.hidden = p.dataset.viewPanel !== view; });
  closeAccountMenu();
  if (view === 'progress') App.unseenAchievements = 0;
  renderView();
  window.scrollTo(0, 0);
}

function renderView() {
  renderHeader();
  ({ home: renderHome, play: renderPlay, team: renderTeam, gacha: renderGacha, progress: renderProgress, ranking: Meta.renderRanking, settings: renderSettings, admin: renderAdmin }[App.view] || renderHome)();
}

function closeAccountMenu() {
  $('#account-menu').hidden = true;
  $('#account-button').setAttribute('aria-expanded', 'false');
}

/* ---------------------------------------------------------------------------
   Cabecera
   ------------------------------------------------------------------------ */
function renderHeader() {
  if (!App.profile) return;
  const p = App.profile;
  $('#coin-count').textContent = fmt(p.coins);
  $('#current-account').textContent = App.displayName;
  $('#avatar').textContent = App.displayName.charAt(0).toUpperCase();
  $('#account-role').textContent = App.account === GUEST_ID ? 'Invitado' : App.role === 'admin' ? 'Administrador' : 'Entrenador';
  $('#admin-nav').hidden = App.role !== 'admin';
  const canPull = p.coins >= GACHA_COST && p.collection.length < DEX_SIZE;
  $('#gacha-badge').hidden = !canPull;
  $('#progress-badge').hidden = App.unseenAchievements === 0 && !App.profile.achievements.some(id => !App.profile.claimed.includes(id));
  Meta.renderTrainer();
  const sound = $('#sound-toggle');
  sound.classList.toggle('muted', !p.settings.sound);
  sound.setAttribute('aria-label', p.settings.sound ? 'Desactivar sonido' : 'Activar sonido');
}

/* ---------------------------------------------------------------------------
   Terreno de las arenas (baldosas decorativas)
   ------------------------------------------------------------------------ */
function renderTerrain(target, arena) {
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

/* ---------------------------------------------------------------------------
   INICIO
   ------------------------------------------------------------------------ */
function nextGoal() {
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

function statTiles(items) {
  return items.map(([label, value, hint]) => `<div class="stat"><small>${label}</small><b>${value}</b>${hint ? `<span>${hint}</span>` : ''}</div>`).join('');
}

function renderHome() {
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
}

/* ---------------------------------------------------------------------------
   PREPARAR PARTIDA
   ------------------------------------------------------------------------ */
function renderPlay() {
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

/* ---------------------------------------------------------------------------
   EQUIPO
   ------------------------------------------------------------------------ */
function renderTeam() {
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
}

function toggleTeam(id) {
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
function recommendedTeam() {
  const sorted = [...App.profile.collection].sort((a, b) => pokemonPower(b) - pokemonPower(a) || a - b);
  const team = [];
  const usedTypes = new Set();
  sorted.forEach(id => { if (team.length < TEAM_SIZE && !usedTypes.has(dex(id).types[0])) { team.push(id); usedTypes.add(dex(id).types[0]); } });
  sorted.forEach(id => { if (team.length < TEAM_SIZE && !team.includes(id)) team.push(id); });
  return team;
}

/* ---------------------------------------------------------------------------
   FICHA DE POKÉMON
   ------------------------------------------------------------------------ */
function openPokemon(id) {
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
    <div><dt>Daño</dt><dd>${allyStats(id, lvl.level).damage.toFixed(1).replace('.', ',')} por golpe</dd></div>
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
}

/* ---------------------------------------------------------------------------
   ENTRENAMIENTO PERMANENTE (fichas)
   ------------------------------------------------------------------------ */
function trainButton({ action, icon, name, now, next, rank, max, cost }) {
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
function ownedLines() {
  const roots = new Set(App.profile.collection.map(lineRoot));
  return [...roots].sort((a, b) => a - b);
}
function lineButton(root) {
  const p = App.profile, rank = p.training.lines[root] || 0, step = LINE_TRAINING.step * 100;
  const members = lineMembers(root);
  const name = members.map(id => dex(id).name).join(' → ');
  return trainButton({ action: `l:${root}`, icon: '✹', name: `Daño · ${dex(root).name}${members.length > 1 ? ` (línea de ${members.length})` : ''}`,
    now: rank ? `+${rank * step} % de daño` : 'Sin entrenar', next: `+${(rank + 1) * step} % de daño`, rank, max: LINE_TRAINING.max, cost: lineTrainingCost(root, rank) })
    .replace('<span class="train-icon">✹</span>', `<span class="train-icon train-line" title="${name}">${members.slice(0, 3).map(id => spriteImg(id, '', false)).join('')}</span>`);
}
function renderTraining() {
  const grid = $('#training-grid');
  if (!grid) return;
  $('#training-coins').textContent = fmt(App.profile.coins);
  /* Primero las líneas de tu equipo */
  const teamRoots = new Set(App.profile.team.map(lineRoot));
  const roots = ownedLines().sort((a, b) => Number(teamRoots.has(b)) - Number(teamRoots.has(a)));
  grid.innerHTML = roots.map(lineButton).join('');
}
function renderMonTraining(id, owned) {
  const box = $('#pm-train');
  if (!box) return;
  if (!owned) { box.innerHTML = ''; return; }
  const root = lineRoot(id);
  box.innerHTML = `<small>Entrenamiento de toda la línea (${lineMembers(root).map(i => dex(i).name).join(', ')}) · tienes ✦ ${fmt(App.profile.coins)}</small>` + lineButton(root);
}
function buyTraining(action) {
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

function evolvePokemon(fromId, toId) {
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

/* ---------------------------------------------------------------------------
   GACHA
   ------------------------------------------------------------------------ */
function renderGacha() {
  const p = App.profile;
  const missing = DEX_SIZE - p.collection.length;
  $('#gacha-coins').textContent = fmt(p.coins);
  $('#gacha-one-cost').textContent = GACHA_COST;
  $('#gacha-five-cost').textContent = GACHA_MULTI_COST;
  $('#gacha-one').disabled = App.gachaBusy || p.coins < GACHA_COST || missing < 1;
  $('#gacha-five').disabled = App.gachaBusy || p.coins < GACHA_MULTI_COST || missing < GACHA_MULTI;
  $('#gacha-hint').textContent = missing === 0 ? '¡Has completado la Pokédex! No quedan Pokémon por invocar.'
    : p.coins < GACHA_COST ? `Te faltan ${GACHA_COST - p.coins} fichas. Gánalas superando oleadas y completando logros.`
    : `Quedan ${missing} Pokémon por descubrir. El ×5 te ahorra ${GACHA_COST * GACHA_MULTI - GACHA_MULTI_COST} fichas.`;
  const owned = new Set(p.collection);
  const remaining = r => POKEDEX.reduce((n, d) => n + (d.rarity === r && !owned.has(d.id) ? 1 : 0), 0);
  $('#gacha-odds').innerHTML = Object.entries(RARITIES).map(([key, r]) => `
    <div class="odds-row"><span class="rarity-chip rarity-${key}">${r.name}</span><span class="odds-bar"><i style="width:${r.weight}%;background:${r.color}"></i></span><b>${r.weight} %</b><small>${remaining(key)} sin registrar</small></div>`).join('')
    + `<div class="odds-row"><span class="rarity-chip shiny-chip">✧ Variocolor</span><span class="odds-bar"><i style="width:${100 / META.shinyChance}%;background:#e8c547"></i></span><b>1/${META.shinyChance}</b><small>colores especiales, solo visual</small></div>`;
  $('#recent-pulls').innerHTML = p.recentPulls.length
    ? p.recentPulls.map(id => `<button class="recent" data-pokemon="${id}" title="${dex(id).name}">${spriteImg(id)}<span class="rarity-dot rarity-${dex(id).rarity}"></span></button>`).join('')
    : '<p class="muted">Aún no has invocado ningún Pokémon.</p>';
}

function rollGacha() {
  const owned = new Set(App.profile.collection);
  const available = POKEDEX.filter(d => !owned.has(d.id));
  if (!available.length) return null;
  const weights = Object.entries(RARITIES).filter(([key]) => available.some(d => d.rarity === key));
  const total = weights.reduce((sum, [, r]) => sum + r.weight, 0);
  let roll = Math.random() * total;
  let rarity = weights[weights.length - 1][0];
  for (const [key, r] of weights) { if ((roll -= r.weight) <= 0) { rarity = key; break; } }
  const pool = available.filter(d => d.rarity === rarity);
  return pool[Math.floor(Math.random() * pool.length)].id;
}

async function pullGacha(count) {
  const p = App.profile;
  const cost = count === 1 ? GACHA_COST : GACHA_MULTI_COST;
  if (App.gachaBusy) return;
  if (p.coins < cost) { Sound.play('error'); return toast(`Necesitas ${cost} fichas.`, 'warning'); }
  if (DEX_SIZE - p.collection.length < count) return toast('No quedan suficientes Pokémon por descubrir.', 'warning');
  App.gachaBusy = true;
  let results = [], shinyNow = [];
  if (App.account === GUEST_ID) {
    p.coins -= cost;
    for (let i = 0; i < count; i++) {
      const id = rollGacha();
      if (!id) break;
      p.collection.push(id);
      results.push(id);
      if (Meta.rollShiny()) { Meta.ensure(p).shiny.push(id); shinyNow.push(id); }
    }
    Meta.track(p, 'pulls', results.length, false);
    results.forEach(id => { if (p.team.length < TEAM_SIZE && !p.team.includes(id)) p.team.push(id); });
    p.recentPulls = [...results.slice().reverse(), ...p.recentPulls].slice(0, 12);
    p.stats.pulls += results.length;
    persist();
  } else {
    /* Con cuenta, la suerte la pone el servidor */
    const data = await commit('gacha', { count });
    if (!data) { App.gachaBusy = false; renderGacha(); return; }
    results = data.results;
    shinyNow = data.shiny || [];
  }
  renderHeader();
  renderGacha();
  const art = $('#gacha-art');
  art.classList.remove('shaking');
  void art.offsetWidth;
  art.classList.add('shaking');
  Sound.play('gacha');
  const best = results.some(id => ['rare', 'legendary'].includes(dex(id).rarity));
  setTimeout(() => {
    art.classList.remove('shaking');
    if (best) Sound.play('rare');
    const addedToTeam = results.filter(id => App.profile.team.includes(id));
    showReveal(results, {
      kicker: count === 1 ? 'NUEVO REGISTRO' : `${results.length} NUEVOS REGISTROS`,
      title: shinyNow.length ? `¡${shinyNow.map(id => dex(id).name).join(' y ')} variocolor!` : count === 1 ? `¡${dex(results[0]).name}!` : '¡Invocación múltiple!',
      note: addedToTeam.length ? `${addedToTeam.map(id => dex(id).name).join(', ')} ${addedToTeam.length > 1 ? 'se han unido' : 'se ha unido'} a tu equipo porque tenías huecos libres.` : 'Puedes añadirlos al equipo desde la pantalla Equipo.'
    });
    checkAchievements();
  }, 900);
}

function showReveal(ids, { kicker, title, note }) {
  $('#reveal-kicker').textContent = kicker;
  $('#reveal-title').textContent = title;
  const best = ids.reduce((top, id) => (RARITIES[dex(id).rarity].power > RARITIES[dex(top).rarity].power ? id : top), ids[0]);
  $('#reveal-card').dataset.rarity = dex(best).rarity;
  $('#reveal-grid').className = `reveal-grid${ids.length > 1 ? ' multi' : ''}`;
  $('#reveal-grid').innerHTML = ids.map((id, i) => {
    const data = dex(id);
    return `<div class="reveal-mon rarity-border-${data.rarity}" style="--delay:${i * 0.12}s">${spriteImg(id, '', false)}${rarityChip(data.rarity)}<b>${data.name}</b><small>#${pad3(id)}</small><span class="reveal-types">${typeChips(data.types)}</span></div>`;
  }).join('') + (note ? `<p class="reveal-note">${note}</p>` : '');
  openModal('reveal-modal');
}

/* ---------------------------------------------------------------------------
   PROGRESO
   ------------------------------------------------------------------------ */
function renderProgress() {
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

/* ---------------------------------------------------------------------------
   AJUSTES
   ------------------------------------------------------------------------ */
function renderSettings() {
  const s = App.profile.settings;
  const select = $('#set-difficulty');
  if (!select.options.length) Object.entries(DIFFICULTIES).forEach(([key, d]) => select.add(new Option(d.name, key)));
  select.value = s.difficulty;
  $('#set-sound').checked = s.sound;
  $('#set-volume').value = Math.round(s.volume * 100);
  $('#volume-label').textContent = `${Math.round(s.volume * 100)} %`;
  $('#set-effects').checked = s.effects;
  $('#set-damage').checked = s.damageNumbers;
  $('#set-fps').checked = s.showFps;
  $('#set-shake').checked = s.shake;
  $('#set-touch').value = s.touch;
  $('#set-haptics').checked = s.haptics !== false;
  $('#haptics-row').hidden = !('vibrate' in navigator);   // iOS no permite vibrar desde la web
  $('#password-row').hidden = App.account === GUEST_ID;
}

/* ---------------------------------------------------------------------------
   ADMINISTRACIÓN
   ------------------------------------------------------------------------ */
async function renderAdmin() {
  if (App.role !== 'admin') return;
  const body = $('#user-list');
  if (!body.children.length) body.innerHTML = '<tr><td colspan="4" class="muted">Cargando cuentas del servidor…</td></tr>';
  let list;
  try {
    list = await Store.adminUsers();
  } catch (error) {
    body.innerHTML = '';
    const row = document.createElement('tr');
    row.innerHTML = '<td colspan="4" class="muted"></td>';
    row.firstElementChild.textContent = `No se pudo cargar la lista: ${error.message}`;
    body.append(row);
    return;
  }
  if (App.view !== 'admin') return;
  list.sort((a, b) => (a.role === b.role ? a.username.localeCompare(b.username) : a.role === 'admin' ? -1 : 1));
  $('#admin-user-count').textContent = list.length;
  body.innerHTML = '';
  list.forEach(account => {
    const row = document.createElement('tr');
    row.innerHTML = `
      <td><span class="avatar avatar-small"></span><b class="user-name"></b><small class="pending" hidden></small></td>
      <td><span class="role-pill ${account.role === 'admin' ? 'role-admin' : 'role-user'}">${account.role === 'admin' ? 'Administrador' : 'Usuario'}</span></td>
      <td>Oleada ${Number(account.bestWave) || 0} · ${Number(account.collection) || 0} Pokémon<br /><small class="muted">${account.lastLogin ? `Última vez: ${new Date(account.lastLogin).toLocaleDateString('es')}` : 'Sin accesos'}</small></td>
      <td class="row-actions"></td>`;
    row.querySelector('.user-name').textContent = account.username;
    row.querySelector('.avatar').textContent = account.username.charAt(0).toUpperCase();
    if (account.needsPasswordSetup) {
      const pending = row.querySelector('.pending');
      pending.hidden = false;
      pending.textContent = account.setupCode ? `Contraseña pendiente · código ${account.setupCode}` : 'Contraseña pendiente';
    }
    if (typeof account.banned === 'string') {
      const pending = row.querySelector('.pending');
      pending.hidden = false;
      pending.textContent = `Baneado${account.banned ? ` · ${account.banned}` : ''}`;
    }
    const actions = row.querySelector('.row-actions');
    if (account.isSelf || account.isMain) {
      actions.innerHTML = `<span class="muted">${account.isSelf ? 'Tu cuenta' : 'Admin principal (protegido)'}</span>`;
    } else {
      actions.append(
        adminButton(account.role === 'admin' ? 'Hacer usuario' : 'Hacer admin', () => adminRun(async () => {
          await Store.adminSetRole(account.key, account.role === 'admin' ? 'user' : 'admin');
          toast(`${account.username} ahora es ${account.role === 'admin' ? 'usuario' : 'administrador'}.`, 'success');
        })),
        typeof account.banned === 'string'
          ? adminButton('Desbanear', () => adminRun(async () => { await Store.adminUnban(account.key); toast(`${account.username} puede volver a entrar.`, 'success'); }))
          : adminButton('Banear', () => {
            const reason = prompt(`Motivo del baneo de ${account.username} (opcional; se le mostrará):`, '');
            if (reason !== null) adminRun(async () => { await Store.adminBan(account.key, reason); toast(`${account.username} baneado.`, 'success'); });
          }, true),
        adminButton('Restablecer contraseña', () => adminResetPassword(account)),
        adminButton('Eliminar', () => confirmDialog({
          title: `¿Eliminar a ${account.username}?`,
          copy: 'Se borrarán del servidor la cuenta y todo su progreso. <b>No se puede deshacer.</b>',
          okText: 'Eliminar cuenta',
          onConfirm: async () => {
            try { await Store.adminDelete(account.key); } catch (error) { return error.message; }
            toast(`Cuenta ${account.username} eliminada.`);
            renderAdmin();
            return true;
          }
        }), true)
      );
    }
    body.append(row);
  });
}

async function adminRun(action) {
  try { await action(); } catch (error) { toast(error.message, 'error'); }
  renderAdmin();
}

function adminButton(label, onClick, danger = false) {
  const button = document.createElement('button');
  button.className = `btn btn-small ${danger ? 'btn-danger-ghost' : 'btn-light'}`;
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

function adminResetPassword(account) {
  confirmDialog({
    title: `Restablecer contraseña de ${account.username}`,
    copy: 'Se cerrarán sus sesiones y recibirás un código. Con ese código podrá elegir una contraseña nueva. Su progreso no se pierde.',
    okText: 'Restablecer',
    danger: false,
    onConfirm: async () => {
      let result;
      try { result = await Store.adminReset(account.key); } catch (error) { return error.message; }
      renderAdmin();
      setTimeout(() => confirmDialog({
        title: 'Código de restablecimiento',
        copy: `Dale este código a <b>${account.username}</b>. Al entrar con su nombre, se lo pedirá junto a su nueva contraseña:<span class="setup-code">${result.code}</span>También lo verás en esta tabla hasta que lo use.`,
        okText: 'Entendido',
        cancelText: null,
        danger: false,
        onConfirm: () => true
      }), 60);
      return true;
    }
  });
}
