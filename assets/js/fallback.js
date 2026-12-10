// Automatic fallback engine. UI-independent: classifies errors, retries, and walks the candidate list.

import { FALLBACK } from './config.js';
import { streamChat } from './api.js';
import { sleep } from './utils.js';

const LABELS = {
  auth: 'Invalid API key', rate_limit: 'Rate limited', quota: 'Quota exceeded', timeout: 'Timed out', network: 'Network error',
  server: 'Provider error', not_found: 'Model unavailable', bad_request: 'Request rejected', blocked: 'Blocked by safety filter',
  empty: 'Empty response', no_key: 'No API key', unknown: 'Unexpected error',
};

// Returns { type, label, retryable, skipProvider }.
export function classifyError(err) {
  if (err?.name === 'AbortError') return { type: 'aborted', label: 'Stopped', retryable: false, skipProvider: false };
  const s = err?.status || 0;
  let type = err?.kind || 'unknown';
  if (!err?.kind || err.kind === 'unknown') {
    if (s === 401 || s === 403) type = 'auth';
    else if (s === 429) type = /quota|billing/i.test(err.message) ? 'quota' : 'rate_limit';
    else if (s === 404) type = 'not_found';
    else if (s >= 500) type = 'server';
    else if (s >= 400) type = 'bad_request';
  }
  if (!LABELS[type]) type = 'unknown';
  return {
    type, label: LABELS[type],
    retryable: ['server', 'network', 'timeout', 'empty'].includes(type) || (type === 'rate_limit' && err.retryAfter > 0 && err.retryAfter <= 3),
    skipProvider: type === 'auth' || type === 'no_key',
  };
}

export const describeFailures = (failures) =>
  failures.map((f) => `${f.model.name}: ${f.label}${f.detail ? ` — ${f.detail}` : ''}`);

/**
 * Tries each candidate in order until one produces a response.
 * onAttempt({ model, failures }) fires before each try so the UI can reset partial output.
 * Resolves { model, text, failures } or rejects with an Error whose `.failures` lists every failure.
 */
export async function runWithFallback({ candidates, keys, messages, system, temperature, signal, onChunk, onAttempt }) {
  const failures = [];
  const deadProviders = new Set();
  let attempts = 0;

  for (const model of candidates) {
    if (deadProviders.has(model.provider)) continue;
    if (!keys[model.provider]) {
      failures.push({ model, type: 'no_key', label: LABELS.no_key });
      deadProviders.add(model.provider);
      continue;
    }
    for (let retry = 0; retry <= FALLBACK.retriesPerModel; retry++) {
      if (attempts >= FALLBACK.maxAttempts) break;
      attempts++;
      onAttempt?.({ model, failures: [...failures] });
      let text = '';
      try {
        for await (const chunk of streamChat({ model, apiKey: keys[model.provider], messages, system, temperature, signal })) {
          text += chunk;
          onChunk?.(chunk);
        }
        if (!text.trim()) { const e = new Error('The model returned an empty response.'); e.kind = 'empty'; throw e; }
        return { model, text, failures };
      } catch (err) {
        const c = classifyError(err);
        if (c.type === 'aborted') throw err;
        failures.push({ model, type: c.type, label: c.label, detail: String(err.message || '').slice(0, 160) });
        if (c.skipProvider) { deadProviders.add(model.provider); break; }
        if (c.retryable && retry < FALLBACK.retriesPerModel) { await sleep(FALLBACK.backoffMs * (retry + 1)); continue; }
        break;
      }
    }
    if (attempts >= FALLBACK.maxAttempts) break;
  }

  const err = new Error(failures.length ? 'All models failed.' : 'No models are available.');
  err.name = 'FallbackExhausted';
  err.failures = failures;
  throw err;
}
