// Model management: custom models, priority, selection modes and the header selector.

import { state, emit, on, findModel } from './state.js';
import { saveModels, saveSettings } from './storage.js';
import { PROVIDER_META } from './config.js';
import { bindDropdown } from './ui.js';
import { $, escapeHtml as esc, icon, uid } from './utils.js';

const persist = () => { saveModels(state.models, state.priority); emit('models'); };

export const orderedModels = () => state.priority.map(findModel).filter(Boolean);

export function selectionLabel(sel = state.settings.selection) {
  if (sel === 'auto-gemini') return 'Auto · Gemini';
  if (sel === 'auto-groq') return 'Auto · Groq';
  if (sel?.startsWith('model:')) { const m = findModel(sel.slice(6)); if (m) return m.name; }
  return 'Auto · All models';
}

// Ordered list of models to try for the current selection. Individual model = no fallback.
export function candidatesFor(sel = state.settings.selection) {
  if (sel?.startsWith('model:')) {
    const m = findModel(sel.slice(6));
    if (m) return m.enabled ? [m] : [];
  }
  const all = orderedModels().filter((m) => m.enabled);
  if (sel === 'auto-gemini') return all.filter((m) => m.provider === 'gemini');
  if (sel === 'auto-groq') return all.filter((m) => m.provider === 'groq');
  return all;
}

export function validateModel({ name, provider, modelId }, ignoreId) {
  if (!name?.trim()) return 'Give the model a display name.';
  if (!PROVIDER_META[provider]) return 'Choose a provider.';
  if (!/^[\w.\-/:]{2,100}$/.test(modelId || '')) return 'Model ID may only contain letters, numbers and . - _ / :';
  if (state.models.some((m) => m.id !== ignoreId && m.provider === provider && m.modelId === modelId)) return 'That model is already in your list.';
  return '';
}

export function addModel(data) {
  const err = validateModel(data);
  if (err) throw new Error(err);
  const m = { id: uid('model'), name: data.name.trim(), provider: data.provider, modelId: data.modelId.trim(), enabled: true, builtin: false };
  state.models.push(m);
  state.priority.push(m.id);
  persist();
  return m;
}

export function updateModel(id, data) {
  const m = findModel(id);
  if (!m) throw new Error('Model not found.');
  const next = m.builtin ? { ...m, name: data.name } : { ...m, ...data };
  const err = validateModel(next, id);
  if (err) throw new Error(err);
  Object.assign(m, { name: next.name.trim(), provider: next.provider, modelId: next.modelId.trim() });
  persist();
}

export function deleteModel(id) {
  const m = findModel(id);
  if (!m || m.builtin) throw new Error('Built-in models can be disabled but not deleted.');
  state.models = state.models.filter((x) => x.id !== id);
  state.priority = state.priority.filter((x) => x !== id);
  if (state.settings.selection === `model:${id}`) setSelection('auto-all');
  persist();
}

export function toggleModel(id, enabled) {
  const m = findModel(id);
  if (m) { m.enabled = !!enabled; persist(); }
}

export function movePriority(id, dir) {
  const i = state.priority.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= state.priority.length) return;
  [state.priority[i], state.priority[j]] = [state.priority[j], state.priority[i]];
  persist();
}

export function setSelection(value) {
  state.settings.selection = value;
  saveSettings(state.settings);
  emit('settings');
}

// --- Header selector --------------------------------------------------------
export function initModelSelector() {
  const btn = $('#modelBtn'), menu = $('#modelMenu');
  const dd = bindDropdown(btn, menu);
  const render = () => {
    const sel = state.settings.selection;
    btn.innerHTML = `${icon('sparkle', 16)}<span>${esc(selectionLabel())}</span>${icon('chevron', 14)}`;
    const item = (value, title, sub) => `<button type="button" role="option" class="menu-item" data-value="${esc(value)}" aria-selected="${sel === value}"><span><strong>${esc(title)}</strong>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${sel === value ? icon('check', 16) : ''}</button>`;
    menu.innerHTML = `<div class="menu-label">Automatic (with fallback)</div>
      ${item('auto-all', 'Auto · All models', 'Uses your priority order across providers')}
      ${item('auto-gemini', 'Auto · Gemini', 'Gemini models only')}
      ${item('auto-groq', 'Auto · Groq', 'Groq models only')}
      <div class="menu-label">Single model (no fallback)</div>
      ${state.models.filter((m) => m.enabled).map((m) => item(`model:${m.id}`, m.name, `${PROVIDER_META[m.provider].label}${state.keys[m.provider] ? '' : ' · no API key'}`)).join('')}`;
  };
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-value]');
    if (!b) return;
    setSelection(b.dataset.value);
    dd.close(); btn.focus();
  });
  on('models', render); on('settings', render);
  render();
}
