/* ==========================================================================
   POKETATO · Centro Pokémon (tienda entre oleadas)
   ========================================================================== */
import { Sound } from '../core/audio.js';
import { $, $$, App } from '../core/state.js';
import { ARENAS, ATTACK_STYLES, CHALLENGE_WAVES, TYPE_COLORS, UPGRADES, monPrice, potionCost, rerollCost, upgradeCost } from '../data.js';
import { addMp, collect } from './combat.js';
import { renderHudTeam } from './hud.js';
import { killSprite } from './render/sprites.js';
import { canMerge, makeMember, mergeInto, mpMultiplier, ownerOf, refreshTeam, rollOffers, settleMerges } from './team.js';
import { isBossWave, nextWave } from './waves.js';
import { toast } from '../ui/dialogs.js';
import { attackStyle, dex, rarityChip, spriteImg, typeName } from '../ui/pokemon.js';
import { BOSS_STYLES, RELICS, applyRelic, bossStyle, celebrate, chooseBoss, mod, relicCost, teamMax } from './special.js';

/* ---------------------------------------------------------------- Centro Pokémon */
export const START_MP = 30;   // para comprar un Pokémon en la preparación
export function openShop(run) {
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

export function closeShop() {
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

export const pips = (rank, max) => `<i class="pips" aria-label="${rank} de ${max}">${'<b></b>'.repeat(rank)}${'<span></span>'.repeat(max - rank)}</i>`;

export function shopButton({ action, icon, name, desc, rank, max, cost, mp }) {
  const maxed = rank >= max;
  const afford = mp >= cost;
  return `<button class="shop-buy${maxed ? ' is-max' : afford ? '' : ' is-poor'}" data-buy="${action}" ${maxed || !afford ? 'disabled' : ''}>
    <span class="shop-buy-icon">${icon}</span>
    <span class="shop-buy-text"><b>${name}</b><small>${desc}</small>${pips(rank, max)}</span>
    <span class="shop-cost">${maxed ? 'MÁX' : `${cost}<small>MP</small>`}</span>
  </button>`;
}

export function renderShop(run) {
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

export function setShopTab(tab) {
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

export function buy(action) {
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

export function buyPotion() {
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

export function shopClick(event) {
  const tab = event.target.closest('[data-shop-tab]');
  if (tab) { setShopTab(tab.dataset.shopTab); Sound.play('click'); return; }
  const button = event.target.closest('[data-buy]');
  if (button && !button.disabled) buy(button.dataset.buy);
}
