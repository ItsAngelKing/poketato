/* ==========================================================================
   POKETATO · Administración
   ========================================================================== */
import { $, App } from '../../core/state.js';
import { Store } from '../../core/store.js';
import { confirmDialog, toast } from '../dialogs.js';

/* ---------------------------------------------------------------------------
   ADMINISTRACIÓN
   ------------------------------------------------------------------------ */
export async function renderAdmin() {
  if (App.role !== 'admin') return;
  const body = $('#user-list');
  if (!body.children.length) body.innerHTML = '<tr><td colspan="4" class="muted">Cargando cuentas del servidor…</td></tr>';
  let list;
  try {
    list = await Store.adminUsers();
  } catch (error) {
    body.innerHTML = '';
    const row = document.createElement('tr');
    row.innerHTML = '<td colspan="4" class="muted"></td>';
    row.firstElementChild.textContent = `No se pudo cargar la lista: ${error.message}`;
    body.append(row);
    return;
  }
  if (App.view !== 'admin') return;
  list.sort((a, b) => (a.role === b.role ? a.username.localeCompare(b.username) : a.role === 'admin' ? -1 : 1));
  $('#admin-user-count').textContent = list.length;
  body.innerHTML = '';
  list.forEach(account => {
    const row = document.createElement('tr');
    row.innerHTML = `
      <td><span class="avatar avatar-small"></span><b class="user-name"></b><small class="pending" hidden></small></td>
      <td><span class="role-pill ${account.role === 'admin' ? 'role-admin' : 'role-user'}">${account.role === 'admin' ? 'Administrador' : 'Usuario'}</span></td>
      <td>Oleada ${Number(account.bestWave) || 0} · ${Number(account.collection) || 0} Pokémon<br /><small class="muted">${account.lastLogin ? `Última vez: ${new Date(account.lastLogin).toLocaleDateString('es')}` : 'Sin accesos'}</small></td>
      <td class="row-actions"></td>`;
    row.querySelector('.user-name').textContent = account.username;
    row.querySelector('.avatar').textContent = account.username.charAt(0).toUpperCase();
    if (account.needsPasswordSetup) {
      const pending = row.querySelector('.pending');
      pending.hidden = false;
      pending.textContent = account.setupCode ? `Contraseña pendiente · código ${account.setupCode}` : 'Contraseña pendiente';
    }
    if (typeof account.banned === 'string') {
      const pending = row.querySelector('.pending');
      pending.hidden = false;
      pending.textContent = `Baneado${account.banned ? ` · ${account.banned}` : ''}`;
    }
    const actions = row.querySelector('.row-actions');
    if (account.isSelf || account.isMain) {
      actions.innerHTML = `<span class="muted">${account.isSelf ? 'Tu cuenta' : 'Admin principal (protegido)'}</span>`;
    } else {
      actions.append(
        adminButton(account.role === 'admin' ? 'Hacer usuario' : 'Hacer admin', () => adminRun(async () => {
          await Store.adminSetRole(account.key, account.role === 'admin' ? 'user' : 'admin');
          toast(`${account.username} ahora es ${account.role === 'admin' ? 'usuario' : 'administrador'}.`, 'success');
        })),
        typeof account.banned === 'string'
          ? adminButton('Desbanear', () => adminRun(async () => { await Store.adminUnban(account.key); toast(`${account.username} puede volver a entrar.`, 'success'); }))
          : adminButton('Banear', () => {
            const reason = prompt(`Motivo del baneo de ${account.username} (opcional; se le mostrará):`, '');
            if (reason !== null) adminRun(async () => { await Store.adminBan(account.key, reason); toast(`${account.username} baneado.`, 'success'); });
          }, true),
        adminButton('Restablecer contraseña', () => adminResetPassword(account)),
        adminButton('Eliminar', () => confirmDialog({
          title: `¿Eliminar a ${account.username}?`,
          copy: 'Se borrarán del servidor la cuenta y todo su progreso. <b>No se puede deshacer.</b>',
          okText: 'Eliminar cuenta',
          onConfirm: async () => {
            try { await Store.adminDelete(account.key); } catch (error) { return error.message; }
            toast(`Cuenta ${account.username} eliminada.`);
            renderAdmin();
            return true;
          }
        }), true)
      );
    }
    body.append(row);
  });
}

export async function adminRun(action) {
  try { await action(); } catch (error) { toast(error.message, 'error'); }
  renderAdmin();
}

export function adminButton(label, onClick, danger = false) {
  const button = document.createElement('button');
  button.className = `btn btn-small ${danger ? 'btn-danger-ghost' : 'btn-light'}`;
  button.textContent = label;
  button.addEventListener('click', onClick);
  return button;
}

export function adminResetPassword(account) {
  confirmDialog({
    title: `Restablecer contraseña de ${account.username}`,
    copy: 'Se cerrarán sus sesiones y recibirás un código. Con ese código podrá elegir una contraseña nueva. Su progreso no se pierde.',
    okText: 'Restablecer',
    danger: false,
    onConfirm: async () => {
      let result;
      try { result = await Store.adminReset(account.key); } catch (error) { return error.message; }
      renderAdmin();
      setTimeout(() => confirmDialog({
        title: 'Código de restablecimiento',
        copy: `Dale este código a <b>${account.username}</b>. Al entrar con su nombre, se lo pedirá junto a su nueva contraseña:<span class="setup-code">${result.code}</span>También lo verás en esta tabla hasta que lo use.`,
        okText: 'Entendido',
        cancelText: null,
        danger: false,
        onConfirm: () => true
      }), 60);
      return true;
    }
  });
}
