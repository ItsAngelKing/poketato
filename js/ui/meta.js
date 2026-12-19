/* ==========================================================================
   POKETATO · Metajuego
   ========================================================================== */
import { updateSetting } from '../app/settings.js';
import { Api } from '../core/api.js';
import { Sound } from '../core/audio.js';
import { $, $$, App } from '../core/state.js';
import { DEX_SIZE, DIFFICULTIES, GACHA_COST, GUEST_ID, META, TEAM_SIZE, UPGRADES, dailyMissions, dexGoalIds, dexGoalProgress, isoWeek, madridDate, trainerLevel, trainerTitle, weeklyRule } from '../data.js';
import { toast } from './dialogs.js';
import { renderView } from './nav.js';
import { dex, fmt, spriteImg } from './pokemon.js';
import { checkAchievements, commit, persist } from './save.js';
import { rollGacha, showReveal } from './views/gacha.js';
import { Engine } from '../engine/index.js';

/* ==========================================================================
   POKETATO · Metajuego: misiones diarias, racha, nivel de entrenador,
   variocolores, colección por tramos, reto semanal y clasificación.
   Con cuenta, el servidor decide todo (mismas reglas, META en data.js);
   aquí solo se calcula para el modo invitado y se pinta.
   ========================================================================== */

export const Meta = (() => {
  const isGuest = () => App.account === GUEST_ID;
  function yesterday() {
    const d = new Date(`${madridDate()}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  }

  /* ---------- perfil ---------- */
  function ensure(p) {
    if (!p.streak) p.streak = { count: 0, last: null };
    if (!Number.isFinite(p.trainerXp)) p.trainerXp = 0;
    if (!Array.isArray(p.shiny)) p.shiny = [];
    if (!Array.isArray(p.dexClaimed)) p.dexClaimed = [];
    if (!p.weekly) p.weekly = { week: '', done: false };
    if (!p.missions || p.missions.day !== madridDate()) p.missions = { day: madridDate(), progress: {}, claimed: [] };
    return p;
  }
  const isShiny = id => Boolean(App.profile && App.profile.shiny && App.profile.shiny.includes(id));
  const rollShiny = () => Math.random() * META.shinyChance < 1;

  /* Igual que Game.track del servidor */
  function track(p, kind, value, max, extra) {
    if (value <= 0) return;
    const ms = ensure(p).missions;
    dailyMissions().forEach(m => {
      if (m.kind !== kind || (extra && !extra(m))) return;
      const now = ms.progress[m.id] || 0;
      ms.progress[m.id] = Math.min(m.n, max ? Math.max(now, value) : now + value);
    });
  }

  function monoType(team) {
    if (team.length < 2) return false;
    return dex(team[0]).types.some(t => team.every(id => dex(id).types.includes(t)));
  }

  /* Invitado: lo que el servidor hace en run-finish */
  function applyRun(p, s) {
    ensure(p);
    if (s.victory && s.mode === 'weekly') {
      const week = isoWeek().key;
      if (p.weekly.week !== week) p.weekly = { week, done: false };
      if (!p.weekly.done) { p.weekly.done = true; p.coins += META.weeklyReward; s.weeklyReward = META.weeklyReward; }
    }
    if (!s.abandoned) p.trainerXp += s.reached * META.trainer.perWave + Math.min(s.kills, s.reached * 40) * META.trainer.perKill;
    if (s.abandoned && s.reached === 0) return;
    track(p, 'wave', s.reached, true, m => !m.diff || m.diff === s.difficulty);
    track(p, 'kills', s.kills, true);
    track(p, 'killsDay', s.kills, false);
    track(p, 'runs', 1, false);
    track(p, 'boss', s.bosses, false);
    track(p, 'merges', s.merges, true);
    track(p, 'stars', s.stars, true);
    track(p, 'mode', 1, false, m => m.mode === s.mode);
    if (monoType(s.team)) track(p, 'mono', s.reached, true);
  }

  /* ---------- recompensa diaria con racha ---------- */
  function streakPreview(p) {
    ensure(p);
    const claimedToday = p.lastDaily === madridDate();
    const count = claimedToday ? p.streak.count : p.streak.last === yesterday() ? p.streak.count + 1 : Math.max(1, p.streak.count);
    return { count, day: (count - 1) % META.streak.length, claimedToday };
  }
  const streakLabel = amount => (amount === 0 ? '¡Invocación gratis!' : `+${amount} fichas`);

  async function claimDaily() {
    const p = App.profile;
    if (p.lastDaily === madridDate()) return;
    const { count, day } = streakPreview(p);
    let results = [], shiny = [], amount = META.streak[day];
    if (isGuest()) {
      p.streak = { count, last: madridDate() };
      p.lastDaily = madridDate();
      const id = amount === 0 && p.collection.length < DEX_SIZE ? rollGacha() : null;
      if (id) {
        p.collection.push(id);
        if (p.team.length < TEAM_SIZE) p.team.push(id);
        if (rollShiny()) { p.shiny.push(id); shiny = [id]; }
        p.stats.pulls++;
        track(p, 'pulls', 1, false);
        results = [id];
      } else p.coins += amount || GACHA_COST;
      persist();
    } else {
      p.lastDaily = madridDate();
      const data = await commit('daily');
      if (!data) return renderView();
      results = data.results || [];
      shiny = data.shiny || [];
      amount = data.amount;
    }
    Sound.play('coin');
    if (results.length) {
      showReveal(results, { kicker: `RACHA · DÍA ${count}`, title: shiny.length ? '¡Un variocolor gratis!' : '¡Invocación gratis!', note: '¡Gracias por volver 7 días! La racha empieza un ciclo nuevo.' });
    } else toast(`+${amount || GACHA_COST} fichas · racha de ${count} día${count > 1 ? 's' : ''}. ¡Hasta mañana!`, 'success');
    checkAchievements();
    renderView();
  }

  /* ---------- misiones y colección ---------- */
  async function claimMission(id) {
    const p = ensure(App.profile);
    const list = dailyMissions().filter(m => (id === 'all' || m.id === id) && !p.missions.claimed.includes(m.id) && (p.missions.progress[m.id] || 0) >= m.n);
    if (!list.length) return;
    const total = list.reduce((n, m) => n + m.reward, 0);
    list.forEach(m => p.missions.claimed.push(m.id));
    p.coins += total;
    await commit('mission-claim', { id });
    Sound.play('coin');
    toast(`+${fmt(total)} fichas por ${list.length > 1 ? `${list.length} misiones` : `«${list[0].text}»`}.`, 'success');
    renderView();
  }

  const goalReady = (p, g) => !p.dexClaimed.includes(g.id) && (() => { const x = dexGoalProgress(g, p.collection); return x.have >= x.need; })();
  async function claimDexGoal(id) {
    const p = ensure(App.profile);
    const list = META.dexGoals.filter(g => (id === 'all' || g.id === id) && goalReady(p, g));
    if (!list.length) return;
    const total = list.reduce((n, g) => n + g.reward, 0);
    list.forEach(g => p.dexClaimed.push(g.id));
    p.coins += total;
    await commit('dex-claim', { id });
    Sound.play('coin');
    toast(`+${fmt(total)} fichas de la colección.`, 'success');
    renderView();
  }

  /* ---------- pintado ---------- */
  function renderTrainer() {
    const p = ensure(App.profile);
    const t = trainerLevel(p.trainerXp), title = trainerTitle(t.level);
    $('#trainer-title').innerHTML = `Nivel ${t.level} · <span style="color:${title.color}">${title.title}</span>`;
    $('#trainer-fill').style.width = `${Math.min(100, t.xp / t.next * 100)}%`;
    const nextTitle = META.titles.find(x => x.level > t.level);
    $('#trainer-meta').textContent = `${fmt(t.xp)} / ${fmt(t.next)} EXP${nextTitle ? ` · Nivel ${nextTitle.level}: «${nextTitle.title}»` : ' · ¡Título máximo!'}`;
    const role = $('#account-role');
    role.textContent = title.title;
    role.style.color = title.color;
  }

  function renderMissions() {
    const p = ensure(App.profile);
    const ready = dailyMissions().filter(m => !p.missions.claimed.includes(m.id) && (p.missions.progress[m.id] || 0) >= m.n);
    $('#mission-list').innerHTML = dailyMissions().map(m => {
      const have = p.missions.progress[m.id] || 0, done = p.missions.claimed.includes(m.id), can = ready.includes(m);
      const right = can ? `<button class="btn btn-primary btn-small" data-mission="${m.id}">+${m.reward} ✦</button>` : `<em>${done ? '✓' : `+${m.reward} ✦`}</em>`;
      return `<div class="mission${done ? ' done' : ''}${can ? ' claimable' : ''}"><span><b>${m.text}</b><span class="progress-bar"><i style="width:${have / m.n * 100}%"></i></span><small>${fmt(have)} / ${fmt(m.n)}</small></span>${right}</div>`;
    }).join('') + (ready.length > 1 ? `<button class="btn btn-primary btn-block" data-mission="all">Reclamar todo</button>` : '');
  }

  function renderDaily() {
    const p = App.profile;
    const s = streakPreview(p);
    $('#daily-title').textContent = s.claimedToday ? `¡Racha de ${s.count} día${s.count > 1 ? 's' : ''}!` : streakLabel(META.streak[s.day]);
    $('#daily-copy').innerHTML = `<span class="streak">${META.streak.map((a, i) => `<i class="${i < s.day || (i === s.day && s.claimedToday) ? 'got' : i === s.day ? 'today' : ''}" title="Día ${i + 1}: ${streakLabel(a)}">${a === 0 ? '✦' : i + 1}</i>`).join('')}</span>`
      + (s.claimedToday ? 'Vuelve mañana para seguir la racha. Si fallas un día, solo retrocede un paso.' : 'Tu recompensa de hoy está lista. ¡Recógela!');
    $('#daily-button').disabled = s.claimedToday;
    $('#daily-button').textContent = s.claimedToday ? 'Vuelve mañana' : 'Recoger';
    $('#daily-card').classList.toggle('is-ready', !s.claimedToday);
  }

  function renderDexGoals() {
    const p = ensure(App.profile);
    const ready = META.dexGoals.filter(g => goalReady(p, g));
    $('#goal-count').textContent = `${p.dexClaimed.length}/${META.dexGoals.length}`;
    const order = g => (ready.includes(g) ? 0 : p.dexClaimed.includes(g.id) ? 2 : 1);
    $('#dex-goal-list').innerHTML = (ready.length > 1 ? `<button class="btn btn-primary btn-block" data-dexgoal="all">✦ Reclamar todo (+${fmt(ready.reduce((n, g) => n + g.reward, 0))})</button>` : '')
      + [...META.dexGoals].sort((a, b) => order(a) - order(b)).map(g => {
        const x = dexGoalProgress(g, p.collection), done = p.dexClaimed.includes(g.id), can = ready.includes(g);
        const ids = dexGoalIds(g);
        const preview = ids && ids.length <= 9 ? `<span class="goal-mons">${ids.map(id => `<i class="${p.collection.includes(id) ? '' : 'missing'}">${spriteImg(id)}</i>`).join('')}</span>` : '';
        const right = can ? `<button class="btn btn-primary btn-small" data-dexgoal="${g.id}">Reclamar +${g.reward} ✦</button>` : `<em>${done ? '✓ Cobrado' : `${x.have}/${x.need} · +${g.reward} ✦`}</em>`;
        return `<div class="achievement${done ? ' done' : ''}${can ? ' claimable' : ''}"><span class="ach-icon">▦</span><span><b>${g.name}</b>${preview}</span>${right}</div>`;
      }).join('');
  }

  /* ---------- clasificación ---------- */
  let board = 'week';
  async function renderRanking() {
    const rule = weeklyRule();
    const p = ensure(App.profile);
    const doneWeek = p.weekly.week === isoWeek().key && p.weekly.done;
    $('#weekly-card').innerHTML = `<div class="card-head"><span class="card-icon" aria-hidden="true">✪</span><div><p class="eyebrow">RETO SEMANAL · ${isoWeek().key}</p><h3>${rule.name}</h3></div></div>
      <p>${rule.text} Supera ${META.weeklyWaves} oleadas en dificultad Normal.</p>
      <button class="btn ${doneWeek ? 'btn-light' : 'btn-primary'}" data-play-mode="weekly">${doneWeek ? '✓ Superado · jugar otra vez' : `Jugar · premio +${META.weeklyReward} ✦`}</button>
      <button class="btn btn-light" data-play-mode="${board === 'day' ? 'daily' : 'endless'}">Jugar ${board === 'day' ? 'la semilla del día' : 'Sin límite'}</button>`;
    $$('[data-board]').forEach(b => b.classList.toggle('active', b.dataset.board === board));
    const list = $('#ranking-list');
    if (isGuest()) { list.innerHTML = '<p class="empty-note">La clasificación es para cuentas. Crea una para aparecer en ella.</p>'; return; }
    list.innerHTML = '<p class="empty-note">Cargando…</p>';
    let data;
    try { data = await Api.get(`/ranking?board=${board}`); } catch (e) { list.innerHTML = `<p class="empty-note">${e.message}</p>`; return; }
    if (App.view !== 'ranking') return;
    if (!data.entries.length) { list.innerHTML = `<p class="empty-note">Todavía nadie ha jugado ${board === 'day' ? 'la semilla de hoy' : 'Sin límite esta semana'}. ¡Sé el primero!</p>`; return; }
    list.innerHTML = data.entries.map((e, i) => {
      const team = e.team.map(m => `<span class="rank-mon">${spriteImg(m.id)}${m.stars ? `<em>${'★'.repeat(m.stars)}</em>` : ''}</span>`).join('');
      const ups = Object.entries(e.upgrades || {}).filter(([, r]) => r > 0).map(([k, r]) => { const u = UPGRADES.find(x => x.id === k); return u ? `<span class="type-chip">${u.icon} ${u.name} ${r}</span>` : ''; }).join('');
      const me = e.name.toLowerCase() === App.account;
      return `<details class="rank-row${me ? ' me' : ''}"><summary><b class="rank-pos">${i + 1}</b><span class="rank-name"></span><span class="rank-diff">${DIFFICULTIES[e.difficulty] ? DIFFICULTIES[e.difficulty].name : ''}</span><b class="rank-wave">Oleada ${e.wave}</b><small>${fmt(e.kills)} bajas</small></summary>
        <div class="rank-detail"><div class="rank-team">${team || '<small>Sin datos del equipo</small>'}</div><div class="rank-ups">${ups || '<small>Sin mejoras</small>'}</div></div></details>`;
    }).join('');
    list.querySelectorAll('.rank-name').forEach((el, i) => { el.textContent = data.entries[i].name; });   // nombres como texto, nunca como HTML
  }

  function bind() {
    document.addEventListener('click', event => {
      const m = event.target.closest('[data-mission]');
      if (m) return claimMission(m.dataset.mission);
      const g = event.target.closest('[data-dexgoal]');
      if (g) return claimDexGoal(g.dataset.dexgoal);
      const b = event.target.closest('[data-board]');
      if (b) { board = b.dataset.board; Sound.play('click'); return renderRanking(); }
      const play = event.target.closest('[data-play-mode]');
      if (play) { updateSetting('mode', play.dataset.playMode); Engine.start(); }
    });
  }

  return { ensure, isShiny, rollShiny, applyRun, claimDaily, renderTrainer, renderMissions, renderDaily, renderDexGoals, renderRanking, bind, track };
})();
