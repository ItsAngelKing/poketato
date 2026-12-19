/* ==========================================================================
   POKETATO · Navegación entre pantallas
   ========================================================================== */
import { $, $$, App } from '../core/state.js';
import { renderHeader } from './header.js';
import { Meta } from './meta.js';
import { renderAdmin } from './views/admin.js';
import { renderGacha } from './views/gacha.js';
import { renderHome } from './views/home.js';
import { renderPlay } from './views/play.js';
import { renderProgress } from './views/progress.js';
import { renderSettings } from './views/settings.js';
import { renderTeam } from './views/team.js';
import { afterViewChange } from './fx.js';

/* ---------------------------------------------------------------------------
   Navegación
   ------------------------------------------------------------------------ */
export function setView(view) {
  if (App.run) return;
  if (view === 'admin' && App.role !== 'admin') view = 'home';
  App.view = view;
  document.body.dataset.view = view;
  $$('.nav-link').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  $$('[data-view-panel]').forEach(p => { p.hidden = p.dataset.viewPanel !== view; });
  closeAccountMenu();
  if (view === 'progress') App.unseenAchievements = 0;
  renderView();
  window.scrollTo(0, 0);
  afterViewChange();
}

export function renderView() {
  renderHeader();
  ({ home: renderHome, play: renderPlay, team: renderTeam, gacha: renderGacha, progress: renderProgress, ranking: Meta.renderRanking, settings: renderSettings, admin: renderAdmin }[App.view] || renderHome)();
}

export function closeAccountMenu() {
  $('#account-menu').hidden = true;
  $('#account-button').setAttribute('aria-expanded', 'false');
}
