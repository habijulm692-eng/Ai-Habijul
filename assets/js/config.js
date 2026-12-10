// Central configuration: constants, defaults, storage keys, examples.

export const APP = { id: 'nimbus-chat', name: 'Nimbus Chat', schema: 1 };

export const STORAGE_KEYS = {
  conversations: 'nimbus.conversations',
  settings: 'nimbus.settings',
  keys: 'nimbus.keys',
  models: 'nimbus.models',
  priority: 'nimbus.priority',
  skills: 'nimbus.skills',
  meta: 'nimbus.meta',
};

export const ENDPOINTS = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  groq: 'https://api.groq.com/openai/v1',
};

export const PROVIDER_META = {
  gemini: { label: 'Google Gemini', keyUrl: 'https://aistudio.google.com/apikey', placeholder: 'AIza…' },
  groq: { label: 'Groq', keyUrl: 'https://console.groq.com/keys', placeholder: 'gsk_…' },
};

export const DEFAULT_MODELS = [
  { id: 'gemini-2-5-flash', name: 'Gemini 2.5 Flash', provider: 'gemini', modelId: 'gemini-2.5-flash', enabled: true, builtin: true },
  { id: 'gemini-2-5-flash-lite', name: 'Gemini 2.5 Flash-Lite', provider: 'gemini', modelId: 'gemini-2.5-flash-lite', enabled: true, builtin: true },
  { id: 'gemini-2-5-pro', name: 'Gemini 2.5 Pro', provider: 'gemini', modelId: 'gemini-2.5-pro', enabled: true, builtin: true },
  { id: 'groq-llama-3-3-70b', name: 'Llama 3.3 70B', provider: 'groq', modelId: 'llama-3.3-70b-versatile', enabled: true, builtin: true },
  { id: 'groq-gpt-oss-120b', name: 'GPT-OSS 120B', provider: 'groq', modelId: 'openai/gpt-oss-120b', enabled: true, builtin: true },
  { id: 'groq-llama-3-1-8b', name: 'Llama 3.1 8B Instant', provider: 'groq', modelId: 'llama-3.1-8b-instant', enabled: true, builtin: true },
];

export const MODEL_EXAMPLES = {
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  groq: ['llama-3.3-70b-versatile', 'openai/gpt-oss-20b', 'qwen/qwen3-32b'],
};

export const DEFAULT_SYSTEM_PROMPT =
  'You are Nimbus, a helpful, accurate and concise AI assistant. Use Markdown for structure and fenced code blocks (with a language tag) for code.';

export const DEFAULT_SETTINGS = {
  theme: 'dark', // dark | light | system
  selection: 'auto-all', // auto-all | auto-gemini | auto-groq | model:<id>
  temperature: 0.7,
  contextMessages: 30,
  systemPrompt: DEFAULT_SYSTEM_PROMPT,
  activeSkill: null,
  lastConversationId: null,
  tts: { provider: 'gemini', voice: 'Kore', rate: 1, pitch: 1, autoSpeak: false },
};

export const FALLBACK = {
  maxAttempts: 6, // total request attempts across all models
  retriesPerModel: 1, // extra tries on transient failures
  backoffMs: 700,
  timeoutMs: 45000, // idle timeout while waiting on a provider
};

export const GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts';
export const TTS_MAX_CHARS = 4000;

export const GEMINI_VOICES = [
  ['Kore', 'Kore — firm'], ['Puck', 'Puck — upbeat'], ['Charon', 'Charon — informative'],
  ['Zephyr', 'Zephyr — bright'], ['Aoede', 'Aoede — breezy'], ['Fenrir', 'Fenrir — excitable'],
  ['Leda', 'Leda — youthful'], ['Orus', 'Orus — firm'], ['Callirrhoe', 'Callirrhoe — easy-going'],
  ['Sulafat', 'Sulafat — warm'],
];

// Permissions an uploaded skill may be granted for built-in (first-party) extensions.
export const EXTENSION_PERMISSIONS = ['context:datetime', 'context:locale'];

export const SUGGESTED_PROMPTS = [
  { title: 'Explain simply', text: 'Explain how HTTPS works to a curious 12-year-old.' },
  { title: 'Write code', text: 'Write a JavaScript debounce function with a short explanation and a usage example.' },
  { title: 'Plan something', text: 'Plan a 3-day vegetarian food trip to Lisbon with a rough daily budget.' },
  { title: 'Compare', text: 'Compare SQL and NoSQL databases in a table and say when to pick each.' },
];

export const DEFAULT_SKILLS = [
  {
    id: 'skill_code_reviewer', name: 'Code Reviewer',
    description: 'Reviews code for bugs, clarity and security.',
    instructions: 'Act as a senior code reviewer. List concrete issues ordered by severity, explain why each matters, and show a corrected snippet. Be direct and skip praise filler.',
    extensions: [], permissions: [], source: 'built-in',
  },
  {
    id: 'skill_plain_english', name: 'Plain-English Explainer',
    description: 'Explains complex topics with simple language and analogies.',
    instructions: 'Explain ideas in plain language with a concrete analogy first, then the precise detail. Avoid jargon unless you define it.',
    extensions: ['current-datetime'], permissions: ['context:datetime'], source: 'built-in',
  },
];
