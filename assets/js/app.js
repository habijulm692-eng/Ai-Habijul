// Application controller: startup, wiring, lifecycle.

import { state, on, activeConversation } from './state.js';
import { loadAll, saveSettings } from './storage.js';
import { initUI, toast, toggleSidebar, applyTheme, autoGrow } from './ui.js';
import { initModelSelector } from './models.js';
import { initSkillSelect } from './skills.js';
import { initChat, newConversation, sendMessage, stopGeneration, handleMessageClick, handleSidebarClick, setSearch, addFiles, addWebsite, addGithubSkill, addCrawl } from './chat.js';
import { openSettings } from './settings.js';
import { $, formatError } from './utils.js';
import { openModal } from './ui.js';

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

  $('#newChatBtn').addEventListener('click', () => { newConversation(); if (window.innerWidth <= 900) toggleSidebar(false); });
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
  $('#attachBtn').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', async (e) => {
    try { await addFiles(e.target.files); } catch (err) { toast(formatError(err), { type: 'error' }); }
    e.target.value = '';
  });
  const composer = $('#composer');
  ['dragenter', 'dragover'].forEach((type) => composer.addEventListener(type, (e) => {
    e.preventDefault();
    composer.classList.add('drag-active');
  }));
  ['dragleave', 'drop'].forEach((type) => composer.addEventListener(type, (e) => {
    e.preventDefault();
    if (type === 'drop') {
      addFiles(e.dataTransfer.files).catch((err) => toast(formatError(err), { type: 'error' }));
    }
    composer.classList.remove('drag-active');
  }));
  document.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    addFiles(files).catch((err) => toast(formatError(err), { type: 'error' }));
  });
  $('#websiteBtn').addEventListener('click', () => {
    const m = openModal({
      title: 'Read a website',
      body: '<form class="stack" id="websiteForm"><label class="field"><span>Website URL</span><input class="input" name="url" type="url" placeholder="https://example.com" required autofocus></label><label class="check"><input type="checkbox" name="crawl"> Crawl same-domain pages (up to 6 pages)</label><div class="dialog-actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn btn-primary">Add website</button></div></form>',
    });
    $('[data-cancel]', m.body).addEventListener('click', () => m.close());
    $('form', m.body).addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const url = fd.get('url');
      const crawl = fd.has('crawl');
      m.close();
      try { await (crawl ? addCrawl(url, 1) : addWebsite(url)); } catch (err) { toast(formatError(err), { type: 'error' }); }
    });
  });
  $('#githubSkillBtn').addEventListener('click', () => {
    const m = openModal({
      title: 'Download GitHub skill',
      body: '<form class="stack" id="githubSkillForm"><label class="field"><span>GitHub repository or SKILL.md URL</span><input class="input" name="url" type="url" placeholder="https://github.com/user/repo" required autofocus></label><p class="hint">Only SKILL.md text is imported. JavaScript and executable code are never run.</p><div class="dialog-actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn btn-primary">Download skill</button></div></form>',
    });
    $('[data-cancel]', m.body).addEventListener('click', () => m.close());
    $('form', m.body).addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = new FormData(e.target).get('url');
      m.close();
      try { await addGithubSkill(url); } catch (err) { toast(formatError(err), { type: 'error' }); }
    });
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
    if (mod && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); newConversation(); }
    if (mod && e.key === ',') { e.preventDefault(); openSettings(); }
  });

  window.addEventListener('storage-error', () => toast('Storage is full or unavailable — recent changes may not be saved. Export your data from Settings → Data.', { type: 'error', duration: 8000 }));
  window.addEventListener('unhandledrejection', (e) => console.error('Unhandled rejection', e.reason));
  window.addEventListener('beforeunload', () => saveSettings(state.settings));
  if (!activeConversation()) input.focus();

  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $('#installPwaBtn').hidden = false;
  });
  $('#installPwaBtn').addEventListener('click', async () => {
    if (!deferredInstallPrompt) { toast('Use your browser menu and choose Install or Add to Home Screen.', { type: 'info' }); return; }
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    $('#installPwaBtn').hidden = true;
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('[pwa] service worker failed', e));
}

try {
  init();
} catch (e) {
  console.error(e);
  document.body.innerHTML = `<main style="max-width:36rem;margin:4rem auto;padding:1rem;font-family:system-ui;color:#e8eaf2"><h1>Nimbus Chat couldn't start</h1><p>${String(e.message).replace(/</g, '&lt;')}</p><p>Try reloading. If it keeps happening, clear this site's storage.</p></main>`;
}
