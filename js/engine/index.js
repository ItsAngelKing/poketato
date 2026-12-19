/* ==========================================================================
   POKETATO · Partida: lo que usa el resto del juego
   ========================================================================== */
import { dash } from './combat.js';
import { exit, finish, togglePause } from './finish.js';
import { key, pointerDown, pointerMove, pointerUp } from './input.js';
import { buyPotion, closeShop, shopClick } from './shop.js';
import { resize, start, updateTouchUi } from './start.js';

export const Engine = { start, exit, finish, resize, togglePause, closeShop, buyPotion, shopClick, dash, key, pointerDown, pointerMove, pointerUp, updateTouchUi };
