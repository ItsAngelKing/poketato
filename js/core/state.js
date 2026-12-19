/* ==========================================================================
   POKETATO · Estado global de la aplicación y atajos del DOM
   ========================================================================== */
import { TIPS } from '../data.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const App = {
  account: null,        // clave interna de la cuenta (minúsculas) o GUEST_ID
  displayName: '',
  role: 'user',
  profile: null,
  view: 'home',
  filters: { search: '', type: '', sort: 'number' },
  run: null,
  gachaBusy: false,
  tipIndex: Math.floor(Math.random() * TIPS.length),
  unseenAchievements: 0
};
