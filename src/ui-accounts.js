import { $, api, element, message } from './ui.js';
import { accountButtons, addAccount, signOut, switchAccount } from './auth.js';
import { accountPolicyFields } from './account-policy.js';
import { androidApp } from './platform.js';

function accessName(user) {
  if (user.role==='admin') return 'Administrator';
  return ({guest:'Guest',priority:'Priority'})[user.accessLevel] || 'Reader';
}
function accountState(label, user) {
  // Separate text nodes let the interface translate each status independently.
  const role = element('span', 'account-tier', accessName(user));
  if (user.safeMode) role.append(' · ', 'Safe mode');
  const status = element('span', 'account-status', user.disabled ? 'Disabled' : 'Active');
  status.classList.toggle('disabled', Boolean(user.disabled));
  label.replaceChildren(role, status);
}

export function accountPanel(session) {
  const user = session.user;
  if (!user) return;
  $('#account-name').textContent = user.username;
  $('#account-avatar').textContent = user.username[0].toUpperCase();
  $('#account-role').textContent = accessName(user);
  if (user.safeMode) $('#account-role').append(' · ', 'Safe mode');
  if (user.accessLevel==='guest' || user.accessLevel==='priority') {
    const note = user.accessLevel==='guest' ? 'Shared downloads and audiobook generation go to the administrator for approval. Check the process queue for updates.'
      : 'Daily limits · '+user.dailyDownloads+' shared downloads · '+(user.dailyAudioMs/3600000)+' hours of audio. Resets at midnight UTC.';
    $('#account-role').parentElement.after(element('p','field-note',note));
  }
  const usersTab = $('[data-settings-tab="users"]');
  usersTab.hidden = user.role !== 'admin' || Boolean(session.offline);
  $('#account-offline-note').hidden = !session.offline;
  for (const label of document.querySelectorAll('[data-account-name]')) label.textContent = user.username;
  let loading, resetting;
  const savingSafeModes = new Set();
  const newPolicy = accountPolicyFields(), newRole = $('#account-new-role');
  $('#account-create').before(newPolicy.root);
  newPolicy.setReader(newRole.value === 'user');
  newRole.addEventListener('change', () => newPolicy.setReader(newRole.value === 'user'));
  function error(text = '') { message('#account-admin-message', text); }
  async function loadUsers() {
    if (usersTab.hidden || loading) return loading;
    loading = (async () => {
      try {
        const { users } = await api('/api/admin/users');
        const list = $('#account-users');
        const expanded = new Map([...list.children].filter(row => row.open)
          .map(row => [row.dataset.user, row.querySelector('details').open]));
        $('#user-total').textContent = users.length;
        list.replaceChildren(...users.map((item) => {
          const row = element('details', 'account-user');
          row.dataset.user = item.id;
          row.open = expanded.has(item.id);
          const heading = element('summary', 'account-summary');
          const avatar = element('span', 'account-avatar', item.username[0].toUpperCase());
          avatar.setAttribute('aria-hidden', 'true');
          avatar.setAttribute('data-user-content', '');
          const name = element('strong', '', item.username); name.setAttribute('data-user-content', '');
          const state = element('span', 'account-state');
          accountState(state,item);
          heading.append(avatar, name, state);
          const role = document.createElement('select'); role.setAttribute('aria-label', `Role for ${item.username}`);
          role.append(new Option('Reader', 'user', item.role === 'user', item.role === 'user'), new Option('Administrator', 'admin', item.role === 'admin', item.role === 'admin')); role.value = item.role; role.disabled = item.id === user.id;
          role.addEventListener('change', async () => {
            role.disabled = true; error();
            try { await api(`/api/admin/users/${item.id}`, { method: 'PATCH', body: { role: role.value } }); }
            catch (failure) { error(failure.message); }
            finally { await loadUsersAfter(); }
          });
          const actions = element('div', 'button-row');
          const reset = element('button', 'button quiet small', 'Reset password'); reset.type = 'button'; reset.disabled = item.id === user.id;
          reset.addEventListener('click', () => { resetting = item; $('#account-reset-name').textContent = item.username; $('#account-reset-form').reset(); message('#account-reset-error'); $('#account-reset-dialog').showModal(); });
          const toggle = element('button', 'button quiet small', item.disabled ? 'Enable' : 'Disable'); toggle.type = 'button'; toggle.disabled = item.id === user.id;
          toggle.addEventListener('click', async () => {
            if (!item.disabled && !window.confirm(`Disable ${item.username}? Their current sessions will end.`)) return;
            toggle.disabled = true; error();
            try { await api(`/api/admin/users/${item.id}`, { method: 'PATCH', body: { disabled: !item.disabled } }); }
            catch (failure) { error(failure.message); }
            finally { await loadUsersAfter(); }
          });
          const revoke = element('button', 'button quiet small', 'Revoke browser sessions'); revoke.type = 'button'; revoke.disabled = item.id === user.id;
          revoke.addEventListener('click', async () => { revoke.disabled = true; error(); try { await api(`/api/admin/users/${item.id}/sessions/revoke`, { method: 'POST' }); error('Browser sessions revoked. Reset the password to revoke saved device credentials too.'); } catch (failure) { error(failure.message); } finally { revoke.disabled = false; } });
          const details = document.createElement('details'), summary = element('summary', '', 'Permissions and limits'), policy = accountPolicyFields(item, { current: item.id === user.id });
          const { safeMode } = policy;
          const saving = savingSafeModes.has(item.id);
          const safeModeStatus = element('p', 'field-note', saving ? 'Saving Safe mode…' : 'Safe mode saves immediately.');
          safeModeStatus.hidden = item.role !== 'user';
          safeModeStatus.setAttribute('role', 'status');
          safeMode.closest('label').after(safeModeStatus);
          if (saving) safeMode.disabled = true;
          safeMode.addEventListener('change', async () => {
            savingSafeModes.add(item.id);
            safeMode.disabled = true;
            safeModeStatus.textContent = 'Saving Safe mode…';
            error();
            let failureMessage;
            try {
              const saved = await api(`/api/admin/users/${item.id}`, { method: 'PATCH', body: { safeMode: safeMode.checked } });
              safeMode.defaultChecked = safeMode.checked = saved.safeMode;
              accountState(state,saved);
              safeModeStatus.textContent = saved.safeMode ? 'Safe mode enabled.' : 'Safe mode disabled.';
            } catch (failure) {
              safeMode.checked = safeMode.defaultChecked;
              failureMessage = `Could not save Safe mode. ${failure.message}`;
              safeModeStatus.textContent = failureMessage;
            } finally {
              // An account refresh can render a new checkbox while the save is pending.
              await loading;
              savingSafeModes.delete(item.id);
              safeMode.disabled = false;
              if (!row.isConnected) {
                await loadUsers();
                if (failureMessage) error(failureMessage);
              }
            }
          });
          const save = element('button', 'button secondary small', 'Save account limits'); save.type = 'button';
          save.addEventListener('click', async () => {
            save.disabled = true; error();
            try {
              const limits = policy.read();
              delete limits.safeMode;
              await api(`/api/admin/users/${item.id}`, { method: 'PATCH', body: limits });
              error('Account permissions and limits saved.');
              await loadUsersAfter();
            } catch (failure) { error(failure.message); }
            finally { save.disabled = false; }
          });
          details.open = expanded.get(item.id) || false;
          details.append(summary, policy.root, save);
          actions.append(role, reset, toggle, revoke);
          row.append(heading, actions, details);
          return row;
        }));
      } catch (failure) { error(failure.message); }
      finally { loading = null; }
    })(); return loading;
  }
  async function loadUsersAfter() { if (loading) await loading; return loadUsers(); }
  $('#account-create').addEventListener('click', async (event) => {
    const name = $('#account-new-name'), password = $('#account-new-password');
    if (!name.reportValidity() || !password.reportValidity()) return;
    event.target.disabled = true; error();
    try {
      await api('/api/admin/users', { method: 'POST', body: { username: name.value.trim(), password: password.value, role: newRole.value, ...newPolicy.read() } });
      name.value = password.value = '';
      newRole.value = 'user';
      newPolicy.reset(); newPolicy.setReader(true);
      $('#account-create-options').open = false;
      error('Account created. The new user can sign in with these credentials.');
      await loadUsersAfter();
    } catch (failure) { error(failure.message); }
    finally { event.target.disabled = false; }
  });
  $('#account-create-fields').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); $('#account-create').click(); } });
  $('#account-password-fields').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); $('#account-change-password').click(); } });
  $('#account-change-password').addEventListener('click', async (event) => {
    const old = $('#account-old-password'), next = $('#account-new-own-password');
    if (!old.reportValidity() || !next.reportValidity()) return;
    event.target.disabled = true; message('#account-message');
    try { await api('/api/account/password', { method: 'POST', body: { currentPassword: old.value, newPassword: next.value } }); old.value = next.value = ''; $('#password-options').open = false; message('#account-message', 'Password changed. Other sessions have been signed out.'); }
    catch (failure) { message('#account-message', failure.message); }
    finally { event.target.disabled = false; }
  });
  $('#account-reset-form').addEventListener('submit', async (event) => {
    event.preventDefault(); if (!resetting) return; const button = event.target.querySelector('[type="submit"]'); button.disabled = true;
    try { await api(`/api/admin/users/${resetting.id}/password`, { method: 'POST', body: { password: event.target.elements.password.value } }); $('#account-reset-dialog').close(); error('Password reset. Existing sessions for that account have ended.'); }
    catch (failure) { message('#account-reset-error', failure.message); }
    finally { button.disabled = false; }
  });
  const dialog = $('#sign-out-dialog'), addForm = $('#add-account-form');
  let changing = false;
  async function change(action) {
    if (changing) return;
    changing = true; message('#sign-out-error');
    const buttons = dialog.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    try { await action({ removeDownloads: androidApp() && $('#sign-out-remove-downloads').checked }); }
    catch (error) {
      changing = false;
      for (const button of buttons) button.disabled = false;
      message('#sign-out-error', error instanceof TypeError || error.name === 'TimeoutError'
        ? 'Reconnect to your server to log out or switch users. Your offline books have been kept.' : error.message);
    }
  }
  $('#switch-current').textContent = user.username;
  accountButtons($('#switch-users'), session.savedUsers, (id) => change((options) => switchAccount(id, options)));
  $('#sign-out-all').hidden = !session.savedUsers?.length;
  for (const button of document.querySelectorAll('[data-sign-out]')) button.addEventListener('click', () => {
    const switching = button.hasAttribute('data-switch-user');
    $('#sign-out-form').reset(); addForm.reset(); $('#add-account').open = false;
    $('#sign-out-title').textContent = switching ? 'Switch user' : 'Log out';
    $('#switch-options').hidden = !switching;
    message('#sign-out-error'); dialog.showModal();
  });
  dialog.addEventListener('cancel', (event) => { if (changing) event.preventDefault(); });
  dialog.addEventListener('close', () => addForm.reset());
  addForm.addEventListener('submit', (event) => {
    event.preventDefault(); void change((options) => addAccount(addForm, options));
  });
  $('#sign-out-form').addEventListener('submit', (event) => {
    event.preventDefault(); void change((options) => signOut({ ...options, all: event.submitter === $('#sign-out-all') }));
  });
  function route() { if (location.hash === '#settings/users') void loadUsers(); }
  window.addEventListener('hashchange', route);
  usersTab.addEventListener('click', () => void loadUsers()); route();
}
