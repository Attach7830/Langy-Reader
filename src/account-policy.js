import { element } from './ui.js';

// Used for both account creation and editing so all security controls agree.
export function accountPolicyFields(value = {}, { current = false } = {}) {
  const root = element('div', 'form-stack'), controls = {};
  function field(key, title, type, initial, options = {}) {
    const label = element('label', type === 'checkbox' ? 'checkbox-row' : 'field'), input = document.createElement('input');
    input.type = type; input.dataset.accountPolicy = key; input.setAttribute('aria-label', title); Object.assign(input, options);
    if (type === 'checkbox') { input.defaultChecked = input.checked = initial; label.append(input, document.createTextNode(title)); }
    else { input.defaultValue = input.value = initial; label.append(document.createTextNode(title), input); }
    root.append(label); controls[key] = input; return input;
  }
  const safeMode = field('safeMode', 'Safe mode', 'checkbox', Boolean(value.safeMode));
  const safeNote = element('p', 'field-note', 'Allows reading and listening to existing books and keeping personal reading data. Disables uploads, book editing, processing, AI and device integrations.');
  root.append(safeNote);
  const tier = document.createElement('select'), tierLabel = element('label','field','Access level');
  tier.setAttribute('aria-label','Access level');
  for (const name of ['Standard','Guest','Priority']) {
    const option=element('option','',name);
    option.value=name.toLowerCase(); option.defaultSelected=option.value===(value.accessLevel || 'standard'); tier.append(option);
  }
  tier.value = value.accessLevel || 'standard'; tierLabel.append(tier); root.append(tierLabel);
  const downloads = field('dailyDownloads','Shared downloads per day','number',value.dailyDownloads ?? 0,{ min:'0',max:'10000',step:'1',required:true });
  const audio = field('dailyAudioMs','Hours of generated audio per day','number',(value.dailyAudioMs ?? 0)/3600000,{ min:'0',max:'1000',step:'any',required:true });
  const shared = field('sharedArchive', 'Allow use of the administrator’s Anna’s Archive membership key', 'checkbox', Boolean(value.sharedArchive));
  const note=element('p','field-note'); root.append(note);
  function showLevel() {
    shared.disabled = shared.closest('label').hidden = !tier.disabled && tier.value !== 'standard';
    for (const input of [downloads,audio]) input.disabled = input.closest('label').hidden = tier.disabled || tier.value !== 'priority';
    note.textContent = tier.disabled || tier.value === 'standard' ? 'Readers need this permission or their own private membership key.'
      : tier.value === 'guest' ? 'Shared-key downloads and audiobook generation need approval in the administrator’s process queue.'
      : 'Limits reset at midnight UTC. Zero pauses that type of work. Personal membership keys are separate.';
  }
  tier.addEventListener('change',showLevel);
  function setReader(reader) {
    tier.disabled = tierLabel.hidden = !reader; showLevel();
    safeMode.disabled = safeMode.closest('label').hidden = safeNote.hidden = !reader;
    if (!reader) safeMode.checked = false;
  }
  setReader(value.role !== 'admin');
  field('storageLimit', 'Saved library limit (GiB, blank for unlimited)', 'number', value.storageLimit == null ? '' : value.storageLimit / 1024 ** 3, { min: '0', max: '1048576', step: 'any' });
  const storage = element('p','field-note');
  if (value.storage) storage.append((value.storage.usedBytes / 1024 ** 3).toFixed(2) + ' ', 'GiB currently saved. ');
  storage.append('Counts owned books, covers, audio, transcripts and imported fonts. Shared service models and temporary processing space are separate. Lowering a limit keeps existing files.');
  root.append(storage);
  const date = value.expiresAt == null ? '' : new Date(value.expiresAt - new Date(value.expiresAt).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  field('expiresAt', 'Account expires (local time, blank for no expiry)', 'datetime-local', date, { disabled: current });
  field('allowRemember', 'Allow Remember me', 'checkbox', value.allowRemember !== false);
  field('rememberDays', 'Remembered sign-in duration (days)', 'number', value.rememberDays ?? 30, { min: '1', max: '365', step: '1' });
  field('sessionHours', 'Session sign-in duration (hours)', 'number', value.sessionHours ?? 24, { min: '1', max: '168', step: '1' });
  field('maxSessions', 'Maximum browser sessions', 'number', value.maxSessions ?? 30, { min: '1', max: '100', step: '1' });
  field('allowDevices', 'Allow OPDS / KOReader device sign-ins', 'checkbox', value.allowDevices !== false);
  return { root, safeMode, setReader, read() {
    if (!Object.values(controls).every((input) => input.reportValidity())) throw new Error('Check the account permissions and limits.');
    const result = Object.fromEntries(Object.entries(controls).map(([key, input]) => [key, input.type === 'checkbox' ? input.checked
      : key === 'expiresAt' ? input.value ? new Date(input.value).getTime() : null
      : key === 'storageLimit' ? input.value === '' ? null : Math.round(Number(input.value) * 1024 ** 3) : Number(input.value)]));
    result.accessLevel = tier.disabled ? 'standard' : tier.value;
    result.dailyAudioMs = Math.round(result.dailyAudioMs*3600000);
    if (shared.disabled) result.sharedArchive = false;
    if (current) delete result.expiresAt;
    return result;
  }, reset() {
    tier.value = value.accessLevel || 'standard'; showLevel();
    for (const input of Object.values(controls)) {
      if (input.type === 'checkbox') input.checked = input.defaultChecked;
      else input.value = input.defaultValue;
    }
  } };
}
