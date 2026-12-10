// UI controller: sidebar, dropdowns, modals, dialogs, toasts, theme.

import { state } from './state.js';
import { $, $$, escapeHtml, icon, uid } from './utils.js';

const MOBILE = 900;
const modals = [];

export function initUI() {
  $$('[data-icon]').forEach((el) => { el.innerHTML = icon(el.dataset.icon, el.classList.contains('send-btn') ? 20 : 18) + el.innerHTML; });
  $('#backdrop').addEventListener('click', () => toggleSidebar(false));
  $('#sidebarClose').addEventListener('click', () => toggleSidebar(false));
  document.addEventListener('keydown', (e) => {
    const top = modals[modals.length - 1];
    if (e.key === 'Escape' && top) { e.preventDefault(); top.close(); }
    if (e.key === 'Tab' && top) trapFocus(e, top.el);
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(state.settings.theme));
}

function trapFocus(e, root) {
  const f = $$('a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])', root).filter((x) => x.offsetParent);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

// --- Sidebar --------------------------------------------------------------
export function toggleSidebar(force) {
  const mobile = window.innerWidth <= MOBILE;
  const cls = mobile ? 'sidebar-open' : 'sidebar-collapsed';
  const open = mobile ? document.body.classList.contains(cls) : !document.body.classList.contains(cls);
  const next = force === undefined ? !open : force;
  document.body.classList.toggle(cls, mobile ? next : !next);
  $('#menuBtn').setAttribute('aria-expanded', String(next));
}

// --- Theme ----------------------------------------------------------------
export function applyTheme(pref) {
  const dark = pref === 'system' ? window.matchMedia('(prefers-color-scheme: dark)').matches : pref !== 'light';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0d0f14' : '#f6f7fb');
  const btn = $('#themeBtn');
  if (btn) btn.innerHTML = icon(dark ? 'sun' : 'moon');
  return dark ? 'dark' : 'light';
}

// --- Dropdown ---------------------------------------------------------------
export function bindDropdown(btn, menu) {
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  const open = () => { menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); (menu.querySelector('[aria-selected="true"]') || menu.querySelector('button'))?.focus(); };
  btn.addEventListener('click', () => (menu.hidden ? open() : close()));
  document.addEventListener('mousedown', (e) => { if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) close(); });
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); btn.focus(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = $$('button', menu), i = items.indexOf(document.activeElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    }
  });
  return { open, close };
}

// --- Modals & dialogs ---------------------------------------------------------
export function openModal({ title, body = '', className = '', onClose }) {
  const prev = document.activeElement;
  const id = uid('m');
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `<div class="modal ${className}" role="dialog" aria-modal="true" aria-labelledby="${id}" tabindex="-1">
    <header class="modal-head"><h2 id="${id}">${escapeHtml(title)}</h2><button class="icon-btn" data-close aria-label="Close">${icon('x')}</button></header>
    <div class="modal-body"></div></div>`;
  const bodyEl = $('.modal-body', backdrop);
  if (typeof body === 'string') bodyEl.innerHTML = body; else bodyEl.append(body);
  let closed = false;
  const api = {
    el: backdrop, body: bodyEl,
    close(result) {
      if (closed) return;
      closed = true;
      modals.splice(modals.indexOf(api), 1);
      backdrop.classList.add('closing');
      setTimeout(() => backdrop.remove(), 150);
      prev?.focus?.();
      onClose?.(result);
    },
  };
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) api.close(); });
  $('[data-close]', backdrop).addEventListener('click', () => api.close());
  document.body.append(backdrop);
  modals.push(api);
  requestAnimationFrame(() => ($('[autofocus],input,textarea,select', bodyEl) || $('.modal', backdrop)).focus?.());
  return api;
}

export function confirmDialog({ title = 'Are you sure?', message = '', confirmText = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    const m = openModal({
      title, className: 'dialog-sm', onClose: (r) => resolve(r === true),
      body: `<p>${escapeHtml(message)}</p><div class="dialog-actions"><button class="btn" data-r="0">Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-r="1" autofocus>${escapeHtml(confirmText)}</button></div>`,
    });
    m.body.addEventListener('click', (e) => { const b = e.target.closest('[data-r]'); if (b) m.close(b.dataset.r === '1'); });
  });
}

export function promptDialog({ title = 'Enter a value', label = '', value = '', confirmText = 'Save' } = {}) {
  return new Promise((resolve) => {
    const m = openModal({
      title, className: 'dialog-sm', onClose: (r) => resolve(typeof r === 'string' ? r : null),
      body: `<form class="stack"><label class="field"><span>${escapeHtml(label)}</span><input class="input" name="v" value="${escapeHtml(value)}" maxlength="120" autofocus></label>
      <div class="dialog-actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn btn-primary">${escapeHtml(confirmText)}</button></div></form>`,
    });
    $('[data-cancel]', m.body).addEventListener('click', () => m.close());
    $('form', m.body).addEventListener('submit', (e) => { e.preventDefault(); m.close(new FormData(e.target).get('v').trim()); });
  });
}

// --- Toasts -------------------------------------------------------------------
export function toast(message, { type = 'info', duration = 4000, action } = {}) {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span>${escapeHtml(message)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-action'; b.textContent = action.label;
    b.addEventListener('click', () => { action.run(); el.remove(); });
    el.append(b);
  }
  box.append(el);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 200); }, duration);
}

export function autoGrow(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 220) + 'px';
}
