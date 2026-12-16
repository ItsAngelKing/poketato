/* ==========================================================================
   POKETATO · Interacción de los menús
   Capa por encima de ui.js: envuelve algunas funciones de pintado (setView,
   renderHeader, renderHome, renderTeam, openPokemon, showReveal,
   checkAchievements) y añade animaciones, relieve al pasar el ratón, gritos de
   los Pokémon, la Poké Ball del Gacha y arrastrar y soltar en el equipo.
   No toca la partida ni el guardado. Se carga antes de main.js.
   ========================================================================== */

(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
  const calm = () => reduceMotion.matches;
  const inMenu = () => !App.run && document.body.dataset.screen === 'app';

  /* ---------------------------------------------------------------- partículas */
  const fxLayer = document.createElement('div');
  fxLayer.className = 'fx-layer';
  fxLayer.setAttribute('aria-hidden', 'true');
  document.body.append(fxLayer);

  const PALETTE = {
    lime: ['#c9f15b', '#ffffff', '#84ad31'],
    gold: ['#f2c550', '#fff4c2', '#e9a24f'],
    common: ['#cfd9cb', '#ffffff', '#93a399'],
    uncommon: ['#7fd6a8', '#ffffff', '#3f8f6b'],
    rare: ['#8ea8ff', '#ffffff', '#4a6fd1'],
    legendary: ['#f2c550', '#fff4c2', '#ed6b55', '#ffffff']
  };

  /* Estallido de píxeles cuadrados desde un punto de la pantalla. */
  function burst(x, y, colors = PALETTE.lime, count = 18, spread = 120) {
    if (calm()) return;
    for (let i = 0; i < count; i++) {
      const p = document.createElement('i');
      p.className = 'fx-p';
      const size = 4 + ((Math.random() * 3) | 0) * 2;
      p.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px;background:${colors[i % colors.length]}`;
      fxLayer.append(p);
      const a = Math.random() * Math.PI * 2;
      const d = spread * (0.4 + Math.random() * 0.8);
      const dx = Math.cos(a) * d, dy = Math.sin(a) * d - spread * 0.2;
      p.animate([
        { transform: 'translate(-50%, -50%)', opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + spread * 0.5}px)) rotate(${(Math.random() * 360) | 0}deg)`, opacity: 0 }
      ], { duration: 600 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.4,1)' }).onfinish = () => p.remove();
    }
  }
  function burstAt(el, colors, count, spread) {
    if (!el) return;
    const r = el.getBoundingClientRect();
    burst(r.left + r.width / 2, r.top + r.height / 2, colors, count, spread);
  }
  function flash(color = '#ffffff') {
    if (calm()) return;
    const f = document.createElement('div');
    f.className = 'fx-flash';
    f.style.background = color;
    document.body.append(f);
    f.addEventListener('animationend', () => f.remove());
  }
  /* Reinicia una animación de clase (sacudida, salto, rebote). */
  function replay(el, cls, ms = 600) {
    if (!el || calm()) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    clearTimeout(el[`_${cls}`]);
    el[`_${cls}`] = setTimeout(() => el.classList.remove(cls), ms);
  }

  /* ---------------------------------------------------------------- gritos */
  const cries = new Map();
  function cry(id) {
    const s = App.profile && App.profile.settings;
    if (!s || !s.sound || !id) return;
    try {
      let audio = cries.get(id);
      if (!audio) {
        audio = new Audio(`https://raw.githubusercontent.com/PokeAPI/cries/main/cries/pokemon/latest/${id}.ogg`);
        cries.set(id, audio);
      }
      audio.volume = Math.max(0, Math.min(1, (Number(s.volume) || 0) * 0.45));
      audio.currentTime = 0;
      audio.play().catch(() => { /* sin red o formato no admitido: en silencio */ });
    } catch (e) { /* audio no disponible */ }
  }

  /* ---------------------------------------------------------------- contadores */
  function countTo(node, to, from = 0, ms = 700) {
    const token = {};
    node._fxCount = token;
    if (calm() || from === to) { node.textContent = fmt(to); return; }
    const start = performance.now();
    const step = now => {
      if (node._fxCount !== token) return;
      const k = Math.min(1, (now - start) / ms);
      node.textContent = fmt(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  /* Las cifras de las tarjetas de estadísticas suben desde 0 al entrar en la vista. */
  function animateStats(root) {
    root.querySelectorAll('.stat b').forEach(b => {
      const text = b.firstChild;
      if (!text || text.nodeType !== Node.TEXT_NODE || !/^\s*[\d.,]+\s*$/.test(text.textContent)) return;
      const value = Number(text.textContent.replace(/\D/g, ''));
      if (value > 0) countTo(text, value, 0, 800);
    });
  }

  /* Monedero de la cabecera: la cifra corre y salta al cambiar. */
  let shownCoins = null, shownAccount = null;
  const baseRenderHeader = renderHeader;
  renderHeader = function () {
    baseRenderHeader();
    if (!App.profile) return;
    const coins = App.profile.coins;
    if (shownAccount === App.account && shownCoins !== null && coins !== shownCoins) {
      countTo($('#coin-count'), coins, shownCoins);
      const wallet = $('.wallet');
      replay(wallet, 'fx-bump', 400);
      if (coins > shownCoins && inMenu()) burstAt(wallet, PALETTE.gold, 10, 50);
    }
    shownCoins = coins;
    shownAccount = App.account;
  };

  /* ---------------------------------------------------------------- navegación */
  const nav = $('#nav');
  const glider = document.createElement('span');
  glider.className = 'nav-glider';
  glider.setAttribute('aria-hidden', 'true');
  nav.prepend(glider);
  nav.classList.add('has-glider');
  function moveGlider() {
    const active = nav.querySelector('.nav-link.active');
    if (!active || !active.offsetWidth) { glider.style.opacity = '0'; return; }
    glider.style.opacity = '1';
    glider.style.width = `${active.offsetWidth}px`;
    glider.style.height = `${active.offsetHeight}px`;
    glider.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
  }
  window.addEventListener('resize', moveGlider);

  const VIEW_KEYS = ['home', 'play', 'team', 'gacha', 'progress', 'settings'];
  $$('.nav-link').forEach(link => {
    const n = VIEW_KEYS.indexOf(link.dataset.view);
    if (n >= 0) link.title = `${link.textContent.trim()} (tecla ${n + 1})`;
  });

  const ENTER = '.stat, .home-grid .card, .shortcut, .choice, .mini-mon, .team-slot, .mon-tile, .achievement, .settings-group, .gacha-machine, .gacha-side .card';
  function enter(root) {
    let i = 0;
    root.querySelectorAll(ENTER).forEach(el => {
      if (i > 24) return;
      el.style.setProperty('--fx-i', i++);
      el.classList.remove('fx-enter');
      void el.offsetWidth;
      el.classList.add('fx-enter');
    });
  }
  document.addEventListener('animationend', e => { if (e.animationName === 'fx-in') e.target.classList.remove('fx-enter'); });

  const baseSetView = setView;
  setView = function (view) {
    baseSetView(view);
    if (App.run) return;
    moveGlider();
    const panel = $(`[data-view-panel="${App.view}"]`);
    if (!panel || calm()) return;
    enter(panel);
    animateStats(panel);
  };

  /* Teclas 1–6 para cambiar de pantalla en el menú */
  window.addEventListener('keydown', e => {
    if (!inMenu() || !App.profile || topModal() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName)) return;
    const view = VIEW_KEYS[Number(e.key) - 1];
    if (view && view !== App.view) { setView(view); Sound.play('click'); }
  });

  /* ---------------------------------------------------------------- relieve 3D y paralaje */
  const TILT = '.mon-tile, .stat, .shortcut, .home-grid .card, .choice, .mini-mon, .team-slot.filled, .achievement, .gacha-side .card';
  let tilted = null;
  function untilt() { if (tilted) tilted.classList.remove('fx-tilting'); tilted = null; }

  document.addEventListener('pointermove', e => {
    if (!finePointer.matches || calm() || !inMenu() || document.body.classList.contains('fx-dragging')) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    /* Paralaje del inicio y de la pantalla de acceso */
    const scene = target.closest('.hero, .auth-art');
    if (scene) {
      const r = scene.getBoundingClientRect();
      scene.style.setProperty('--px', `${(((e.clientX - r.left) / r.width - 0.5) * 16).toFixed(1)}px`);
      scene.style.setProperty('--py', `${(((e.clientY - r.top) / r.height - 0.5) * 12).toFixed(1)}px`);
    }

    const el = target.closest(TILT);
    if (tilted && tilted !== el) untilt();
    if (!el) return;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    el.style.setProperty('--rx', `${((0.5 - y) * 10).toFixed(2)}deg`);
    el.style.setProperty('--ry', `${((x - 0.5) * 12).toFixed(2)}deg`);
    el.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
    el.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`);
    el.classList.add('fx-tilting');
    tilted = el;
  }, { passive: true });
  document.addEventListener('pointerout', e => {
    if (!e.relatedTarget) untilt();
    const scene = e.target instanceof Element && e.target.closest('.hero, .auth-art');
    if (scene && !scene.contains(e.relatedTarget)) { scene.style.setProperty('--px', '0px'); scene.style.setProperty('--py', '0px'); }
  });

  /* Onda al pulsar botones */
  document.addEventListener('pointerdown', e => {
    if (calm() || App.run) return;
    const b = e.target instanceof Element && e.target.closest('.btn, .nav-link, .shortcut, .choice');
    if (!b || b.disabled) return;
    const r = b.getBoundingClientRect();
    const s = document.createElement('span');
    s.className = 'fx-ripple';
    s.style.left = `${e.clientX - r.left}px`;
    s.style.top = `${e.clientY - r.top}px`;
    b.append(s);
    s.addEventListener('animationend', () => s.remove());
  });

  /* ---------------------------------------------------------------- Pokémon que reaccionan */
  const baseRenderHome = renderHome;
  renderHome = function () {
    baseRenderHome();
    $$('#hero-party .hero-mon').forEach((el, i) => { el.dataset.cry = App.profile.team[i]; el.title = '¡Tócame!'; });
  };
  const baseOpenPokemon = openPokemon;
  openPokemon = function (id) {
    baseOpenPokemon(id);
    const sprite = $('#pm-sprite');
    sprite.dataset.cry = id;
    sprite.title = 'Toca para oír su grito';
  };
  document.addEventListener('click', e => {
    const el = e.target instanceof Element && e.target.closest('[data-cry]');
    if (!el || App.run) return;
    cry(Number(el.dataset.cry));
    replay(el.querySelector('img') || el, 'fx-hop', 600);
    burstAt(el, PALETTE.lime, 10, 60);
  });

  /* Recompensa diaria: lluvia de fichas (se comprueba después del clic de main.js) */
  $('#daily-button').addEventListener('click', e => {
    const button = e.currentTarget;
    setTimeout(() => { if (App.profile && App.profile.lastDaily === todayKey()) burstAt(button, PALETTE.gold, 28, 150); }, 0);
  });

  /* Logros: confeti dorado junto al aviso */
  const baseCheckAchievements = checkAchievements;
  checkAchievements = function () {
    const unlocked = baseCheckAchievements();
    unlocked.forEach((a, i) => setTimeout(() => burstAt($('#toast-stack').lastElementChild, PALETTE.gold, 22, 120), 450 + i * 700));
    return unlocked;
  };

  /* ---------------------------------------------------------------- Gacha */
  $('.gacha-ball').addEventListener('click', () => {
    if (!$('#gacha-one').disabled) pullGacha(1);
    else { replay($('#gacha-art'), 'fx-shake', 500); Sound.play('error'); }
  });

  const baseShowReveal = showReveal;
  showReveal = function (ids, options) {
    const fromGacha = App.gachaBusy;
    baseShowReveal(ids, options);
    const card = $('#reveal-card');
    const confirm = $('#reveal-confirm');
    let all = $('#fx-reveal-all');
    if (!all) {
      all = document.createElement('button');
      all.id = 'fx-reveal-all';
      all.className = 'btn btn-light';
      all.textContent = 'Revelar todo';
      confirm.before(all);
    }
    all.hidden = true;
    confirm.textContent = '¡Genial!';

    if (!fromGacha) {   // evolución
      setTimeout(() => { burstAt($('#reveal-grid'), PALETTE.lime, 30, 160); cry(ids[0]); }, 150);
      return;
    }
    const best = card.dataset.rarity;
    flash(best === 'legendary' ? '#f2c550' : best === 'rare' ? '#8ea8ff' : '#ffffff');
    if (calm()) return;

    /* Cartas boca abajo: se descubren una a una */
    const title = $('#reveal-title');
    const realTitle = title.textContent;
    const monEls = $$('#reveal-grid .reveal-mon');
    let hidden = monEls.length;
    title.textContent = monEls.length > 1 ? '¡Toca cada Poké Ball!' : '¿Qué Pokémon será…?';
    confirm.textContent = 'Saltar';
    all.hidden = monEls.length < 2;

    monEls.forEach((el, i) => {
      const id = ids[i];
      const rarity = dex(id).rarity;
      el.classList.add('fx-back');
      el.tabIndex = 0;
      el.setAttribute('role', 'button');
      el.setAttribute('aria-label', 'Revelar Pokémon');
      const open = () => {
        if (!el.classList.contains('fx-back') || el.classList.contains('fx-flip')) return;
        el.classList.add('fx-flip');
        el.addEventListener('animationend', () => el.classList.remove('fx-flip'), { once: true });
        setTimeout(() => {
          el.classList.remove('fx-back');
          el.removeAttribute('role');
          el.removeAttribute('aria-label');
          el.tabIndex = -1;
          const big = rarity === 'legendary' || rarity === 'rare';
          burstAt(el, PALETTE[rarity] || PALETTE.lime, rarity === 'legendary' ? 44 : big ? 26 : 14, rarity === 'legendary' ? 220 : 120);
          if (rarity === 'legendary') { flash('#f2c550'); replay(card, 'fx-shake', 500); }
          Sound.play(big ? 'rare' : 'pickup');
          if (monEls.length === 1 || big) cry(id);
          if (--hidden === 0) { title.textContent = realTitle; confirm.textContent = '¡Genial!'; all.hidden = true; }
        }, 220);
      };
      el.onclick = open;
      el.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } };
      el._fxOpen = open;
    });
    all.onclick = () => monEls.forEach((el, i) => setTimeout(() => el._fxOpen(), i * 170));
    setTimeout(() => (monEls[0] || confirm).focus({ preventScroll: true }), 60);
  };

  /* ---------------------------------------------------------------- Equipo: arrastrar y soltar */
  const baseRenderTeam = renderTeam;
  renderTeam = function () {
    baseRenderTeam();
    $$('#team-slots .team-slot').forEach((el, i) => {
      el.dataset.slot = i;
      /* Con ratón: arrastre nativo. En táctil se usa "mantener pulsado" (más abajo). */
      if (el.classList.contains('filled')) el.draggable = finePointer.matches;
    });
    $$('#collection-grid .mon-tile').forEach(el => {
      const toggle = el.querySelector('[data-toggle]');
      if (toggle) { el.dataset.mon = toggle.dataset.toggle; el.draggable = finePointer.matches; }
    });
  };

  let drag = null;
  const closest = (e, sel) => (e.target instanceof Element ? e.target.closest(sel) : null);
  function clearDrag() {
    drag = null;
    document.body.classList.remove('fx-dragging', 'fx-dragging-slot', 'fx-dragging-box');
    $$('.fx-dragged, .fx-over').forEach(el => el.classList.remove('fx-dragged', 'fx-over'));
  }

  document.addEventListener('dragstart', e => {
    if (!inMenu()) return;
    const slot = closest(e, '#team-slots .team-slot.filled');
    const tile = slot ? null : closest(e, '#collection-grid .mon-tile');
    if (!slot && !tile) return;
    const index = slot ? Number(slot.dataset.slot) : -1;
    drag = slot ? { from: 'slot', index, id: App.profile.team[index] } : { from: 'box', id: Number(tile.dataset.mon) };
    if (!drag.id) { drag = null; return; }
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(drag.id));
    const source = slot || tile;
    const img = source.querySelector('img');
    if (img) e.dataTransfer.setDragImage(img, img.width / 2, img.height / 2);
    untilt();
    requestAnimationFrame(() => {
      source.classList.add('fx-dragged');
      document.body.classList.add('fx-dragging', drag && drag.from === 'slot' ? 'fx-dragging-slot' : 'fx-dragging-box');
    });
  });
  document.addEventListener('dragend', clearDrag);

  function dropTarget(e) {
    if (!drag) return null;
    const slot = closest(e, '#team-slots .team-slot');
    if (slot) return slot;
    if (drag.from === 'slot') return closest(e, '#collection-grid');
    return null;
  }
  document.addEventListener('dragover', e => {
    const target = dropTarget(e);
    if (!target) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (!target.classList.contains('fx-over')) {
      $$('.fx-over').forEach(el => el.classList.remove('fx-over'));
      target.classList.add('fx-over');
    }
  });
  document.addEventListener('dragleave', e => {
    const over = closest(e, '.fx-over');
    if (over && !over.contains(e.relatedTarget)) over.classList.remove('fx-over');
  });
  document.addEventListener('drop', e => {
    const target = dropTarget(e);
    if (!target) return;
    e.preventDefault();
    applyDrop(drag, target, e.clientX, e.clientY);
  });

  /* Mueve un Pokémon según dónde se soltó: hueco del equipo o la caja. */
  function applyDrop(d, target, x, y) {
    const team = App.profile.team;
    const name = id => dex(id).name;
    let message = '';
    let landed = -1;
    if (target.closest('#team-slots')) {
      const j = Number(target.dataset.slot);
      const from = d.from === 'slot' ? d.index : team.indexOf(d.id);
      if (from >= 0) {
        if (from === j) return clearDrag();
        if (j < team.length) { [team[from], team[j]] = [team[j], team[from]]; landed = j; }
        else { team.splice(from, 1); team.push(d.id); landed = team.length - 1; }
        message = 'Orden del equipo actualizado.';
      } else if (j < team.length) {
        message = `${name(d.id)} entra en lugar de ${name(team[j])}.`;
        team[j] = d.id;
        landed = j;
      } else if (team.length < TEAM_SIZE) {
        team.push(d.id);
        landed = team.length - 1;
        message = `¡${name(d.id)} se une al equipo!`;
      }
    } else if (d.from === 'slot') {
      team.splice(d.index, 1);
      message = `${name(d.id)} ha vuelto a la caja.`;
    }
    clearDrag();
    if (!message) return;
    persist();
    renderView();
    Sound.play('click');
    toast(message, 'success');
    burst(x, y, landed >= 0 ? PALETTE.lime : PALETTE.common, 16, 90);
    if (landed >= 0) {
      replay($$('#team-slots .team-slot')[landed], 'fx-pop', 450);
      cry(d.id);
    }
  }

  /* ---------------------------------------------------------------- Equipo en táctil (Android / iOS)
     Mantener pulsado ~0,4 s levanta el Pokémon (vibra en Android); se arrastra con
     el dedo y se suelta en un hueco o en la caja. Si el dedo se mueve antes, es un
     desplazamiento normal de la página. */
  let press = null, ghost = null, suppressClick = false;
  function cancelPress() { if (press) clearTimeout(press.timer); press = null; }
  function moveGhost(x, y) { if (ghost) { ghost.style.left = `${x}px`; ghost.style.top = `${y}px`; } }
  function targetAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || !drag) return null;
    const slot = el.closest('#team-slots .team-slot');
    if (slot) return slot;
    return drag.from === 'slot' ? el.closest('#collection-grid') : null;
  }
  function startTouchDrag() {
    const { source, slot } = press;
    const index = slot ? Number(slot.dataset.slot) : -1;
    drag = slot ? { from: 'slot', index, id: App.profile.team[index] } : { from: 'box', id: Number(source.dataset.mon) };
    if (!drag.id) { drag = null; cancelPress(); return; }
    press.dragging = true;
    suppressClick = true;
    if (navigator.vibrate) { try { navigator.vibrate(15); } catch (e) { /* no disponible */ } }
    const img = source.querySelector('img');
    ghost = document.createElement('img');
    ghost.className = 'fx-ghost';
    ghost.src = img ? img.src : '';
    ghost.alt = '';
    document.body.append(ghost);
    moveGhost(press.x, press.y);
    source.classList.add('fx-dragged');
    document.body.classList.add('fx-dragging', drag.from === 'slot' ? 'fx-dragging-slot' : 'fx-dragging-box');
  }
  document.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || !inMenu() || press) return;
    if (closest(e, '[data-remove], [data-toggle]')) return;
    const slot = closest(e, '#team-slots .team-slot.filled');
    const source = slot || closest(e, '#collection-grid .mon-tile');
    if (!source) return;
    press = { source, slot, x: e.clientX, y: e.clientY, id: e.pointerId, dragging: false };
    press.timer = setTimeout(startTouchDrag, 380);
  });
  document.addEventListener('pointermove', e => {
    if (!press || e.pointerId !== press.id) return;
    if (!press.dragging) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress();
      return;
    }
    moveGhost(e.clientX, e.clientY);
    const target = targetAt(e.clientX, e.clientY);
    $$('.fx-over').forEach(el => { if (el !== target) el.classList.remove('fx-over'); });
    if (target) target.classList.add('fx-over');
    /* Cerca de los bordes, la página se desplaza sola */
    const edge = 70;
    if (e.clientY < edge) window.scrollBy(0, -12);
    else if (e.clientY > window.innerHeight - edge - 60) window.scrollBy(0, 12);
  });
  /* Mientras se arrastra, el dedo no desplaza la página (necesita passive: false) */
  document.addEventListener('touchmove', e => { if (press && press.dragging) e.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', e => { if (press) e.preventDefault(); });
  function endPress(e) {
    if (!press || e.pointerId !== press.id) return;
    const dragging = press.dragging;
    cancelPress();
    if (!dragging) return;
    if (ghost) { ghost.remove(); ghost = null; }
    const target = e.type === 'pointerup' ? targetAt(e.clientX, e.clientY) : null;
    const d = drag;
    clearDrag();
    if (target && d) applyDrop(d, target, e.clientX, e.clientY);
    setTimeout(() => { suppressClick = false; }, 400);
  }
  document.addEventListener('pointerup', endPress);
  document.addEventListener('pointercancel', endPress);
  /* El clic que llega al soltar no debe abrir la ficha del Pokémon */
  document.addEventListener('click', e => {
    if (!suppressClick) return;
    suppressClick = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
})();
