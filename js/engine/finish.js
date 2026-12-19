/* ==========================================================================
   POKETATO · Pausa y final de la partida
   ========================================================================== */
import { Sound } from '../core/audio.js';
import { $, $$, App } from '../core/state.js';
import { END_COINS, GUEST_ID, MAX_POKEMON_LEVEL, MODES, dailyMissions, trainerLevel } from '../data.js';
import { anim, settings } from './core.js';
import { haptic, keepAwake, leaveFullscreen } from './mobile.js';
import { drawState, world } from './render/pixel.js';
import { clearSprites } from './render/sprites.js';
import { coinMultiplier, report } from './team.js';
import { renderHeader } from '../ui/header.js';
import { Meta } from '../ui/meta.js';
import { dex, fmt, formatTime, pokemonLevel, spriteImg, xpForLevel } from '../ui/pokemon.js';
import { checkAchievements, grantPokemonXp } from '../ui/save.js';

/* ---------------------------------------------------------------- pausa y final */
export function togglePause(force) {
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

export function finish(victory, abandoned = false) {
  const run = App.run;
  if (!run || run.ended) return;
  run.ended = true;
  run.upgrading = false;
  cancelAnimationFrame(anim.frame);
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
export function almostHtml(run, reached, gains, missionsBefore, summary) {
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
export function exit(keepScreen = false) {
  const run = App.run;
  cancelAnimationFrame(anim.frame);
  if (!keepScreen) { leaveFullscreen(); keepAwake(false); }
  App.run = null;
  if (run) run.ended = true;
  clearTimeout(drawState.groundTimer);
  clearSprites();
  world.style.transform = '';
  document.body.classList.remove('playing', 'touch-ui');
  $('#stage').hidden = true;
  $$('#stage .overlay').forEach(o => { o.hidden = true; });
  $('#joystick').hidden = true;
  $('#banner').className = 'banner';
}
