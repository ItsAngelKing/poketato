/* ==========================================================================
   POKETATO · Motor de la partida
   Cada Pokémon del equipo ataca por su cuenta según su tipo. El jugador solo
   se mueve, esquiva y hace impulsos. Los rivales sueltan esferas de MP, que
   se gastan en el Centro Pokémon al acabar cada oleada. Cada 5 oleadas, un jefe.
   ========================================================================== */

const Engine = (() => {
  const canvas = document.getElementById('arena');
  const ctx = canvas.getContext('2d');
  let frame = 0;

  const ENEMY_KINDS = {
    walker:  { hp: 1,   speed: 1,    size: 0,  mp: 1 },
    runner:  { hp: 0.6, speed: 1.65, size: -2, mp: 1 },
    tank:    { hp: 2.3, speed: 0.6,  size: 6,  mp: 2 },
    shooter: { hp: 0.9, speed: 0.85, size: 0,  mp: 2 }
  };
  const BOSS_IDS = { 5: [6, 9, 3, 68, 94, 130], 10: [149, 131, 143, 59, 65], 15: [144, 145, 146], 20: [150] };
  const WAVE_BREAK = 1.4;   // segundos para recoger las esferas antes de abrir el Centro Pokémon

  const rand = (min, max) => min + Math.random() * (max - min);
  const pick = list => list[Math.floor(Math.random() * list.length)];
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const dist2 = (a, b) => { const dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy; };   // sin raíz: para comparar distancias
  const settings = () => App.profile.settings;

  /* ---------------------------------------------------------------- móvil (Android / iOS)
     Vibración (solo Android: iOS no la ofrece a las webs), pantalla siempre
     encendida durante la partida y pantalla completa en el navegador de Android. */
  const isTouchUi = () => document.body.classList.contains('touch-ui');
  function haptic(pattern) {
    if (!isTouchUi() || settings().haptics === false || !navigator.vibrate) return;
    try { navigator.vibrate(pattern); } catch (e) { /* no disponible */ }
  }
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && !wakeLock && 'wakeLock' in navigator) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) {
        const lock = wakeLock;
        wakeLock = null;
        await lock.release();
      }
    } catch (e) { /* sin permiso o no disponible */ }
  }
  /* El sistema suelta el bloqueo al cambiar de app: se recupera al volver */
  document.addEventListener('visibilitychange', () => { if (!document.hidden && App.run && !App.run.ended) keepAwake(true); });
  let wentFullscreen = false;
  function enterFullscreen() {
    const el = document.documentElement;
    const standalone = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone;
    if (!isTouchUi() || standalone || document.fullscreenElement || !el.requestFullscreen) return;
    el.requestFullscreen({ navigationUI: 'hide' }).then(() => { wentFullscreen = true; }).catch(() => {});
  }
  function leaveFullscreen() {
    if (wentFullscreen && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    wentFullscreen = false;
  }

  /* Filtra una lista en el sitio (sin crear un array nuevo en cada fotograma). */
  function compact(list, keep) {
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (keep(item)) list[n++] = item;
    }
    list.length = n;
  }

  /* Rivales posibles por tramo de oleadas: se calcula una vez, no en cada aparición. */
  const poolCache = new Map();
  function enemyPool(wave) {
    const tier = wave <= 3 ? 0 : wave <= 8 ? 1 : 2;
    if (!poolCache.has(tier)) {
      poolCache.set(tier, POKEDEX.filter(d => {
        if (d.rarity === 'legendary') return false;
        if (tier === 0) return d.stage === 'b';
        if (tier === 1) return d.stage !== 'f';
        return true;
      }));
    }
    return poolCache.get(tier);
  }

  /* ---------------------------------------------------------------- equipo */
  /* Estadísticas de ataque de un aliado: rareza, nivel permanente, mejoras de
     la partida (Poder, Velocidad, Técnica) y mejoras del entrenador. */
  function refreshMember(run, m) {
    m.stats = allyStats(m.id, m.perm, m.ranks, lineRank(m.id));
    const s = m.styleDef, r = m.ranks.tech;
    const rangeMult = 1 + (run.upgrades.range || 0) * 0.12;
    /* En partida: ★ de fusión y mejoras de Daño y Cadencia del entrenador */
    const damageMult = (1 + m.stars * STAR_POWER) * (1 + (run.upgrades.damage || 0) * 0.1) * mod(run, 'damage')
      * (hasRelic(run, 'glass') ? 1.4 : 1) * (hasRelic(run, 'amulet') ? 0.9 : 1);
    const hasteMult = (1 + (run.upgrades.haste || 0) * 0.08) * (hasRelic(run, 'fury') ? 1.3 : 1);
    m.stats.damage *= damageMult;
    m.stats.cooldown /= hasteMult;
    m.stats.dps = m.stats.damage / m.stats.cooldown;
    m.atk = {
      damage: m.stats.damage,
      cooldown: m.stats.cooldown,
      range: m.stats.range * rangeMult,
      speed: s.speed || 0,
      radius: s.radius || 5,
      pierce: m.style === 'pierce' ? 2 + r : 1,
      jumps: m.style === 'chain' ? 2 + r : 0,
      area: m.style === 'splash' ? 60 * (1 + r * 0.18) * rangeMult : m.style === 'aura' ? 95 * (1 + r * 0.14) * rangeMult : 0,
      slow: m.style === 'slow' ? 1.5 + r * 0.4 : 0,
      slowPct: m.style === 'slow' ? (40 + r * 6) / 100 : 0,
      double: m.style === 'bolt' ? r * 0.2 : 0
    };
  }
  const refreshTeam = run => { run.members.forEach(m => refreshMember(run, m)); run.synergy = synergyInfo(run.members.map(m => m.id)); };

  /* Un Pokémon del equipo de la partida. "owner" es el Pokémon de tu caja cuya
     línea es (recibe la experiencia al terminar). */
  function makeMember(id, owner, index = 0) {
    const data = dex(id), style = attackStyle(id);
    return {
      id, owner, data, style, styleDef: ATTACK_STYLES[style], type: data.types[0], color: TYPE_COLORS[data.types[0]],
      perm: pokemonLevel(owner).level, stars: 0, paid: 0, ranks: { power: 0, speed: 0, tech: STAGE_TECH[data.stage] || 0 }, stats: null, atk: null,
      timer: 0.4 + index * 0.15, damage: 0, kills: 0, kick: 0, face: -1, sprite: null, shiny: Meta.isShiny(owner)
    };
  }
  /* Evoluciona un miembro (fusión de dos iguales) o le sube una ★ si ya es forma final */
  function mergeInto(run, m) {
    const data = m.data;
    run.merges++;
    if (!m.shiny && Meta.rollShiny()) { m.shiny = true; killSprite(m); }   // ¡una fusión puede salir variocolor!
    if (data.evolvesTo.length) {
      const next = pick(data.evolvesTo);
      killSprite(m);
      const fresh = makeMember(next, m.owner);
      Object.assign(m, { id: next, data: fresh.data, style: fresh.style, styleDef: fresh.styleDef, type: fresh.type, color: fresh.color, ranks: fresh.ranks, stars: 0 });
      return `¡${data.name} evoluciona a ${fresh.data.name}!`;
    }
    m.stars++;
    run.bestStars = Math.max(run.bestStars, m.stars);
    return `¡${data.name} sube a ${'★'.repeat(m.stars)}!`;
  }
  const canMerge = m => m.data.evolvesTo.length > 0 || m.stars < STAR_MAX;
  /* Si tras evolucionar hay dos iguales, se vuelven a fusionar (cadena) */
  function settleMerges(run, notes) {
    for (let changed = true; changed;) {
      changed = false;
      for (let i = 0; i < run.members.length && !changed; i++) {
        for (let j = i + 1; j < run.members.length; j++) {
          const a = run.members[i], b = run.members[j];
          if (a.id === b.id && a.stars === b.stars && canMerge(a)) {
            a.paid += b.paid; a.damage += b.damage; a.kills += b.kills;
            killSprite(b);
            run.members.splice(j, 1);
            notes.push(mergeInto(run, a));
            changed = true;
            break;
          }
        }
      }
    }
  }
  /* Ofertas: bases de las líneas de tu equipo; desde la oleada 6, a veces la etapa siguiente */
  function rollOffers(run) {
    const roots = [...new Set(App.profile.team.map(lineRoot))];
    const rng = rngFor(run, `ofertas:${run.wave}:${run.rerolls}`);
    run.offers = Array.from({ length: SHOP_SLOTS }, () => {
      let id = pickFrom(rng, roots);
      const data = dex(id);
      if (run.wave >= 6 && data.evolvesTo.length && rng() < 0.2) id = pickFrom(rng, data.evolvesTo);
      return { id, sold: false };
    });
    /* Desde la oleada 3, a veces un objeto arriesgado */
    const free = RELICS.filter(r => !hasRelic(run, r.id));
    run.relicOffer = run.wave >= 3 && free.length && rng() < 0.35 ? { id: pickFrom(rng, free).id, sold: false } : null;
  }
  /* Semilla del día: mapa, rivales, jefes y ofertas salen igual para todos.
     Cada uso tiene su propia "sal", así no depende de lo que hagas en la partida. */
  const rngFor = (run, salt) => (run.fixedSeed == null ? Math.random : seeded(run.fixedSeed ^ textHash(salt)));
  const pickFrom = (rng, list) => list[Math.floor(rng() * list.length)];
  const mod = (run, key, fallback = 1) => (run.rule && run.rule[key] != null ? run.rule[key] : fallback);
  const hasRelic = (run, id) => run.relics.includes(id);
  const teamMax = run => TEAM_SIZE + (hasRelic(run, 'backpack') ? 1 : 0);
  const maxWaves = run => (run.mode === 'challenge' ? CHALLENGE_WAVES : run.mode === 'weekly' ? META.weeklyWaves : Infinity);

  /* Objetos arriesgados: aparecen a veces en la tienda; ventaja grande con un precio */
  const RELICS = [
    { id: 'glass',    icon: '◇', name: 'Cañón de cristal', text: '+40 % de daño del equipo, pero −30 PS máximos.', cost: 30 },
    { id: 'backpack', icon: '▣', name: 'Mochila grande',   text: '+1 hueco en el equipo (7), pero −20 % de PS máximos.', cost: 35 },
    { id: 'amulet',   icon: '¤', name: 'Amuleto de MP',    text: '+35 % de MP, pero tu equipo pega un 10 % menos.', cost: 25 },
    { id: 'boots',    icon: '»', name: 'Botas rápidas',    text: '+25 % de velocidad, pero recibes un 20 % más de daño.', cost: 25 },
    { id: 'fury',     icon: '✹', name: 'Furia',            text: '+30 % de cadencia, pero pierdes 1 PS por segundo en combate.', cost: 30 }
  ];
  const relicCost = (relic, wave) => Math.round(relic.cost * (1 + wave * 0.07));
  function applyRelic(run, id) {
    const player = run.player;
    if (id === 'glass') { player.maxHp = Math.max(20, player.maxHp - 30); }
    if (id === 'backpack') { player.maxHp = Math.max(20, Math.round(player.maxHp * 0.8)); }
    if (id === 'boots') player.speed *= 1.25;
    player.hp = Math.min(player.hp, player.maxHp);
  }

  /* Jefes con personalidad según su tipo */
  const BOSS_STYLES = {
    charge: { name: 'Embestida', hint: 'Se para, brilla y carga hacia ti. ¡Apártate cuando brille!' },
    summon: { name: 'Llamada', hint: 'Llama a otros Pokémon cada pocos segundos. Acaba rápido con él.' },
    spiral: { name: 'Espiral', hint: 'Lanza espirales de disparos. Busca los huecos entre ellos.' }
  };
  function bossStyle(id) {
    const t = dex(id).types;
    if (t.some(x => ['ground', 'rock', 'fighting', 'normal', 'dragon', 'steel'].includes(x))) return 'charge';
    if (t.some(x => ['poison', 'bug', 'ghost', 'grass', 'dark'].includes(x))) return 'summon';
    return 'spiral';
  }
  function chooseBoss(run, wave) {
    const options = BOSS_IDS[wave] || POKEDEX.filter(d => d.rarity === 'legendary' || d.stage === 'f').map(d => d.id);
    return pickFrom(rngFor(run, `boss:${wave}`), options);
  }

  /* Gran momento: fusión o evolución en la tienda */
  function celebrate(m, text) {
    const box = document.createElement('div');
    box.className = `celebrate${m.shiny ? ' is-shiny' : ''}`;
    box.innerHTML = `<div class="celebrate-card" style="--type:${m.color}">${spriteImg(m.id, m.shiny ? 'shiny' : '', false)}<b></b><small>${m.stars ? '★'.repeat(m.stars) : m.data.name}</small></div>`;
    box.querySelector('b').textContent = text;
    $('#shop-overlay').append(box);
    Sound.play('rare');
    haptic([30, 40, 60, 40, 120]);
    setTimeout(() => box.remove(), 1700);
  }

  const ownerOf = id => App.profile.team.find(t => lineRoot(t) === lineRoot(id)) || App.profile.team[0];
  const mpMultiplier = run => (1 + (run.upgrades.fortune || 0) * 0.1) * (hasRelic(run, 'amulet') ? 1.35 : 1);
  const coinMultiplier = run => 1 + (run.upgrades.fortune || 0) * 0.15;

  /* Invitado: guarda aquí. Cuenta: envía la oleada o el final al servidor, en orden,
     con las bajas desde el último envío; el servidor decide las fichas y la experiencia. */
  function report(run, action, body) {
    if (App.account === GUEST_ID) return persist();
    const kills = run.kills - (run.killsSent || 0);
    run.killsSent = run.kills;
    const fortune = run.upgrades.fortune || 0;
    run.sync = (run.sync || Promise.resolve()).then(() => commit(action, { runId: run.serverId, kills, fortune, ...body }));
  }
  const dashCooldown = run => 3 * Math.max(0.3, 1 - (run.upgrades.dash || 0) * 0.2);


  /* ---------------------------------------------------------------- inicio */
  /* La arena es un mundo fijo, mayor que la pantalla del móvil: la cámara sigue al
     entrenador. Si la pantalla es aún mayor, el mundo crece hasta llenarla. */
  const WORLD_W = 1280, WORLD_H = 960;
  function worldRect() {
    const stage = document.getElementById('stage');
    const view = (stage || canvas).getBoundingClientRect();
    const width = Math.max(WORLD_W, Math.ceil(view.width)), height = Math.max(WORLD_H, Math.ceil(view.height));
    world.style.width = `${width}px`;
    world.style.height = `${height}px`;
    world.style.right = 'auto';
    world.style.bottom = 'auto';
    return { width, height, viewW: view.width, viewH: view.height };
  }
  function resize() {
    const rect = worldRect();
    /* Pixel art: los lienzos se pintan a 1/PIX de resolución y el CSS los amplía
       sin suavizado; se sigue dibujando en coordenadas de pantalla. */
    for (const [c, g] of [[canvas, ctx], [groundCanvas, gctx]]) {
      c.width = Math.max(1, Math.ceil(rect.width / PIX));
      c.height = Math.max(1, Math.ceil(rect.height / PIX));
      g.setTransform(1 / PIX, 0, 0, 1 / PIX, 0, 0);
      g.imageSmoothingEnabled = false;
    }
    const run = App.run;
    if (run) {
      const sized = run.width !== rect.width || run.height !== rect.height;
      run.width = rect.width;
      run.height = rect.height;
      run.viewW = rect.viewW;
      run.viewH = rect.viewH;
      if (sized) scheduleGroundPaint(run);
      run.frozenDrawn = false;   // el lienzo se ha borrado: redibujar aunque esté en pausa
      keepInside(run, run.player);
      run.enemies.forEach(e => keepInside(run, e));
    }
  }

  function createRun() {
    const p = App.profile;
    const rect = worldRect();
    /* Empiezas solo con el primer Pokémon de tu equipo; el resto se compra en la tienda */
    const mode = p.settings.mode;
    const fixedSeed = mode === 'daily' ? textHash(`semilla:${madridDate()}`) : null;
    const rule = mode === 'weekly' ? weeklyRule() : null;
    const diffKey = ['daily', 'weekly'].includes(mode) ? 'normal' : p.settings.difficulty;
    const members = [makeMember(p.team[0], p.team[0])];
    const synergy = synergyInfo(members.map(m => m.id));
    const run = {
      mode, diff: DIFFICULTIES[diffKey], diffKey, fixedSeed, rule, relics: [], relicOffer: null, merges: 0, bestStars: 0, nextBoss: null,
      arena: fixedSeed == null ? pick(Object.keys(ARENAS)) : pickFrom(seeded(fixedSeed ^ textHash('arena')), Object.keys(ARENAS)), seed: (Math.random() * 2 ** 31) | 0, width: rect.width, height: rect.height, viewW: rect.viewW, viewH: rect.viewH,
      time: 0, paused: false, upgrading: false, ended: false, countdown: 1.8, lastTime: performance.now(),
      player: { x: rect.width / 2, y: rect.height / 2 + 20, r: 14, hp: 100, maxHp: 100, speed: 190, invuln: 0, dashCd: 0, dashTime: 0, dashDir: { x: 1, y: 0 }, facing: 1, moving: false },
      members, synergy,
      enemies: [], shots: [], enemyShots: [], gems: [], pickups: [], particles: [], texts: [], beams: [], rings: [],
      ghosts: [], streaks: [], puffs: [], trails: [], kick: { x: 0, y: 0 }, ghostTimer: 0, dashing: false,
      wave: 0, quota: 0, spawned: 0, spawnTimer: 0, waveBreak: 0, boss: null,
      kills: 0, bossesDefeated: 0, coins: 0, upgrades: {}, shake: 0, prevBest: p.bestWave,
      mp: rule && rule.startMp ? rule.startMp : START_MP, mpWave: 0, mpTotal: 0, purchases: 0, shopTab: 'team', offers: [], rerolls: 0,
      keys: new Set(), touch: { active: false, x: 0, y: 0, ox: 0, oy: 0, id: null }
    };
    const hp = Math.round(100 * mod(run, 'playerHp'));
    run.player.hp = run.player.maxHp = hp;
    refreshTeam(run);
    return run;
  }

  function start() {
    const p = App.profile;
    if (!p.team.length) { toast('Añade al menos un Pokémon a tu equipo.', 'warning'); setView('team'); return; }
    Sound.unlock();
    document.body.classList.add('playing');
    updateTouchUi();
    enterFullscreen();
    keepAwake(true);
    $('#stage').hidden = false;
    $$('#stage .overlay').forEach(o => { o.hidden = true; });
    resize();
    clearSprites();
    world.style.transform = '';
    lastDrawTime = 0;
    App.run = createRun();
    /* Con cuenta, la partida se abre en el servidor: cada oleada y el final se validan allí, en orden */
    if (App.account !== GUEST_ID) {
      const run = App.run;
      run.sync = commit('run-start').then(d => { run.serverId = d && d.runId; });
    }
    const run = App.run;
    $('#stage').dataset.arena = run.arena;
    paintGround(run);
    $('#hud-wave-total').textContent = Number.isFinite(maxWaves(run)) ? `/ ${maxWaves(run)}` : '';
    $('#boss-bar').hidden = true;
    updateTouchUi();
    renderHudTeam();
    /* Preparación: con un solo Pokémon, la tienda se abre antes de la oleada 1 */
    run.countdown = 0;
    openShop(run);
    cancelAnimationFrame(frame);
    run.lastTime = performance.now();
    frame = requestAnimationFrame(loop);
  }

  function updateTouchUi() {
    const mode = settings().touch;
    const touch = mode === 'on' || (mode === 'auto' && window.matchMedia('(pointer: coarse)').matches);
    $('#dash-button').hidden = !touch;
    $('#touch-hint').hidden = !touch;
    document.body.classList.toggle('touch-ui', touch);
  }

  /* ---------------------------------------------------------------- oleadas */
  function isBossWave(wave) { return wave % 5 === 0; }

  function nextWave(run) {
    run.wave++;
    run.quota = Math.round(8 + run.wave * 3 + Math.max(0, run.wave - 20) * 2);
    if (isBossWave(run.wave)) run.quota = Math.round(run.quota * 0.6);
    run.spawned = 0;
    run.spawnTimer = 1.2;
    run.mpWave = 0;
    if (isBossWave(run.wave)) {
      spawnBoss(run);
      banner(`¡JEFE! · ${dex(run.boss.id).name.toUpperCase()} · ${BOSS_STYLES[run.boss.style].name.toUpperCase()}`, 'boss');
      Sound.play('boss');
      haptic([60, 50, 60, 50, 120]);
    } else {
      banner(`OLEADA ${run.wave}`);
      if (run.wave > 1) Sound.play('wave');
    }
  }

  function completeWave(run) {
    const p = App.profile;
    const earned = Math.round(WAVE_COINS(run.wave) * run.diff.reward * coinMultiplier(run));
    run.coins += earned;
    p.coins += earned;
    p.totalWaves++;
    p.bestWave = Math.max(p.bestWave, run.wave);
    report(run, 'run-wave', { wave: run.wave, pickups: run.pickupCoins || 0 });
    run.pickupCoins = 0;
    renderHeader();
    if (run.wave >= maxWaves(run)) return finish(true);
    const bonus = Math.round((4 + run.wave) * mpMultiplier(run));
    addMp(run, bonus);
    run.player.hp = Math.min(run.player.maxHp, run.player.hp + 10);
    banner(`¡OLEADA ${run.wave} SUPERADA! +${earned} ✦ · +${bonus} MP`, 'good');
    Sound.play('coin');
    haptic([20, 40, 20]);
    run.waveBreak = WAVE_BREAK;
  }

  function kindFor(data, wave) {
    const t = data.types;
    if (t.some(x => ['rock', 'steel'].includes(x)) || (t[0] === 'ground' && wave > 2)) return 'tank';
    if (wave >= 4 && ['psychic', 'ghost', 'fire', 'dragon', 'ice'].includes(t[0])) return 'shooter';
    if (t.some(x => ['flying', 'electric', 'bug'].includes(x))) return 'runner';
    return 'walker';
  }

  /* Arena cerrada (estilo Brotato): un rectángulo de casillas de 32 px rodeado por
     el borde de la ruta (árboles, mar o roca). Bajo el marcador queda hueco. */
  const TILE = 32;
  function arenaBox(run) {
    const W = run.width, H = run.height;
    const cached = run.box;
    if (cached && cached.W === W && cached.H === H) return cached;
    const side = TILE * 3;
    return (run.box = { W, H, l: side, t: side, r: Math.floor((W - side) / TILE) * TILE, b: Math.floor((H - side) / TILE) * TILE });
  }
  function keepInside(run, e) {
    const box = arenaBox(run);
    e.x = Math.max(box.l + e.r * 0.6, Math.min(box.r - e.r * 0.6, e.x));
    e.y = Math.max(box.t + e.r * 0.6, Math.min(box.b - e.r * 0.3, e.y));
  }
  /* Los rivales aparecen en cualquier punto de la arena a cierta distancia del
     entrenador (cerca del borde de la vista), nunca encima de él. */
  function spawnPoint(run, margin) {
    const b = arenaBox(run), m = Math.min(margin, 30), p = run.player;
    const reach = Math.max(220, Math.min(run.viewW || 600, run.viewH || 600) * 0.55);
    let pt = null;
    for (let i = 0; i < 8; i++) {
      const a = Math.random() * Math.PI * 2, d = reach * (0.85 + Math.random() * 0.5);
      pt = { x: Math.max(b.l + m, Math.min(b.r - m, p.x + Math.cos(a) * d)), y: Math.max(b.t + m, Math.min(b.b - m, p.y + Math.sin(a) * d)) };
      if (Math.hypot(pt.x - p.x, pt.y - p.y) > 180) break;
    }
    return pt;
  }

  function enemyHp(run) {
    return (4 + run.wave * 1.1 + run.wave * run.wave * 0.03) * run.diff.hp;
  }

  function spawnEnemy(run) {
    const rng = rngFor(run, `rival:${run.wave}:${run.spawned}`);
    const data = pickFrom(rng, enemyPool(run.wave));
    const kind = kindFor(data, run.wave);
    const k = ENEMY_KINDS[kind];
    const rarity = RARITIES[data.rarity];
    const r = 13 + Math.min(run.wave * 0.12, 6) + k.size + rarity.enemySize * 0.6;
    const pos = spawnPoint(run, r + 6);
    const hp = enemyHp(run) * k.hp * rarity.enemyHp * mod(run, 'enemyHp');
    run.enemies.push({
      id: data.id, types: data.types, kind, rarity: data.rarity, x: pos.x, y: pos.y, r, hp, maxHp: hp,
      speed: (44 + Math.random() * 16 + run.wave * 1.4) * k.speed * rarity.enemySpeed * run.diff.speed * mod(run, 'enemySpeed'),
      dmg: rarity.enemyDamage, mp: k.mp * rarity.enemyMp,
      flash: 0, slow: 0, slowPct: 0, shootTimer: rand(1.5, 3), facing: 1, wobble: Math.random() * 6
    });
  }

  function spawnBoss(run) {
    const id = run.nextBoss || chooseBoss(run, run.wave);
    run.nextBoss = null;
    const data = dex(id);
    const hp = (70 + run.wave * 28 + run.wave * run.wave * 0.6) * run.diff.hp * mod(run, 'enemyHp');
    run.boss = {
      id, types: data.types, kind: 'boss', boss: true, x: run.player.x, y: Math.max(arenaBox(run).t + 40, run.player.y - Math.min(260, (run.viewH || 600) * 0.38)), r: 34, hp, maxHp: hp,
      speed: (34 + run.wave * 0.6) * run.diff.speed * mod(run, 'enemySpeed'), dmg: 1, mp: 3,
      flash: 0, slow: 0, slowPct: 0, shootTimer: 2.5, facing: 1, wobble: 0, phase: 0,
      style: bossStyle(id), special: 4, charging: 0, dashing: 0, dashX: 0, dashY: 0
    };
    run.enemies.push(run.boss);
    $('#boss-name').textContent = `${data.name.toUpperCase()} · ${BOSS_STYLES[run.boss.style].name.toUpperCase()}`;
    $('#boss-bar').hidden = false;
  }

  /* ---------------------------------------------------------------- bucle */
  function loop(time) {
    const run = App.run;
    if (!run || run.ended) return;
    /* El primer fotograma puede traer una marca de tiempo anterior a lastTime:
       sin el límite inferior, el tiempo iría hacia atrás. */
    const delta = Math.max(0, Math.min((time - run.lastTime) / 1000, 0.05));
    run.lastTime = time;
    if (run.countdown > 0 && !run.paused) {
      run.countdown -= delta;
      if (run.countdown <= 0) $('#countdown').hidden = true;
    } else if (!run.paused && !run.upgrading) {
      update(run, delta);
    }
    if (run.ended) return;
    /* En pausa o en el Centro Pokémon no se mueve nada: basta con un fotograma */
    const frozen = run.paused || run.upgrading;
    if (!frozen || !run.frozenDrawn) { draw(run, time); updateHud(run); }
    run.frozenDrawn = frozen;
    frame = requestAnimationFrame(loop);
  }

  function inputVector(run) {
    let x = 0, y = 0;
    const k = run.keys;
    if (k.has('arrowup') || k.has('w')) y--;
    if (k.has('arrowdown') || k.has('s')) y++;
    if (k.has('arrowleft') || k.has('a')) x--;
    if (k.has('arrowright') || k.has('d')) x++;
    if (run.touch.active) {
      const dx = run.touch.x - run.touch.ox;
      const dy = run.touch.y - run.touch.oy;
      const length = Math.hypot(dx, dy);
      if (length > 6) { const strength = Math.min(1, length / 45); x = dx / length * strength; y = dy / length * strength; }
    }
    const length = Math.hypot(x, y);
    if (length > 1) { x /= length; y /= length; }
    return { x, y };
  }

  function fireShot(run, m, origin, target, spread = 0) {
    const atk = m.atk;
    const angle = Math.atan2(target.y - origin.y, target.x - origin.x) + spread;
    run.shots.push({ x: origin.x, y: origin.y, vx: Math.cos(angle) * atk.speed, vy: Math.sin(angle) * atk.speed, member: m, atk, target, life: 1.6, hits: new Set(), pierce: atk.pierce, r: atk.radius, homing: m.style !== 'pierce' });
  }

  function update(run, dt) {
    const player = run.player;
    const up = run.upgrades;
    run.time += dt;

    /* Movimiento e impulso */
    const input = inputVector(run);
    player.moving = Math.hypot(input.x, input.y) > 0.05;
    if (player.moving) { run.lastDir = { x: input.x, y: input.y }; if (Math.abs(input.x) > 0.1) player.facing = Math.sign(input.x); }
    const speed = player.speed * (1 + (up.move || 0) * 0.1);
    let vx = input.x * speed, vy = input.y * speed;
    if (player.dashTime > 0) {
      player.dashTime -= dt;
      vx = player.dashDir.x * speed * 3.4;
      vy = player.dashDir.y * speed * 3.4;
      dashTick(run, dt);
    }
    const cooling = player.dashCd > 0;
    player.dashCd = Math.max(0, player.dashCd - dt);
    if (cooling && player.dashCd <= 0) dashReady(run);
    player.land = Math.max(0, (player.land || 0) - dt);
    player.invuln = Math.max(0, player.invuln - dt);
    player.x += vx * dt;
    player.y += vy * dt;
    keepInside(run, player);
    if (run.dashing) {
      const trail = run.trails[run.trails.length - 1];
      if (trail) { trail.x2 = player.x; trail.y2 = player.y + 14; }
      if (player.dashTime <= 0) dashEnd(run);
    }
    const settle = Math.exp(-dt * 14);
    run.kick.x *= settle; run.kick.y *= settle;
    const regen = (up.regen || 0) * 0.8;
    if (regen) player.hp = Math.min(player.maxHp, player.hp + regen * dt);
    if (hasRelic(run, 'fury') && player.hp > 1) player.hp = Math.max(1, player.hp - dt);

    /* Aparición de rivales y paso al Centro Pokémon */
    if (run.waveBreak > 0) {
      run.waveBreak -= dt;
      /* Se abre la tienda y se corta el fotograma: si siguiera, la comprobación
         del final volvería a dar la oleada por completada una segunda vez. */
      if (run.waveBreak <= 0) { openShop(run); return; }
    } else {
      run.spawnTimer -= dt;
      if (run.spawnTimer <= 0 && run.spawned < run.quota && run.enemies.length < 70) {
        const burst = run.wave > 3 && Math.random() < 0.25 ? 3 : Math.random() < 0.3 ? 2 : 1;
        for (let i = 0; i < burst && run.spawned < run.quota; i++) { spawnEnemy(run); run.spawned++; }
        run.spawnTimer = Math.max(0.28, 0.85 - run.wave * 0.025);
      }
    }

    /* Ataques del equipo */
    const now = performance.now();
    run.members.forEach((m, index) => {
      m.kick = Math.max(0, m.kick - dt);
      if (!run.enemies.length) m.face = player.facing;
      m.timer -= dt;
      if (m.timer > 0) return;
      const atk = m.atk;
      const origin = memberPosition(run, index, now);
      if (m.style === 'aura') {
        const targets = [];
        for (const e of run.enemies) { const reach = atk.area + e.r; if (dist2(e, player) < reach * reach) targets.push(e); }
        if (!targets.length) { m.timer = 0.2; return; }
        run.rings.push({ x: player.x, y: player.y, r: 10, max: atk.area, life: 0.35, color: m.color });
        targets.forEach(e => damageEnemy(run, e, m));
        m.kick = 0.18;
        m.timer = atk.cooldown;
        return;
      }
      let target = null, best = atk.range * atk.range;
      for (const e of run.enemies) { const d = dist2(e, origin); if (d < best) { best = d; target = e; } }
      if (!target) { m.timer = 0.15; return; }
      m.kick = 0.18;
      m.face = target.x >= origin.x ? 1 : -1;
      fireShot(run, m, origin, target);
      if (atk.double && Math.random() < atk.double) fireShot(run, m, origin, target, 0.18);   // Técnica de Disparo: ráfaga
      m.timer = atk.cooldown;
    });

    /* Proyectiles del equipo */
    compact(run.shots, shot => {
      shot.life -= dt;
      if (shot.life <= 0) return false;
      if (shot.homing && !shot.target.dead) {
        const angle = Math.atan2(shot.target.y - shot.y, shot.target.x - shot.x);
        const s = Math.hypot(shot.vx, shot.vy);
        shot.vx = Math.cos(angle) * s; shot.vy = Math.sin(angle) * s;
      }
      if (!shot.trail) shot.trail = [];
      shot.trail.push({ x: shot.x, y: shot.y });
      if (shot.trail.length > 6) shot.trail.shift();
      shot.x += shot.vx * dt; shot.y += shot.vy * dt;
      if (shot.x < -20 || shot.y < -20 || shot.x > run.width + 20 || shot.y > run.height + 20) return false;
      for (const e of run.enemies) {
        if (e.dead || shot.hits.has(e) || dist(e, shot) > e.r + shot.r) continue;
        shot.hits.add(e);
        onShotHit(run, shot, e);
        shot.pierce--;
        if (shot.pierce <= 0) return false;
      }
      return true;
    });

    /* Rivales */
    const armor = 1 - Math.min(0.6, (up.armor || 0) * 0.1);
    const contact = 7 * run.diff.damage * (1 + run.wave * 0.03) * armor;
    run.enemies.forEach(e => {
      e.flash = Math.max(0, e.flash - dt);
      e.slow = Math.max(0, e.slow - dt);
      const slowMult = e.slow > 0 ? 1 - e.slowPct : 1;
      const dx = player.x - e.x, dy = player.y - e.y;
      const d = Math.hypot(dx, dy) || 1;
      if (Math.abs(dx) > 2) e.facing = Math.sign(dx);
      let move = 1;
      if (e.kind === 'shooter') move = d > 210 ? 1 : d < 150 ? -0.7 : 0.15;
      if (e.boss) {
        e.phase = e.hp < e.maxHp * 0.5 ? 1 : 0;
        move = d > 120 ? 1 : 0.3;
        bossSpecial(run, e, dt, dx / d, dy / d);
        if (e.charging > 0) move = 0;
        if (e.dashing > 0) {
          move = 0;
          e.x += e.dashX * 430 * dt;
          e.y += e.dashY * 430 * dt;
        }
      }
      const speed = e.speed * slowMult * (e.boss && e.phase ? 1.3 : 1);
      e.x += (dx / d) * speed * move * dt + Math.sin(run.time * 3 + e.wobble) * 8 * dt;
      e.y += (dy / d) * speed * move * dt;
      keepInside(run, e);
      if (e.kind === 'shooter' || e.boss) {
        e.shootTimer -= dt * slowMult;
        if (e.shootTimer <= 0) enemyShoot(run, e, armor);
      }
      if (d < player.r + e.r - 3 && player.invuln <= 0 && player.dashTime <= 0) hurtPlayer(run, contact * e.dmg * (e.boss ? 1.8 : 1));
    });
    separateEnemies(run);

    /* Proyectiles enemigos */
    compact(run.enemyShots, s => {
      s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
      if (s.life <= 0 || s.x < -10 || s.y < -10 || s.x > run.width + 10 || s.y > run.height + 10) return false;
      if (dist(s, player) < player.r + s.r && player.invuln <= 0 && player.dashTime <= 0) { hurtPlayer(run, s.damage); return false; }
      return true;
    });

    /* Recogida de MP y objetos (al acabar la oleada, todo vuela hacia ti) */
    const magnet = 70 * (1 + (up.magnet || 0) * 0.4);
    compact(run.gems, g => {
      const d = dist(g, player);
      if (d < magnet || run.waveBreak > 0) { const pull = Math.max(260, 600 - d); g.x += (player.x - g.x) / (d || 1) * pull * dt; g.y += (player.y - g.y) / (d || 1) * pull * dt; }
      if (d < player.r + 8) { addMp(run, Math.max(1, Math.round(g.value * mpMultiplier(run)))); Sound.play('pickup'); return false; }
      return true;
    });
    compact(run.pickups, item => {
      item.life -= dt;
      if (item.life <= 0) return false;
      const d = dist(item, player);
      if (d < magnet * 0.6 || run.waveBreak > 0) { item.x += (player.x - item.x) / (d || 1) * 300 * dt; item.y += (player.y - item.y) / (d || 1) * 300 * dt; }
      if (d < player.r + 10) { collect(run, item); return false; }
      return true;
    });

    /* Efectos */
    compact(run.particles, pt => { pt.life -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; return pt.life > 0; });
    compact(run.texts, t => { t.life -= dt; t.y -= 34 * dt; return t.life > 0; });
    compact(run.beams, b => { b.life -= dt; return b.life > 0; });
    const ringGrow = Math.min(1, dt * 14);
    compact(run.rings, r => { r.life -= dt; r.r += (r.max - r.r) * ringGrow; return r.life > 0; });
    run.shake = Math.max(0, run.shake - dt * 30);
    /* Efectos del impulso */
    compact(run.streaks, s => { s.life -= dt; s.x += s.vx * dt; s.y += s.vy * dt; return s.life > 0; });
    const drag = Math.exp(-dt * 6);
    compact(run.puffs, pf => { pf.life -= dt; pf.x += pf.vx * dt; pf.y += pf.vy * dt; pf.vx *= drag; pf.vy *= drag; pf.r += pf.grow * dt; return pf.life > 0; });
    compact(run.trails, tr => { if (!tr.active) tr.life -= dt; return tr.life > 0; });
    compact(run.ghosts, gh => { gh.life -= dt; if (gh.life > 0) return true; ghostPool.push(gh.c); return false; });

    if (player.hp <= 0) return finish(false);
    if (run.waveBreak <= 0 && run.spawned >= run.quota && run.enemies.length === 0) completeWave(run);
  }

  function separateEnemies(run) {
    const list = run.enemies;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const min = (a.r + b.r) * 0.8;
        if (dx > min || dx < -min || dy > min || dy < -min) continue;   // lejos: descarte rápido
        const d2 = dx * dx + dy * dy;
        if (d2 > 0 && d2 < min * min) {
          const d = Math.sqrt(d2);
          const push = (min - d) / 2;
          const wa = a.boss ? 0.1 : 1, wb = b.boss ? 0.1 : 1;
          a.x -= dx / d * push * wa; a.y -= dy / d * push * wa;
          b.x += dx / d * push * wb; b.y += dy / d * push * wb;
        }
      }
    }
  }

  /* La órbita usa el tiempo de la partida: se detiene en pausa y en el Centro Pokémon. */
  function memberPosition(run, index) {
    const count = run.members.length;
    const angle = run.time / 0.9 +index * Math.PI * 2 / Math.max(1, count);
    const orbit = count > 1 ? 66 : 0;
    return { x: run.player.x + Math.cos(angle) * orbit, y: run.player.y + Math.sin(angle) * orbit * 0.75 };
  }

  /* ---------------------------------------------------------------- combate */
  function damageEnemy(run, enemy, m, scale = 1) {
    if (enemy.dead) return;
    const eff = effectiveness(m.type, enemy.types);
    const crit = Math.random() < (run.upgrades.crit || 0) * 0.08;
    const amount = m.atk.damage * (1 + run.synergy.bonus) * (1 + run.wave * 0.02) * scale * eff * (crit ? 2 : 1);
    enemy.hp -= amount;
    enemy.flash = 0.1;
    m.damage += amount;
    if (settings().damageNumbers) {
      const label = Math.max(1, Math.round(amount)).toString() + (crit ? '!' : '');
      run.texts.push({ x: enemy.x + rand(-8, 8), y: enemy.y - enemy.r, text: label, life: 0.7, max: 0.7, color: crit ? '#ffd23f' : eff > 1 ? '#c9f15b' : eff < 1 ? '#b8c0b8' : '#ffffff', size: crit || eff > 1 ? 15 : 12 });
    }
    if (eff > 1 && Math.random() < 0.12) run.texts.push({ x: enemy.x, y: enemy.y - enemy.r - 16, text: '¡Súper eficaz!', life: 0.9, max: 0.9, color: '#c9f15b', size: 12 });
    Sound.play(crit ? 'crit' : 'hit');
    if (enemy.hp <= 0) defeatEnemy(run, enemy, m);
  }

  function onShotHit(run, shot, enemy) {
    const m = shot.member;
    const atk = shot.atk;
    burst(run, enemy.x, enemy.y, m.color, 4, 60);
    damageEnemy(run, enemy, m);
    if (atk.slow && !enemy.dead) { enemy.slow = atk.slow; enemy.slowPct = atk.slowPct; }
    if (atk.area) {
      run.rings.push({ x: enemy.x, y: enemy.y, r: 6, max: atk.area, life: 0.3, color: m.color });
      const area2 = atk.area * atk.area;
      run.enemies.filter(e => e !== enemy && dist2(e, enemy) < area2).forEach(e => damageEnemy(run, e, m, 0.6));
    }
    if (atk.jumps) {
      let from = enemy;
      const hit = new Set([enemy]);
      for (let j = 0; j < atk.jumps; j++) {
        let next = null, best = 130;
        for (const e of run.enemies) {
          if (e.dead || hit.has(e)) continue;
          const d = dist(e, from);
          if (d < best) { best = d; next = e; }
        }
        if (!next) break;
        run.beams.push({ x1: from.x, y1: from.y, x2: next.x, y2: next.y, life: 0.15, color: m.color });
        hit.add(next);
        damageEnemy(run, next, m, 0.7);
        from = next;
      }
    }
  }

  function defeatEnemy(run, enemy, member) {
    enemy.dead = true;
    run.enemies = run.enemies.filter(e => e !== enemy);
    killSprite(enemy);
    run.rings.push({ x: enemy.x, y: enemy.y, r: 4, max: enemy.r * (enemy.boss ? 4 : 2.4), life: 0.3, color: '#ffffff' });
    run.kills++;
    if (member) member.kills++;
    burst(run, enemy.x, enemy.y, '#c9f15b', enemy.boss ? 40 : 8, enemy.boss ? 260 : 110);
    Sound.play('defeat');
    /* Esferas de MP: los rivales raros sueltan más */
    const orbs = enemy.boss ? 12 : 1;
    const spread = enemy.boss ? 40 : 0;
    for (let i = 0; i < orbs; i++) run.gems.push({ x: enemy.x + rand(-spread, spread), y: enemy.y + rand(-spread, spread), value: enemy.mp });
    const roll = Math.random();
    if (enemy.boss) {
      run.pickups.push({ x: enemy.x - 20, y: enemy.y, kind: 'berry', life: 30 }, { x: enemy.x + 20, y: enemy.y, kind: 'coin', value: 25, life: 30 });
      run.boss = null;
      run.bossesDefeated++;
      $('#boss-bar').hidden = true;
      if (settings().shake) run.shake = 14;
      banner('¡JEFE DERROTADO! Recoge sus esferas de MP', 'good');
      haptic([40, 40, 40, 40, 150]);
    } else if (roll < 0.035) run.pickups.push({ x: enemy.x, y: enemy.y, kind: 'berry', life: 12 });
    else if (roll < 0.085) run.pickups.push({ x: enemy.x, y: enemy.y, kind: 'coin', value: 3, life: 12 });
  }

  /* Ataques especiales de cada jefe */
  function bossSpecial(run, e, dt, nx, ny) {
    e.charging = Math.max(0, e.charging - dt);
    e.dashing = Math.max(0, e.dashing - dt);
    if (e.charging > 0 && e.charging - dt <= 0) { e.dashing = 0.65; Sound.play('wave'); }
    e.special -= dt;
    if (e.special > 0) return;
    if (e.style === 'charge') {
      e.charging = 0.9;          // se para y brilla: aviso antes de cargar
      e.flash = 0.9;
      e.dashX = nx; e.dashY = ny;
      e.special = e.phase ? 3.6 : 5;
    } else if (e.style === 'summon') {
      const count = e.phase ? 4 : 3;
      for (let i = 0; i < count; i++) {
        spawnEnemy(run);
        const minion = run.enemies[run.enemies.length - 1];
        const a = i * Math.PI * 2 / count;
        minion.x = e.x + Math.cos(a) * 60; minion.y = e.y + Math.sin(a) * 60;
        keepInside(run, minion);
      }
      run.rings.push({ x: e.x, y: e.y, r: 10, max: 90, life: 0.4, color: TYPE_COLORS[e.types[0]] });
      e.special = e.phase ? 5 : 7;
    } else {
      const color = TYPE_COLORS[e.types[0]];
      const dmg = 6 * run.diff.damage * (1 + run.wave * 0.025);
      for (let arm = 0; arm < 3; arm++) for (let i = 0; i < 6; i++) {
        const a = run.time * 0.8 + arm * Math.PI * 2 / 3 + i * 0.16;
        const v = 90 + i * 16;
        run.enemyShots.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 6, damage: dmg * 1.2, life: 6, color });
      }
      e.special = e.phase ? 4 : 5.5;
    }
  }

  function enemyShoot(run, e, armor) {
    const player = run.player;
    const dmg = 6 * run.diff.damage * (1 + run.wave * 0.025) * armor * e.dmg;
    const color = TYPE_COLORS[e.types[0]];
    if (e.boss) {
      const count = e.phase ? 14 : 10;
      const offset = run.time;
      for (let i = 0; i < count; i++) {
        const a = offset + i * Math.PI * 2 / count;
        run.enemyShots.push({ x: e.x, y: e.y, vx: Math.cos(a) * 130, vy: Math.sin(a) * 130, r: 7, damage: dmg * 1.4, life: 6, color });
      }
      const aim = Math.atan2(player.y - e.y, player.x - e.x);
      run.enemyShots.push({ x: e.x, y: e.y, vx: Math.cos(aim) * 190, vy: Math.sin(aim) * 190, r: 8, damage: dmg * 1.6, life: 6, color });
      e.shootTimer = e.phase ? 1.8 : 2.6;
    } else {
      const aim = Math.atan2(player.y - e.y, player.x - e.x);
      run.enemyShots.push({ x: e.x, y: e.y, vx: Math.cos(aim) * 150, vy: Math.sin(aim) * 150, r: 5, damage: dmg, life: 5, color });
      e.shootTimer = rand(2.4, 3.4);
    }
  }

  function hurtPlayer(run, amount) {
    const player = run.player;
    player.hp -= amount * (hasRelic(run, 'boots') ? 1.2 : 1);
    player.invuln = 0.6;
    if (settings().shake) run.shake = 7;
    burst(run, player.x, player.y, '#ed6b55', 6, 120);
    Sound.play('hurt');
    haptic(amount >= 15 ? 70 : 35);
  }

  function addMp(run, amount) {
    run.mp += amount;
    run.mpWave += amount;
    run.mpTotal += amount;
  }

  function collect(run, item) {
    const player = run.player;
    if (item.kind === 'berry') {
      const heal = Math.round(player.maxHp * 0.2);
      player.hp = Math.min(player.maxHp, player.hp + heal);
      run.texts.push({ x: player.x, y: player.y - 24, text: `+${heal} PS`, life: 1, max: 1, color: '#7ee08a', size: 14 });
      Sound.play('heal');
    } else {
      const value = Math.round(item.value * coinMultiplier(run));
      run.coins += value;
      run.pickupCoins = (run.pickupCoins || 0) + value;
      App.profile.coins += value;
      run.texts.push({ x: player.x, y: player.y - 24, text: `+${value} ✦`, life: 1, max: 1, color: '#ffd23f', size: 14 });
      Sound.play('coin');
    }
  }

  function dash() {
    const run = App.run;
    if (!run || run.paused || run.upgrading || run.ended || run.countdown > 0) return;
    const player = run.player;
    if (player.dashCd > 0) return;
    const dir = inputVector(run);
    const length = Math.hypot(dir.x, dir.y);
    player.dashDir = length > 0.1 ? { x: dir.x / length, y: dir.y / length } : (run.lastDir ? { ...run.lastDir } : { x: player.facing, y: 0 });
    const l2 = Math.hypot(player.dashDir.x, player.dashDir.y) || 1;
    player.dashDir.x /= l2; player.dashDir.y /= l2;
    if (Math.abs(player.dashDir.x) > 0.1) player.facing = Math.sign(player.dashDir.x);
    player.dashTime = 0.16;
    player.invuln = Math.max(player.invuln, 0.3);
    player.dashCd = dashCooldown(run);
    dashStart(run);
    Sound.play('dash');
    haptic(14);
  }

  /* ---------------------------------------------------------------- animación del impulso
     Arranque: golpe de cámara, doble onda, estallido de líneas y polvo.
     Durante: imágenes residuales, líneas de velocidad, chispas y estela en el suelo.
     Final: polvo de frenada y aplastamiento. Recarga lista: pulso de luz. */
  const DUST = { forest: '#cdbb8a', beach: '#c9ab6c', cave: '#8a938e' };
  const DASH_COLORS = ['#c9f15b', '#5ad1e6'];
  const ghostPool = [];

  function dashStart(run) {
    const p = run.player, d = p.dashDir;
    run.dashing = true;
    if (settings().shake) { run.kick.x = d.x * 8; run.kick.y = d.y * 8; }
    run.rings.push(
      { x: p.x, y: p.y, r: 4, max: 62, life: 0.32, color: '#c9f15b' },
      { x: p.x, y: p.y, r: 2, max: 36, life: 0.22, color: '#ffffff' }
    );
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * TAU + rand(-0.12, 0.12), s = rand(340, 560);
      run.streaks.push({ x: p.x + Math.cos(a) * 12, y: p.y + Math.sin(a) * 12, vx: Math.cos(a) * s, vy: Math.sin(a) * s, len: rand(10, 22), w: 2, life: 0.18, max: 0.18, color: i % 2 ? '#ffffff' : '#c9f15b' });
    }
    dustPuffs(run, p.x - d.x * 10, p.y + 16 - d.y * 4, 8, -d.x, -d.y);
    run.trails.push({ x1: p.x, y1: p.y + 14, x2: p.x, y2: p.y + 14, life: 0.55, max: 0.55, active: true });
    run.ghostTimer = 0;
  }

  function dashTick(run, dt) {
    const p = run.player, d = p.dashDir;
    run.ghostTimer -= dt;
    if (run.ghostTimer <= 0) { addGhost(run, DASH_COLORS[run.ghosts.length % 2]); run.ghostTimer = 0.028; }
    for (let i = 0; i < 3; i++) {
      const side = rand(-18, 18);
      run.streaks.push({
        x: p.x - d.x * 16 - d.y * side + rand(-6, 6), y: p.y - d.y * 16 + d.x * side + rand(-12, 8),
        vx: -d.x * 280, vy: -d.y * 280, len: rand(24, 46), w: rand(1.5, 3), life: 0.16, max: 0.16,
        color: Math.random() < 0.5 ? '#ffffff' : '#c9f15b'
      });
    }
    if (Math.random() < 0.6) {
      const a = Math.atan2(-d.y, -d.x) + rand(-0.8, 0.8), s = rand(60, 160);
      run.particles.push({ x: p.x + rand(-8, 8), y: p.y + rand(-14, 10), vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.15, 0.3), max: 0.3, size: rand(2, 4), color: DASH_COLORS[(Math.random() * 2) | 0] });
    }
  }

  function dashEnd(run) {
    const p = run.player, d = p.dashDir;
    run.dashing = false;
    const trail = run.trails[run.trails.length - 1];
    if (trail) trail.active = false;
    p.land = 0.14;
    dustPuffs(run, p.x + d.x * 6, p.y + 16, 7, d.x, d.y);
    run.rings.push({ x: p.x, y: p.y + 12, r: 6, max: 30, life: 0.2, color: '#ffffff' });
  }

  function dashReady(run) {
    const p = run.player;
    run.rings.push({ x: p.x, y: p.y, r: 30, max: 14, life: 0.3, color: '#c9f15b' });
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU;
      run.particles.push({ x: p.x + Math.cos(a) * 26, y: p.y + Math.sin(a) * 26, vx: -Math.cos(a) * 60, vy: -Math.sin(a) * 60 - 20, life: 0.3, max: 0.3, size: 3, color: '#c9f15b' });
    }
    Sound.play('ready');
  }

  function dustPuffs(run, x, y, count, dx = 0, dy = 0) {
    const color = DUST[run.arena] || DUST.forest;
    const directed = dx !== 0 || dy !== 0;
    const base = Math.atan2(dy, dx);
    for (let i = 0; i < count; i++) {
      const a = directed ? base + rand(-1.1, 1.1) : rand(0, TAU);
      const s = directed ? rand(50, 130) : rand(20, 70);
      run.puffs.push({ x: x + rand(-5, 5), y: y + rand(-3, 3), vx: Math.cos(a) * s, vy: Math.sin(a) * s * 0.45, r: rand(3, 6), grow: rand(18, 32), life: rand(0.35, 0.55), max: 0.55, color });
    }
  }

  /* Copia teñida (silueta) del entrenador en ese instante: la "imagen residual". */
  function addGhost(run, color) {
    const tr = run.trainer;
    if (!tr) return;
    const src = tr.g.canvas;
    const c = ghostPool.pop() || document.createElement('canvas');
    if (c.width !== src.width || c.height !== src.height) { c.width = src.width; c.height = src.height; }
    const g = c.getContext('2d');
    g.globalCompositeOperation = 'copy';
    g.drawImage(src, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, c.width, c.height);
    g.globalCompositeOperation = 'source-over';
    run.ghosts.push({ c, x: run.player.x, y: run.player.y, life: 0.34, max: 0.34 });
  }

  function burst(run, x, y, color, count, speed) {
    if (run.particles.length > 260) return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = rand(speed * 0.3, speed);
      run.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.2, 0.45), max: 0.45, size: rand(2, 4.5), color });
    }
  }

  /* ---------------------------------------------------------------- Centro Pokémon */
  const START_MP = 30;   // para comprar un Pokémon en la preparación
  function openShop(run) {
    /* Lo que quede en el suelo se recoge solo */
    run.gems.forEach(g => addMp(run, Math.max(1, Math.round(g.value * mpMultiplier(run)))));
    run.gems.length = 0;
    run.pickups.forEach(item => collect(run, item));
    run.pickups.length = 0;
    run.enemyShots.length = 0;
    run.waveBreak = 0;
    run.upgrading = true;
    run.keys.clear();
    run.touch.active = false;
    $('#joystick').hidden = true;
    $('#banner').className = 'banner';
    Sound.play('level');
    run.rerolls = 0;
    rollOffers(run);
    setShopTab(run.shopTab);
    renderShop(run);
    $('#shop-overlay').hidden = false;
    setTimeout(() => { const b = $('#next-wave-button'); if (b && App.run === run && run.upgrading) b.focus({ preventScroll: true }); }, 60);
  }

  function closeShop() {
    const run = App.run;
    if (!run || !run.upgrading || run.ended) return;
    run.upgrading = false;
    run.waveBreak = 0;
    $('#shop-overlay').hidden = true;
    Sound.play('click');
    if (run.wave === 0) {
      run.countdown = 1.8;
      $('#countdown').hidden = false;
      $('#countdown-number').textContent = ARENAS[run.arena].name;
    }
    nextWave(run);
    run.lastTime = performance.now();
  }

  const pips = (rank, max) => `<i class="pips" aria-label="${rank} de ${max}">${'<b></b>'.repeat(rank)}${'<span></span>'.repeat(max - rank)}</i>`;

  function shopButton({ action, icon, name, desc, rank, max, cost, mp }) {
    const maxed = rank >= max;
    const afford = mp >= cost;
    return `<button class="shop-buy${maxed ? ' is-max' : afford ? '' : ' is-poor'}" data-buy="${action}" ${maxed || !afford ? 'disabled' : ''}>
      <span class="shop-buy-icon">${icon}</span>
      <span class="shop-buy-text"><b>${name}</b><small>${desc}</small>${pips(rank, max)}</span>
      <span class="shop-cost">${maxed ? 'MÁX' : `${cost}<small>MP</small>`}</span>
    </button>`;
  }

  function renderShop(run) {
    const next = run.wave + 1;
    $('#shop-kicker').textContent = run.wave ? `OLEADA ${run.wave} SUPERADA` : `PREPARACIÓN · ${ARENAS[run.arena].name.toUpperCase()}`;
    if (isBossWave(next) && !run.nextBoss) run.nextBoss = chooseBoss(run, next);
    const style = run.nextBoss && BOSS_STYLES[bossStyle(run.nextBoss)];
    $('#shop-sub').textContent = isBossWave(next)
      ? `¡Se acerca ${dex(run.nextBoss).name}! ${style.name}: ${style.hint}`
      : run.rule ? `Reto semanal «${run.rule.name}»: ${run.rule.text}` : 'Compra Pokémon (dos iguales evolucionan) y mejora al entrenador.';
    $('#shop-mp').textContent = run.mp;
    $('#shop-earned').textContent = `+${run.mpWave} esta oleada`;
    $('#shop-next').textContent = run.mode === 'challenge' ? `Siguiente: oleada ${next} de ${CHALLENGE_WAVES}${isBossWave(next) ? ' · ¡JEFE!' : ''}` : `Siguiente: oleada ${next}${isBossWave(next) ? ' · ¡JEFE!' : ''}`;

    const offers = run.offers.map((o, i) => {
      const data = dex(o.id), price = monPrice(o.id, run.wave);
      const same = run.members.find(m => m.id === o.id && m.stars === 0 && canMerge(m));
      const full = !same && run.members.length >= teamMax(run);
      const note = same ? (data.evolvesTo.length ? `⇪ Fusión → ${data.evolvesTo.map(t => dex(t).name).join(' / ')}` : '★ Fusión: +30 % de daño') : full ? 'Equipo lleno' : `${ATTACK_STYLES[attackStyle(o.id)].name} · ${typeName(data.types[0])}`;
      return `<button class="offer${same ? ' merge' : ''}" style="--type:${TYPE_COLORS[data.types[0]]}" data-buy="offer:${i}" ${o.sold || full || run.mp < price ? 'disabled' : ''}>
        ${o.sold ? '<span class="offer-sold">VENDIDO</span>' : ''}
        ${spriteImg(o.id, '', false)}<b>${data.name}</b>${rarityChip(data.rarity)}
        <small>${note}</small><span class="offer-price">${price} MP</span>
      </button>`;
    }).join('');
    const reroll = rerollCost(run.wave, run.rerolls);
    const team = run.members.map((m, i) => {
      const refund = Math.floor(m.paid / 2);
      const stars = m.stars ? `<em class="stars">${'★'.repeat(m.stars)}</em>` : '';
      return `<div class="run-mon" style="--type:${m.color}">${spriteImg(m.id, '', false)}<span><b>${m.data.name}${stars}</b><small>${m.stats.dps.toFixed(1)} daño/s · ${m.styleDef.name}</small></span>
        ${run.members.length > 1 ? `<button class="btn btn-light btn-small" data-buy="sell:${i}" title="Vender por ${refund} MP">Vender ${refund}</button>` : ''}</div>`;
    }).join('');
    const relic = run.relicOffer && RELICS.find(r => r.id === run.relicOffer.id);
    const relicHtml = relic ? `<button class="relic-offer" data-buy="relic" ${run.relicOffer.sold || run.mp < relicCost(relic, run.wave) ? 'disabled' : ''}>
        <span class="relic-icon">${relic.icon}</span><span><b>${run.relicOffer.sold ? 'Comprado · ' : 'OBJETO ARRIESGADO · '}${relic.name}</b><small>${relic.text}</small></span><span class="offer-price">${relicCost(relic, run.wave)} MP</span></button>` : '';
    const owned = run.relics.length ? `<p class="relic-owned">Objetos: ${run.relics.map(id => { const r = RELICS.find(x => x.id === id); return `<span title="${r.text}">${r.icon} ${r.name}</span>`; }).join(' ')}</p>` : '';
    $('#shop-team').innerHTML = `${relicHtml}${owned}<div class="offers">${offers}</div>
      <div class="offers-bar"><button class="btn btn-dark btn-small" data-buy="reroll" ${run.mp < reroll ? 'disabled' : ''}>↻ Nuevas ofertas · ${reroll} MP</button><small>Dos Pokémon iguales se fusionan y evolucionan.</small></div>
      <h3 class="run-team-title">Tu equipo (${run.members.length}/${teamMax(run)})</h3><div class="run-team">${team}</div>`;

    const player = run.player;
    $('#shop-trainer').innerHTML = `<p class="shop-hp">PS <b>${Math.ceil(player.hp)}/${player.maxHp}</b></p>` + UPGRADES.map(u => {
      const rank = run.upgrades[u.id] || 0;
      return shopButton({ action: `up:${u.id}`, icon: u.icon, name: u.name, desc: u.text, rank, max: u.max, cost: upgradeCost(u, rank), mp: run.mp });
    }).join('');

    const potion = $('#potion-button');
    const cost = potionCost(run.wave);
    const full = player.hp >= player.maxHp;
    potion.innerHTML = `✚ Poción <small>${full ? 'PS al máximo' : `+50 % PS · ${cost} MP`}</small>`;
    potion.disabled = full || run.mp < cost || mod(run, 'noPotion', false);
    if (mod(run, 'noPotion', false)) potion.innerHTML = '✚ Poción <small>No hay pociones esta semana</small>';
  }

  function setShopTab(tab) {
    const run = App.run;
    if (run) run.shopTab = tab;
    $$('[data-shop-tab]').forEach(b => {
      const on = b.dataset.shopTab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    $('#shop-team').hidden = tab !== 'team';
    $('#shop-trainer').hidden = tab !== 'trainer';
  }

  function buy(action) {
    const run = App.run;
    if (!run || !run.upgrading) return;
    const [kind, a, b] = action.split(':');
    if (kind === 'offer') {
      const o = run.offers[Number(a)];
      if (!o || o.sold) return;
      const price = monPrice(o.id, run.wave);
      const same = run.members.find(m => m.id === o.id && m.stars === 0 && canMerge(m));
      if (run.mp < price || (!same && run.members.length >= teamMax(run))) return Sound.play('error');
      run.mp -= price;
      o.sold = true;
      const notes = [];
      let merged = same;
      if (same) { same.paid += price; notes.push(mergeInto(run, same)); }
      else { const m = makeMember(o.id, ownerOf(o.id), run.members.length); m.paid = price; run.members.push(m); merged = m; }
      const before = run.members.length;
      settleMerges(run, notes);
      if (run.members.length < before) merged = run.members.reduce((best, m) => (m.data.stage === 'f' || m.stars > best.stars ? m : best), run.members[0]);
      refreshTeam(run);
      renderHudTeam();
      if (notes.length) { toast(notes.join(' '), 'success'); celebrate(merged, notes[notes.length - 1].replace(/^¡|!$/g, '')); }
    } else if (kind === 'sell') {
      const i = Number(a), m = run.members[i];
      if (!m || run.members.length <= 1) return;
      run.mp += Math.floor(m.paid / 2);
      killSprite(m);
      run.members.splice(i, 1);
      refreshTeam(run);
      renderHudTeam();
    } else if (kind === 'relic') {
      const relic = run.relicOffer && !run.relicOffer.sold && RELICS.find(r => r.id === run.relicOffer.id);
      if (!relic || run.mp < relicCost(relic, run.wave)) return Sound.play('error');
      run.mp -= relicCost(relic, run.wave);
      run.relicOffer.sold = true;
      run.relics.push(relic.id);
      applyRelic(run, relic.id);
      refreshTeam(run);
      toast(`${relic.icon} ${relic.name}: ${relic.text}`, 'success');
    } else if (kind === 'reroll') {
      const cost = rerollCost(run.wave, run.rerolls);
      if (run.mp < cost) return Sound.play('error');
      run.mp -= cost;
      run.rerolls++;
      rollOffers(run);
    } else if (kind === 'up') {
      const u = UPGRADES.find(x => x.id === a);
      const rank = run.upgrades[a] || 0;
      if (!u || rank >= u.max) return;
      const cost = upgradeCost(u, rank);
      if (run.mp < cost) return Sound.play('error');
      run.mp -= cost;
      run.upgrades[a] = rank + 1;
      if (a === 'health') { run.player.maxHp += 25; run.player.hp = Math.min(run.player.maxHp, run.player.hp + 25); }
      if (['range', 'damage', 'haste'].includes(a)) refreshTeam(run);
    }
    run.purchases++;
    Sound.play('coin');
    renderShop(run);
  }

  function buyPotion() {
    const run = App.run;
    if (!run || !run.upgrading) return;
    const cost = potionCost(run.wave);
    const player = run.player;
    if (player.hp >= player.maxHp || run.mp < cost || mod(run, 'noPotion', false)) return Sound.play('error');
    run.mp -= cost;
    player.hp = Math.min(player.maxHp, player.hp + player.maxHp * 0.5);
    Sound.play('heal');
    renderShop(run);
  }

  function shopClick(event) {
    const tab = event.target.closest('[data-shop-tab]');
    if (tab) { setShopTab(tab.dataset.shopTab); Sound.play('click'); return; }
    const button = event.target.closest('[data-buy]');
    if (button && !button.disabled) buy(button.dataset.buy);
  }

  /* ---------------------------------------------------------------- pausa y final */
  function togglePause(force) {
    const run = App.run;
    if (!run || run.ended || run.upgrading) return;
    run.paused = typeof force === 'boolean' ? force : !run.paused;
    run.keys.clear();
    run.touch.active = false;
    $('#joystick').hidden = true;
    if (run.paused) {
      $('#pause-stats').innerHTML = `<span>Oleada <b>${run.wave}</b></span><span>Bajas <b>${run.kills}</b></span><span>Tiempo <b>${formatTime(run.time)}</b></span><span>Fichas <b>+${run.coins}</b></span>`;
      $('#pause-sound').checked = settings().sound;
      $('#pause-damage').checked = settings().damageNumbers;
    }
    $('#pause-overlay').hidden = !run.paused;
    run.lastTime = performance.now();
  }

  function finish(victory, abandoned = false) {
    const run = App.run;
    if (!run || run.ended) return;
    run.ended = true;
    run.upgrading = false;
    cancelAnimationFrame(frame);
    const p = App.profile;
    const reachedWave = victory ? run.wave : Math.max(0, run.wave - 1);
    /* Abandonar no da experiencia ni bonus: evita empezar y abandonar para subir de nivel */
    const endBonus = Math.round((victory ? END_COINS.victory : abandoned ? 0 : Math.max(10, reachedWave * END_COINS.perWave)) * run.diff.reward * coinMultiplier(run));
    run.coins += endBonus;
    p.coins += endBonus;
    p.bestWave = Math.max(p.bestWave, reachedWave);
    p.stats.runs++;
    p.stats.kills += run.kills;
    p.stats.bosses += run.bossesDefeated;
    p.stats.playTime += run.time;
    p.stats.synergy = Math.max(p.stats.synergy || 0, run.synergy.count);
    if (victory && run.mode === 'challenge') p.stats.wins++;

    /* Experiencia permanente para el equipo */
    /* La experiencia va al Pokémon de tu caja de cada línea (no a las evoluciones de la partida) */
    const byOwner = new Map();
    run.members.forEach(m => {
      const g = byOwner.get(m.owner) || { m: { id: m.owner, data: dex(m.owner), damage: 0, kills: 0 }, best: m };
      g.m.damage += m.damage; g.m.kills += m.kills;
      byOwner.set(m.owner, g);
    });
    const gains = [...byOwner.values()].map(({ m }) => {
      const xp = abandoned ? 0 : Math.round(reachedWave * 4 + m.kills * 1.2 + (victory ? 30 : 0));
      return { m, xp, ...grantPokemonXp(m.id, xp) };
    });
    const summary = { mode: run.mode, difficulty: run.diffKey, reached: reachedWave, kills: run.kills, merges: run.merges, stars: run.bestStars, bosses: run.bossesDefeated, abandoned, victory, team: App.profile.team.slice() };
    const before = Meta.ensure(p) && JSON.parse(JSON.stringify(p.missions));
    if (App.account === GUEST_ID) Meta.applyRun(p, summary);
    report(run, 'run-finish', {
      victory, abandoned, synergy: run.synergy.count, bosses: run.bossesDefeated, time: Math.round(run.time), merges: run.merges, stars: run.bestStars,
      owners: [...byOwner.values()].map(({ m }) => ({ id: m.id, kills: m.kills })),
      members: run.members.map(m => ({ id: m.id, stars: m.stars })), upgrades: run.upgrades
    });
    /* Cuentas: cuando el servidor responde, se muestran las misiones que avanzaron */
    const showAlmost = () => { if (App.run === run || !$('#result-overlay').hidden) $('#result-almost').innerHTML = almostHtml(run, reachedWave, gains, before, summary); };
    if (run.sync) run.sync.then(d => { if (d && d.weeklyReward) summary.weeklyReward = d.weeklyReward; showAlmost(); });
    const unlocked = checkAchievements();
    renderHeader();
    Sound.play(victory ? 'win' : 'lose');
    haptic(victory ? [50, 50, 50, 50, 200] : [250]);
    keepAwake(false);

    $('#boss-bar').hidden = true;
    $('#pause-overlay').hidden = true;
    $('#shop-overlay').hidden = true;
    $('#countdown').hidden = true;
    $('#result-icon').textContent = victory ? '♛' : abandoned ? '⚑' : '♥';
    $('#result-kicker').textContent = victory ? (run.mode === 'weekly' ? `RETO SEMANAL · ${run.rule.name.toUpperCase()}` : 'RETO COMPLETADO') : abandoned ? 'PARTIDA ABANDONADA' : `FIN DE LA PARTIDA · ${MODES[run.mode].name.toUpperCase()}`;
    $('#result-title').textContent = victory ? '¡Victoria!' : reachedWave > run.prevBest ? '¡Nuevo récord!' : '¡Buen combate!';
    $('#result-stats').innerHTML = [
      ['Superadas', reachedWave], ['Derrotados', run.kills], ['Tiempo', formatTime(run.time)], ['Fichas', `+${run.coins}`], ['MP ganados', run.mpTotal]
    ].map(([l, v]) => `<div><small>${l}</small><b>${v}</b></div>`).join('');
    const mvp = gains.reduce((top, g) => (g.m.damage > top.m.damage ? g : top), gains[0]);
    $('#result-team').innerHTML = gains.map(g => {
      const levelUp = g.to > g.from;
      const data = g.m.data;
      const canEvolve = data.evolvesTo.length && g.to >= data.evolveLevel && data.evolvesTo.some(t => !p.collection.includes(t));
      return `<div class="result-mon${g === mvp && g.m.damage > 0 ? ' mvp' : ''}">
        ${g === mvp && g.m.damage > 0 ? '<span class="mvp-badge">MVP</span>' : ''}
        ${spriteImg(g.m.id, '', false)}
        <b>${data.name}</b>
        <small>${fmt(g.m.damage)} daño · ${g.m.kills} bajas</small>
        <em>+${g.xp} EXP${levelUp ? ` · <strong>Nv ${g.from} → ${g.to}</strong>` : ''}</em>
        ${canEvolve ? '<span class="evolve-ready">¡Puede evolucionar!</span>' : ''}
      </div>`;
    }).join('');
    $('#result-almost').innerHTML = almostHtml(run, reachedWave, gains, before, summary);
    $('#result-unlocks').innerHTML = unlocked.length ? unlocked.map(a => `<span class="unlock">${a.icon} <b>${a.name}</b> +${a.reward} ✦</span>`).join('') : '';
    $('#result-overlay').hidden = false;
    setTimeout(() => $('#again-button').focus(), 50);
  }

  /* «Casi lo consigues»: récord cercano, Pokémon a punto de subir y misiones que avanzaron */
  function almostHtml(run, reached, gains, missionsBefore, summary) {
    const p = App.profile;
    const lines = [];
    if (summary.weeklyReward) lines.push(`✪ <b>¡Reto semanal superado!</b> +${summary.weeklyReward} fichas`);
    if (!summary.victory && reached < run.prevBest && run.prevBest - reached <= 3) lines.push(`⚑ Te faltaron <b>${run.prevBest - reached + 1} oleada${run.prevBest - reached ? 's' : ''}</b> para batir tu récord (${run.prevBest}).`);
    else if (reached > run.prevBest) lines.push(`⚑ <b>¡Nuevo récord!</b> Oleada ${reached}.`);
    const close = gains.map(g => ({ g, lvl: pokemonLevel(g.m.id) })).filter(x => x.lvl.level < MAX_POKEMON_LEVEL)
      .map(x => ({ ...x, left: xpForLevel(x.lvl.level) - x.lvl.xp })).sort((a, b) => a.left - b.left)[0];
    if (close && close.left <= 40) lines.push(`⇧ <b>${close.g.m.data.name}</b> está a ${close.left} EXP de subir al nivel ${close.lvl.level + 1}.`);
    const ms = Meta.ensure(p).missions;
    dailyMissions().forEach(m => {
      const was = (missionsBefore && missionsBefore.progress[m.id]) || 0, now = ms.progress[m.id] || 0;
      if (ms.claimed.includes(m.id)) return;
      if (now >= m.n && was < m.n) lines.push(`☑ <b>Misión completada:</b> ${m.text} · reclama +${m.reward} ✦ en Inicio`);
      else if (now > was) lines.push(`☐ ${m.text}: ${now}/${m.n}`);
    });
    const t = trainerLevel(p.trainerXp || 0);
    lines.push(`★ Entrenador nivel ${t.level} · ${t.xp}/${t.next} EXP`);
    return lines.map(l => `<p>${l}</p>`).join('');
  }

  /* keepScreen: al pulsar "Jugar otra vez" no se sale de pantalla completa */
  function exit(keepScreen = false) {
    const run = App.run;
    cancelAnimationFrame(frame);
    if (!keepScreen) { leaveFullscreen(); keepAwake(false); }
    App.run = null;
    if (run) run.ended = true;
    clearTimeout(groundTimer);
    clearSprites();
    world.style.transform = '';
    document.body.classList.remove('playing', 'touch-ui');
    $('#stage').hidden = true;
    $$('#stage .overlay').forEach(o => { o.hidden = true; });
    $('#joystick').hidden = true;
    $('#banner').className = 'banner';
  }

  /* ---------------------------------------------------------------- HUD */
  function banner(text, kind = '') {
    const el = $('#banner');
    el.textContent = text;
    el.className = 'banner';
    void el.offsetWidth;
    el.className = `banner show ${kind}`;
  }

  function renderHudTeam() {
    const run = App.run;
    if (!run) return;
    $('#hud-team').innerHTML = run.members.map((m, i) => {
      return `<span class="hud-mon" style="--type:${m.color}" title="${m.data.name} · ${m.styleDef.name}">${spriteImg(m.id, '', false)}<b>${'★'.repeat(m.stars)}</b><i class="cd" data-cd="${i}"></i></span>`;
    }).join('');
    cdElements = $$('#hud-team [data-cd]');
    cdElements.forEach((el, i) => hudCache.delete(`cd${i}|--cd`));
  }

  /* El HUD se actualiza cada fotograma: los nodos se buscan una sola vez y
     solo se escribe en el DOM cuando el valor cambia de verdad. */
  const hudCache = new Map();
  const hudNodes = new Map();
  let cdElements = [];
  const node = id => {
    let el = hudNodes.get(id);
    if (!el) { el = document.getElementById(id); hudNodes.set(id, el); }
    return el;
  };
  function changed(key, value) {
    if (hudCache.get(key) === value) return false;
    hudCache.set(key, value);
    return true;
  }
  function setText(id, value) { const el = node(id); if (el && changed(id, value)) el.textContent = value; }
  function setStyle(id, prop, value, el = node(id)) { if (el && changed(`${id}|${prop}`, value)) el.style.setProperty(prop, value); }
  function setClass(id, cls, on) { const el = node(id); if (el && changed(`${id}.${cls}`, on)) el.classList.toggle(cls, on); }
  const pct = value => `${value.toFixed(1)}%`;

  function updateHud(run) {
    const player = run.player;
    const remaining = run.enemies.length + Math.max(0, run.quota - run.spawned);
    setText('hud-wave', String(run.wave));
    setText('hud-enemies', String(remaining));
    setText('hud-time', formatTime(run.time));
    setText('hud-mp', String(run.mp));
    setText('hud-coins', `+${run.coins}`);
    setStyle('hp-fill', 'width', pct(Math.max(0, player.hp / player.maxHp * 100)));
    setClass('hp-fill', 'low', player.hp / player.maxHp < 0.3);
    setText('hp-text', `${Math.max(0, Math.ceil(player.hp))}/${player.maxHp}`);
    /* Barra "OLEADA": progreso de la oleada actual */
    setStyle('xp-fill', 'width', pct(run.quota ? Math.min(100, (1 - remaining / run.quota) * 100) : 0));
    const dashReady = player.dashCd <= 0;
    setText('dash-text', dashReady ? 'IMPULSO ✓' : `IMPULSO ${player.dashCd.toFixed(1)}`);
    setClass('dash-text', 'dash-ready', dashReady);
    setClass('dash-button', 'cooling', !dashReady);
    setStyle('dash-button', '--cd', dashReady ? '0' : (player.dashCd / dashCooldown(run)).toFixed(3));
    if (run.boss) setStyle('boss-fill', 'width', pct(Math.max(0, run.boss.hp / run.boss.maxHp * 100)));
    run.members.forEach((m, i) => {
      const el = cdElements[i];
      if (el) setStyle(`cd${i}`, '--cd', Math.max(0, Math.min(1, m.timer / m.atk.cooldown)).toFixed(3), el);
    });
  }

  /* ================================================================ dibujo
     Todo es pixel art sobre una misma rejilla: cada píxel del mundo mide PIX×PIX
     píxeles de pantalla. Los lienzos se pintan a resolución reducida y se amplían
     sin suavizado; las figuras se dibujan con primitivas de píxel (sin bordes
     suavizados) y el mapa se reduce a una paleta con tramado ordenado.
     Tres capas, de abajo arriba:
       #ground        el mapa (pintado una vez) + lo que está a ras de suelo y se mueve
       #sprite-layer  Pokémon animados (GIF, a tamaño natural exacto) y entrenador
       #arena         proyectiles, partículas, barras, luz, ambiente y textos
     ================================================================ */
  const TAU = Math.PI * 2;
  const PIX = 2;
  function ensureLayer(id, tag, className) {
    let el = document.getElementById(id);
    if (!el) { el = document.createElement(tag); el.id = id; el.className = className; canvas.before(el); }
    return el;
  }
  const groundCanvas = ensureLayer('ground', 'canvas', '');
  const gctx = groundCanvas.getContext('2d');
  const layer = ensureLayer('sprite-layer', 'div', 'sprite-layer');
  const world = document.getElementById('world') || canvas.parentElement;
  const staticGround = document.createElement('canvas');
  let groundTimer = 0;
  let lastDrawTime = 0;

  const hexA = (hex, a) => `${hex}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0')}`;
  const rgbOf = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  /* Matriz de Bayer 4×4 (tramado ordenado), centrada en 0: de -0,47 a +0,47 */
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16 - 0.5);
  const bayer = (x, y) => BAYER[(y & 3) * 4 + (x & 3)];

  /* Números aleatorios con semilla: el mismo mapa al cambiar el tamaño de la ventana. */
  function seeded(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------------------------------------------------------------- primitivas de píxel
     Coordenadas en píxeles de pantalla (CSS); todo se ajusta a la rejilla de PIX. */
  const sp = v => Math.round(v / PIX) * PIX;
  function pxRect(g, x, y, w, h) { g.fillRect(sp(x), sp(y), Math.max(PIX, sp(w)), Math.max(PIX, sp(h))); }
  function pxEllipse(g, cx, cy, rx, ry) {
    cx = sp(cx); cy = sp(cy);
    rx = Math.max(PIX / 2, rx); ry = Math.max(PIX / 2, ry);
    const top = sp(ry);
    for (let dy = -top; dy <= top; dy += PIX) {
      const f = 1 - (dy * dy) / (ry * ry);
      if (f < 0) continue;
      const hw = sp(rx * Math.sqrt(f));
      g.fillRect(cx - hw, cy + dy, Math.max(PIX, hw * 2), PIX);
    }
  }
  const pxDisc = (g, cx, cy, r) => pxEllipse(g, cx, cy, r, r);
  function pxRing(g, cx, cy, rx, ry = rx, thick = PIX, dash = 0, offset = 0) {
    const n = Math.max(8, Math.ceil(TAU * Math.max(rx, ry) / PIX));
    const t = Math.max(PIX, sp(thick)), half = t / 2;
    for (let i = 0; i < n; i++) {
      if (dash && Math.floor((i + offset) / dash) % 2) continue;
      const a = i / n * TAU;
      g.fillRect(sp(cx + Math.cos(a) * rx - half), sp(cy + Math.sin(a) * ry - half), t, t);
    }
  }
  function pxLine(g, x1, y1, x2, y2, w = PIX) {
    const t = Math.max(PIX, sp(w)), half = t / 2;
    const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / PIX));
    let lx = NaN, ly = NaN;
    for (let i = 0; i <= n; i++) {
      const x = sp(x1 + (x2 - x1) * i / n - half), y = sp(y1 + (y2 - y1) * i / n - half);
      if (x === lx && y === ly) continue;
      lx = x; ly = y;
      g.fillRect(x, y, t, t);
    }
  }
  /* Rombo (gemas, cristales de hielo) */
  function pxDiamond(g, cx, cy, rw, rh) {
    cx = sp(cx); cy = sp(cy);
    const top = sp(rh);
    for (let dy = -top; dy <= top; dy += PIX) {
      const hw = sp(rw * (1 - Math.abs(dy) / Math.max(PIX, rh)));
      g.fillRect(cx - hw, cy + dy, Math.max(PIX, hw * 2), PIX);
    }
  }

  /* Halo en bandas con tramado (sustituye al degradado suave). Se cachea por color y tamaño. */
  const glowCache = new Map();
  function pixelGlow(color, R) {
    const key = `${color}|${R}`;
    let c = glowCache.get(key);
    if (c) return c;
    const n = Math.max(2, Math.round(R * 2 / PIX));
    c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d');
    const img = g.createImageData(n, n);
    const [r, gr, b] = rgbOf(color);
    const ALPHA = [0, 70, 150, 255];
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const d = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2);
        if (d >= 1) continue;
        const v = Math.pow(1 - d, 1.4) + bayer(x, y) * 0.22;
        const level = v > 0.62 ? 3 : v > 0.32 ? 2 : v > 0.1 ? 1 : 0;
        if (!level) continue;
        const i = (y * n + x) * 4;
        img.data[i] = r; img.data[i + 1] = gr; img.data[i + 2] = b; img.data[i + 3] = ALPHA[level];
      }
    }
    g.putImageData(img, 0, 0);
    if (glowCache.size > 900) glowCache.clear();
    glowCache.set(key, c);
    return c;
  }
  function glow(g, color, x, y, radius) {
    const R = Math.max(PIX * 2, Math.round(radius / (PIX * 2)) * PIX * 2);
    g.drawImage(pixelGlow(color, R), sp(x) - R, sp(y) - R, R * 2, R * 2);
  }

  /* ---------------------------------------------------------------- fuente de píxeles 3×5 */
  const GLYPHS = {
    '0': '111101101101111', '1': '010110010010111', '2': '111001111100111', '3': '111001111001111', '4': '101101111001001',
    '5': '111100111001111', '6': '111100111101111', '7': '111001001001001', '8': '111101111101111', '9': '111101111001111',
    A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
    F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
    K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '010101101101010',
    P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
    U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
    Z: '111001010100111', '!': '010010010000010', '¡': '010000010010010', '+': '000010111010000', '-': '000000111000000',
    '%': '101001010100101', '.': '000000000000010', ':': '000010000010000', '/': '001001010100100', '✦': '010010111010010',
    '×': '000101010101000', ' ': '000000000000000'
  };
  const textCache = new Map();
  function textSprite(text, color) {
    const key = `${text}|${color}`;
    let c = textCache.get(key);
    if (c) return c;
    const chars = [...text.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()].map(ch => GLYPHS[ch] || GLYPHS[' ']);
    const w = Math.max(1, chars.length * 4 - 1) + 2, h = 7;
    c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const lit = [];
    chars.forEach((glyph, gi) => {
      for (let p = 0; p < 15; p++) if (glyph[p] === '1') lit.push([1 + gi * 4 + (p % 3), 1 + Math.floor(p / 3)]);
    });
    g.fillStyle = '#17201d';
    for (const [x, y] of lit) g.fillRect(x - 1, y - 1, 3, 3);   // contorno de 1 píxel
    g.fillStyle = color;
    for (const [x, y] of lit) g.fillRect(x, y, 1, 1);
    if (textCache.size > 500) textCache.clear();
    textCache.set(key, c);
    return c;
  }
  function pixelText(g, text, x, y, scale, color) {
    const c = textSprite(text, color);
    const u = PIX * scale, w = c.width * u, h = c.height * u;
    g.drawImage(c, sp(x - w / 2), sp(y - h / 2), w, h);
  }

  /* ---------------------------------------------------------------- mapas */
  const THEMES = {
    forest: { base: '#7fae5c', dark: '#5f9146', light: '#a2cb73', speck: ['#6e9f4f', '#8dbb63', '#a6cd78', '#5f8f45'], vignette: 'rgba(16, 36, 18, 0.5)', sun: 'rgba(255,240,190,0.16)' },
    beach:  { base: '#ead49a', dark: '#d7ba7c', light: '#f8ecc4', speck: ['#dcc289', '#f3e3b0', '#cfb27a', '#fff3cf'], vignette: 'rgba(80, 56, 12, 0.32)', sun: 'rgba(255,236,170,0.24)' },
    cave:   { base: '#5a625e', dark: '#414946', light: '#737c77', speck: ['#4e5652', '#66706b', '#7a837d', '#3f4744'], vignette: 'rgba(6, 10, 14, 0.45)', sun: null }
  };

  function scheduleGroundPaint(run) {
    clearTimeout(groundTimer);
    groundTimer = setTimeout(() => { if (App.run === run) { paintGround(run); run.frozenDrawn = false; } }, 120);
  }

  /* Reduce cada canal a pocos niveles con tramado ordenado: el aspecto de las consolas de 16 bits. */
  function posterize(c, levels) {
    const g = c.getContext('2d');
    const img = g.getImageData(0, 0, c.width, c.height);
    const d = img.data, step = 255 / (levels - 1), W = c.width;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const x = p % W, y = (p / W) | 0;
      const b = bayer(x, y) * step;
      d[i] = Math.max(0, Math.min(255, Math.round((d[i] + b) / step) * step));
      d[i + 1] = Math.max(0, Math.min(255, Math.round((d[i + 1] + b) / step) * step));
      d[i + 2] = Math.max(0, Math.min(255, Math.round((d[i + 2] + b) / step) * step));
      d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }

  /* Sombra de nube: silueta tramada al 50 %, generada a resolución de píxel. */
  function makeCloud(R, s) {
    const w = Math.round(130 * s), h = Math.round(75 * s);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const img = g.createImageData(w, h);
    const blobs = [[0.31, 0.53, 0.23], [0.5, 0.43, 0.27], [0.71, 0.55, 0.21], [0.46, 0.67, 0.21]].map(([x, y, r]) => [x * w + (R() - 0.5) * 8, y * h, r * w]);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const inside = blobs.some(([bx, by, br]) => (x - bx) ** 2 + ((y - by) * 1.15) ** 2 < br * br);
        if (inside && bayer(x, y) < 0.05) img.data[(y * w + x) * 4 + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  function paintGround(run) {
    const W = run.width, H = run.height;
    staticGround.width = Math.max(1, Math.ceil(W / PIX));
    staticGround.height = Math.max(1, Math.ceil(H / PIX));
    const g = staticGround.getContext('2d');
    g.setTransform(1 / PIX, 0, 0, 1 / PIX, 0, 0);
    g.imageSmoothingEnabled = false;
    const R = seeded(run.seed);
    const theme = THEMES[run.arena] || THEMES.forest;
    run.scenery = { tufts: [], glows: [], shore: 0 };

    g.fillStyle = theme.base;
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 28; i++) softBlob(g, R() * W, R() * H, 70 + R() * 170, R() < 0.5 ? theme.dark : theme.light, 0.3);
    const specks = Math.round(W * H / 110);
    for (let i = 0; i < specks; i++) {
      g.fillStyle = theme.speck[(R() * theme.speck.length) | 0];
      g.fillRect(sp(R() * W), sp(R() * H), PIX, PIX);
    }

    if (run.arena === 'beach') paintBeach(g, run, R, W, H);
    else if (run.arena === 'cave') paintCave(g, run, R, W, H);
    else paintForest(g, run, R, W, H);
    paintArenaFrame(g, run, R, W, H);

    /* Luz del sol y viñeta, horneadas en el suelo para que también se tramen */
    if (theme.sun) {
      const sun = g.createLinearGradient(0, 0, W * 0.6, H * 0.6);
      sun.addColorStop(0, theme.sun); sun.addColorStop(1, 'rgba(255,240,190,0)');
      g.fillStyle = sun; g.fillRect(0, 0, W, H);
    }
    const vig = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.58);
    vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, theme.vignette);
    g.fillStyle = vig; g.fillRect(0, 0, W, H);

    posterize(staticGround, 9);

    /* Ambiente (hojas, polvo, brisa) */
    const count = Math.round(Math.min(70, Math.max(24, W * H / 26000)));
    run.ambient = Array.from({ length: count }, () => ({
      x: R() * W, y: R() * H, s: 0.6 + R() * 0.9, p: R() * TAU, v: 0.6 + R() * 0.8,
      c: ['#a6cd6f', '#d3d46a', '#e5b65a', '#7fb45a'][(R() * 4) | 0]
    }));
    run.clouds = run.arena === 'cave' ? [] : Array.from({ length: 3 }, (_, i) => {
      const s = 1.4 + R() * 1.4;
      return { x: R() * (W + 400), y: R() * H, s, v: 10 + R() * 8 + i * 3, c: makeCloud(R, s) };
    });
    run.darkness = null;
    run.livingStep = -1;   // el suelo vivo se rehace con el nuevo suelo fijo
  }

  /* ---------------------------------------------------------------- marco de la arena
     Casillas de 16×16 píxeles como en las rutas de los juegos de Game Boy Advance:
     dentro, la ruta en cuadrícula; fuera, una muralla de árboles, mar o roca. */
  const TILE_ART = {
    pine: { pal: { o: '#183a22', d: '#2c6b3b', m: '#3f8f49', l: '#79c45e', t: '#7a5230' }, rows: [
      '......oooo......', '.....ollmmo.....', '....ollmmmdo....', '...olmmmmmmdo...',
      '...ommmmmmddo...', '..olmmmmmmmddo..', '..ommmmmmmmddo..', '.olmmmmmmmmmddo.',
      '.ommmmmmmmmdddo.', 'olmmmmmmmmmmdddo', 'ommmmmmmmmmddddo', 'oddmmmmmmdddddo.',
      '.ooddddddddddoo.', '...ooootttooo...', '.......tt.......', '.......oo.......'] },
    wave: { pal: { w: '#bfeaf5', s: '#2a86c2' }, rows: [
      '................', '................', '..ww............', '.w..w...........',
      '.....ww.........', '................', '................', '................',
      '..........ww....', '.........w..w...', '.............ww.', '................',
      '................', '...s............', '..s.s...........', '................'] },
    rock: { pal: { o: '#1e2422', d: '#363e3b', m: '#4c5552', l: '#6c7672' }, rows: [
      'oooooooooooooooo', 'ollllllmoolllllo', 'olmmmmmdoolmmmdo', 'olmmmmmdoolmmmdo',
      'oddddddooodddddo', 'oooooooooooooooo', 'olllooollllllllo', 'olmdoolmmmmmmmdo',
      'olmdoolmmmmmmmdo', 'olmdoolmmmmmmmdo', 'oddooodddddddddo', 'oooooooooooooooo',
      'ollllllllolllllo', 'olmmmmmmdolmmmdo', 'odddddddooddddo.', 'oooooooooooooooo'] }
  };
  const tileCache = {};
  function tileSprite(name) {
    if (tileCache[name]) return tileCache[name];
    const { pal, rows } = TILE_ART[name];
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d');
    rows.forEach((row, y) => [...row].forEach((ch, x) => { if (pal[ch]) { g.fillStyle = pal[ch]; g.fillRect(x, y, 1, 1); } }));
    return (tileCache[name] = c);
  }
  function stamp(g, name, x, y) { g.drawImage(tileSprite(name), x, y, TILE, TILE); }

  function paintArenaFrame(g, run, R, W, H) {
    const box = arenaBox(run);
    const outside = new Path2D();
    outside.rect(-TILE, -TILE, W + TILE * 2, H + TILE * 2);
    outside.rect(box.l, box.t, box.r - box.l, box.b - box.t);

    /* Suelo de casillas: un damero muy suave que marca la cuadrícula de la ruta */
    for (let y = box.t; y < box.b; y += TILE) {
      for (let x = box.l; x < box.r; x += TILE) {
        if (((x - box.l) / TILE + (y - box.t) / TILE) % 2) { g.fillStyle = run.arena === 'cave' ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.05)'; g.fillRect(x, y, TILE, TILE); }
      }
    }

    g.save();
    g.clip(outside, 'evenodd');
    if (run.arena === 'beach') {
      g.fillStyle = '#3a9fd3'; g.fillRect(0, 0, W, H);
      for (let y = 0; y < H; y += TILE) for (let x = 0; x < W; x += TILE) {
        g.fillStyle = (x / TILE + y / TILE) % 2 ? '#3597cc' : '#40a7da'; g.fillRect(x, y, TILE, TILE);
        if (R() < 0.6) stamp(g, 'wave', x, y);
      }
    } else if (run.arena === 'cave') {
      for (let y = 0; y < H + TILE; y += TILE) for (let x = 0; x < W + TILE; x += TILE) stamp(g, 'rock', x, y);
    } else {
      g.fillStyle = '#245a31'; g.fillRect(0, 0, W, H);
      /* Muralla de pinos, filas solapadas y desplazadas como en las rutas */
      for (let row = 0, y = -TILE / 2; y < H + TILE; y += TILE * 0.75, row++) {
        for (let x = (row % 2 ? -TILE / 2 : 0); x < W + TILE; x += TILE) stamp(g, 'pine', x, y);
      }
    }
    g.restore();

    /* Borde de la arena: saliente de la ruta (orilla, cornisa o roca) */
    const edge = run.arena === 'beach' ? ['#fff3cf', '#d7ba7c'] : run.arena === 'cave' ? ['#7a837d', '#1e2422'] : ['#a9d27a', '#183a22'];
    g.fillStyle = edge[1];
    g.fillRect(box.l - 4, box.t - 4, box.r - box.l + 8, 4);
    g.fillRect(box.l - 4, box.b, box.r - box.l + 8, 6);
    g.fillRect(box.l - 4, box.t, 4, box.b - box.t);
    g.fillRect(box.r, box.t, 4, box.b - box.t);
    g.fillStyle = edge[0];
    g.fillRect(box.l, box.t, box.r - box.l, 2);
    g.fillRect(box.l, box.t, 2, box.b - box.t);
    /* Sombra interior bajo el borde superior */
    g.fillStyle = 'rgba(0,0,0,0.16)';
    g.fillRect(box.l, box.t + 2, box.r - box.l, 6);

    /* Cartel de ruta en la esquina (solo decorativo) */
    if (run.arena !== 'cave') {
      const sx = box.l + 18, sy = box.t + 14;
      g.fillStyle = '#5a3a1e'; g.fillRect(sx + 10, sy + 14, 4, 12);
      g.fillStyle = '#3b2412'; g.fillRect(sx - 2, sy - 2, 28, 18);
      g.fillStyle = '#c79a5b'; g.fillRect(sx, sy, 24, 14);
      g.fillStyle = '#8a6234'; g.fillRect(sx + 4, sy + 4, 16, 2); g.fillRect(sx + 4, sy + 8, 12, 2);
    }
  }

  function softBlob(g, x, y, r, color, alpha) {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, hexA(color, alpha));
    grad.addColorStop(1, hexA(color, 0));
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  function ellipse(g, x, y, rx, ry, color) { g.fillStyle = color; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); g.fill(); }
  function circle(g, x, y, r, color) { g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }

  function tree(g, x, y, r, R) {
    ellipse(g, x + r * 0.35, y + r * 0.6, r * 1.1, r * 0.45, 'rgba(18, 40, 20, 0.28)');
    circle(g, x, y, r, '#2d6640');
    for (let i = 0; i < 6; i++) circle(g, x + (R() - 0.5) * r * 1.1, y + (R() - 0.6) * r * 0.9, r * (0.42 + R() * 0.3), '#3c7f47');
    for (let i = 0; i < 5; i++) circle(g, x - r * 0.25 + (R() - 0.5) * r * 0.8, y - r * 0.35 + (R() - 0.5) * r * 0.6, r * (0.22 + R() * 0.18), '#58a055');
    for (let i = 0; i < 4; i++) circle(g, x - r * 0.35 + (R() - 0.5) * r * 0.6, y - r * 0.5 + (R() - 0.5) * r * 0.4, r * (0.08 + R() * 0.08), '#86c867');
  }

  function paintForest(g, run, R, W, H) {
    /* Camino de tierra serpenteante */
    const y0 = 110 + R() * (H - 220), y1 = 110 + R() * (H - 220);
    const c1 = { x: W * 0.33, y: y0 + (R() - 0.5) * 320 }, c2 = { x: W * 0.66, y: y1 + (R() - 0.5) * 320 };
    const bez = t => {
      const u = 1 - t;
      return {
        x: u * u * u * -40 + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * (W + 40),
        y: u * u * u * y0 + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * y1
      };
    };
    const path = new Path2D();
    path.moveTo(-40, y0);
    path.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, W + 40, y1);
    g.lineCap = 'round';
    g.strokeStyle = '#5f8a43'; g.lineWidth = 66; g.stroke(path);
    g.strokeStyle = '#b89a66'; g.lineWidth = 56; g.stroke(path);
    g.strokeStyle = '#ccb17c'; g.lineWidth = 44; g.stroke(path);
    g.strokeStyle = '#dbc290'; g.lineWidth = 18; g.stroke(path);
    const pathPoints = Array.from({ length: 48 }, (_, i) => bez(i / 47));
    for (let i = 0; i < 90; i++) {
      const p = bez(R());
      const x = p.x + (R() - 0.5) * 44, y = p.y + (R() - 0.5) * 44;
      ellipse(g, x, y + 1, 3 + R() * 2, 2 + R(), '#8d7550');
      ellipse(g, x - 0.5, y, 2.5 + R() * 1.5, 1.6, '#e7d3a6');
    }
    const nearPath = (x, y, gap) => pathPoints.some(p => Math.abs(p.x - x) < gap && Math.abs(p.y - y) < gap);

    /* Hierba alta (zonas oscuras con briznas) */
    for (let i = 0; i < 7; i++) {
      const x = R() * W, y = 90 + R() * (H - 90);
      if (nearPath(x, y, 70)) continue;
      softBlob(g, x, y, 60 + R() * 40, '#4b7f3b', 0.45);
      for (let j = 0; j < 16; j++) run.scenery.tufts.push({ x: x + (R() - 0.5) * 90, y: y + (R() - 0.5) * 60, s: 1 + R() * 0.6, c: R() < 0.5 ? '#3f7a3a' : '#4f8c42' });
    }
    /* Matas de hierba y flores */
    const tufts = Math.round(W * H / 1700);
    for (let i = 0; i < tufts; i++) {
      const x = Math.round(R() * W), y = Math.round(R() * H);
      if (nearPath(x, y, 34)) continue;
      const s = 0.7 + R() * 0.7;
      g.fillStyle = R() < 0.5 ? '#548c45' : '#4a7f40';
      g.fillRect(x, y - 5 * s, 2, 5 * s); g.fillRect(x - 3, y - 3 * s, 2, 3 * s); g.fillRect(x + 3, y - 4 * s, 2, 4 * s);
      g.fillStyle = '#a9d27a'; g.fillRect(x, y - 5 * s, 2, 2);
    }
    const petals = ['#fff6dc', '#f7b2c4', '#c9b6f5', '#ffe17a'];
    for (let i = 0; i < Math.round(W * H / 14000); i++) {
      const cx = R() * W, cy = 80 + R() * (H - 80);
      if (nearPath(cx, cy, 40)) continue;
      const petal = petals[(R() * petals.length) | 0];
      for (let j = 0; j < 3 + R() * 4; j++) {
        const x = Math.round(cx + (R() - 0.5) * 30), y = Math.round(cy + (R() - 0.5) * 22);
        g.fillStyle = '#3f7a3a'; g.fillRect(x, y + 2, 1, 4);
        g.fillStyle = petal; g.fillRect(x - 2, y, 2, 2); g.fillRect(x + 2, y, 2, 2); g.fillRect(x, y - 2, 2, 2); g.fillRect(x, y + 2, 2, 2);
        g.fillStyle = '#f2c94c'; g.fillRect(x, y, 2, 2);
      }
    }
    /* Rocas con musgo */
    for (let i = 0; i < 6; i++) {
      const x = R() * W, y = 100 + R() * (H - 120);
      if (nearPath(x, y, 50)) continue;
      const r = 7 + R() * 9;
      ellipse(g, x + 3, y + r * 0.5, r * 1.1, r * 0.4, 'rgba(20,40,20,0.25)');
      ellipse(g, x, y, r, r * 0.75, '#8d958c');
      ellipse(g, x - r * 0.25, y - r * 0.25, r * 0.55, r * 0.35, '#b3bbb0');
      ellipse(g, x + r * 0.2, y - r * 0.45, r * 0.5, r * 0.2, '#5f9a4a');
    }
    /* Árboles en los bordes del bosque */
    for (let x = -20; x < W + 60; x += 70 + R() * 40) tree(g, x, 8 + R() * 26, 34 + R() * 16, R);
    for (let y = 120; y < H + 40; y += 90 + R() * 60) {
      tree(g, -18 + R() * 24, y, 30 + R() * 16, R);
      tree(g, W + 18 - R() * 24, y + 40, 30 + R() * 16, R);
    }
    for (let x = 40; x < W; x += 140 + R() * 120) tree(g, x, H + 14 - R() * 10, 30 + R() * 14, R);
  }

  function paintBeach(g, run, R, W, H) {
    /* Mar arriba: la orilla queda justo bajo el marcador */
    const shore = 78 + R() * 18;
    run.scenery.shore = shore;
    const sea = g.createLinearGradient(0, 0, 0, shore);
    sea.addColorStop(0, '#2478b8'); sea.addColorStop(0.6, '#3a9fd3'); sea.addColorStop(1, '#68c6e0');
    g.fillStyle = sea;
    g.fillRect(0, 0, W, shore);
    g.strokeStyle = 'rgba(255,255,255,0.25)'; g.lineWidth = 2;
    for (let i = 0; i < W / 30; i++) {
      const x = R() * W, y = 8 + R() * (shore - 26);
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + 9, y - 4, x + 18, y); g.stroke();
    }
    const wet = g.createLinearGradient(0, shore - 6, 0, shore + 46);
    wet.addColorStop(0, 'rgba(150,120,70,0.55)'); wet.addColorStop(1, 'rgba(150,120,70,0)');
    g.fillStyle = wet;
    g.fillRect(0, shore - 6, W, 52);
    /* Ondas en la arena */
    g.lineWidth = 2;
    for (let i = 0; i < W * H / 4000; i++) {
      const x = R() * W, y = shore + 40 + R() * (H - shore - 40), w = 14 + R() * 22;
      g.strokeStyle = 'rgba(255,248,220,0.55)';
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - 4, x + w, y); g.stroke();
      g.strokeStyle = 'rgba(180,150,95,0.35)';
      g.beginPath(); g.moveTo(x, y + 2); g.quadraticCurveTo(x + w / 2, y - 2, x + w, y + 2); g.stroke();
    }
    /* Charcas */
    for (let i = 0; i < 4; i++) {
      const x = R() * W, y = shore + 80 + R() * (H - shore - 120), rx = 26 + R() * 30;
      ellipse(g, x, y, rx + 4, rx * 0.45 + 3, '#c9ad73');
      ellipse(g, x, y, rx, rx * 0.45, '#6cc3dc');
      ellipse(g, x - rx * 0.3, y - rx * 0.12, rx * 0.4, rx * 0.1, 'rgba(255,255,255,0.45)');
    }
    /* Conchas, estrellas y guijarros */
    for (let i = 0; i < W * H / 9000; i++) {
      const x = R() * W, y = shore + 20 + R() * (H - shore - 20), kind = R();
      if (kind < 0.35) {
        g.fillStyle = ['#f7d9c4', '#fbe9d0', '#f0c1a8'][(R() * 3) | 0];
        g.beginPath(); g.arc(x, y, 5, Math.PI, TAU); g.closePath(); g.fill();
        g.strokeStyle = '#d29a7d'; g.lineWidth = 1;
        for (let j = -2; j <= 2; j++) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + j * 2.2, y - 4.5); g.stroke(); }
      } else if (kind < 0.55) {
        g.fillStyle = R() < 0.5 ? '#e8845a' : '#e9a24f';
        g.beginPath();
        for (let j = 0; j < 10; j++) {
          const a = -Math.PI / 2 + j * Math.PI / 5, rr = j % 2 ? 2.4 : 6;
          g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        }
        g.closePath(); g.fill();
      } else {
        ellipse(g, x, y, 2.5 + R() * 2, 1.8 + R(), ['#a7a28a', '#c5b99b', '#8f8a78'][(R() * 3) | 0]);
      }
    }
    /* Sombras de palmeras en las esquinas inferiores */
    [[-10, H - 20], [W + 10, H - 30], [R() * W, H + 10]].forEach(([x, y]) => {
      g.strokeStyle = 'rgba(70,60,30,0.22)'; g.lineWidth = 10; g.lineCap = 'round';
      for (let j = 0; j < 7; j++) {
        const a = j * TAU / 7 + R() * 0.3, len = 60 + R() * 40;
        g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a) * len * 0.6, y + Math.sin(a) * len * 0.6 - 10, x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
      }
    });
  }

  function paintCave(g, run, R, W, H) {
    /* Losas del suelo */
    const cell = 64;
    for (let y = 0; y < H + cell; y += cell) {
      for (let x = (y / cell) % 2 ? -cell / 2 : 0; x < W + cell; x += cell) {
        const jx = x + (R() - 0.5) * 8, jy = y + (R() - 0.5) * 8;
        g.fillStyle = R() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
        g.fillRect(jx + 2, jy + 2, cell - 4, cell - 4);
        g.strokeStyle = 'rgba(20,24,22,0.4)'; g.lineWidth = 2;
        g.strokeRect(jx + 1, jy + 1, cell - 2, cell - 2);
        g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(jx + 3, jy + 3, cell - 8, 2);
      }
    }
    /* Grietas */
    g.strokeStyle = 'rgba(18,22,20,0.55)'; g.lineWidth = 1.5;
    for (let i = 0; i < W * H / 30000; i++) {
      let x = R() * W, y = R() * H;
      g.beginPath(); g.moveTo(x, y);
      for (let j = 0; j < 5; j++) { x += (R() - 0.5) * 30; y += (R() - 0.5) * 30; g.lineTo(x, y); }
      g.stroke();
    }
    /* Charcos */
    for (let i = 0; i < 5; i++) {
      const x = R() * W, y = 100 + R() * (H - 120), rx = 20 + R() * 34;
      ellipse(g, x, y, rx, rx * 0.4, '#2c3a42');
      ellipse(g, x - rx * 0.25, y - rx * 0.1, rx * 0.45, rx * 0.08, 'rgba(160,210,230,0.35)');
    }
    /* Rocas */
    const rock = (x, y, r) => {
      ellipse(g, x + 4, y + r * 0.55, r * 1.1, r * 0.4, 'rgba(0,0,0,0.3)');
      g.fillStyle = '#434b48';
      g.beginPath();
      for (let j = 0; j < 7; j++) { const a = j * TAU / 7, rr = r * (0.75 + R() * 0.3); g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.8); }
      g.closePath(); g.fill();
      ellipse(g, x - r * 0.25, y - r * 0.3, r * 0.45, r * 0.25, '#6d7672');
    };
    for (let i = 0; i < W * H / 40000; i++) rock(R() * W, 90 + R() * (H - 90), 8 + R() * 12);
    /* Paredes de roca en los bordes */
    for (let x = -20; x < W + 40; x += 40 + R() * 30) { rock(x, 10 + R() * 24, 30 + R() * 20); rock(x + 20, H + 10 - R() * 14, 26 + R() * 18); }
    for (let y = 60; y < H + 40; y += 50 + R() * 30) { rock(-10 + R() * 14, y, 26 + R() * 18); rock(W + 10 - R() * 14, y + 20, 26 + R() * 18); }
    /* Cristales que brillan */
    const palette = ['#8fe3d0', '#b48cf0', '#7ac0f0', '#f0a8d8'];
    for (let i = 0; i < Math.max(6, W * H / 70000); i++) {
      const x = 30 + R() * (W - 60), y = 110 + R() * (H - 140), color = palette[(R() * palette.length) | 0];
      softBlob(g, x, y, 46, color, 0.18);
      for (let j = 0; j < 3 + R() * 3; j++) {
        const h = 10 + R() * 16, w = 4 + R() * 3, ox = (R() - 0.5) * 18, lean = (R() - 0.5) * 0.6;
        g.save(); g.translate(x + ox, y); g.rotate(lean);
        g.fillStyle = hexA(color, 0.95);
        g.beginPath(); g.moveTo(-w, 0); g.lineTo(-w, -h); g.lineTo(0, -h - w); g.lineTo(w, -h); g.lineTo(w, 0); g.closePath(); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(-w + 1, -h, 2, h - 2);
        g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(1, -h, w - 1, h);
        g.restore();
      }
      run.scenery.glows.push({ x, y: y - 10, color, p: R() * TAU });
    }
  }

  /* ---------------------------------------------------------------- suelo animado */
  const FEET = 24;   // de la posición del entrenador a sus pies, en píxeles de pantalla
  const waveRuns = [];   // tramos de la orilla (x, ancho, y), reutilizado en cada fotograma

  /* Mata de hierba alta: 3 briznas dobladas según el viento. Se guarda cada
     combinación (color, tamaño, inclinación) ya dibujada y se copia de una vez. */
  const TUFT_W = 40, TUFT_H = 32, TUFT_OX = 20, TUFT_OY = 28;
  const tuftCache = new Map();
  function tuftSprite(color, s, sway) {
    s = Math.round(s * 5) / 5;
    sway = Math.round(sway * 2) / 2;
    const key = `${color}|${s}|${sway}`;
    let c = tuftCache.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = TUFT_W / PIX; c.height = TUFT_H / PIX;
    const g = c.getContext('2d');
    g.setTransform(1 / PIX, 0, 0, 1 / PIX, 0, 0);
    g.fillStyle = color;
    const x = TUFT_OX, y = TUFT_OY;
    for (const b of [-4, 0, 4]) {
      const mx = x + b * 1.2 + sway * 0.3, my = y - 7 * s;
      pxLine(g, x + b, y, mx, my);
      pxLine(g, mx, my, x + b * 1.6 + sway, y - (13 - Math.abs(b)) * s);
    }
    if (tuftCache.size > 400) tuftCache.clear();
    tuftCache.set(key, c);
    return c;
  }

  /* Suelo vivo (orilla, hierba alta y sombras de nubes): se repinta a 15 fps sobre
     una copia del suelo fijo. Animar "a saltos" es propio del pixel art y así cada
     fotograma solo copia una imagen en vez de cientos de trazos. */
  const LIVING_FPS = 15;
  const livingGround = document.createElement('canvas');
  function paintLiving(run, t) {
    const W = run.width, c = livingGround, g = c.getContext('2d');
    if (c.width !== staticGround.width || c.height !== staticGround.height) { c.width = staticGround.width; c.height = staticGround.height; }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingEnabled = false;
    g.drawImage(staticGround, 0, 0);
    g.setTransform(1 / PIX, 0, 0, 1 / PIX, 0, 0);

    /* Orilla: columnas de agua, espuma y destellos */
    if (run.arena === 'beach' && run.scenery) {
      const shore = run.scenery.shore, tide = Math.sin(t * 0.7) * 6;
      const wave = (x, phase) => shore + tide + Math.sin(x / 47 + t * 1.6 + phase) * 3 + Math.sin(x / 19 - t * 2.3) * 1.2;
      /* Las columnas seguidas a la misma altura se juntan en un solo rectángulo:
         decenas de llamadas en vez de más de mil. */
      const top = sp(shore - 14);
      waveRuns.length = 0;
      let runX = 0, runY = sp(wave(0, 0));
      for (let x = PIX; x < W + PIX * 2; x += PIX) {
        const y = x < W + PIX ? sp(wave(x, 0)) : NaN;
        if (y !== runY) { waveRuns.push(runX, x - runX, runY); runX = x; runY = y; }
      }
      g.fillStyle = '#5fc0de';
      for (let i = 0; i < waveRuns.length; i += 3) g.fillRect(waveRuns[i], top, waveRuns[i + 1], Math.max(0, waveRuns[i + 2] - top));
      g.fillStyle = '#ffffff';
      for (let i = 0; i < waveRuns.length; i += 3) g.fillRect(waveRuns[i], waveRuns[i + 2] - PIX, waveRuns[i + 1], PIX * 2);
      g.globalAlpha = 0.5;
      g.beginPath();
      for (let x = 0; x < W + PIX; x += PIX) if ((x / PIX) % 3) g.rect(x, sp(wave(x, 2) - 9), PIX, PIX);
      g.fill();
      g.globalAlpha = 1;
      for (let i = 0; i < 16; i++) {
        const a = Math.sin(t * 2.2 + i * 1.7);
        if (a < 0.6) continue;
        const x = (i * 0.618 * W * 7) % W, y = 10 + ((i * 37) % Math.max(10, shore - 30));
        pxRect(g, x - PIX, y, PIX * 3, PIX); pxRect(g, x, y - PIX, PIX, PIX * 3);
      }
    }

    /* Hierba alta que se mece (a saltos de píxel) */
    if (run.scenery && run.scenery.tufts.length) {
      for (const tf of run.scenery.tufts) {
        const sway = Math.sin(t * 1.8 + tf.x * 0.05) * 3 * tf.s;
        g.drawImage(tuftSprite(tf.c, tf.s, sway), sp(tf.x) - TUFT_OX, sp(tf.y) - TUFT_OY, TUFT_W, TUFT_H);
      }
    }

    /* Sombras de nubes (tramadas) */
    if (run.clouds) {
      g.fillStyle = '#000'; g.globalAlpha = run.arena === 'beach' ? 0.08 : 0.11;
      for (const c of run.clouds) {
        const cw = c.c.width * PIX;
        const x = ((c.x + t * c.v) % (W + cw + 200)) - cw;
        g.drawImage(c.c, sp(x), sp(c.y - c.c.height * PIX / 2), cw, c.c.height * PIX);
      }
      g.globalAlpha = 1;
    }
  }

  function drawGround(run, now) {
    const t = now / 1000, g = gctx;
    const step = Math.floor(now * LIVING_FPS / 1000);
    if (step !== run.livingStep) { run.livingStep = step; paintLiving(run, step / LIVING_FPS); }
    g.drawImage(livingGround, 0, 0, livingGround.width * PIX, livingGround.height * PIX);

    /* Sombras de los Pokémon y del entrenador, en el suelo */
    g.fillStyle = 'rgba(16,24,20,0.3)';
    for (const e of run.enemies) pxEllipse(g, e.x, e.y + e.r * 0.55, e.r * (e.boss ? 1.3 : 0.95), e.r * 0.32);
    run.members.forEach((m, i) => { const pos = memberPosition(run, i, now); pxEllipse(g, pos.x, pos.y + 16, 12, 4); });
    pxEllipse(g, run.player.x, run.player.y + FEET - 2, 11, 4);

    /* Resplandor del jefe bajo sus pies */
    if (run.boss) {
      const b = run.boss;
      g.globalAlpha = 0.5 + Math.sin(t * 4) * 0.2;
      glow(g, b.phase ? '#ed6b55' : TYPE_COLORS[b.types[0]], b.x, b.y + b.r * 0.5, b.r * 2.6);
      g.globalAlpha = 1;
    }
    /* Ralentizados: anillo helado */
    g.fillStyle = '#a0ebf0';
    for (const e of run.enemies) if (e.slow > 0) pxRing(g, e.x, e.y + e.r * 0.55, e.r * 1.1, e.r * 0.4);

    /* Radio de la onda (aura), discontinuo y girando */
    const auraMember = run.members.find(m => m.style === 'aura');
    if (auraMember) {
      g.fillStyle = auraMember.color; g.globalAlpha = 0.45;
      pxRing(g, run.player.x, run.player.y, auraMember.atk.area, auraMember.atk.area, PIX, 3, Math.floor(t * 8));
      g.globalAlpha = 1;
    }

    /* Impulso: estela marcada en el suelo (se aviva hacia el final) y polvo */
    for (const tr of run.trails) {
      const k = tr.active ? 1 : tr.life / tr.max;
      if (tr.x1 === tr.x2 && tr.y1 === tr.y2) continue;
      for (let s = 0; s < 6; s++) {
        const a = s / 6, b = (s + 1) / 6;
        g.fillStyle = s >= 4 ? '#ffffff' : '#c9f15b';
        g.globalAlpha = (0.15 + 0.6 * b) * k;
        pxLine(g, tr.x1 + (tr.x2 - tr.x1) * a, tr.y1 + (tr.y2 - tr.y1) * a, tr.x1 + (tr.x2 - tr.x1) * b, tr.y1 + (tr.y2 - tr.y1) * b, PIX * (1 + Math.round(3 * k * b)));
      }
    }
    for (const pf of run.puffs) {
      g.globalAlpha = Math.max(0, pf.life / pf.max) * 0.8;
      g.fillStyle = pf.color;
      pxDisc(g, pf.x, pf.y, pf.r);
    }
    g.globalAlpha = 1;

    /* Esferas de MP: rombos que flotan y brillan */
    for (const gem of run.gems) {
      const big = gem.value >= 3, size = big ? 6 : 4, color = gem.value >= 8 ? '#c58cf5' : big ? '#5ad1e6' : '#b6e04e';
      const y = gem.y + sp(Math.sin(t * 5 + gem.x) * 2);
      g.fillStyle = 'rgba(0,0,0,0.25)'; pxEllipse(g, gem.x, gem.y + size + 3, size * 0.8, PIX);
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.45;
      glow(g, color, gem.x, y, size * 2.6);
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
      g.fillStyle = '#17201d'; pxDiamond(g, gem.x, y, size + PIX, size + PIX);
      g.fillStyle = color; pxDiamond(g, gem.x, y, size, size);
      g.fillStyle = '#ffffff'; pxRect(g, gem.x - PIX, y - size + PIX, PIX, PIX * 2);
    }

    /* Bayas y monedas */
    for (const item of run.pickups) {
      if (item.life < 3 && Math.floor(now / 120) % 2 === 0) continue;
      const bob = sp(Math.sin(now / 200 + item.x) * 3);
      g.fillStyle = 'rgba(0,0,0,0.25)'; pxEllipse(g, item.x, item.y + 9, 6, PIX);
      const y = item.y + bob - 3;
      if (item.kind === 'berry') {
        g.fillStyle = '#17201d'; pxDisc(g, item.x, y, 8);
        g.fillStyle = '#e8483a'; pxDisc(g, item.x, y, 6);
        g.fillStyle = '#b8352b'; pxDisc(g, item.x + 2, y + 2, 3);
        g.fillStyle = '#5a9b3e'; pxRect(g, item.x - 1, y - 11, PIX, PIX * 2); pxRect(g, item.x + 1, y - 11, PIX * 2, PIX);
        g.fillStyle = '#ffffff'; pxRect(g, item.x - 4, y - 4, PIX, PIX);
      } else {
        const squash = Math.abs(Math.cos(now / 260 + item.x));
        const rx = Math.max(PIX, 7 * squash);
        g.fillStyle = '#17201d'; pxEllipse(g, item.x, y, rx + PIX, 8);
        g.fillStyle = '#9e7a14'; pxEllipse(g, item.x, y, rx, 7);
        g.fillStyle = '#f2c550'; pxEllipse(g, item.x, y, Math.max(PIX / 2, rx - PIX), 5);
        if (squash > 0.5) { g.fillStyle = '#fff4c2'; pxRect(g, item.x - 1, y - 3, PIX, PIX * 3); }
      }
    }
  }

  /* ---------------------------------------------------------------- sprites */
  const stillUrl = id => SPRITES.still(id);
  const animUrl = id => SPRITES.anim(id);

  /* Los sprites son pixel art: se muestran a su tamaño natural EXACTO (escala 1),
     nunca a escalas fraccionarias, que deforman los píxeles. */
  function createMon(id, kind, r) {
    const el = document.createElement('div');
    el.className = `mon mon-${kind}`;
    el.innerHTML = '<div class="mon-body"><img alt="" draggable="false" /></div>';
    const img = el.querySelector('img');
    const sprite = { el, img, h: kind === 'boss' ? 110 : kind === 'member' ? 50 : r * 2.8, z: NaN, tf: '', hit: false };
    /* Primero la imagen fija (ligera y casi siempre en caché), para que el
       Pokémon nunca sea invisible; en cuanto llega el GIF animado, se cambia. */
    /* Si la imagen no llega (sin conexión, red lenta), se reintenta una vez y si no,
       un muñeco de píxeles del color de su tipo: un rival nunca puede ser invisible. */
    let retried = false;
    img.onerror = () => {
      if (img.dataset.still === '1' && !retried) {
        retried = true;
        setTimeout(() => { if (el.isConnected && img.dataset.still === '1') img.src = `${stillUrl(id)}?reintento`; }, 900);
        return;
      }
      if (img.dataset.still !== 'ph') { img.dataset.still = 'ph'; img.src = placeholderSprite(id); }
    };
    /* Escala entera (sin deformar los píxeles): el jefe se ve al doble, con píxeles
       del mismo tamaño que los del mapa y el entrenador. */
    const scale = kind === 'boss' ? PIX : 1;
    img.onload = () => {
      const still = img.dataset.still === '1';
      const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
      img.style.width = `${w}px`;
      img.style.height = `${h}px`;
      img.style.marginLeft = `${-sp(w / 2)}px`;
      /* La imagen fija (96×96) tiene margen transparente bajo los pies */
      img.style.marginBottom = still ? `${-sp(h * 0.2)}px` : '';
      sprite.h = still ? h * 0.6 : h;
      el.classList.add('ready');
    };
    img.dataset.still = '1';
    img.src = stillUrl(id);
    const anim = new Image();
    anim.onload = () => { if (el.isConnected) { img.dataset.still = ''; img.src = anim.src; } };
    anim.src = animUrl(id);
    layer.append(el);
    return sprite;
  }

  /* Muñeco de respaldo (22×22 píxeles del mundo, ampliado ×PIX): bola del color del tipo con ojos. */
  const placeholderCache = new Map();
  function placeholderSprite(id) {
    const data = dex(id);
    const color = TYPE_COLORS[data.types[0]] || '#a8a77a';
    if (placeholderCache.has(color)) return placeholderCache.get(color);
    const n = 22, c = document.createElement('canvas');
    c.width = c.height = n * PIX;
    const g = c.getContext('2d');
    const [r, gr, b] = rgbOf(color);
    const dark = `rgb(${r * 0.55 | 0},${gr * 0.55 | 0},${b * 0.55 | 0})`;
    const dot = (x, y, fill) => { g.fillStyle = fill; g.fillRect(x * PIX, y * PIX, PIX, PIX); };
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const d = Math.hypot(x + 0.5 - 11, (y + 0.5 - 12) * 1.1);
        if (d < 8.6) dot(x, y, d > 7.6 ? '#17201d' : y > 15 ? dark : color);
      }
    }
    [[7, 9], [13, 9]].forEach(([x, y]) => { dot(x, y, '#17201d'); dot(x, y + 1, '#17201d'); dot(x + 1, y, '#ffffff'); });
    dot(6, 6, '#ffffff'); dot(7, 5, '#ffffff');
    const url = c.toDataURL();
    placeholderCache.set(color, url);
    return url;
  }

  /* Posición y salto ajustados a la rejilla: el movimiento va "a píxeles", como en las consolas. */
  function placeMon(s, x, y, flip, lift) {
    const px = sp(x), py = sp(y);
    if (py !== s.z) { s.z = py; s.el.style.zIndex = String(py); }
    /* Solo se toca el estilo si la posición cambia de píxel: menos recálculos de estilo */
    if (px !== s.x || py !== s.y) { s.x = px; s.y = py; s.el.style.transform = `translate3d(${px}px,${py}px,0)`; }
    const tf = `translateY(${-sp(lift)}px) scaleX(${flip})`;
    if (tf !== s.tf) { s.tf = tf; s.img.style.transform = tf; }
  }
  function setMonClass(s, cls, on) {
    if (s[cls] === on) return;
    s[cls] = on;
    s.el.classList.toggle(cls, on);
  }

  function killSprite(entity) {
    const s = entity.sprite;
    if (!s) return;
    entity.sprite = null;
    s.el.classList.remove('hit');
    s.el.classList.add('dying');
    setTimeout(() => s.el.remove(), 480);
  }
  function clearSprites() { layer.replaceChildren(); }

  function syncSprites(run, now) {
    const t = run.time;
    for (const e of run.enemies) {
      if (!e.sprite) e.sprite = createMon(e.id, e.boss ? 'boss' : 'enemy', e.r);
      const hop = Math.abs(Math.sin(t * (e.boss ? 5 : e.kind === 'tank' ? 6 : e.kind === 'runner' ? 13 : 9) + e.wobble));
      const lift = hop * (e.boss ? 4 : e.kind === 'tank' ? 2 : 6) + (e.flash > 0 ? PIX : 0);
      placeMon(e.sprite, e.x, e.y + e.r * 0.55, e.facing > 0 ? -1 : 1, lift);
      setMonClass(e.sprite, 'hit', e.flash > 0);
      setMonClass(e.sprite, 'slowed', e.slow > 0);
      if (e.boss) setMonClass(e.sprite, 'enraged', Boolean(e.phase));
    }
    run.members.forEach((m, i) => {
      if (!m.sprite) { m.sprite = createMon(m.id, 'member', 14); if (m.shiny) m.sprite.el.classList.add('shiny'); }
      const pos = memberPosition(run, i, now);
      const bob = (Math.sin(t * 4 + i * 1.3) + 1) * 2;
      const kick = m.kick > 0 ? m.kick / 0.18 : 0;
      placeMon(m.sprite, pos.x, pos.y + 16, m.face > 0 ? -1 : 1, bob + kick * 6);
    });
    syncTrainer(run, now);
  }

  /* El entrenador vive en un lienzo de 20×26 píxeles del mundo, ampliado ×PIX sin suavizado */
  const TRAINER_W = 20, TRAINER_H = 26, TRAINER_FEET = 24;
  function syncTrainer(run, now) {
    const p = run.player;
    if (!run.trainer) {
      const el = document.createElement('div');
      el.className = 'mon mon-trainer';
      const c = document.createElement('canvas');
      c.width = TRAINER_W; c.height = TRAINER_H;
      el.append(c);
      layer.append(el);
      run.trainer = { el, g: c.getContext('2d'), z: NaN, x: NaN, faded: null, pose: '' };
    }
    const tr = run.trainer;
    const faded = p.invuln > 0 && p.dashTime <= 0 && Math.floor(now / 80) % 2 === 0;
    if (faded !== tr.faded) { tr.faded = faded; tr.el.style.opacity = faded ? '0.3' : '1'; }
    const feet = sp(p.y + FEET), x = sp(p.x);
    if (feet !== tr.z) { tr.z = feet; tr.el.style.zIndex = String(feet); }
    if (feet !== tr.y || x !== tr.x) { tr.y = feet; tr.x = x; tr.el.style.transform = `translate3d(${x}px,${feet}px,0)`; }
    const pose = trainerPose(p, now);
    if (pose !== tr.pose) {
      tr.pose = pose;
      tr.g.globalCompositeOperation = 'copy';
      tr.g.drawImage(trainerFrame(pose), 0, 0);
      tr.g.globalCompositeOperation = 'source-over';
    }
  }

  /* ---------------------------------------------------------------- efectos y luz */
  function updateAmbient(run, dt) {
    const W = run.width, H = run.height;
    for (const a of run.ambient || []) {
      a.p += dt * a.v * 2;
      if (run.arena === 'forest') {
        a.x += (14 + Math.sin(a.p) * 22) * a.s * dt;
        a.y += 22 * a.s * dt;
      } else if (run.arena === 'beach') {
        a.x += 90 * a.s * dt;
        a.y += Math.sin(a.p) * 6 * dt;
      } else {
        a.x += Math.sin(a.p) * 8 * dt;
        a.y -= 7 * a.s * dt;
      }
      if (a.y > H + 10) { a.y = -10; a.x = Math.random() * W; }
      if (a.y < -10) { a.y = H + 10; a.x = Math.random() * W; }
      if (a.x > W + 20) { a.x = -20; a.y = Math.random() * H; }
    }
  }

  function drawAmbient(run) {
    const list = run.ambient || [];
    if (run.arena === 'forest') {
      /* Hojas: dos fotogramas (plana o de canto) según giran */
      for (const a of list) {
        ctx.fillStyle = a.c;
        if (Math.cos(a.p * 1.3) > 0) pxRect(ctx, a.x, a.y, PIX * (a.s > 1 ? 3 : 2), PIX);
        else pxRect(ctx, a.x, a.y, PIX, PIX * (a.s > 1 ? 2 : 1));
      }
    } else if (run.arena === 'beach') {
      ctx.fillStyle = '#ffffff'; ctx.globalAlpha = 0.3;
      for (const a of list) pxRect(ctx, a.x - 26 * a.s, a.y, 26 * a.s, PIX);
      ctx.globalAlpha = 1;
    } else {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = '#bfe9ff';
      for (const a of list) { ctx.globalAlpha = 0.35 + Math.sin(a.p * 2) * 0.2; pxRect(ctx, a.x, a.y, PIX, PIX); }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  /* Oscuridad de la cueva: máscara tramada con un hueco de luz, generada una vez
     (doble del tamaño de la pantalla) y desplazada con el jugador. */
  function cavern(run) {
    const W = run.width, H = run.height;
    const key = `${W}x${H}`;
    if (run.darkness && run.darkness.key === key) return run.darkness.c;
    const w = Math.ceil(W * 2 / PIX), h = Math.ceil(H * 2 / PIX);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    const img = g.createImageData(w, h);
    const r0 = 70 / PIX, r1 = Math.max(320, Math.min(run.viewW || W, run.viewH || H) * 0.55) / PIX;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x - w / 2, y - h / 2);
        let v = Math.min(1, Math.max(0, (d - r0) / (r1 - r0)));
        v = v * v * (3 - 2 * v) + bayer(x, y) * 0.18;
        const level = Math.max(0, Math.min(4, Math.round(v * 4)));
        if (!level) continue;
        const i = (y * w + x) * 4;
        img.data[i] = 6; img.data[i + 1] = 10; img.data[i + 2] = 14; img.data[i + 3] = Math.round(level / 4 * 0.7 * 255);
      }
    }
    g.putImageData(img, 0, 0);
    run.darkness = { key, c };
    return c;
  }

  function drawLighting(run, t) {
    if (run.arena !== 'cave') return;
    const p = run.player, W = run.width, H = run.height;
    ctx.drawImage(cavern(run), sp(p.x) - sp(W), sp(p.y) - sp(H), Math.ceil(W * 2 / PIX) * PIX, Math.ceil(H * 2 / PIX) * PIX);
    ctx.globalCompositeOperation = 'lighter';
    for (const c of run.scenery ? run.scenery.glows : []) {
      ctx.globalAlpha = 0.32 + Math.sin(t * 2 + c.p) * 0.16;
      glow(ctx, c.color, c.x, c.y, 52);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawShot(s, t) {
    const c = s.member.color, style = s.member.style, g = ctx;
    if (style === 'pierce') {
      const sp2 = Math.hypot(s.vx, s.vy) || 1, dx = s.vx / sp2, dy = s.vy / sp2, L = s.r * 2.6;
      g.fillStyle = c; pxLine(g, s.x - dx * L, s.y - dy * L, s.x + dx * L, s.y + dy * L, s.r * 1.4);
      g.fillStyle = '#ffffff'; pxLine(g, s.x - dx * L * 0.2, s.y - dy * L * 0.2, s.x + dx * L, s.y + dy * L, PIX);
    } else if (style === 'slow') {
      /* Cristal de hielo que gira: alterna entre vertical y horizontal */
      const vertical = Math.floor(t * 12) % 2 === 0;
      const rw = vertical ? s.r : s.r * 1.5, rh = vertical ? s.r * 1.5 : s.r;
      g.fillStyle = c; pxDiamond(g, s.x, s.y, rw + PIX, rh + PIX);
      g.fillStyle = '#eafcff'; pxDiamond(g, s.x, s.y, rw, rh);
    } else if (style === 'splash') {
      const wob = 1 + Math.sin(t * 22 + s.x * 0.1) * 0.2;
      g.fillStyle = c; pxEllipse(g, s.x, s.y, s.r * wob, s.r / wob);
      g.fillStyle = '#ffffff'; pxRect(g, s.x - s.r * 0.4, s.y - s.r * 0.5, PIX, PIX);
    } else if (style === 'chain') {
      g.fillStyle = c;
      for (let i = 0; i < 3; i++) {
        const a = Math.random() * TAU, l = s.r * (2 + Math.random() * 1.5);
        const mx = s.x + Math.cos(a + 0.5) * l * 0.5, my = s.y + Math.sin(a + 0.5) * l * 0.5;
        pxLine(g, s.x, s.y, mx, my); pxLine(g, mx, my, s.x + Math.cos(a) * l, s.y + Math.sin(a) * l);
      }
      g.fillStyle = '#ffffff'; pxDisc(g, s.x, s.y, s.r);
    } else {
      g.fillStyle = c; pxDisc(g, s.x, s.y, s.r);
      g.fillStyle = '#ffffff'; pxDisc(g, s.x - 1, s.y - 1, s.r * 0.5);
    }
  }

  /* Contador de FPS (opcional): fotogramas contados cada medio segundo */
  const fps = { el: null, frames: 0, since: 0 };
  function tickFps(time) {
    fps.el = fps.el || document.getElementById('fps-counter');
    const on = settings().showFps;
    if (fps.el.hidden === on) fps.el.hidden = !on;
    if (!on) return;
    fps.frames++;
    if (!fps.since) fps.since = time;
    const elapsed = time - fps.since;
    if (elapsed >= 500) {
      const value = Math.round(fps.frames * 1000 / elapsed);
      fps.el.textContent = `${value} FPS`;
      fps.el.dataset.level = value >= 50 ? 'good' : value >= 30 ? 'ok' : 'bad';
      fps.frames = 0;
      fps.since = time;
    }
  }

  function draw(run, time) {
    tickFps(time);
    const W = run.width, H = run.height, t = run.time;
    const dt = lastDrawTime ? Math.min(0.05, (time - lastDrawTime) / 1000) : 0;
    lastDrawTime = time;
    if (!run.paused && !run.upgrading) updateAmbient(run, dt);

    /* Cámara: temblor + golpe del impulso, siempre en pasos de píxel */
    let camX = run.kick.x, camY = run.kick.y;
    if (run.shake > 0) { camX += rand(-run.shake, run.shake) * 0.5; camY += rand(-run.shake, run.shake) * 0.5; }
    /* Cámara que sigue al entrenador, sin salirse del mundo */
    const vw = run.viewW || W, vh = run.viewH || H;
    const follow = (pos, view, size) => size <= view ? (view - size) / 2 : -Math.max(0, Math.min(size - view, pos - view / 2));
    camX = sp(camX + follow(run.player.x, vw, W)); camY = sp(camY + follow(run.player.y, vh, H));
    const shake = camX || camY ? `translate(${camX}px,${camY}px)` : '';
    if (world.style.transform !== shake) world.style.transform = shake;

    drawGround(run, time);
    syncSprites(run, time);

    ctx.clearRect(0, 0, W + PIX, H + PIX);
    drawLighting(run, t);
    drawAmbient(run);

    /* Anillos de onda / explosión */
    ctx.globalCompositeOperation = 'lighter';
    for (const r of run.rings) {
      const k = Math.max(0, r.life / 0.35);
      ctx.globalAlpha = Math.min(1, k * 1.1);
      ctx.fillStyle = r.color;
      pxRing(ctx, r.x, r.y, r.r, r.r, k > 0.55 ? PIX * 2 : PIX);
    }
    /* Impulso: brillo, imágenes residuales y líneas de velocidad */
    const pl = run.player;
    if (pl.dashTime > 0) { ctx.globalAlpha = 0.45; glow(ctx, '#c9f15b', pl.x - pl.dashDir.x * 10, pl.y - pl.dashDir.y * 10, 40); }
    for (const gh of run.ghosts) { ctx.globalAlpha = Math.max(0, gh.life / gh.max) * 0.5; glow(ctx, '#c9f15b', gh.x, gh.y, 20); }
    ctx.globalCompositeOperation = 'source-over';
    for (const gh of run.ghosts) {
      const k = Math.max(0, gh.life / gh.max);
      const fadeIn = Math.min(1, (gh.max - gh.life) / 0.07);   // la recién creada está encima del entrenador: no lo tapa
      ctx.globalAlpha = k * 0.7 * fadeIn;
      ctx.drawImage(gh.c, sp(gh.x) - TRAINER_W, sp(gh.y + FEET) - TRAINER_FEET * PIX, TRAINER_W * PIX, TRAINER_H * PIX);
    }
    for (const s of run.streaks) {
      const k = Math.max(0, s.life / s.max);
      const v = Math.hypot(s.vx, s.vy) || 1, len = s.len * (0.4 + k * 0.6);
      ctx.globalAlpha = k;
      ctx.fillStyle = s.color;
      pxLine(ctx, s.x, s.y, s.x - s.vx / v * len, s.y - s.vy / v * len, s.w > 2.5 ? PIX * 2 : PIX);
    }
    ctx.globalAlpha = 1;

    /* Rayos en cadena (zigzag de píxeles) */
    for (const b of run.beams) {
      ctx.globalAlpha = Math.max(0, b.life / 0.15);
      const pts = [[b.x1, b.y1]];
      for (let i = 1; i < 4; i++) { const k = i / 4; pts.push([b.x1 + (b.x2 - b.x1) * k + rand(-9, 9), b.y1 + (b.y2 - b.y1) * k + rand(-9, 9)]); }
      pts.push([b.x2, b.y2]);
      for (let i = 1; i < pts.length; i++) {
        ctx.fillStyle = b.color; pxLine(ctx, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], PIX * 2);
        ctx.fillStyle = '#ffffff'; pxLine(ctx, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], PIX);
      }
    }
    ctx.globalAlpha = 1;

    /* Aviso de disparo enemigo: el brillo crece antes de atacar */
    ctx.globalCompositeOperation = 'lighter';
    for (const e of run.enemies) {
      if (!(e.kind === 'shooter' || e.boss) || e.shootTimer > 0.6 || run.countdown > 0) continue;
      const k = 1 - Math.max(0, e.shootTimer) / 0.6;
      const top = e.y + e.r * 0.55 - (e.sprite ? e.sprite.h : e.r * 2.8) * 0.55;
      glow(ctx, TYPE_COLORS[e.types[0]], e.x, top, (e.boss ? 18 : 8) + k * (e.boss ? 26 : 12));
    }
    /* Estelas y brillo de los proyectiles */
    for (const s of run.shots) {
      const trail = s.trail;
      if (trail) for (let i = 0; i < trail.length; i += 2) {
        const k = (i + 1) / (trail.length + 1);
        ctx.globalAlpha = k * 0.6;
        glow(ctx, s.member.color, trail[i].x, trail[i].y, s.r * (0.8 + k) * 1.6);
      }
      ctx.globalAlpha = 0.85;
      glow(ctx, s.member.color, s.x, s.y, s.r * 3.2);
    }
    for (const s of run.enemyShots) {
      ctx.globalAlpha = 0.6 + Math.sin(t * 14 + s.x) * 0.2;
      glow(ctx, s.color, s.x, s.y, s.r * 2.8);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    for (const s of run.shots) drawShot(s, t);
    for (const s of run.enemyShots) {
      ctx.fillStyle = '#17201d'; pxDisc(ctx, s.x, s.y, s.r + PIX);
      ctx.fillStyle = s.color; pxDisc(ctx, s.x, s.y, s.r);
      ctx.fillStyle = '#ffffff'; pxRect(ctx, s.x - s.r * 0.4, s.y - s.r * 0.4, PIX, PIX);
    }

    /* Partículas: cuadrados de píxel que se encogen al apagarse */
    ctx.globalCompositeOperation = 'lighter';
    for (const pt of run.particles) {
      const k = Math.max(0, pt.life / pt.max);
      const size = Math.max(PIX, sp(pt.size * (0.4 + k * 0.6)));
      ctx.globalAlpha = Math.min(1, k * 1.3);
      ctx.fillStyle = pt.color;
      ctx.fillRect(sp(pt.x - size / 2), sp(pt.y - size / 2), size, size);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    /* Barras de vida sobre la cabeza */
    for (const e of run.enemies) {
      if (e.boss || e.hp >= e.maxHp) continue;
      const w = sp(Math.max(18, e.r * 1.6));
      const x = sp(e.x - w / 2), y = sp(e.y + e.r * 0.55 - (e.sprite ? e.sprite.h : e.r * 2.8) - 10);
      const fill = sp(w * Math.max(0, e.hp / e.maxHp));
      ctx.fillStyle = '#17201d'; ctx.fillRect(x - PIX, y - PIX, w + PIX * 2, PIX * 4);
      ctx.fillStyle = '#4a2b26'; ctx.fillRect(x, y, w, PIX * 2);
      ctx.fillStyle = e.kind === 'tank' ? '#f2c550' : '#ed6b55'; ctx.fillRect(x, y, fill, PIX * 2);
      ctx.fillStyle = '#ffffff66'; ctx.fillRect(x, y, fill, PIX);
    }

    /* Textos flotantes con la fuente de píxeles (dan un saltito al aparecer) */
    for (const tx of run.texts) {
      const age = tx.max - tx.life;
      const scale = (tx.size >= 14 ? 2 : 1) + (age < 0.1 ? 1 : 0);
      ctx.globalAlpha = Math.min(1, tx.life / tx.max * 1.6);
      pixelText(ctx, tx.text, tx.x, tx.y, scale, tx.color);
    }
    ctx.globalAlpha = 1;
  }

  /* ---------------------------------------------------------------- entrenador (pixel art)
     14×20 píxeles mirando a la derecha. Paleta: K contorno, H gorra, L visera,
     S piel, E ojo, J chaqueta, R camiseta, P pantalón, W zapatillas. */
  const TRAINER_PALETTE = { K: '#1c2622', H: '#303c34', L: '#c9f15b', S: '#e8b88b', E: '#1c2622', J: '#477d71', R: '#ed6b55', P: '#283c44', W: '#e7e6d9', B: '#f6d2a8' };
  const TRAINER_TOP = [
    '....KKKKK.....',
    '...KHHHHHK....',
    '..KHHHHHHHK...',
    '..KHHHHHHLLLK.',
    '..KKKKKKKKKKK.',
    '..KSSBSSSSK...',
    '..KSSSSSESK...',
    '..KSSSSSSSK...',
    '...KSSSSSK....',
    '..KJJRRRJJK...',
    '.KJJJRRRJJJK..',
    '.KJJJRRRJJJK..',
    '.KSJJRRRJJSK..',
    '..KJJJJJJJK...'
  ];
  const TRAINER_LEGS = {
    idle: ['..KPPPKPPPK...', '..KPPK.KPPK...', '..KPPK.KPPK...', '..KWWK.KWWK...', '..KKKK.KKKK...', '..............'],
    a:    ['..KPPPKPPPK...', '.KPPK..KPPK...', '.KWWK..KPPK...', '.KKKK..KWWK...', '.......KKKK...', '..............'],
    b:    ['..KPPPKPPPK...', '..KPPK..KPPK..', '..KPPK..KWWK..', '..KWWK..KKKK..', '..KKKK........', '..............']
  };
  function drawRows(g, rows, ox, oy) {
    for (let y = 0; y < rows.length; y++) {
      const row = rows[y];
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === '.') continue;
        g.fillStyle = TRAINER_PALETTE[ch];
        g.fillRect(ox + x, oy + y, 1, 1);
      }
    }
  }
  /* Lienzo de TRAINER_W×TRAINER_H; los pies quedan en la fila TRAINER_FEET.
     Cada pose (dirección, piernas, impulso, agachado, respiración) se pinta una sola vez
     y se guarda: en cada fotograma solo se copia si la pose ha cambiado. */
  const trainerFrames = new Map();
  function trainerPose(player, now) {
    const dashing = player.dashTime > 0;
    const walking = player.moving && !dashing;
    const legs = walking ? (Math.floor(now / 110) % 2 ? 'a' : 'b') : 'idle';
    const crouch = !dashing && player.land > 0 ? 1 : 0;
    const breathe = !player.moving && !dashing && Math.sin(now / 420) > 0.55 ? 1 : 0;
    return `${player.facing < 0 ? 'L' : 'R'}${legs}${dashing ? 1 : 0}${crouch}${breathe}`;
  }
  function trainerFrame(pose) {
    let c = trainerFrames.get(pose);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = TRAINER_W; c.height = TRAINER_H;
    const g = c.getContext('2d');
    if (pose[0] === 'L') { g.translate(TRAINER_W, 0); g.scale(-1, 1); }
    const legs = TRAINER_LEGS[pose.slice(1, -3)];
    /* Impulso: el cuerpo se adelanta y las piernas se quedan atrás. Frenada: se agacha. */
    const dashing = pose[pose.length - 3] === '1';
    const crouch = +pose[pose.length - 2], breathe = +pose[pose.length - 1];
    const left = 3, top = TRAINER_FEET - 20;
    drawRows(g, legs, left - (dashing ? 1 : 0), top + 14);
    drawRows(g, TRAINER_TOP, left + (dashing ? 2 : 0), top + crouch + breathe);
    trainerFrames.set(pose, c);
    return c;
  }

  /* ---------------------------------------------------------------- entrada */
  function key(event, down) {
    const run = App.run;
    if (!run) return;
    if (!event.key) return;
    const k = event.key.toLowerCase();
    /* En el Centro Pokémon el teclado maneja los botones (Tab, Enter, Espacio) */
    if (run.upgrading) { run.keys.clear(); return; }
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) event.preventDefault();
    if (down) {
      if (event.repeat && (k === ' ' || k === 'shift' || k === 'escape' || k === 'p')) return;
      if (k === 'escape' || k === 'p') { if (!run.ended) togglePause(); return; }
      if (k === ' ' || k === 'shift') { dash(); return; }
      run.keys.add(k);
    } else run.keys.delete(k);
  }

  function pointerDown(event) {
    const run = App.run;
    if (!run || run.paused || run.upgrading || run.ended) return;
    if (event.target.closest('button, .overlay')) return;
    if (event.pointerType === 'mouse' && settings().touch !== 'on') return;
    /* Un segundo dedo no roba el joystick: tocar con él hace un impulso */
    if (run.touch.active && event.pointerId !== run.touch.id) { dash(); return; }
    run.touch ={ active: true, id: event.pointerId, ox: event.clientX, oy: event.clientY, x: event.clientX, y: event.clientY };
    const stick = $('#joystick');
    stick.style.left = `${event.clientX}px`;
    stick.style.top = `${event.clientY}px`;
    $('#joystick-knob').style.transform = 'translate(-50%, -50%)';
    stick.hidden = false;
    $('#touch-hint').hidden = true;
  }
  let knob = null;
  function pointerMove(event) {
    const run = App.run;
    if (!run || !run.touch.active || event.pointerId !== run.touch.id) return;
    run.touch.x = event.clientX;
    run.touch.y = event.clientY;
    const dx = run.touch.x - run.touch.ox, dy = run.touch.y - run.touch.oy;
    const length = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(length, 45);
    knob = knob || $('#joystick-knob');
    knob.style.transform = `translate(calc(-50% + ${dx / length * clamped}px), calc(-50% + ${dy / length * clamped}px))`;
  }
  function pointerUp(event) {
    const run = App.run;
    if (!run || event.pointerId !== run.touch.id) return;
    run.touch.active = false;
    $('#joystick').hidden = true;
  }

  return { start, exit, finish, resize, togglePause, closeShop, buyPotion, shopClick, dash, key, pointerDown, pointerMove, pointerUp, updateTouchUi };
})();
