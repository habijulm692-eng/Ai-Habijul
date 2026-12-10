// Provider integrations (Gemini, Groq): request formatting, SSE streaming, error normalization.

import { ENDPOINTS, FALLBACK } from './config.js';

export class ApiError extends Error {
  constructor(message, { status = 0, provider = '', kind = '', retryAfter = 0 } = {}) {
    super(message);
    this.name = 'ApiError';
    Object.assign(this, { status, provider, kind, retryAfter });
  }
}

async function errorFromResponse(res, provider) {
  let msg = `${provider} returned HTTP ${res.status}`;
  try {
    const j = await res.json();
    const m = j?.error?.message || j?.message;
    if (m) msg = String(m).slice(0, 300);
  } catch { /* body not JSON */ }
  const retryAfter = Number(res.headers.get('retry-after')) || 0;
  return new ApiError(msg, { status: res.status, provider, retryAfter });
}

// Reads an SSE response and yields the parsed JSON payload of every `data:` line.
async function* sseJson(res, touch) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    touch();
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try { yield JSON.parse(data); } catch { /* ignore partial/keep-alive */ }
    }
  }
}

// --- Provider: Gemini ---------------------------------------------------
const gemini = {
  label: 'Gemini',
  request({ model, apiKey, messages, system, temperature }) {
    return {
      url: `${ENDPOINTS.gemini}/models/${encodeURIComponent(model.modelId)}:streamGenerateContent?alt=sse`,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: {
        contents: messages.map((m) => {
          const parts = [{ text: m.content }];
          (m.attachments || []).filter((a) => /^data:image\//.test(a.dataUrl || '')).forEach((a) => {
            const match = String(a.dataUrl).match(/^data:(image\/[^;]+);base64,(.+)$/);
            if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
          });
          return { role: m.role === 'assistant' ? 'model' : 'user', parts };
        }),
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        generationConfig: { temperature },
      },
    };
  },
  extract(json) {
    if (json.promptFeedback?.blockReason) throw new ApiError(`Blocked by Gemini: ${json.promptFeedback.blockReason}`, { status: 400, provider: 'gemini', kind: 'blocked' });
    const cand = json.candidates?.[0];
    return (cand?.content?.parts || []).map((p) => p.text || '').join('');
  },
  testUrl: `${ENDPOINTS.gemini}/models?pageSize=1`,
  testHeaders: (k) => ({ 'x-goog-api-key': k }),
};

// --- Provider: Groq (OpenAI-compatible) ----------------------------------
const groq = {
  label: 'Groq',
  request({ model, apiKey, messages, system, temperature }) {
    return {
      url: `${ENDPOINTS.groq}/chat/completions`,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: {
        model: model.modelId, stream: true, temperature,
        messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages.map((m) => {
          const images = (m.attachments || []).filter((a) => /^data:image\//.test(a.dataUrl || '')).map((a) => ({
            type: 'image_url', image_url: { url: a.dataUrl },
          }));
          if (!images.length) return { role: m.role, content: m.content };
          return { role: m.role, content: [{ type: 'text', text: m.content }, ...images] };
        })],
      },
    };
  },
  extract: (json) => json.choices?.[0]?.delta?.content || '',
  testUrl: `${ENDPOINTS.groq}/models`,
  testHeaders: (k) => ({ Authorization: `Bearer ${k}` }),
};

export const PROVIDERS = { gemini, groq };

// Streams text chunks. Throws ApiError (or an AbortError when the caller aborts).
export async function* streamChat({ model, apiKey, messages, system, temperature = 0.7, signal }) {
  const p = PROVIDERS[model.provider];
  if (!p) throw new ApiError(`Unknown provider "${model.provider}"`, { kind: 'bad_request' });
  const ctl = new AbortController();
  let timedOut = false, timer;
  const touch = () => { clearTimeout(timer); timer = setTimeout(() => { timedOut = true; ctl.abort(); }, FALLBACK.timeoutMs); };
  const onAbort = () => ctl.abort();
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  signal?.addEventListener('abort', onAbort);
  try {
    touch();
    const req = p.request({ model, apiKey, messages, system, temperature });
    let res;
    try {
      res = await fetch(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify(req.body), signal: ctl.signal });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new ApiError('Network error — could not reach ' + p.label, { provider: model.provider, kind: 'network' });
    }
    if (!res.ok) throw await errorFromResponse(res, p.label);
    for await (const json of sseJson(res, touch)) {
      const text = p.extract(json);
      if (text) yield text;
    }
  } catch (e) {
    if (e.name === 'AbortError' && timedOut) throw new ApiError(`${p.label} timed out`, { provider: model.provider, kind: 'timeout' });
    if (e.name === 'TypeError') throw new ApiError('Network error — connection lost', { provider: model.provider, kind: 'network' });
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

// Lightweight key check against the provider's model-list endpoint.
export async function testKey(provider, apiKey) {
  const p = PROVIDERS[provider];
  let res;
  try { res = await fetch(p.testUrl, { headers: p.testHeaders(apiKey) }); } catch {
    throw new ApiError('Network error — could not reach ' + p.label, { provider, kind: 'network' });
  }
  if (!res.ok) throw await errorFromResponse(res, p.label);
  return true;
}
