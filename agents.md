# AGENTS.md

Nimbus Chat: a static, no-build AI chatbot (Gemini + Groq) using native ES modules.

- Start with `docs/ARCHITECTURE.md` for the module map and dependency rules.
- **Hard limit: 60 project files** (currently 28). Extend an existing module before adding a file.
- Entry: `index.html` → `assets/js/app.js`. Styles are split across 7 files in `assets/css/`.
- State lives in `assets/js/state.js`; modules talk via `on`/`emit`. Persist through `storage.js` only.
- Never use `innerHTML` with unescaped text: use `escapeHtml` or `renderMarkdown`.
- Do not execute uploaded skill content. Extensions are registered in `skills.js` only.
- Keep `settings.js` from importing `chat.js` (would create a cycle).
- Don't run a build; there is none. Serve statically (`netlify dev`).
