// Rendering engine: safe Markdown -> HTML, code blocks, messages, welcome screen.
// Every piece of user/model text is HTML-escaped before any markup is added.

import { escapeHtml as esc, icon, formatBytes } from './utils.js';

function inline(src) {
  const codes = [];
  let s = src.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = esc(s);
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_([^_\n]+?)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+?)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[+i])}</code>`);
}

function codeBlock(lang, code) {
  const safeLang = /^[\w+#.-]{1,20}$/.test(lang) ? lang.toLowerCase() : '';
  return `<div class="code-block"><div class="code-head"><span>${esc(safeLang || 'text')}</span><button type="button" class="code-copy" data-action="copy-code">${icon('copy', 14)}<span>Copy</span></button></div><pre><code${safeLang ? ` class="language-${safeLang}"` : ''}>${esc(code)}</code></pre></div>`;
}

const isList = (l) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(l);
const isHr = (l) => /^\s*([-*_])\1{2,}\s*$/.test(l);
const special = (l) => /^\u0001\d+\u0001$/.test(l) || /^#{1,6}\s/.test(l) || l.startsWith('>') || isList(l) || isHr(l);
const cells = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inline(c.trim()));

function blocks(text, slots) {
  const lines = text.split('\n'), out = [];
  let i = 0, m;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if ((m = l.match(/^\u0001(\d+)\u0001$/))) { out.push(slots[+m[1]]); i++; continue; }
    if ((m = l.match(/^(#{1,6})\s+(.*?)\s*#*$/))) { out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; continue; }
    if (isHr(l)) { out.push('<hr>'); i++; continue; }
    if (l.startsWith('>')) {
      const q = [];
      while (i < lines.length && lines[i].startsWith('>')) q.push(lines[i++].replace(/^>\s?/, ''));
      out.push(`<blockquote>${blocks(q.join('\n'), slots)}</blockquote>`); continue;
    }
    if (l.includes('|') && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] || '')) {
      const head = cells(l); i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push(`<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (isList(l)) {
      const tag = /^\s*\d/.test(l) ? 'ol' : 'ul', items = [];
      while (i < lines.length && (isList(lines[i]) || (items.length && /^\s{2,}\S/.test(lines[i])))) {
        if (isList(lines[i])) items.push(lines[i].replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''));
        else items[items.length - 1] += ' ' + lines[i].trim();
        i++;
      }
      out.push(`<${tag}>${items.map((x) => `<li>${inline(x)}</li>`).join('')}</${tag}>`); continue;
    }
    const p = [l]; i++;
    while (i < lines.length && lines[i].trim() && !special(lines[i])) p.push(lines[i++]);
    out.push(`<p>${p.map(inline).join('<br>')}</p>`);
  }
  return out.join('');
}

export function renderMarkdown(src) {
  const slots = [];
  const text = String(src || '').replace(/\r\n?/g, '\n')
    .replace(/```([\w+#.-]*)[^\S\n]*\n?([\s\S]*?)(?:```|$)/g, (_, lang, code) => {
      slots.push(codeBlock(lang, code.replace(/\n$/, '')));
      return `\n\u0001${slots.length - 1}\u0001\n`;
    });
  return blocks(text, slots);
}

export function highlightIn(root) {
  const hl = window.hljs;
  if (!hl) return;
  root.querySelectorAll('pre code[class*="language-"]:not([data-highlighted])').forEach((c) => {
    const lang = c.className.replace('language-', '');
    if (!hl.getLanguage(lang)) return;
    try { hl.highlightElement(c); } catch { /* leave plain */ }
  });
}

const metaText = (m) => {
  const bits = [];
  if (m.model) bits.push(`via ${m.model}`);
  if (m.fallbacks?.length) bits.push(`fell back after ${m.fallbacks.length} failure${m.fallbacks.length > 1 ? 's' : ''}`);
  if (m.stopped) bits.push('stopped');
  return bits.join(' · ');
};

export function messageHtml(m) {
  if (m.error) return `<div class="msg-error" role="alert"><strong>Couldn't get a response</strong><ul>${m.error.split('\n').map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`;
  if (!m.content) return '<span class="typing" aria-label="Thinking"><i></i><i></i><i></i></span>';
  return renderMarkdown(m.content);
}

// Builds a message element. Assistant output goes through renderMarkdown; user text is escaped.
export function renderMessage(m, { isLast = false } = {}) {
  const el = document.createElement('article');
  el.className = `msg msg-${m.role === 'user' ? 'user' : 'ai'}`;
  el.dataset.id = m.id;
  if (m.role === 'user') {
    const attachmentHtml = m.attachments?.length ? `<div class="message-attachments">${m.attachments.map((a) => a.dataUrl
      ? `<div class="message-attachment"><img src="${esc(a.dataUrl)}" alt="${esc(a.name)}"><div><strong>${esc(a.name)}</strong><small>${esc(formatBytes(a.size))}</small></div></div>`
      : `<div class="message-attachment"><div><strong>${esc(a.name)}</strong><small>${esc(formatBytes(a.size))} · ${esc(a.type || 'file')}</small></div></div>`).join('')}</div>` : '';
    el.innerHTML = `<div class="msg-main">${attachmentHtml}<div class="msg-body user-text">${esc(m.content)}</div>
      <div class="msg-actions"><button class="icon-btn sm" data-action="copy-msg" data-id="${m.id}" aria-label="Copy message" title="Copy">${icon('copy', 15)}</button></div></div>`;
  } else {
    el.innerHTML = `<div class="msg-avatar" aria-hidden="true">${icon('sparkle', 16)}</div><div class="msg-main">
      <div class="msg-body md">${messageHtml(m)}</div><div class="msg-meta">${esc(metaText(m))}</div>
      <div class="msg-actions">
        <button class="icon-btn sm" data-action="copy-msg" data-id="${m.id}" aria-label="Copy response" title="Copy">${icon('copy', 15)}</button>
        <button class="icon-btn sm" data-action="speak" data-id="${m.id}" aria-label="Read aloud" title="Read aloud">${icon('speaker', 15)}</button>
        ${isLast ? `<button class="icon-btn sm" data-action="regenerate" aria-label="Regenerate" title="Regenerate">${icon('refresh', 15)}</button>` : ''}
      </div></div>`;
    if (m.pending) el.classList.add('streaming');
    highlightIn(el);
  }
  return el;
}

// Fast path used while streaming.
export function updateMessage(el, m, streaming) {
  const body = el.querySelector('.md');
  if (!body) return;
  body.innerHTML = messageHtml(m);
  el.classList.toggle('streaming', streaming);
  const meta = el.querySelector('.msg-meta');
  if (meta) meta.textContent = metaText(m);
  if (!streaming) highlightIn(el);
}

export function renderWelcome(container, prompts) {
  container.innerHTML = `<div class="welcome">
    <img src="assets/images/logo.svg" alt="" width="56" height="56">
    <h1>How can I help today?</h1>
    <p>Chat with Gemini and Groq models. Automatic fallback keeps answers flowing when a model is busy.</p>
    <div class="welcome-grid">${prompts.map((p) => `<button class="suggest" data-action="suggest" data-prompt="${esc(p.text)}"><strong>${esc(p.title)}</strong><span>${esc(p.text)}</span></button>`).join('')}</div>
  </div>`;
}
