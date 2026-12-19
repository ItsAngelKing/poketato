/* ==========================================================================
   POKETATO · Equipo de la partida: estadísticas, fusiones y ofertas
   ========================================================================== */
import { App } from '../core/state.js';
import { ATTACK_STYLES, GUEST_ID, POKEDEX, SHOP_SLOTS, STAGE_TECH, STAR_MAX, STAR_POWER, TYPE_COLORS, allyStats, lineRoot } from '../data.js';
import { pick } from './core.js';
import { killSprite } from './render/sprites.js';
import { Meta } from '../ui/meta.js';
import { attackStyle, dex, lineRank, pokemonLevel, synergyInfo } from '../ui/pokemon.js';
import { commit, persist } from '../ui/save.js';
import { RELICS, hasRelic, mod, pickFrom, rngFor } from './special.js';

/* Rivales posibles por tramo de oleadas: se calcula una vez, no en cada aparición. */
export const poolCache = new Map();
export function enemyPool(wave) {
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
export function refreshMember(run, m) {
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
export const refreshTeam = run => { run.members.forEach(m => refreshMember(run, m)); run.synergy = synergyInfo(run.members.map(m => m.id)); };

/* Un Pokémon del equipo de la partida. "owner" es el Pokémon de tu caja cuya
   línea es (recibe la experiencia al terminar). */
export function makeMember(id, owner, index = 0) {
  const data = dex(id), style = attackStyle(id);
  return {
    id, owner, data, style, styleDef: ATTACK_STYLES[style], type: data.types[0], color: TYPE_COLORS[data.types[0]],
    perm: pokemonLevel(owner).level, stars: 0, paid: 0, ranks: { power: 0, speed: 0, tech: STAGE_TECH[data.stage] || 0 }, stats: null, atk: null,
    timer: 0.4 + index * 0.15, damage: 0, kills: 0, kick: 0, face: -1, sprite: null, shiny: Meta.isShiny(owner)
  };
}
/* Evoluciona un miembro (fusión de dos iguales) o le sube una ★ si ya es forma final */
export function mergeInto(run, m) {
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
export const canMerge = m => m.data.evolvesTo.length > 0 || m.stars < STAR_MAX;
/* Si tras evolucionar hay dos iguales, se vuelven a fusionar (cadena) */
export function settleMerges(run, notes) {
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
export function rollOffers(run) {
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
export const ownerOf = id => App.profile.team.find(t => lineRoot(t) === lineRoot(id)) || App.profile.team[0];
export const mpMultiplier = run => (1 + (run.upgrades.fortune || 0) * 0.1) * (hasRelic(run, 'amulet') ? 1.35 : 1);
export const coinMultiplier = run => 1 + (run.upgrades.fortune || 0) * 0.15;

/* Invitado: guarda aquí. Cuenta: envía la oleada o el final al servidor, en orden,
   con las bajas desde el último envío; el servidor decide las fichas y la experiencia. */
export function report(run, action, body) {
  if (App.account === GUEST_ID) return persist();
  const kills = run.kills - (run.killsSent || 0);
  run.killsSent = run.kills;
  const fortune = run.upgrades.fortune || 0;
  run.sync = (run.sync || Promise.resolve()).then(() => commit(action, { runId: run.serverId, kills, fortune, ...body }));
}
export const dashCooldown = run => 3 * Math.max(0.3, 1 - (run.upgrades.dash || 0) * 0.2);
