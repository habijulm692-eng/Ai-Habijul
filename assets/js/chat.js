// Conversation engine: conversations, sending, streaming, regenerate, search, message actions.

import { state, emit, on, activeConversation } from './state.js';
import { saveConversations } from './storage.js';
import { SUGGESTED_PROMPTS } from './config.js';
import { $, $$, uid, escapeHtml as esc, formatDate, icon, truncate, debounce, copyText, formatError, formatBytes, fileDataUrl, readFile } from './utils.js';
import { renderMessage, renderWelcome, updateMessage, highlightIn } from './renderer.js';
import { candidatesFor } from './models.js';
import { runWithFallback, describeFailures } from './fallback.js';
import { buildSystemPrompt } from './skills.js';
import { toast, confirmDialog, promptDialog, toggleSidebar, openModal } from './ui.js';
import { openSettings } from './settings.js';
import { speak, stopSpeaking } from './tts.js';

let els = {};
let query = '';
let pendingAttachments = [];
let ttsNow = { messageId: null, status: 'idle' };
const persist = debounce(() => saveConversations(state.conversations), 250);
const save = () => { persist.flush(); };

export function initChat() {
  els = { messages: $('#messages'), list: $('#convList'), chat: $('#chat') };
  on('conversations', renderSidebar);
  on('active', () => { renderSidebar(); renderMessages(); });
  on('tts', syncTts);
  renderSidebar();
  renderMessages();
}

const TEXT_EXTENSIONS = /\.(txt|md|markdown|csv|json|xml|html?|css|js|jsx|ts|tsx|py|php|java|c|cpp|h|cs|go|rs|sql|ya?ml|toml|svg)$/i;

function renderAttachmentTray() {
  const tray = $('#attachmentTray');
  if (!tray) return;
  tray.hidden = !pendingAttachments.length;
  tray.innerHTML = pendingAttachments.map((a, i) => a.dataUrl
    ? `<div class="attachment-chip"><button type="button" class="attachment-preview" data-preview-attachment="${i}" aria-label="Preview ${esc(a.name)}"><img class="attachment-thumb" src="${esc(a.dataUrl)}" alt=""></button><button type="button" class="attachment-chip-main" data-preview-attachment="${i}"><strong>${esc(a.name)}</strong><small>${esc(formatBytes(a.size))}</small></button><button type="button" class="attachment-remove" data-remove-attachment="${i}" aria-label="Remove ${esc(a.name)}">${icon('x', 14)}</button></div>`
    : `<div class="attachment-chip"><button type="button" class="attachment-preview" data-preview-attachment="${i}" aria-label="Preview ${esc(a.name)}"><span class="attachment-icon">${esc((a.name.split('.').pop() || 'FILE').slice(0, 4).toUpperCase())}</span></button><button type="button" class="attachment-chip-main" data-preview-attachment="${i}"><strong>${esc(a.name)}</strong><small>${esc(formatBytes(a.size))}</small></button><button type="button" class="attachment-remove" data-remove-attachment="${i}" aria-label="Remove ${esc(a.name)}">${icon('x', 14)}</button></div>`).join('');
  tray.onclick = (e) => {
    const preview = e.target.closest('[data-preview-attachment]');
    if (preview) {
      const a = pendingAttachments[Number(preview.dataset.previewAttachment)];
      if (!a) return;
      const body = a.dataUrl
        ? `<img src="${esc(a.dataUrl)}" alt="${esc(a.name)}" style="display:block;max-width:100%;max-height:55vh;margin:auto;border-radius:10px">${a.text ? `<pre class="input" style="white-space:pre-wrap;max-height:220px;overflow:auto;margin-top:12px">${esc(a.text)}</pre>` : ''}`
        : `<h4>${esc(a.name)}</h4><pre class="input" style="white-space:pre-wrap;max-height:55vh;overflow:auto">${esc(a.text || 'No readable text is available for this file.')}</pre>`;
      openModal({ title: 'File preview', body });
      return;
    }
    const b = e.target.closest('[data-remove-attachment]');
    if (!b) return;
    pendingAttachments.splice(Number(b.dataset.removeAttachment), 1);
    renderAttachmentTray();
  };
}

export async function addFiles(files) {
  for (const file of [...files]) {
    if (pendingAttachments.length >= 20) throw new Error('Maximum 20 attachments per message.');
    if (file.size > 25_000_000) throw new Error(`${file.name} is too large (max 25 MB).`);
    if (/\.zip$/i.test(file.name)) {
      if (!window.JSZip) throw new Error('ZIP support is still loading. Try again.');
      const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
      const entries = [];
      for (const [name, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        entries.push({ name, size: entry._data?.uncompressedSize || 0, entry });
      }
      await new Promise((resolve) => {
        const m = openModal({
          title: `ZIP contents — ${file.name}`,
          className: 'zip-modal',
          body: `<p class="hint">${entries.length} file${entries.length === 1 ? '' : 's'} found. Select files to add.</p><label class="check"><input type="checkbox" id="zipSelectAll" checked> Select all readable files</label><div class="zip-list">${entries.map((x, i) => `<label class="check zip-file"><input type="checkbox" name="zip-entry" value="${i}" ${TEXT_EXTENSIONS.test(x.name) || x.name.endsWith('.log') ? 'checked' : ''}><span>${esc(x.name)}</span><small>${esc(formatBytes(x.size))}</small></label>`).join('') || '<p class="empty-note">The archive is empty.</p>'}</div><div class="dialog-actions"><button type="button" class="btn" data-cancel>Cancel</button><button type="button" class="btn btn-primary" data-add>Add selected</button></div>`,
        });
        const all = $('#zipSelectAll', m.body);
        all.addEventListener('change', () => $$('input[name="zip-entry"]', m.body).forEach((x) => { x.checked = all.checked; });
        $('[data-cancel]', m.body).addEventListener('click', () => { m.close(); resolve(); });
        $('[data-add]', m.body).addEventListener('click', async () => {
          const indexes = $$('input[name="zip-entry"]:checked', m.body).map((x) => Number(x.value));
          try {
            for (const i of indexes.slice(0, 20 - pendingAttachments.length)) {
              const x = entries[i];
              if (x.size > 2_000_000) continue;
              if (TEXT_EXTENSIONS.test(x.name) || x.name.endsWith('.log')) {
                const text = (await x.entry.async('string')).slice(0, 500_000);
                pendingAttachments.push({ name: x.name, type: 'text/plain', size: x.size || text.length, text });
              } else {
                pendingAttachments.push({ name: x.name, type: 'application/octet-stream', size: x.size });
              }
            }
            renderAttachmentTray();
            toast(`Added ${indexes.length} selected ZIP file${indexes.length === 1 ? '' : 's'}`, { type: 'success' });
          } catch (err) { toast(formatError(err), { type: 'error' }); }
          m.close();
          resolve();
        });
      });
      continue;
    }
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      if (!window.pdfjsLib) throw new Error('PDF support is still loading. Try again.');
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      const parts = [];
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        parts.push(`## Page ${pageNumber}\n${content.items.map((item) => item.str).join(' ')}`);
      }
      const text = parts.join('\n\n').slice(0, 500_000);
      pendingAttachments.push({ name: file.name, type: 'application/pdf', size: file.size, text });
      continue;
    }
    if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name)) {
      if (file.size > 8_000_000) throw new Error(`${file.name} is too large (max 8 MB for images).`);
      const dataUrl = await fileDataUrl(file);
      let ocrText = '';
      if (window.Tesseract) {
        try {
          toast('Reading text from image…', { type: 'info', duration: 5000 });
          const result = await window.Tesseract.recognize(file, 'eng', { logger: () => {} });
          ocrText = String(result?.data?.text || '').trim().slice(0, 500_000);
        } catch (err) { console.warn('[ocr]', err); }
      }
      pendingAttachments.push({ name: file.name, type: file.type || 'image/*', size: file.size, dataUrl, ...(ocrText ? { text: ocrText } : {}) });
    } else if (TEXT_EXTENSIONS.test(file.name) || file.type.startsWith('text/')) {
      const text = (await readFile(file, 2_000_000)).slice(0, 500_000);
      pendingAttachments.push({ name: file.name, type: file.type || 'text/plain', size: file.size, text });
    } else {
      pendingAttachments.push({ name: file.name, type: file.type || 'application/octet-stream', size: file.size });
    }
  }
  renderAttachmentTray();
  $('#input')?.focus();
}

export async function addWebsite(url) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error('Enter a complete website URL, including https://'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Only HTTP and HTTPS websites are supported.');
  let html;
  try {
    const res = await fetch(parsed.toString());
    if (!res.ok) throw new Error(`Website returned HTTP ${res.status}`);
    html = await res.text();
  } catch {
    const fallbackUrl = `https://r.jina.ai/${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
    const res = await fetch(fallbackUrl);
    if (!res.ok) throw new Error('Could not read that website (it may block browser access).');
    html = await res.text();
  }
  let name = parsed.hostname;
  let text = html;
  if (/<!doctype|<html/i.test(html)) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,noscript,svg,iframe,form').forEach((x) => x.remove());
    name = doc.title?.trim() || parsed.hostname;
    text = `# ${name}\nSource: ${parsed.toString()}\n\n${doc.body?.innerText || ''}`.slice(0, 500_000);
  }
  pendingAttachments.push({ name: `${name}.website.txt`, type: 'text/plain', size: new Blob([text]).size, text });
  renderAttachmentTray();
  toast(`Added website content: ${name}`, { type: 'success' });
}

export async function addCrawl(url, depth = 1) {
  const start = new URL(url);
  if (!['http:', 'https:'].includes(start.protocol)) throw new Error('Only HTTP and HTTPS URLs can be crawled.');
  const queue = [start.toString()];
  const seen = new Set();
  const pages = [];
  while (queue.length && pages.length < 6) {
    const current = queue.shift();
    if (seen.has(current)) continue;
    seen.add(current);
    let html = '';
    try {
      const res = await fetch(current);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      html = await res.text();
    } catch {
      const fallback = await fetch(`https://r.jina.ai/${start.protocol}//${new URL(current).host}${new URL(current).pathname}${new URL(current).search}`);
      if (!fallback.ok) continue;
      html = await fallback.text();
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,noscript,svg,iframe,form').forEach((x) => x.remove());
    const title = doc.title?.trim() || new URL(current).pathname;
    const text = `# ${title}\nSource: ${current}\n\n${doc.body?.innerText || html}`.slice(0, 500_000);
    pages.push(text);
    if (depth > 0) {
      doc.querySelectorAll('a[href]').forEach((a) => {
        try {
          const linked = new URL(a.getAttribute('href'), current);
          if (linked.origin === start.origin && /^(https?:)$/.test(linked.protocol) && !seen.has(linked.toString())) queue.push(linked.toString());
        } catch { /* ignore invalid links */ }
      });
    }
  }
  const combined = pages.join('\n\n---\n\n').slice(0, 1_500_000);
  pendingAttachments.push({ name: `${start.hostname}-crawl.txt`, type: 'text/plain', size: new Blob([combined]).size, text: combined });
  renderAttachmentTray();
  toast(`Crawled ${pages.length} page${pages.length === 1 ? '' : 's'} from ${start.hostname}`, { type: 'success' });
}

export async function addGithubSkill(url) {
  const m = String(url).trim().match(/^https?:\/\/github\.com\/([^/]+)\/([^/#]+)(?:\/(?:blob|raw)\/[^/]+\/(.+)|\/tree\/[^/]+\/?(.*))?\/?$/i);
  if (!m) throw new Error('Enter a GitHub skill URL or repository URL.');
  const owner = m[1], repo = m[2].replace(/\.git$/, '');
  let rawUrl = url;
  if (/\/blob\/|\/raw\//.test(url)) {
    rawUrl = url.replace('github.com', 'raw.githubusercontent.com').replace(/\/(?:blob|raw)\//, '/');
  } else {
    let branch = '';
    if (/\/tree\/[^/]+\/(.+)/.test(url)) branch = String(url).match(/\/tree\/([^/]+)\/(.+)/)?.[1] || '';
    const queue = [branch ? `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeURIComponent(m[4] || '')}?ref=${encodeURIComponent(branch)}` : `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents`];
    let skill = null;
    const seen = new Set();
    for (let i = 0; i < queue.length && i < 50 && !skill; i++) {
      if (seen.has(queue[i])) continue;
      seen.add(queue[i]);
      const res = await fetch(queue[i]);
      if (!res.ok) continue;
      const entries = await res.json();
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (/^SKILL\.md$/i.test(entry.name) && entry.download_url) { skill = entry; break; }
      }
      if (!skill) entries.filter((entry) => entry.type === 'dir').forEach((entry) => queue.push(entry.url));
    }
    if (!skill) throw new Error('No SKILL.md found in the repository (searched nested folders).');
    rawUrl = skill.download_url;
  }
  const res = await fetch(rawUrl);
  if (!res.ok) throw new Error(`GitHub skill returned HTTP ${res.status}.`);
  const md = await res.text();
  if (md.length > 200_000) throw new Error('SKILL.md is too large (max 200 KB).');
  const parsed = await import('./skills.js').then((x) => x.parseSkillMd(md));
  if (!parsed.name) throw new Error('The GitHub skill has no valid name in frontmatter.');
  const skillModule = await import('./skills.js');
  const skill = skillModule.createSkill(parsed, 'github');
  skillModule.setActiveSkill(skill.id);
  toast(`Downloaded and activated "${skill.name}"`, { type: 'success' });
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
  const all = candidatesFor();
  const usable = all.filter((m) => state.keys[m.provider]);
  if (!all.length) { toast('No enabled models for this selection. Check Settings → Models.', { type: 'error' }); openSettings('models'); return null; }
  if (!usable.length) { toast('Add an API key to start chatting.', { type: 'error' }); openSettings('keys'); return null; }
  return usable;
}

// Returns true when the message was accepted (so the composer can clear).
export async function sendMessage(text) {
  text = text.trim();
  if ((!text && !pendingAttachments.length) || state.generating || !usableCandidates()) return false;
  let c = activeConversation();
  if (!c) { c = { id: uid('conv'), title: 'New chat', createdAt: Date.now(), updatedAt: Date.now(), messages: [] }; state.conversations.unshift(c); state.activeId = c.id; state.settings.lastConversationId = c.id; }
  const attachments = pendingAttachments.map((a) => ({ ...a }));
  const attachmentSummary = attachments.map((a) => {
    const head = `[Attached file: ${a.name} (${formatBytes(a.size)}, ${a.type || 'unknown type'})]`;
    return a.text ? `${head}\n${a.text}` : head;
  }).join('\n\n');
  const content = [text, attachmentSummary].filter(Boolean).join('\n\n');
  if (!c.messages.length) c.title = truncate((text || `Review ${attachments.length} attachment${attachments.length > 1 ? 's' : ''}`).replace(/\s+/g, ' '), 48);
  c.messages.push({ id: uid('msg'), role: 'user', content, attachments: attachments.length ? attachments : undefined, ts: Date.now() });
  pendingAttachments = [];
  renderAttachmentTray();
  c.updatedAt = Date.now();
  save();
  emit('conversations');
  renderMessages();
  generate(c);
  return true;
}

function buildContext(c) {
  const out = [];
  c.messages.filter((m) => !m.error && !m.pending && m.content.trim()).slice(-state.settings.contextMessages).forEach((m) => {
    const prev = out[out.length - 1];
    const entry = { role: m.role, content: m.content, ...(m.attachments?.length ? { attachments: m.attachments } : {}) };
    if (prev && prev.role === m.role) { prev.content += '\n\n' + m.content; if (m.attachments?.length) prev.attachments = [...(prev.attachments || []), ...m.attachments]; } else out.push(entry);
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
