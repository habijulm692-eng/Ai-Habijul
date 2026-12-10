// Conversation engine: conversations, sending, streaming, regenerate, search, message actions.

import { state, emit, on, activeConversation } from './state.js';
import { saveConversations } from './storage.js';
import { SUGGESTED_PROMPTS } from './config.js';
import { $, $$, uid, escapeHtml as esc, formatDate, icon, truncate, debounce, copyText, formatError } from './utils.js';
import { renderMessage, renderWelcome, updateMessage, highlightIn } from './renderer.js';
import { candidatesFor } from './models.js';
import { runWithFallback, describeFailures } from './fallback.js';
import { buildSystemPrompt } from './skills.js';
import { toast, confirmDialog, promptDialog, toggleSidebar, openModal } from './ui.js';
import { openSettings } from './settings.js';
import { speak, stopSpeaking } from './tts.js';
import { processFile, extractZipTexts, attachmentToMessageParts, hasImages } from './files.js';

let els = {};
let query = '';
let ttsNow = { messageId: null, status: 'idle' };
/** @type {Array<object>} */
let pendingAttachments = [];
const persist = debounce(() => saveConversations(state.conversations), 250);
const save = () => { persist.flush(); };

export function initChat() {
  els = { messages: $('#messages'), list: $('#convList'), chat: $('#chat'), preview: $('#attachPreview') };
  on('conversations', renderSidebar);
  on('active', () => { renderSidebar(); renderMessages(); });
  on('tts', syncTts);
  renderSidebar();
  renderMessages();
  renderAttachPreview();
}

export function getPendingAttachments() { return pendingAttachments; }
export function clearAttachments() { pendingAttachments = []; renderAttachPreview(); }

function renderAttachPreview() {
  const box = els.preview || $('#attachPreview');
  if (!box) return;
  if (!pendingAttachments.length) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = pendingAttachments.map((a) => {
    if (a.kind === 'image') {
      return `<div class="attach-chip" data-id="${esc(a.id)}"><img src="${esc(a.dataUrl)}" alt=""><div class="meta"><span title="${esc(a.name)}">${esc(a.name)}</span><small>${Math.round(a.size / 1024)} KB · image</small></div><button type="button" class="icon-btn sm rm" data-rm="${esc(a.id)}" aria-label="Remove">${icon('x', 14)}</button></div>`;
    }
    if (a.kind === 'zip-pending') {
      return `<div class="attach-chip zip-pending" data-id="${esc(a.id)}"><div class="meta"><span title="${esc(a.name)}">${esc(a.name)}</span><small>${a.entries.length} files · choose which to extract</small></div><button type="button" class="btn sm" data-zip="${esc(a.id)}">Select</button><button type="button" class="icon-btn sm rm" data-rm="${esc(a.id)}" aria-label="Remove">${icon('x', 14)}</button></div>`;
    }
    if (a.kind === 'error') {
      return `<div class="attach-chip error" data-id="${esc(a.id)}"><div class="meta"><span>${esc(a.name)}</span><small>${esc(a.error)}</small></div><button type="button" class="icon-btn sm rm" data-rm="${esc(a.id)}" aria-label="Remove">${icon('x', 14)}</button></div>`;
    }
    const label = a.kind === 'pdf' ? 'PDF' : a.kind === 'zip' ? 'ZIP' : 'text';
    return `<div class="attach-chip" data-id="${esc(a.id)}"><div class="meta"><span title="${esc(a.name)}">${esc(a.name)}</span><small>${Math.round((a.size || 0) / 1024)} KB · ${label}</small></div><button type="button" class="icon-btn sm rm" data-rm="${esc(a.id)}" aria-label="Remove">${icon('x', 14)}</button></div>`;
  }).join('');
  box.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
    pendingAttachments = pendingAttachments.filter((x) => x.id !== b.dataset.rm);
    renderAttachPreview();
  }));
  box.querySelectorAll('[data-zip]').forEach((b) => b.addEventListener('click', () => openZipPicker(b.dataset.zip)));
}

async function openZipPicker(id) {
  const att = pendingAttachments.find((a) => a.id === id);
  if (!att || att.kind !== 'zip-pending') return;
  const listHtml = att.entries.map((e) => `
    <label class="zip-item"><input type="checkbox" value="${esc(e.path)}" ${e.isText ? 'checked' : ''}>
    <span title="${esc(e.path)}">${esc(e.path)}</span>
    <small>${e.size ? Math.round(e.size / 1024) + ' KB' : ''}${e.isText ? ' · text' : ''}</small></label>`).join('');
  const m = openModal({
    title: `ZIP: ${att.name}`,
    className: 'zip-modal',
    body: `<p class="hint">Select text files to extract and attach. Binary files are skipped.</p>
      <div class="zip-list">${listHtml || '<p class="empty-note">No files found.</p>'}</div>
      <div class="modal-actions" style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
        <button type="button" class="btn" data-act="cancel">Cancel</button>
        <button type="button" class="btn btn-primary" data-act="ok">Extract selected</button>
      </div>`,
  });
  m.el.querySelector('[data-act="cancel"]').addEventListener('click', () => m.close());
  m.el.querySelector('[data-act="ok"]').addEventListener('click', async () => {
    const selected = [...m.el.querySelectorAll('input[type=checkbox]:checked')].map((c) => c.value);
    if (!selected.length) { toast('Select at least one file', { type: 'warn' }); return; }
    try {
      const text = await extractZipTexts(att.zip, selected);
      const idx = pendingAttachments.findIndex((x) => x.id === id);
      if (idx >= 0) {
        pendingAttachments[idx] = { id: att.id, kind: 'zip', name: att.name, size: att.size, text, selectedCount: selected.length };
      }
      m.close();
      renderAttachPreview();
      toast(`Extracted ${selected.length} file(s) from ZIP`);
    } catch (e) {
      toast(formatError(e), { type: 'error' });
    }
  });
}

export async function addFiles(fileList) {
  const files = [...(fileList || [])];
  if (!files.length) return;
  for (const file of files) {
    if (pendingAttachments.length >= 8) { toast('Max 8 attachments', { type: 'warn' }); break; }
    const att = await processFile(file);
    pendingAttachments.push(att);
    if (att.kind === 'error') toast(att.error || 'File error', { type: 'error' });
    else if (att.kind === 'zip-pending') toast('ZIP loaded — click Select to choose files', { type: 'info' });
  }
  renderAttachPreview();
}

// --- Conversations -------------------------------------------------------------
function setActive(id) {
  state.activeId = id;
  state.settings.lastConversationId = id;
  emit('active');
}

export function newConversation() {
  if (state.generating) return;
  const empty = activeConversation();
  if (empty && !empty.messages.length) { $('#input').focus(); return; }
  const c = { id: uid('conv'), title: 'New chat', createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  state.conversations.unshift(c);
  setActive(c.id);
  save();
  $('#input').focus();
}

export function openConversation(id) {
  if (state.generating || id === state.activeId) return;
  stopSpeaking();
  setActive(id);
  if (window.innerWidth <= 900) toggleSidebar(false);
}

async function renameConversation(id) {
  const c = state.conversations.find((x) => x.id === id);
  if (!c) return;
  const v = await promptDialog({ title: 'Rename chat', label: 'Title', value: c.title });
  if (v) { c.title = v; save(); emit('conversations'); }
}

async function deleteConversation(id) {
  const c = state.conversations.find((x) => x.id === id);
  if (!c || (state.generating && id === state.activeId)) return;
  if (!(await confirmDialog({ title: 'Delete chat?', message: `"${c.title}" will be permanently removed from this browser.`, confirmText: 'Delete', danger: true }))) return;
  state.conversations = state.conversations.filter((x) => x.id !== id);
  save();
  if (state.activeId === id) setActive(state.conversations[0]?.id || null); else emit('conversations');
}

export function setSearch(q) { query = q.trim().toLowerCase(); renderSidebar(); }

export function renderSidebar() {
  const list = state.conversations
    .filter((c) => !query || c.title.toLowerCase().includes(query) || c.messages.some((m) => m.content.toLowerCase().includes(query)))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  els.list.innerHTML = list.length
    ? list.map((c) => `<div class="conv-item${c.id === state.activeId ? ' active' : ''}" data-id="${c.id}">
        <button class="conv-title" data-action="open-conv" ${c.id === state.activeId ? 'aria-current="true"' : ''}><span>${esc(c.title)}</span><small>${formatDate(c.updatedAt)}</small></button>
        <span class="conv-actions"><button class="icon-btn sm" data-action="rename-conv" aria-label="Rename chat">${icon('edit', 14)}</button><button class="icon-btn sm" data-action="delete-conv" aria-label="Delete chat">${icon('trash', 14)}</button></span></div>`).join('')
    : `<p class="empty-note">${query ? 'No chats match your search.' : 'No conversations yet.'}</p>`;
}

export function handleSidebarClick(e) {
  const b = e.target.closest('[data-action]');
  const id = b?.closest('[data-id]')?.dataset.id;
  if (!b || !id) return;
  ({ 'open-conv': openConversation, 'rename-conv': renameConversation, 'delete-conv': deleteConversation })[b.dataset.action]?.(id);
}

// --- Rendering -----------------------------------------------------------------
const nearBottom = () => els.chat.scrollHeight - els.chat.scrollTop - els.chat.clientHeight < 140;
const scrollBottom = () => { els.chat.scrollTop = els.chat.scrollHeight; };

export function renderMessages() {
  const c = activeConversation();
  if (!c || !c.messages.length) { renderWelcome(els.messages, SUGGESTED_PROMPTS); return; }
  els.messages.innerHTML = '';
  const lastAi = [...c.messages].reverse().find((m) => m.role === 'assistant');
  c.messages.forEach((m) => els.messages.append(renderMessage(m, { isLast: m === lastAi && !state.generating })));
  syncTts(ttsNow);
  scrollBottom();
}

function syncTts(t) {
  ttsNow = t;
  $$('[data-action="speak"]').forEach((b) => {
    const on = t.messageId === b.dataset.id && t.status !== 'idle';
    b.classList.toggle('active', on);
    b.classList.toggle('loading', on && t.status === 'loading');
    b.setAttribute('aria-label', on ? 'Stop reading' : 'Read aloud');
  });
}

// --- Sending & generating --------------------------------------------------------
function usableCandidates() {
  let all = candidatesFor();
  if (hasImages(pendingAttachments)) {
    all = all.filter((m) => m.provider === 'gemini');
    if (!all.length) {
      toast('Images need a Gemini model. Switch selection or enable a Gemini model.', { type: 'error' });
      openSettings('models');
      return null;
    }
  }
  const usable = all.filter((m) => state.keys[m.provider]);
  if (!all.length) { toast('No enabled models for this selection. Check Settings → Models.', { type: 'error' }); openSettings('models'); return null; }
  if (!usable.length) { toast('Add an API key to start chatting.', { type: 'error' }); openSettings('keys'); return null; }
  return usable;
}

// Returns true when the message was accepted (so the composer can clear).
export async function sendMessage(text) {
  text = (text || '').trim();
  const atts = pendingAttachments.filter((a) => a.kind !== 'error' && a.kind !== 'zip-pending');
  if ((!text && !atts.length) || state.generating || !usableCandidates()) {
    if (pendingAttachments.some((a) => a.kind === 'zip-pending')) toast('Finish selecting files from ZIP first', { type: 'warn' });
    return false;
  }

  let content = text;
  const images = [];
  for (const a of atts) {
    const { textExtra, imagePart } = attachmentToMessageParts(a);
    if (textExtra) content = content ? `${content}\n\n${textExtra}` : textExtra;
    if (imagePart) images.push(imagePart);
  }
  if (!content && images.length) content = '(see attached image)';

  let c = activeConversation();
  if (!c) { c = { id: uid('conv'), title: 'New chat', createdAt: Date.now(), updatedAt: Date.now(), messages: [] }; state.conversations.unshift(c); state.activeId = c.id; state.settings.lastConversationId = c.id; }
  if (!c.messages.length) c.title = truncate((text || atts[0]?.name || 'Attachment').replace(/\s+/g, ' '), 48);

  const msg = { id: uid('msg'), role: 'user', content, ts: Date.now() };
  if (images.length) msg.images = images;
  c.messages.push(msg);
  c.updatedAt = Date.now();
  pendingAttachments = [];
  renderAttachPreview();
  save();
  emit('conversations');
  renderMessages();
  generate(c);
  return true;
}

function buildContext(c) {
  const out = [];
  c.messages.filter((m) => !m.error && !m.pending && (m.content?.trim() || m.images?.length)).slice(-state.settings.contextMessages).forEach((m) => {
    const prev = out[out.length - 1];
    if (prev && prev.role === m.role && !m.images?.length && !prev.images?.length) {
      prev.content += '\n\n' + (m.content || '');
    } else {
      const entry = { role: m.role, content: m.content || '' };
      if (m.images?.length) entry.images = m.images;
      out.push(entry);
    }
  });
  while (out.length && out[0].role !== 'user') out.shift();
  return out;
}

async function generate(c) {
  const candidates = usableCandidates();
  if (!candidates) return;
  const ai = { id: uid('msg'), role: 'assistant', content: '', ts: Date.now(), pending: true };
  c.messages.push(ai);
  const el = renderMessage(ai);
  els.messages.append(el);
  scrollBottom();

  state.generating = true;
  state.abort = new AbortController();
  emit('generating');
  let raf = 0;
  const flush = () => { raf = 0; const stick = nearBottom(); updateMessage(el, ai, true); if (stick) scrollBottom(); };

  try {
    const res = await runWithFallback({
      candidates, keys: state.keys, messages: buildContext({ messages: c.messages.slice(0, -1) }),
      system: buildSystemPrompt(), temperature: state.settings.temperature, signal: state.abort.signal,
      onAttempt: ({ model, failures }) => {
        ai.content = ''; ai.model = model.name;
        ai.fallbacks = failures.map((f) => `${f.model.name}: ${f.label}`);
        if (failures.length) toast(`${failures[failures.length - 1].model.name} failed (${failures[failures.length - 1].label}). Trying ${model.name}…`, { type: 'warn' });
        flush();
      },
      onChunk: (chunk) => { ai.content += chunk; if (!raf) raf = requestAnimationFrame(flush); },
    });
    ai.content = res.text; ai.model = res.model.name; ai.fallbacks = res.failures.map((f) => `${f.model.name}: ${f.label}`);
    if (!ai.fallbacks.length) delete ai.fallbacks;
  } catch (e) {
    if (e.name === 'AbortError') {
      if (ai.content.trim()) ai.stopped = true;
      else c.messages.splice(c.messages.indexOf(ai), 1);
    } else {
      ai.content = '';
      ai.error = e.failures?.length ? describeFailures(e.failures).join('\n') : formatError(e);
      delete ai.model;
    }
  } finally {
    cancelAnimationFrame(raf);
    delete ai.pending;
    state.generating = false; state.abort = null;
    c.updatedAt = Date.now();
    save();
    emit('generating');
    emit('conversations');
    if (c.id === state.activeId) {
      const stick = nearBottom();
      renderMessages();
      if (!stick) els.chat.scrollTop = els.chat.scrollTop;
    }
    if (!ai.error && ai.content && state.settings.tts.autoSpeak) speak(ai.content, ai.id).catch((e) => toast(formatError(e), { type: 'error' }));
  }
}

export function stopGeneration() { state.abort?.abort(); }

export async function regenerate() {
  const c = activeConversation();
  if (!c || state.generating) return;
  const idx = c.messages.map((m) => m.role).lastIndexOf('assistant');
  if (idx < 0) return;
  if (!usableCandidates()) return;
  c.messages.splice(idx);
  renderMessages();
  generate(c);
}

// --- Message actions -------------------------------------------------------------
export async function handleMessageClick(e) {
  const b = e.target.closest('[data-action]');
  if (!b) return;
  const c = activeConversation();
  const msg = c?.messages.find((m) => m.id === b.dataset.id);
  switch (b.dataset.action) {
    case 'suggest': return sendMessage(b.dataset.prompt).then((ok) => ok && ($('#input').value = ''));
    case 'regenerate': return regenerate();
    case 'copy-code': {
      const ok = await copyText($('code', b.closest('.code-block')).textContent);
      const label = $('span', b); label.textContent = ok ? 'Copied' : 'Failed';
      setTimeout(() => { label.textContent = 'Copy'; }, 1500);
      return;
    }
    case 'copy-msg':
      if (msg) toast((await copyText(msg.content)) ? 'Copied to clipboard' : 'Could not copy', { duration: 1800 });
      return;
    case 'speak':
      if (!msg) return;
      if (ttsNow.messageId === msg.id && ttsNow.status !== 'idle') return stopSpeaking();
      return speak(msg.content, msg.id).catch((err) => toast(formatError(err), { type: 'error' }));
  }
}
