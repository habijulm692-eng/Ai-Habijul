// Text-to-speech: Gemini TTS (PCM -> WAV) or the browser's speechSynthesis, with playback control.

import { state, emit } from './state.js';
import { ENDPOINTS, GEMINI_TTS_MODEL, GEMINI_VOICES, TTS_MAX_CHARS } from './config.js';

let audio = null, objectUrl = null, ctl = null, token = 0;

export function cleanForSpeech(md) {
  return String(md || '')
    .replace(/```[\s\S]*?(```|$)/g, ' (code block omitted). ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*([-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_~|]/g, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function listVoices(provider = state.settings.tts.provider) {
  if (provider === 'browser') {
    return (window.speechSynthesis?.getVoices() || []).map((v) => [v.name, `${v.name} (${v.lang})`]);
  }
  return GEMINI_VOICES;
}

function pcmToWav(b64, sampleRate = 24000) {
  const bin = atob(b64), n = bin.length;
  const buf = new ArrayBuffer(44 + n), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n, true);
  const u8 = new Uint8Array(buf, 44);
  for (let i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
  return new Blob([buf], { type: 'audio/wav' });
}

function setStatus(messageId, status) { emit('tts', { messageId, status }); }

export function stopSpeaking() {
  token++;
  ctl?.abort(); ctl = null;
  if (audio) { audio.pause(); audio.src = ''; audio = null; }
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
  window.speechSynthesis?.cancel();
  setStatus(null, 'idle');
}

async function speakGemini(text, cfg, my, messageId) {
  const key = state.keys.gemini;
  if (!key) throw new Error('Add a Gemini API key to use Gemini voices, or switch to a browser voice in Settings → Voice.');
  ctl = new AbortController();
  const res = await fetch(`${ENDPOINTS.gemini}/models/${GEMINI_TTS_MODEL}:generateContent`, {
    method: 'POST', signal: ctl.signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text }] }],
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: cfg.voice } } } },
    }),
  });
  if (!res.ok) {
    let msg = `Text-to-speech failed (HTTP ${res.status}).`;
    try { msg = (await res.json())?.error?.message || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  const data = (await res.json())?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData?.data;
  if (!data) throw new Error('The voice model returned no audio.');
  if (my !== token) return;
  objectUrl = URL.createObjectURL(pcmToWav(data));
  audio = new Audio(objectUrl);
  // Pitch is approximated by resampling, which also scales speed; rate is applied on top of it.
  audio.preservesPitch = cfg.pitch === 1;
  audio.playbackRate = Math.min(4, Math.max(0.25, cfg.rate * cfg.pitch));
  audio.onended = () => stopSpeaking();
  audio.onerror = () => stopSpeaking();
  setStatus(messageId, 'playing');
  await audio.play();
}

function speakBrowser(text, cfg, messageId) {
  const synth = window.speechSynthesis;
  if (!synth) throw new Error('This browser does not support speech synthesis.');
  const u = new SpeechSynthesisUtterance(text);
  u.rate = cfg.rate; u.pitch = cfg.pitch;
  const v = synth.getVoices().find((x) => x.name === cfg.voice);
  if (v) u.voice = v;
  u.onend = () => stopSpeaking();
  u.onerror = () => stopSpeaking();
  setStatus(messageId, 'playing');
  synth.speak(u);
}

// Speaks text. Calling again for the same message toggles playback off.
export async function speak(markdown, messageId = null) {
  stopSpeaking();
  const text = cleanForSpeech(markdown).slice(0, TTS_MAX_CHARS);
  if (!text) return;
  const cfg = state.settings.tts, my = token;
  setStatus(messageId, 'loading');
  try {
    if (cfg.provider === 'browser') speakBrowser(text, cfg, messageId);
    else await speakGemini(text, cfg, my, messageId);
  } catch (e) {
    if (e.name !== 'AbortError') { setStatus(null, 'idle'); throw e; }
  }
}
