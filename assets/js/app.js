// Application controller: startup, wiring, lifecycle.

import { state, on, activeConversation } from './state.js';
import { loadAll, saveSettings } from './storage.js';
import { initUI, toast, toggleSidebar, applyTheme, autoGrow } from './ui.js';
import { initModelSelector } from './models.js';
import { initSkillSelect } from './skills.js';
import { initChat, newConversation, sendMessage, stopGeneration, handleMessageClick, handleSidebarClick, setSearch, addFiles, clearAttachments } from './chat.js';
import { openSettings } from './settings.js';
import { $, icon } from './utils.js';

function init() {
  Object.assign(state, loadAll());
  const last = state.settings.lastConversationId;
  state.activeId = state.conversations.some((c) => c.id === last) ? last : state.conversations[0]?.id || null;

  initUI();
  applyTheme(state.settings.theme);
  initModelSelector();
  initSkillSelect();
  initChat();
  wire();
}

function wire() {
  const input = $('#input');
  const fileInput = $('#fileInput');
  const attachBtn = $('#attachBtn');
  const overlay = $('#dropOverlay');

  $('#newChatBtn').addEventListener('click', () => { newConversation(); clearAttachments(); if (window.innerWidth <= 900) toggleSidebar(false); });
  $('#menuBtn').addEventListener('click', () => toggleSidebar());
  $('#settingsBtn').addEventListener('click', () => openSettings());
  $('#settingsBtn2').addEventListener('click', () => openSettings());
  $('#themeBtn').addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    state.settings.theme = dark ? 'light' : 'dark';
    applyTheme(state.settings.theme);
    saveSettings(state.settings);
  });
  $('#searchInput').addEventListener('input', (e) => setSearch(e.target.value));
  $('#convList').addEventListener('click', handleSidebarClick);
  $('#messages').addEventListener('click', handleMessageClick);
  $('#stopBtn').addEventListener('click', stopGeneration);

  if (attachBtn) {
    if (!attachBtn.querySelector('svg')) attachBtn.innerHTML = icon('upload', 18);
    attachBtn.addEventListener('click', () => fileInput?.click());
  }
  fileInput?.addEventListener('change', () => {
    if (fileInput.files?.length) addFiles(fileInput.files);
    fileInput.value = '';
  });

  // Drag & drop
  let dragDepth = 0;
  const showDrop = (on) => { if (overlay) overlay.hidden = !on; };
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; showDrop(true); });
  window.addEventListener('dragleave', (e) => { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) showDrop(false); });
  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    showDrop(false);
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
  });

  // Paste images / files
  input.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const it of items) {
      if (it.kind === 'file') {
        const f = it.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  });

  $('#composer').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (await sendMessage(input.value)) { input.value = ''; autoGrow(input); }
  });
  input.addEventListener('input', () => autoGrow(input));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#composer').requestSubmit(); }
  });

  on('generating', () => {
    $('#sendBtn').hidden = state.generating;
    $('#stopBtn').hidden = !state.generating;
    $('#composer').classList.toggle('busy', state.generating);
  });

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); newConversation(); clearAttachments(); }
    if (mod && e.key === ',') { e.preventDefault(); openSettings(); }
  });

  window.addEventListener('storage-error', () => toast('Storage is full or unavailable — recent changes may not be saved. Export your data from Settings → Data.', { type: 'error', duration: 8000 }));
  window.addEventListener('unhandledrejection', (e) => console.error('Unhandled rejection', e.reason));
  window.addEventListener('beforeunload', () => saveSettings(state.settings));
  if (!activeConversation()) input.focus();
}

try {
  init();
} catch (e) {
  console.error(e);
  document.body.innerHTML = `<main style="max-width:36rem;margin:4rem auto;padding:1rem;font-family:system-ui;color:#e8eaf2"><h1>Nimbus Chat couldn't start</h1><p>${String(e.message).replace(/</g, '&lt;')}</p><p>Try reloading. If it keeps happening, clear this site's storage.</p></main>`;
}
