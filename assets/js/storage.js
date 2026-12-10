// localStorage persistence: versioned, validated, with corrupted-data recovery and import/export.

import { APP, STORAGE_KEYS as K, DEFAULT_SETTINGS, DEFAULT_MODELS, DEFAULT_SKILLS } from './config.js';
import { isObj, uid } from './utils.js';

const clone = (v) => JSON.parse(JSON.stringify(v));

function read(key, fallback, validate) {
  let raw = null;
  try {
    raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    const v = JSON.parse(raw);
    if (validate && !validate(v)) throw new Error('failed validation');
    return v;
  } catch (e) {
    console.warn(`[storage] "${key}" is corrupted (${e.message}); recovering with defaults.`);
    try { if (raw != null) localStorage.setItem(key + '.corrupt', raw); localStorage.removeItem(key); } catch { /* ignore */ }
    return fallback;
  }
}

function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) {
    window.dispatchEvent(new CustomEvent('storage-error', { detail: e }));
    return false;
  }
}

const normMessage = (m) => ({
  id: m.id || uid('msg'), role: m.role === 'user' ? 'user' : 'assistant',
  content: String(m.content ?? ''), ts: Number(m.ts) || Date.now(),
  ...(Array.isArray(m.attachments) ? { attachments: m.attachments.filter(isObj).slice(0, 20).map((a) => ({
    name: String(a.name || 'attachment').slice(0, 200),
    type: String(a.type || '').slice(0, 100),
    size: Number(a.size) || 0,
    ...(a.text ? { text: String(a.text).slice(0, 500_000) } : {}),
    ...(a.dataUrl && /^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(a.dataUrl) ? { dataUrl: String(a.dataUrl).slice(0, 8_000_000) } : {}),
  })) } : {}),
  ...(m.model ? { model: String(m.model) } : {}), ...(m.error ? { error: String(m.error) } : {}),
  ...(Array.isArray(m.fallbacks) ? { fallbacks: m.fallbacks.map(String) } : {}), ...(m.stopped ? { stopped: true } : {}),
});

const normConversation = (c) => ({
  id: c.id || uid('conv'), title: String(c.title || 'New chat').slice(0, 120),
  createdAt: Number(c.createdAt) || Date.now(), updatedAt: Number(c.updatedAt) || Date.now(),
  messages: (Array.isArray(c.messages) ? c.messages : []).filter(isObj).map(normMessage),
});

function normSkill(s) {
  return {
    id: s.id || uid('skill'), name: String(s.name || '').slice(0, 64), description: String(s.description || '').slice(0, 300),
    instructions: String(s.instructions || '').slice(0, 20000),
    extensions: Array.isArray(s.extensions) ? s.extensions.map(String) : [],
    permissions: Array.isArray(s.permissions) ? s.permissions.map(String) : [],
    source: s.source || 'user',
  };
}

// Version migrations: add steps here as the schema evolves.
function migrate(fromVersion) {
  if (fromVersion >= APP.schema) return;
  write(K.meta, { version: APP.schema });
}

export function loadAll() {
  const meta = read(K.meta, { version: 0 }, isObj);
  migrate(meta.version || 0);

  const conversations = read(K.conversations, [], Array.isArray).filter(isObj).map(normConversation);
  const saved = read(K.settings, {}, isObj);
  const settings = { ...clone(DEFAULT_SETTINGS), ...saved, tts: { ...DEFAULT_SETTINGS.tts, ...(isObj(saved.tts) ? saved.tts : {}) } };
  const keys = { gemini: '', groq: '', ...read(K.keys, {}, isObj) };

  let models = read(K.models, null, Array.isArray);
  models = models ? models.filter((m) => isObj(m) && m.id && m.modelId && ['gemini', 'groq'].includes(m.provider)) : [];
  DEFAULT_MODELS.forEach((d) => { if (!models.some((m) => m.id === d.id)) models.push(clone(d)); });

  let priority = read(K.priority, [], Array.isArray).filter((id) => models.some((m) => m.id === id));
  models.forEach((m) => { if (!priority.includes(m.id)) priority.push(m.id); });

  const skillsRaw = read(K.skills, null, Array.isArray);
  const skills = (skillsRaw ?? clone(DEFAULT_SKILLS)).filter(isObj).map(normSkill).filter((s) => s.name);
  return { conversations, settings, keys, models, priority, skills };
}

export function saveConversations(list) {
  const clean = list.map((c) => ({ ...c, messages: c.messages.filter((m) => !(m.pending && !m.content)).map(({ pending, ...m }) => m) }));
  return write(K.conversations, clean);
}
export const saveSettings = (s) => write(K.settings, s);
export const saveKeys = (k) => write(K.keys, k);
export const saveModels = (models, priority) => write(K.models, models) && write(K.priority, priority);
export const saveSkills = (s) => write(K.skills, s);

export function exportData({ includeKeys = false } = {}) {
  const d = loadAll();
  return JSON.stringify({
    app: APP.id, version: APP.schema, exportedAt: new Date().toISOString(),
    conversations: d.conversations, settings: d.settings, models: d.models, priority: d.priority, skills: d.skills,
    ...(includeKeys ? { keys: d.keys } : {}),
  }, null, 2);
}

// Validates and writes an export file. Returns the freshly loaded data set.
export function importData(text) {
  let d;
  try { d = JSON.parse(text); } catch { throw new Error('That file is not valid JSON.'); }
  if (!isObj(d) || d.app !== APP.id) throw new Error('This does not look like a Nimbus Chat export.');
  if (Array.isArray(d.conversations)) write(K.conversations, d.conversations.filter(isObj).map(normConversation));
  if (isObj(d.settings)) write(K.settings, d.settings);
  if (isObj(d.keys)) write(K.keys, d.keys);
  if (Array.isArray(d.models)) write(K.models, d.models);
  if (Array.isArray(d.priority)) write(K.priority, d.priority);
  if (Array.isArray(d.skills)) write(K.skills, d.skills.filter(isObj).map(normSkill));
  return loadAll();
}

export function wipeAll() {
  Object.values(K).forEach((k) => { localStorage.removeItem(k); localStorage.removeItem(k + '.corrupt'); });
}

export function storageUsage() {
  let bytes = 0;
  Object.values(K).forEach((k) => { bytes += (localStorage.getItem(k) || '').length * 2; });
  return bytes;
}
