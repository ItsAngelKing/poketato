/* ==========================================================================
   POKETATO · Conexión con el servidor y progreso guardado
   Las cuentas y partidas viven en el servidor (server/PoketatoServer.java).
   La sesión es una cookie HttpOnly: este archivo nunca ve contraseñas guardadas
   ni tokens. Solo el modo invitado guarda en este dispositivo.
   ========================================================================== */

const Api = (() => {
  async function request(method, path, body, options = {}) {
    let response;
    try {
      response = await fetch(`/api${path}`, {
        method,
        credentials: 'same-origin',
        keepalive: Boolean(options.keepalive),
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'poketato' },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (e) {
      const error = new Error('No se puede conectar con el servidor. Comprueba que está en marcha.');
      error.offline = true;
      throw error;
    }
    let data = null;
    try { data = await response.json(); } catch (e) { data = null; }
    if (!response.ok) {
      const error = new Error((data && data.error) || `Error del servidor (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return data;
  }
  return {
    get: (path) => request('GET', path),
    post: (path, body = {}) => request('POST', path, body),
    put: (path, body, options) => request('PUT', path, body, options),
    del: (path) => request('DELETE', path)
  };
})();

const Store = (() => {
  /* ---------- Perfil por defecto y normalización ---------- */
  function defaultSettings() {
    return { difficulty: 'normal', mode: 'challenge', effects: true, sound: true, volume: 0.6, damageNumbers: true, showFps: false, shake: true, touch: 'auto', haptics: true };
  }

  function defaultProfile() {
    return {
      collection: [...STARTERS], team: [...STARTERS], coins: 300, bestWave: 0, totalWaves: 0,
      settings: defaultSettings(), levels: {},
      stats: { runs: 0, wins: 0, kills: 0, bosses: 0, evolutions: 0, playTime: 0, synergy: 0, pulls: 0 },
      achievements: [], lastDaily: null, seenTutorial: false, recentPulls: [], claimed: [], training: { lines: {} }
    };
  }

  const validId = id => Number.isInteger(id) && id >= 1 && id <= DEX_SIZE;
  const num = (value, fallback) => (Number.isFinite(value) ? value : fallback);

  function normalize(saved) {
    const profile = defaultProfile();
    if (!saved || typeof saved !== 'object') return profile;
    if (Array.isArray(saved.collection)) {
      const collection = [...new Set(saved.collection.filter(validId))];
      if (collection.length) profile.collection = collection;
    }
    if (Array.isArray(saved.team)) profile.team = [...new Set(saved.team.filter(id => profile.collection.includes(id)))].slice(0, TEAM_SIZE);
    profile.coins = Math.max(0, Math.floor(num(saved.coins, 300)));
    profile.bestWave = num(saved.bestWave, 0);
    profile.totalWaves = num(saved.totalWaves, 0);
    profile.settings = { ...profile.settings, ...(saved.settings || {}) };
    if (!DIFFICULTIES[profile.settings.difficulty]) profile.settings.difficulty = 'normal';
    if (!MODES[profile.settings.mode]) profile.settings.mode = 'challenge';
    delete profile.settings.pace;
    const defaults = defaultSettings();
    ['effects', 'sound', 'damageNumbers', 'showFps', 'shake', 'haptics'].forEach(k => { if (typeof profile.settings[k] !== 'boolean') profile.settings[k] = defaults[k]; });
    profile.settings.volume = Number.isFinite(profile.settings.volume) ? Math.max(0, Math.min(1, profile.settings.volume)) : defaults.volume;
    if (!['auto', 'on', 'off'].includes(profile.settings.touch)) profile.settings.touch = defaults.touch;
    if (saved.levels && typeof saved.levels === 'object') {
      Object.entries(saved.levels).forEach(([id, entry]) => {
        if (validId(Number(id)) && entry) profile.levels[id] = { level: Math.min(MAX_POKEMON_LEVEL, Math.max(1, num(entry.level, 1))), xp: Math.max(0, num(entry.xp, 0)) };
      });
    }
    profile.stats = { ...profile.stats, ...(saved.stats || {}) };
    if (Array.isArray(saved.achievements)) profile.achievements = saved.achievements.filter(id => ACHIEVEMENTS.some(a => a.id === id));
    /* Partidas antiguas: los logros ya cobraban sus fichas al conseguirse */
    profile.claimed = Array.isArray(saved.claimed) ? saved.claimed.filter(id => profile.achievements.includes(id)) : [...profile.achievements];
    profile.lastDaily = typeof saved.lastDaily === 'string' ? saved.lastDaily : null;
    profile.seenTutorial = Boolean(saved.seenTutorial);
    if (Array.isArray(saved.recentPulls)) profile.recentPulls = saved.recentPulls.filter(validId).slice(0, 12);
    const tr = saved.training && typeof saved.training === 'object' ? saved.training : {};
    Object.entries(tr.lines || {}).forEach(([id, r]) => { r = Math.floor(num(r, 0)); if (validId(Number(id)) && r > 0) profile.training.lines[lineRoot(Number(id))] = Math.min(LINE_TRAINING.max, r); });
    /* Formato anterior: Daño por Pokémon → pasa a su línea (el rango más alto) */
    Object.entries(tr.mons || {}).forEach(([id, r]) => {
      r = Math.floor(num(r, 0));
      if (!validId(Number(id)) || r <= 0) return;
      const root = lineRoot(Number(id));
      profile.training.lines[root] = Math.min(LINE_TRAINING.max, Math.max(profile.training.lines[root] || 0, r));
    });
    /* Las mejoras permanentes del entrenador ahora son solo de partida: se devuelven sus fichas */
    Object.entries(tr.trainer || {}).forEach(([key, r]) => {
      const base = LEGACY_TRAINER_BASE[key];
      for (let i = 0; i < Math.min(10, Math.floor(num(r, 0))); i++) if (base) profile.coins += trainingCost(base, i);
    });
    return profile;
  }

  /* ---------- Almacenamiento local (solo invitado y datos antiguos) ---------- */
  const local = {
    get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
    set(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* sin almacenamiento */ } },
    remove(key) { try { localStorage.removeItem(key); } catch (e) { /* sin almacenamiento */ } }
  };
  const guestKey = `${SAVE_KEY}:${GUEST_ID}`;

  /* Progreso de la versión anterior (guardado en el navegador), para migrarlo. */
  function legacyProfile(accountKey) {
    const text = local.get(`${SAVE_KEY}:${accountKey}`) || local.get(SAVE_KEY);
    if (!text) return null;
    try { return normalize(JSON.parse(text)); } catch (e) { return null; }
  }
  function clearLegacy(accountKey) {
    local.remove(`${SAVE_KEY}:${accountKey}`);
    local.remove(SAVE_KEY);
    try {
      const accounts = JSON.parse(local.get(ACCOUNTS_KEY) || '{}');
      delete accounts[accountKey];
      if (Object.keys(accounts).filter(k => accounts[k].passwordHash).length === 0) local.remove(ACCOUNTS_KEY);
      else local.set(ACCOUNTS_KEY, JSON.stringify(accounts));
    } catch (e) { /* nada que limpiar */ }
  }

  /* ---------- Sincronización con el servidor ---------- */
  const sync = { account: null, pending: null, inFlight: false, timer: 0, status: 'idle', listeners: [] };

  function setStatus(status) {
    sync.status = status;
    sync.listeners.forEach(fn => fn(status));
  }

  async function loadProfile(account) {
    sync.account = account;
    sync.pending = null;
    if (account === GUEST_ID) {
      setStatus('local');
      let saved = null;
      try { saved = JSON.parse(local.get(guestKey) || 'null'); } catch (e) { saved = null; }
      return { profile: normalize(saved), fresh: !saved };
    }
    const data = await Api.get('/profile');
    setStatus('saved');
    return { profile: normalize(data.profile), fresh: !data.profile };
  }

  function saveProfile(account, profile) {
    if (!account) return;
    if (account === GUEST_ID) { local.set(guestKey, JSON.stringify(profile)); return; }
    sync.pending = JSON.parse(JSON.stringify(profile));
    setStatus('saving');
    clearTimeout(sync.timer);
    sync.timer = setTimeout(flush, 700);
  }

  async function flush() {
    clearTimeout(sync.timer);
    if (!sync.pending || sync.inFlight || sync.account === GUEST_ID) return;
    const snapshot = sync.pending;
    sync.pending = null;
    sync.inFlight = true;
    setStatus('saving');
    try {
      await Api.put('/profile', { profile: snapshot });
      setStatus(sync.pending ? 'saving' : 'saved');
    } catch (error) {
      if (!sync.pending) sync.pending = snapshot;
      if (error.status === 401) { setStatus('expired'); sync.inFlight = false; return; }
      setStatus('offline');
      sync.timer = setTimeout(flush, 4000);
    } finally {
      sync.inFlight = false;
    }
    if (sync.pending && sync.status !== 'offline') sync.timer = setTimeout(flush, 300);
  }

  /* Espera a que todo esté guardado (antes de cerrar sesión). */
  async function flushNow() {
    for (let i = 0; i < 20 && (sync.pending || sync.inFlight); i++) {
      if (!sync.inFlight) await flush();
      else await new Promise(r => setTimeout(r, 150));
      if (sync.status === 'offline' || sync.status === 'expired') return false;
    }
    return !sync.pending;
  }

  /* Al cerrar la pestaña: último intento con keepalive. */
  function flushOnExit() {
    if (!sync.pending || sync.account === GUEST_ID) return;
    Api.put('/profile', { profile: sync.pending }, { keepalive: true }).catch(() => {});
  }

  return {
    defaultProfile, normalize, loadProfile, saveProfile, flush, flushNow, flushOnExit,
    hasUnsaved: () => Boolean(sync.pending || sync.inFlight),
    onStatus: fn => { sync.listeners.push(fn); fn(sync.status); },
    legacyProfile, clearLegacy,

    /* Sesión y cuentas */
    me: () => Api.get('/me').then(d => d.user),
    check: username => Api.post('/auth/check', { username }),
    login: (username, password) => Api.post('/auth/login', { username, password }),
    register: (username, password) => Api.post('/auth/register', { username, password }),
    setup: (username, code, password) => Api.post('/auth/setup', { username, code, password }),
    logout: () => { sync.account = null; sync.pending = null; setStatus('idle'); return Api.post('/auth/logout').catch(() => {}); },
    changePassword: (oldPassword, newPassword) => Api.post('/auth/password', { oldPassword, newPassword }),

    /* Administración */
    adminUsers: () => Api.get('/admin/users').then(d => d.users),
    adminSetRole: (key, role) => Api.post(`/admin/users/${encodeURIComponent(key)}/role`, { role }),
    adminReset: key => Api.post(`/admin/users/${encodeURIComponent(key)}/reset`),
    adminDelete: key => Api.del(`/admin/users/${encodeURIComponent(key)}`),

    resetGuest: () => local.remove(guestKey)
  };
})();
