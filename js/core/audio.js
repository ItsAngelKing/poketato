/* ==========================================================================
   POKETATO · Sonido
   ========================================================================== */
import { App } from './state.js';

/* ==========================================================================
   POKETATO · Efectos de sonido sintetizados (Web Audio, sin archivos)
   ========================================================================== */

export const Sound = (() => {
  let context = null;
  let master = null;
  const lastPlayed = {};
  const settings = () => (App.profile ? App.profile.settings : { sound: true, volume: 0.6 });

  function ensure() {
    if (context) return context;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    context = new AudioContextClass();
    master = context.createGain();
    master.connect(context.destination);
    return context;
  }

  function tone({ freq = 440, to = null, duration = 0.12, type = 'square', gain = 0.15, delay = 0 }) {
    const ctx = ensure();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, start + duration);
    amp.gain.setValueAtTime(gain, start);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(amp).connect(master);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  const effects = {
    click:   () => tone({ freq: 660, duration: 0.05, type: 'triangle', gain: 0.08 }),
    hit:     () => tone({ freq: 220, to: 120, duration: 0.06, type: 'square', gain: 0.04 }),
    crit:    () => tone({ freq: 520, to: 260, duration: 0.09, type: 'sawtooth', gain: 0.06 }),
    defeat:  () => tone({ freq: 380, to: 760, duration: 0.08, type: 'triangle', gain: 0.06 }),
    hurt:    () => tone({ freq: 160, to: 70, duration: 0.18, type: 'sawtooth', gain: 0.12 }),
    pickup:  () => tone({ freq: 880, to: 1320, duration: 0.05, type: 'sine', gain: 0.05 }),
    coin:    () => { tone({ freq: 988, duration: 0.07, type: 'square', gain: 0.07 }); tone({ freq: 1319, duration: 0.12, type: 'square', gain: 0.07, delay: 0.07 }); },
    heal:    () => { tone({ freq: 523, duration: 0.1, type: 'sine', gain: 0.1 }); tone({ freq: 784, duration: 0.16, type: 'sine', gain: 0.1, delay: 0.08 }); },
    dash:    () => {
      tone({ freq: 260, to: 980, duration: 0.11, type: 'triangle', gain: 0.09 });
      tone({ freq: 1400, to: 180, duration: 0.2, type: 'sawtooth', gain: 0.025, delay: 0.03 });
      tone({ freq: 90, to: 50, duration: 0.12, type: 'sine', gain: 0.12 });
    },
    ready:   () => tone({ freq: 1180, to: 1580, duration: 0.07, type: 'sine', gain: 0.035 }),
    level:   () => [523, 659, 784, 1047].forEach((f, i) => tone({ freq: f, duration: 0.12, type: 'square', gain: 0.08, delay: i * 0.07 })),
    wave:    () => [392, 523].forEach((f, i) => tone({ freq: f, duration: 0.18, type: 'triangle', gain: 0.12, delay: i * 0.12 })),
    boss:    () => [196, 185, 175, 165].forEach((f, i) => tone({ freq: f, duration: 0.22, type: 'sawtooth', gain: 0.1, delay: i * 0.18 })),
    win:     () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone({ freq: f, duration: 0.16, type: 'square', gain: 0.09, delay: i * 0.11 })),
    lose:    () => [392, 330, 262, 196].forEach((f, i) => tone({ freq: f, duration: 0.22, type: 'triangle', gain: 0.1, delay: i * 0.16 })),
    gacha:   () => [440, 554, 659, 880, 1109].forEach((f, i) => tone({ freq: f, duration: 0.1, type: 'triangle', gain: 0.09, delay: i * 0.06 })),
    rare:    () => [659, 831, 988, 1319, 1661].forEach((f, i) => tone({ freq: f, duration: 0.18, type: 'square', gain: 0.08, delay: i * 0.09 })),
    error:   () => tone({ freq: 180, duration: 0.15, type: 'square', gain: 0.07 })
  };

  function play(name) {
    const s = settings();
    if (!s.sound || !effects[name]) return;
    const now = performance.now();
    if (now - (lastPlayed[name] || 0) < 45) return; // evita saturación
    lastPlayed[name] = now;
    if (!ensure()) return;
    if (context.state === 'suspended') context.resume();
    try { master.gain.value = (Number.isFinite(s.volume) ? Math.max(0, Math.min(1, s.volume)) : 0.6) * 0.9; effects[name](); } catch (e) { /* audio no disponible */ }
  }

  return { play, unlock: () => { if (ensure() && context.state === 'suspended') context.resume(); } };
})();
