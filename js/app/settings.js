/* ==========================================================================
   POKETATO · Ajustes y datos
   ========================================================================== */
import { $, App } from '../core/state.js';
import { Store } from '../core/store.js';
import { GUEST_ID } from '../data.js';
import { confirmDialog, toast } from '../ui/dialogs.js';
import { renderHeader } from '../ui/header.js';
import { renderView, setView } from '../ui/nav.js';
import { fmt, todayKey } from '../ui/pokemon.js';
import { commit, persist } from '../ui/save.js';
import { renderTerrain } from '../ui/terrain.js';
import { Engine } from '../engine/index.js';

/* ---------------------------------------------------------------------------
   AJUSTES Y DATOS
   ------------------------------------------------------------------------ */
export function updateSetting(key, value) {
  App.profile.settings[key] = value;
  commit('settings', { settings: { [key]: value } });
  if (key === 'effects') { const hero = $('#hero'); if (hero.dataset.arena) renderTerrain($('#hero-tiles'), hero.dataset.arena); }
  if (key === 'touch' && App.run) Engine.updateTouchUi();
  renderHeader();
}

export function exportProgress() {
  const data = JSON.stringify({ app: 'poketato', version: 2, account: App.displayName, exportedAt: new Date().toISOString(), profile: App.profile }, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `poketato-${App.displayName.toLowerCase()}-${todayKey()}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Copia de seguridad descargada.', 'success');
}

export function importProgress(file) {
  /* Con cuenta no se puede: sería una forma de darse fichas y Pokémon */
  if (App.account !== GUEST_ID) return toast('Importar progreso solo está disponible en modo invitado.', 'warning');
  const reader = new FileReader();
  reader.onload = () => {
    let parsed;
    try { parsed = JSON.parse(reader.result); } catch (e) { return toast('Ese archivo no es una copia válida de Poketato.', 'error'); }
    const profile = Store.normalize(parsed && parsed.profile ? parsed.profile : parsed);
    confirmDialog({
      title: '¿Importar este progreso?',
      copy: `Contiene <b>${profile.collection.length} Pokémon</b>, <b>${fmt(profile.coins)} fichas</b> y mejor oleada <b>${profile.bestWave}</b>. Reemplazará el progreso actual de esta cuenta.`,
      okText: 'Importar',
      danger: false,
      onConfirm: () => { App.profile = profile; persist(); renderView(); toast('Progreso importado.', 'success'); return true; }
    });
  };
  reader.readAsText(file);
}

export function changePassword() {
  confirmDialog({
    title: 'Cambiar contraseña',
    copy: 'Escribe tu contraseña actual y la nueva (mínimo 8 caracteres).',
    okText: 'Guardar',
    danger: false,
    extra: `<label class="mini-field">Contraseña actual<input type="password" id="cp-old" autocomplete="current-password" /></label>
            <label class="mini-field">Nueva contraseña<input type="password" id="cp-new" autocomplete="new-password" /></label>
            <label class="mini-field">Repite la nueva<input type="password" id="cp-again" autocomplete="new-password" /></label>`,
    onConfirm: async () => {
      const oldPass = $('#cp-old').value, newPass = $('#cp-new').value;
      if (newPass.length < 8) return 'La nueva contraseña debe tener al menos 8 caracteres.';
      if (newPass !== $('#cp-again').value) return 'Las contraseñas nuevas no coinciden.';
      try {
        await Store.changePassword(oldPass, newPass);
      } catch (error) {
        return error.message;
      }
      toast('Contraseña actualizada. Se han cerrado tus otras sesiones.', 'success');
      return true;
    }
  });
}

export function resetProgress() {
  confirmDialog({
    title: '¿Reiniciar todo el progreso?',
    copy: 'Perderás tus Pokémon, fichas, niveles y logros de esta cuenta. <b>No se puede deshacer.</b> Si quieres, exporta antes una copia de seguridad.',
    okText: 'Sí, reiniciar',
    onConfirm: () => {
      const settings = App.profile.settings;
      App.profile = Store.defaultProfile();
      App.profile.settings = settings;
      App.profile.seenTutorial = true;
      commit('reset');
      setView('home');
      toast('Progreso reiniciado. ¡Nueva aventura!', 'success');
      return true;
    }
  });
}
