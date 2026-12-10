# Nimbus Chat

A private, browser-based AI chatbot that talks to **Google Gemini** and **Groq** directly from your browser. It has automatic model fallback, custom models, reusable skills (`SKILL.md`), and voice playback. There is no backend and no build step.

## Features

- Streaming chat with safe Markdown, code blocks with syntax highlighting, and copy buttons
- Conversations stored in `localStorage`: search, rename, delete, regenerate, stop generation
- Model selector: individual model, **Auto · Gemini**, **Auto · Groq**, or **Auto · All models**
- Fallback engine that moves to the next model on rate limits, outages, timeouts, or bad keys, and shows which model answered
- Custom models and drag-free priority ordering (Settings → Models / Priority)
- Skills: create, edit, upload `SKILL.md`, import from public GitHub (repo or raw URL; common nested paths tried), activate, export. Uploaded code is never executed
- File attachments in the composer: images (Gemini vision), PDF text extraction (pdf.js), plain text, ZIP list + selective extract (JSZip)
- Drag-and-drop and paste files into the chat box
- PWA: installable app with basic offline shell (manifest + service worker)
- Text-to-speech with Gemini voices or browser voices, with rate and pitch controls
- Dark, light and system themes, responsive layout, keyboard and screen-reader support
- JSON export/import with versioned storage and corrupted-data recovery

## Run locally

ES modules need an HTTP server (opening `index.html` from disk will not work):

```bash
npx netlify dev        # or: npx serve .   or: python3 -m http.server 8888
```

## API configuration

1. Get a Gemini key at <https://aistudio.google.com/apikey> and/or a Groq key at <https://console.groq.com/keys>.
2. Open **Settings → API keys**, paste a key, press **Save**, then **Test**.

Keys stay in your browser's `localStorage` and are sent only to the provider's API. Anyone with access to your browser profile can read them, so use a personal device and prefer restricted keys. Exports exclude keys unless you opt in.

## Project structure

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for details.

```
index.html          entry point
manifest.json       PWA manifest
sw.js               service worker (offline shell)
netlify.toml        static publish config + security headers
assets/css/         main, themes, layout, components, chat, settings, responsive
assets/js/          app, config, state, storage, utils, ui, chat, renderer, files,
                    api, models, fallback, skills, tts, settings
assets/images/      logo.svg
docs/ARCHITECTURE.md
```

## Known limitations

- Keys live client-side by design; a server proxy would be needed to hide them.
- Gemini voice pitch is approximated by resampling, so it also affects speed.
- Syntax highlighting loads highlight.js from a CDN; without network, code is shown unhighlighted.
- Conversation data is limited by browser storage (~5 MB).
