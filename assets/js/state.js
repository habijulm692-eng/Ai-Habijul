// Application state and a tiny event bus. Mutate state, then emit an event.

export const state = {
  conversations: [],
  activeId: null,
  settings: {},
  keys: { gemini: '', groq: '' },
  models: [],
  priority: [],
  skills: [],
  generating: false,
  abort: null,
};

const listeners = new Map();

export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
  return () => listeners.get(evt).delete(fn);
}

export function emit(evt, data) {
  listeners.get(evt)?.forEach((fn) => {
    try { fn(data); } catch (e) { console.error(`[state] listener for "${evt}" failed`, e); }
  });
}

export const activeConversation = () => state.conversations.find((c) => c.id === state.activeId) || null;
export const findModel = (id) => state.models.find((m) => m.id === id);
