/* ==========================================================================
   POKETATO · Gacha
   ========================================================================== */
import { Sound } from '../../core/audio.js';
import { $, App } from '../../core/state.js';
import { DEX_SIZE, GACHA_COST, GACHA_MULTI, GACHA_MULTI_COST, GUEST_ID, META, POKEDEX, RARITIES, TEAM_SIZE } from '../../data.js';
import { openModal, toast } from '../dialogs.js';
import { renderHeader } from '../header.js';
import { Meta } from '../meta.js';
import { dex, fmt, pad3, rarityChip, spriteImg, typeChips } from '../pokemon.js';
import { checkAchievements, commit, persist } from '../save.js';
import { decorateReveal } from '../fx.js';

/* ---------------------------------------------------------------------------
   GACHA
   ------------------------------------------------------------------------ */
export function renderGacha() {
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

export function rollGacha() {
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

export async function pullGacha(count) {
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

export function showReveal(ids, { kicker, title, note }) {
  const fromGacha = App.gachaBusy;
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
  decorateReveal(ids, fromGacha);
}
