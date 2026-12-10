# Architecture

Nimbus Chat is a static site: `index.html` loads seven stylesheets and one ES-module entry (`assets/js/app.js`). There is no bundler and no server.

## Module map and dependencies

```
app.js ─┬─ storage.js ── config.js, utils.js
        ├─ ui.js ─────── state.js, utils.js
        ├─ models.js ─── state, storage, config, ui, utils
        ├─ skills.js ─── state, storage, config, utils
        ├─ chat.js ───┬─ renderer.js ── utils
        │             ├─ fallback.js ── api.js ── config
        │             ├─ models, skills, tts, ui
        │             └─ settings.js ── (all feature modules, ui, storage)
        └─ settings.js
```

No cycles: `settings.js` never imports `chat.js`. Modules communicate through the event bus in `state.js` (`on`/`emit`), with events `conversations`, `active`, `models`, `skills`, `settings`, `generating`, `tts`.

| File | Responsibility |
| --- | --- |
| `config.js` | Endpoints, default models/settings/skills, storage keys, fallback policy |
| `state.js` | The single `state` object and the event bus |
| `storage.js` | Versioned localStorage, validation, migration, corrupted-data recovery, export/import |
| `utils.js` | IDs, DOM helpers, escaping, debounce, file helpers, icon set |
| `ui.js` | Sidebar, dropdowns, modals, confirm/prompt dialogs, toasts, theme |
| `chat.js` | Conversations, sending, streaming, stop, regenerate, search, message actions |
| `renderer.js` | Escaping Markdown renderer, code blocks, message/welcome rendering |
| `api.js` | Gemini and Groq request formatting, SSE parsing, timeout and abort handling |
| `models.js` | Model CRUD, priority, selection modes, header selector |
| `fallback.js` | Error classification, retry policy, candidate walking |
| `skills.js` | SKILL.md parsing, CRUD, activation, export, GitHub import, extension registry |
| `files.js` | Chat attachments: images (base64), PDF text (pdf.js), ZIP list/selective extract (JSZip), text |
| `tts.js` | Gemini TTS (PCM→WAV) and browser speech, playback control |
| `settings.js` | Settings modal with all tabs |

## Key decisions

- **Safe rendering.** `renderer.js` escapes every string before adding markup. Links are limited to `http(s)`, so model output cannot inject HTML or scripts. A Content-Security-Policy in `netlify.toml` backs this up.
- **Fallback is UI-independent.** `runWithFallback` takes callbacks and returns the model that actually answered, plus a list of failures. Invalid keys disable the whole provider for that request; rate limits move on immediately; transient errors retry once.
- **Individual model = no fallback.** Only Auto modes fall back.
- **Skills are data.** An uploaded skill contributes text only. Extensions are first-party code registered in `skills.js`; a skill may use one only if it declares the permission *and* the app allow-lists it.
- **Keys are separate.** API keys use their own storage key so exports can omit them.
- **CSS grouping.** Seven files by concern; themes are driven by `data-theme` on `<html>`.
