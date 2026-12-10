// Skills: SKILL.md parsing, CRUD, activation, export, and a safe first-party extension registry.
// Uploaded content is only ever treated as text/metadata. Uploaded JavaScript is never executed.

import { state, emit, on } from './state.js';
import { saveSettings, saveSkills } from './storage.js';
import { EXTENSION_PERMISSIONS, DEFAULT_SYSTEM_PROMPT } from './config.js';
import { $, escapeHtml as esc, readFile, download, uid } from './utils.js';

// --- Extension registry (code lives in this file, not in uploads) -----------
const registry = new Map();
function registerExtension(ext) { registry.set(ext.id, ext); }

registerExtension({
  id: 'current-datetime', label: 'Current date & time', permissions: ['context:datetime'],
  contribute: () => `The current date and time is ${new Date().toString()}.`,
});
registerExtension({
  id: 'user-locale', label: 'Browser locale', permissions: ['context:locale'],
  contribute: () => `The user's browser locale is ${navigator.language}.`,
});

export const listExtensions = () => [...registry.values()].map(({ id, label, permissions }) => ({ id, label, permissions }));

// An extension runs only if the skill declares its permissions AND the app allows them.
export function extensionStatus(skill) {
  return (skill.extensions || []).map((id) => {
    const ext = registry.get(id);
    if (!ext) return { id, ok: false, reason: 'Unknown extension (ignored)' };
    const missing = ext.permissions.filter((p) => !(skill.permissions || []).includes(p) || !EXTENSION_PERMISSIONS.includes(p));
    return missing.length ? { id, ok: false, reason: `Missing permission: ${missing.join(', ')}` } : { id, ok: true, reason: ext.label };
  });
}

// --- Parsing & validation -------------------------------------------------------
const stripQuotes = (v) => v.trim().replace(/^(['"])(.*)\1$/, '$2');
function parseList(v) {
  v = v.trim();
  if (v.startsWith('[')) v = v.slice(1, v.lastIndexOf(']') < 0 ? undefined : v.lastIndexOf(']'));
  return v.split(',').map(stripQuotes).filter(Boolean);
}

export function parseSkillMd(text) {
  const m = String(text).replace(/\r\n?/g, '\n').match(/^---\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  const meta = {};
  if (m) {
    let key = null;
    m[1].split('\n').forEach((line) => {
      const kv = line.match(/^([\w-]+):\s*(.*)$/);
      if (kv) { key = kv[1].toLowerCase(); meta[key] = kv[2]; }
      else if (key && /^\s*-\s+/.test(line)) meta[key] = (meta[key] ? meta[key] + ',' : '') + line.replace(/^\s*-\s+/, '');
    });
  }
  const body = (m ? m[2] : String(text)).trim();
  return {
    name: stripQuotes(meta.name || '').slice(0, 64), description: stripQuotes(meta.description || '').slice(0, 300),
    instructions: body, extensions: parseList(meta.extensions || ''), permissions: parseList(meta.permissions || ''),
  };
}

export function validateSkill(s) {
  if (!s.name?.trim()) return 'A skill needs a name.';
  if (s.name.length > 64) return 'Name must be 64 characters or fewer.';
  if (!s.instructions?.trim()) return 'A skill needs instructions.';
  if (s.instructions.length > 20000) return 'Instructions are too long (max 20,000 characters).';
  return '';
}

// --- CRUD ----------------------------------------------------------------------
const persist = () => { saveSkills(state.skills); emit('skills'); };

export function blankSkill() { return { id: '', name: '', description: '', instructions: '', extensions: [], permissions: [] }; }

export function createSkill(data, source = 'user') {
  const err = validateSkill(data);
  if (err) throw new Error(err);
  const s = { id: uid('skill'), name: data.name.trim(), description: (data.description || '').trim(), instructions: data.instructions.trim(), extensions: data.extensions || [], permissions: data.permissions || [], source };
  state.skills.push(s);
  persist();
  return s;
}

export function updateSkill(id, data) {
  const s = state.skills.find((x) => x.id === id);
  if (!s) throw new Error('Skill not found.');
  const err = validateSkill(data);
  if (err) throw new Error(err);
  Object.assign(s, { name: data.name.trim(), description: (data.description || '').trim(), instructions: data.instructions.trim(), extensions: data.extensions || [], permissions: data.permissions || [] });
  persist();
}

export function deleteSkill(id) {
  state.skills = state.skills.filter((s) => s.id !== id);
  if (state.settings.activeSkill === id) setActiveSkill(null);
  persist();
}

export function setActiveSkill(id) {
  state.settings.activeSkill = state.skills.some((s) => s.id === id) ? id : null;
  saveSettings(state.settings);
  emit('skills');
}

export const activeSkill = () => state.skills.find((s) => s.id === state.settings.activeSkill) || null;

export async function importSkillFile(file) {
  if (!/\.(md|markdown|txt)$/i.test(file.name)) throw new Error('Upload a SKILL.md (Markdown) file. Scripts are not accepted.');
  const parsed = parseSkillMd(await readFile(file, 200_000));
  if (!parsed.name) parsed.name = file.name.replace(/\.(md|markdown|txt)$/i, '').replace(/^skill$/i, 'Imported skill');
  return createSkill(parsed, 'upload');
}

export function exportSkill(skill) {
  const q = (v) => JSON.stringify(v);
  const md = `---\nname: ${q(skill.name)}\ndescription: ${q(skill.description || '')}\n${skill.extensions?.length ? `extensions: [${skill.extensions.join(', ')}]\n` : ''}${skill.permissions?.length ? `permissions: [${skill.permissions.join(', ')}]\n` : ''}---\n\n${skill.instructions}\n`;
  download(`${skill.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'skill'}.SKILL.md`, md, 'text/markdown');
}

// System prompt = base prompt + active skill + permitted extension context.
export function buildSystemPrompt() {
  const parts = [state.settings.systemPrompt || DEFAULT_SYSTEM_PROMPT];
  const skill = activeSkill();
  if (skill) {
    parts.push(`## Active skill: ${skill.name}\n${skill.instructions}`);
    extensionStatus(skill).filter((e) => e.ok).forEach((e) => parts.push(registry.get(e.id).contribute()));
  }
  return parts.join('\n\n');
}

// --- Header selector ---------------------------------------------------------------
export function initSkillSelect() {
  const sel = $('#skillSelect');
  const render = () => {
    sel.innerHTML = `<option value="">No skill</option>${state.skills.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}`;
    sel.value = state.settings.activeSkill || '';
  };
  sel.addEventListener('change', () => setActiveSkill(sel.value || null));
  on('skills', render);
  render();
}
