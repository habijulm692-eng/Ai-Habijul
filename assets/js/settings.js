// Settings modal: general, API keys, models, priority, voice, skills, data.

import { state, emit } from './state.js';
import { loadAll, saveSettings, saveKeys, exportData, importData, wipeAll, storageUsage, saveConversations } from './storage.js';
import { $, $$, escapeHtml as e, icon, readFile, download, formatError } from './utils.js';
import { openModal, toast, confirmDialog, applyTheme } from './ui.js';
import { testKey } from './api.js';
import { PROVIDER_META, MODEL_EXAMPLES, EXTENSION_PERMISSIONS } from './config.js';
import { addModel, updateModel, deleteModel, toggleModel, movePriority, orderedModels } from './models.js';
import { blankSkill, createSkill, updateSkill, deleteSkill, setActiveSkill, importSkillFile, importSkillFromGitHub, exportSkill, extensionStatus, listExtensions } from './skills.js';
import { listVoices, speak, stopSpeaking } from './tts.js';

const TABS = [['general', 'General'], ['keys', 'API keys'], ['models', 'Models'], ['priority', 'Priority'], ['voice', 'Voice'], ['skills', 'Skills'], ['data', 'Data']];
let modal = null, tab = 'general';
let editModel = null; // null | 'new' | model id
let editSkill = null; // null | 'new' | skill id
let formError = '';

export function openSettings(t = 'general') {
  tab = t;
  if (modal) { render(); return; }
  modal = openModal({ title: 'Settings', className: 'settings-modal', onClose: () => { modal = null; editModel = editSkill = null; formError = ''; stopSpeaking(); } });
  modal.body.innerHTML = `<div class="settings"><nav class="settings-nav" role="tablist" aria-label="Settings sections">${TABS.map(([id, label]) => `<button role="tab" data-tab="${id}">${label}</button>`).join('')}</nav><section class="settings-pane" id="settingsPane" role="tabpanel"></section></div>`;
  modal.body.addEventListener('click', onClick);
  modal.body.addEventListener('change', onChange);
  modal.body.addEventListener('input', onInput);
  modal.body.addEventListener('submit', onSubmit);
  if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = () => { if (modal && tab === 'voice') render(); };
  render();
}

function render() {
  $$('[data-tab]', modal.body).forEach((b) => { const on = b.dataset.tab === tab; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
  $('#settingsPane', modal.body).innerHTML = views[tab]();
}

const err = () => (formError ? `<p class="form-error" role="alert">${e(formError)}</p>` : '');
const badge = (p) => `<span class="badge badge-${p}">${e(PROVIDER_META[p].label)}</span>`;
const switchEl = (checked, attrs) => `<label class="switch"><input type="checkbox" ${checked ? 'checked' : ''} ${attrs}><span></span></label>`;

const views = {
  general() {
    const s = state.settings;
    return `<h3>Appearance</h3>
      <div class="seg" role="radiogroup" aria-label="Theme">${['dark', 'light', 'system'].map((t) => `<label><input type="radio" name="theme" value="${t}" data-setting="theme" ${s.theme === t ? 'checked' : ''}><span>${t[0].toUpperCase() + t.slice(1)}</span></label>`).join('')}</div>
      <h3>Conversation</h3>
      <label class="field"><span>Temperature <output data-out="temperature">${s.temperature}</output></span><input type="range" min="0" max="2" step="0.1" value="${s.temperature}" data-setting="temperature"></label>
      <label class="field"><span>Messages sent as context</span><input class="input" type="number" min="2" max="100" value="${s.contextMessages}" data-setting="contextMessages"></label>
      <label class="field"><span>Base system prompt</span><textarea class="input" rows="4" data-setting="systemPrompt">${e(s.systemPrompt)}</textarea></label>`;
  },

  keys() {
    return `<h3>API keys</h3><p class="hint">Keys are stored only in this browser's localStorage and are sent directly to the provider you choose. Never share a browser profile that holds your keys.</p>
      ${Object.entries(PROVIDER_META).map(([p, meta]) => `<form class="card key-form" data-form="key" data-provider="${p}">
        <div class="card-head"><strong>${meta.label}</strong><a href="${meta.keyUrl}" target="_blank" rel="noopener noreferrer">Get a key ↗</a></div>
        <label class="field"><span class="sr-only">${meta.label} API key</span><input class="input" type="password" name="key" value="${e(state.keys[p])}" placeholder="${e(meta.placeholder)}" autocomplete="off" spellcheck="false"></label>
        <div class="btn-row"><button class="btn btn-primary btn-sm">Save</button><button type="button" class="btn btn-sm" data-action="test-key" data-provider="${p}">Test</button><button type="button" class="btn btn-sm" data-action="toggle-key">Show</button><button type="button" class="btn btn-sm btn-danger-text" data-action="clear-key" data-provider="${p}">Clear</button>
        <span class="key-status" role="status">${state.keys[p] ? 'Key saved' : 'No key'}</span></div></form>`).join('')}`;
  },

  models() {
    const m = editModel && editModel !== 'new' ? state.models.find((x) => x.id === editModel) : null;
    const form = editModel ? `<form class="card" data-form="model"><h4>${m ? 'Edit model' : 'Add a custom model'}</h4>
      <div class="form-grid">
        <label class="field"><span>Display name</span><input class="input" name="name" value="${e(m?.name || '')}" required maxlength="60"></label>
        <label class="field"><span>Provider</span><select class="input" name="provider" ${m?.builtin ? 'disabled' : ''}>${Object.entries(PROVIDER_META).map(([p, v]) => `<option value="${p}" ${m?.provider === p ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
        <label class="field span2"><span>Model ID</span><input class="input" name="modelId" value="${e(m?.modelId || '')}" ${m?.builtin ? 'disabled' : ''} required placeholder="e.g. gemini-2.5-flash" autocomplete="off"></label>
      </div>
      ${m?.builtin ? '' : `<div class="chips"><span class="hint">Examples:</span>${Object.entries(MODEL_EXAMPLES).flatMap(([p, ids]) => ids.map((id) => `<button type="button" class="chip" data-action="fill-model" data-provider="${p}" data-id="${e(id)}">${e(id)}</button>`)).join('')}</div>`}
      ${err()}<div class="btn-row"><button class="btn btn-primary btn-sm">${m ? 'Save changes' : 'Add model'}</button><button type="button" class="btn btn-sm" data-action="cancel-model">Cancel</button></div></form>` : '';
    return `<h3>Models</h3><p class="hint">Disable models you do not want used. Custom models work with any model ID your provider accepts.</p>
      <ul class="row-list">${state.models.map((x) => `<li class="row-item"><div class="row-main"><strong>${e(x.name)}</strong><code>${e(x.modelId)}</code></div>${badge(x.provider)}
        ${switchEl(x.enabled, `data-action="toggle-model" data-id="${x.id}" aria-label="Enable ${e(x.name)}"`)}
        <button class="icon-btn sm" data-action="edit-model" data-id="${x.id}" aria-label="Edit ${e(x.name)}">${icon('edit', 15)}</button>
        ${x.builtin ? '<span class="icon-spacer"></span>' : `<button class="icon-btn sm" data-action="delete-model" data-id="${x.id}" aria-label="Delete ${e(x.name)}">${icon('trash', 15)}</button>`}</li>`).join('')}</ul>
      ${form || '<button class="btn btn-sm" data-action="new-model">' + icon('plus', 15) + ' Add custom model</button>'}`;
  },

  priority() {
    const list = orderedModels();
    return `<h3>Fallback priority</h3><p class="hint">In Auto modes, Nimbus tries models from top to bottom and moves to the next one when a model is rate-limited, unavailable, or times out. Disabled models are skipped.</p>
      <ol class="row-list numbered">${list.map((x, i) => `<li class="row-item${x.enabled ? '' : ' off'}"><span class="rank">${i + 1}</span><div class="row-main"><strong>${e(x.name)}</strong><code>${e(x.modelId)}</code></div>${badge(x.provider)}
        <button class="icon-btn sm" data-action="move" data-dir="-1" data-id="${x.id}" ${i === 0 ? 'disabled' : ''} aria-label="Move ${e(x.name)} up">${icon('up', 15)}</button>
        <button class="icon-btn sm" data-action="move" data-dir="1" data-id="${x.id}" ${i === list.length - 1 ? 'disabled' : ''} aria-label="Move ${e(x.name)} down">${icon('chevron', 15)}</button></li>`).join('')}</ol>`;
  },

  voice() {
    const t = state.settings.tts, voices = listVoices(t.provider);
    return `<h3>Voice</h3>
      <label class="field"><span>Engine</span><select class="input" data-setting="tts.provider" data-rerender><option value="gemini" ${t.provider === 'gemini' ? 'selected' : ''}>Gemini voices (needs Gemini key)</option><option value="browser" ${t.provider === 'browser' ? 'selected' : ''}>Browser voices (offline)</option></select></label>
      <label class="field"><span>Voice</span><select class="input" data-setting="tts.voice">${voices.length ? voices.map(([id, label]) => `<option value="${e(id)}" ${t.voice === id ? 'selected' : ''}>${e(label)}</option>`).join('') : '<option value="">Default</option>'}</select></label>
      <label class="field"><span>Speaking rate <output data-out="tts.rate">${t.rate}×</output></span><input type="range" min="0.5" max="2" step="0.05" value="${t.rate}" data-setting="tts.rate"></label>
      <label class="field"><span>Pitch <output data-out="tts.pitch">${t.pitch}×</output></span><input type="range" min="0.5" max="2" step="0.05" value="${t.pitch}" data-setting="tts.pitch"></label>
      <div class="field inline"><span>Read new answers aloud automatically</span>${switchEl(t.autoSpeak, 'data-setting="tts.autoSpeak" aria-label="Auto speak"')}</div>
      ${t.provider === 'gemini' ? '<p class="hint">With Gemini voices, pitch is applied by resampling, so it also nudges speed.</p>' : ''}
      <div class="btn-row"><button class="btn btn-sm" data-action="tts-test">${icon('speaker', 15)} Test voice</button><button class="btn btn-sm" data-action="tts-stop">Stop</button></div>`;
  },

  skills() {
    const s = editSkill ? (editSkill === 'new' ? blankSkill() : state.skills.find((x) => x.id === editSkill) || blankSkill()) : null;
    const form = s ? `<form class="card" data-form="skill"><h4>${s.id ? 'Edit skill' : 'New skill'}</h4><input type="hidden" name="id" value="${e(s.id)}">
      <label class="field"><span>Name</span><input class="input" name="name" value="${e(s.name)}" required maxlength="64"></label>
      <label class="field"><span>Description</span><input class="input" name="description" value="${e(s.description)}" maxlength="300"></label>
      <label class="field"><span>Instructions</span><textarea class="input" name="instructions" rows="6" required>${e(s.instructions)}</textarea></label>
      <fieldset class="field"><legend>Extensions (built-in only)</legend>${listExtensions().map((x) => `<label class="check"><input type="checkbox" name="ext" value="${x.id}" ${s.extensions.includes(x.id) ? 'checked' : ''}> ${e(x.label)} <small>(${x.permissions.join(', ')})</small></label>`).join('')}</fieldset>
      ${err()}<div class="btn-row"><button class="btn btn-primary btn-sm">Save skill</button><button type="button" class="btn btn-sm" data-action="cancel-skill">Cancel</button></div></form>` : '';
    return `<h3>Skills</h3><p class="hint">A skill adds focused instructions to every message while it is active. Upload a <code>SKILL.md</code>, import from a public GitHub repo/URL, or write one here. Skills are text only; uploaded code is never run.</p>
      <ul class="row-list">${state.skills.map((x) => {
        const ext = extensionStatus(x);
        return `<li class="row-item"><div class="row-main"><strong>${e(x.name)}</strong><span class="muted">${e(x.description || 'No description')}</span>${ext.length ? `<small class="muted">${ext.map((y) => `${y.ok ? '✓' : '✕'} ${e(y.id)}${y.ok ? '' : ' — ' + e(y.reason)}`).join(' · ')}</small>` : ''}</div>
        <button class="btn btn-sm ${state.settings.activeSkill === x.id ? 'btn-primary' : ''}" data-action="activate-skill" data-id="${x.id}">${state.settings.activeSkill === x.id ? 'Active' : 'Use'}</button>
        <button class="icon-btn sm" data-action="export-skill" data-id="${x.id}" aria-label="Export ${e(x.name)}">${icon('download', 15)}</button>
        <button class="icon-btn sm" data-action="edit-skill" data-id="${x.id}" aria-label="Edit ${e(x.name)}">${icon('edit', 15)}</button>
        <button class="icon-btn sm" data-action="delete-skill" data-id="${x.id}" aria-label="Delete ${e(x.name)}">${icon('trash', 15)}</button></li>`; }).join('') || '<li class="empty-note">No skills yet.</li>'}</ul>
      ${form || `<div class="btn-row"><button class="btn btn-sm" data-action="new-skill">${icon('plus', 15)} New skill</button><label class="btn btn-sm file-btn">${icon('upload', 15)} Upload SKILL.md<input type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" data-action="upload-skill" hidden></label></div>
      <div class="card" style="margin-top:12px"><h4>Import from GitHub</h4>
        <p class="hint">Paste a public repo URL (e.g. https://github.com/owner/repo) or a direct raw/blob link to a SKILL.md. Nested common paths are tried automatically.</p>
        <div class="field inline"><input class="input" id="githubSkillUrl" placeholder="https://github.com/owner/repo or raw SKILL.md URL" style="flex:1"><button type="button" class="btn btn-sm btn-primary" data-action="github-skill">Import</button></div>
      </div>`}${form ? '' : err()}`;
  },

  data() {
    return `<h3>Your data</h3><p class="hint">${state.conversations.length} conversation${state.conversations.length === 1 ? '' : 's'} · about ${(storageUsage() / 1024).toFixed(1)} KB stored in this browser.</p>
      <div class="card"><h4>Export</h4><div class="field inline"><span>Include API keys in the file</span>${switchEl(false, 'id="exportKeys" aria-label="Include API keys"')}</div>
        <button class="btn btn-sm" data-action="export-data">${icon('download', 15)} Export JSON</button></div>
      <div class="card"><h4>Import</h4><p class="hint">Replaces the data in this browser with the contents of an export file.</p>
        <label class="btn btn-sm file-btn">${icon('upload', 15)} Choose file<input type="file" accept="application/json,.json" data-action="import-data" hidden></label></div>
      <div class="card danger"><h4>Danger zone</h4><div class="btn-row"><button class="btn btn-sm btn-danger" data-action="clear-chats">Delete all conversations</button><button class="btn btn-sm btn-danger" data-action="reset-all">Reset everything</button></div></div>${err()}`;
  },
};

// --- Events -----------------------------------------------------------------------
function setPath(path, value) {
  const parts = path.split('.');
  const last = parts.pop();
  parts.reduce((o, k) => o[k], state.settings)[last] = value;
}

function onInput(ev) {
  const t = ev.target;
  if (t.type === 'range') { const o = $(`[data-out="${t.dataset.setting}"]`, modal.body); if (o) o.textContent = t.value + (t.dataset.setting.startsWith('tts') ? '×' : ''); }
}

function onChange(ev) {
  const t = ev.target;
  formError = '';
  if (t.dataset.setting) {
    let v = t.type === 'checkbox' ? t.checked : (t.type === 'range' || t.type === 'number') ? Number(t.value) : t.value;
    if (t.dataset.setting === 'contextMessages') v = Math.min(100, Math.max(2, Math.round(v) || 30));
    setPath(t.dataset.setting, v);
    if (t.dataset.setting === 'tts.provider') state.settings.tts.voice = listVoices(v)[0]?.[0] || '';
    if (t.dataset.setting === 'theme') applyTheme(v);
    saveSettings(state.settings); emit('settings');
    if ('rerender' in t.dataset || t.dataset.setting === 'contextMessages') render();
    return;
  }
  const a = t.dataset.action;
  if (a === 'toggle-model') toggleModel(t.dataset.id, t.checked);
  if (a === 'upload-skill' && t.files[0]) run(async () => { const s = await importSkillFile(t.files[0]); toast(`Imported "${s.name}"`); });
  if (a === 'github-skill') {
    const input = $('#githubSkillUrl');
    const url = input?.value?.trim();
    if (!url) { formError = 'Enter a GitHub URL'; render(); return; }
    run(async () => {
      const s = await importSkillFromGitHub(url);
      toast(`Imported "${s.name}" from GitHub`);
      if (input) input.value = '';
    });
  }
  if (a === 'import-data' && t.files[0]) run(() => doImport(t.files[0]));
}

function onSubmit(ev) {
  const form = ev.target.closest('form[data-form]');
  if (!form) return;
  ev.preventDefault();
  const fd = new FormData(form);
  run(() => {
    switch (form.dataset.form) {
      case 'key': {
        const p = form.dataset.provider;
        state.keys[p] = String(fd.get('key')).trim();
        saveKeys(state.keys); emit('models'); toast(`${PROVIDER_META[p].label} key saved`, { type: 'success' });
        break;
      }
      case 'model': {
        const data = { name: fd.get('name'), provider: fd.get('provider'), modelId: fd.get('modelId') };
        if (editModel === 'new') addModel(data); else updateModel(editModel, data);
        editModel = null; toast('Model saved', { type: 'success' });
        break;
      }
      case 'skill': {
        const ext = fd.getAll('ext');
        const perms = [...new Set(listExtensions().filter((x) => ext.includes(x.id)).flatMap((x) => x.permissions))].filter((p) => EXTENSION_PERMISSIONS.includes(p));
        const data = { name: fd.get('name'), description: fd.get('description'), instructions: fd.get('instructions'), extensions: ext, permissions: perms };
        if (fd.get('id')) updateSkill(fd.get('id'), data); else createSkill(data);
        editSkill = null; toast('Skill saved', { type: 'success' });
        break;
      }
    }
  });
}

async function run(fn) {
  try { formError = ''; await fn(); } catch (x) { if (x.silent) return; formError = formatError(x); }
  if (modal) render();
}

async function doImport(file) {
  if (!(await confirmDialog({ title: 'Import data?', message: 'This replaces the data stored in this browser with the file contents.', confirmText: 'Import', danger: true }))) return;
  applyData(importData(await readFile(file)));
  toast('Data imported', { type: 'success' });
}

function applyData(d) {
  Object.assign(state, d, { activeId: d.conversations[0]?.id || null });
  applyTheme(state.settings.theme);
  ['models', 'skills', 'settings', 'conversations', 'active'].forEach((evt) => emit(evt));
}

function onClick(ev) {
  const tabBtn = ev.target.closest('[data-tab]');
  if (tabBtn) { tab = tabBtn.dataset.tab; formError = ''; render(); return; }
  const b = ev.target.closest('[data-action]');
  if (!b || b.tagName === 'INPUT') return;
  const id = b.dataset.id;
  run(async () => {
    switch (b.dataset.action) {
      case 'toggle-key': { const i = $('input[name="key"]', b.closest('form')); i.type = i.type === 'password' ? 'text' : 'password'; b.textContent = i.type === 'password' ? 'Show' : 'Hide'; return; }
      case 'clear-key': state.keys[b.dataset.provider] = ''; saveKeys(state.keys); emit('models'); return;
      case 'test-key': {
        const form = b.closest('form'), key = $('input[name="key"]', form).value.trim(), out = $('.key-status', form);
        if (!key) { out.textContent = 'Enter a key first'; return; }
        out.textContent = 'Testing…'; b.disabled = true;
        try { await testKey(b.dataset.provider, key); out.textContent = '✓ Key works'; } catch (x) { out.textContent = '✕ ' + formatError(x); } finally { b.disabled = false; }
        throw Object.assign(new Error(''), { silent: true });
      }
      case 'new-model': editModel = 'new'; return;
      case 'edit-model': editModel = id; return;
      case 'cancel-model': editModel = null; return;
      case 'delete-model': if (await confirmDialog({ title: 'Delete model?', message: 'This custom model will be removed from your list.', confirmText: 'Delete', danger: true })) deleteModel(id); return;
      case 'fill-model': { const f = $('form[data-form="model"]', modal.body); f.modelId.value = id; if (!f.provider.disabled) f.provider.value = b.dataset.provider; throw Object.assign(new Error(''), { silent: true }); }
      case 'move': movePriority(id, Number(b.dataset.dir)); return;
      case 'tts-test': await speak('Hello! This is how I sound with your current voice settings.', 'test'); throw Object.assign(new Error(''), { silent: true });
      case 'tts-stop': stopSpeaking(); throw Object.assign(new Error(''), { silent: true });
      case 'new-skill': editSkill = 'new'; return;
      case 'edit-skill': editSkill = id; return;
      case 'cancel-skill': editSkill = null; return;
      case 'activate-skill': setActiveSkill(state.settings.activeSkill === id ? null : id); return;
      case 'export-skill': exportSkill(state.skills.find((s) => s.id === id)); throw Object.assign(new Error(''), { silent: true });
      case 'delete-skill': if (await confirmDialog({ title: 'Delete skill?', message: 'This skill will be removed.', confirmText: 'Delete', danger: true })) deleteSkill(id); return;
      case 'export-data': download(`nimbus-chat-export-${new Date().toISOString().slice(0, 10)}.json`, exportData({ includeKeys: $('#exportKeys').checked }), 'application/json'); throw Object.assign(new Error(''), { silent: true });
      case 'clear-chats':
        if (await confirmDialog({ title: 'Delete all conversations?', message: 'Every conversation will be permanently removed from this browser.', confirmText: 'Delete all', danger: true })) {
          state.conversations = []; state.activeId = null; saveConversations([]); emit('conversations'); emit('active'); toast('Conversations deleted');
        }
        return;
      case 'reset-all':
        if (await confirmDialog({ title: 'Reset everything?', message: 'Conversations, API keys, models, skills and settings will be erased from this browser.', confirmText: 'Erase everything', danger: true })) {
          wipeAll();
          applyData(loadAll()); toast('Nimbus Chat was reset');
        }
        return;
    }
  }).then(() => {});
}
