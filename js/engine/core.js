/* ==========================================================================
   POKETATO · Lienzo, constantes y utilidades de la partida
   ========================================================================== */
import { App } from '../core/state.js';

export const canvas = document.getElementById('arena');
export const ctx = canvas.getContext('2d');
export const anim = { frame: 0 };   // id de requestAnimationFrame de la partida

export const ENEMY_KINDS = {
  walker:  { hp: 1,   speed: 1,    size: 0,  mp: 1 },
  runner:  { hp: 0.6, speed: 1.65, size: -2, mp: 1 },
  tank:    { hp: 2.3, speed: 0.6,  size: 6,  mp: 2 },
  shooter: { hp: 0.9, speed: 0.85, size: 0,  mp: 2 }
};
export const BOSS_IDS = { 5: [6, 9, 3, 68, 94, 130], 10: [149, 131, 143, 59, 65], 15: [144, 145, 146], 20: [150] };
export const WAVE_BREAK = 1.4;   // segundos para recoger las esferas antes de abrir el Centro Pokémon

export const rand = (min, max) => min + Math.random() * (max - min);
export const pick = list => list[Math.floor(Math.random() * list.length)];
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const dist2 = (a, b) => { const dx = a.x - b.x, dy = a.y - b.y; return dx * dx + dy * dy; };   // sin raíz: para comparar distancias
export const settings = () => App.profile.settings;
