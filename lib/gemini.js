'use strict';

/**
 * Gemini client, with per-model fallback.
 *
 * Endpoint and body shape were verified against live calls:
 *   POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
 *   header: x-goog-api-key
 *   body:   { systemInstruction, contents: [ { role, parts: [ { text } ] } ] }
 *
 * Images are sent directly to that same endpoint as `inlineData` parts on the
 * final user turn — the bytes fetched by lib/image.js go straight into the
 * multimodal request, with no separate description/vision call. The system
 * prompt can be supplied as a function so image instructions are dropped when
 * a particular model turns out not to accept images.
 *
 * Two things this handles that a naive single-model client does not:
 *
 * 1. Model retirement. Google removes models; a pinned name then returns 404
 *    with a message naming the replacement, so failures are self-describing.
 *
 * 2. Per-model quota. Quota is enforced PER MODEL, not per key. A key can have
 *    gemini-3.8-flash exhausted while gemini-3.5-flash has plenty of room,
 *    which looks exactly like a dead key but is not. Trying the next model
 *    turns a hard failure into a working request. This was found the hard way:
 *    the primary model was quota-blocked while a fallback had headroom.
 */

/**
 * Tried in order until one succeeds.
 *
 * Every name here was verified against the live API with this project's key,
 * rather than guessed. Two that were expected to work did not:
 * gemini-2.5-flash and gemini-2.5-flash-lite return 404 (retired for new
 * accounts), and a dead name in this list would surface as a misleading final
 * error. gemini-3.7-flash returned 503 at the time of checking, so it is left
 * out as well.
 *
 * Order is fastest-and-cheapest first. Pro models are deliberately absent:
 * they cost more per call and are slower, which is the opposite of what a chat
 * widget wants.
 *
 * Quota is enforced PER MODEL, so a longer chain means a higher daily ceiling
 * (20 requests/day each on the free tier). Override with GEMINI_MODEL.
 */
const MODELS = (process.env.GEMINI_MODEL || [
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
].join(','))
  .split(',')
  .map((m) => m.trim())
  .filter(Boolean);

const MODEL = MODELS[0];
const API_HOST = 'https://generativelanguage.googleapis.com';
const TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS || 45_000);

// Retrying a model that just returned 429 wastes the request and adds latency,
// which is exactly what a quota error does not need. One retry covers a brief
// 503; a persistent 429 should move on to the next model immediately.
const MAX_RETRIES = Number(process.env.GEMINI_MAX_RETRIES ?? 1);

const BACKOFF_MS = [750];
const TRANSIENT = new Set([408, 429, 500, 502, 503, 504]);

/**
 * Models that recently returned 429 are skipped for a cool-off period.
 *
 * Quota windows are per model and reset over time, so the same exhausted model
 * would otherwise be retried on every request for the next minute, adding
 * latency to a call that was always going to fail. This is what keeps a
 * chatty demo responsive on a free tier.
 */
const QUOTA_COOLDOWN_MS = 60_000;
const quotaCooldown = new Map();

function isCoolingOff(model) {
  const until = quotaCooldown.get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    quotaCooldown.delete(model);
    return false;
  }
  return true;
}

function noteCooldown(model) {
  quotaCooldown.set(model, Date.now() + QUOTA_COOLDOWN_MS);
}

function apiKey() {
  // Quote characters can survive a copy/paste from the .env.example template,
  // and an empty or placeholder value must count as "no key" so the server
  // falls back instead of calling the API with garbage.
  const raw = (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '').trim();
  if (!raw || /^your[-_]|^<.*>$|^replace/i.test(raw)) return '';
  return raw;
}

function hasKey() {
  return apiKey().length > 0;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Convert {role, content} history to Gemini's shape. The assistant role is
 * called "model", and the conversation must start with a user turn.
 *
 * Consecutive same-role turns are merged because Gemini rejects some
 * alternations that are legal elsewhere.
 */
function toGeminiContents(history, userMessage, images) {
  const turns = [];
  const push = (role, text) => {
    const value = String(text || '').trim();
    if (!value) return;
    const geminiRole = role === 'assistant' ? 'model' : 'user';
    const last = turns[turns.length - 1];
    if (last && last.role === geminiRole) {
      last.parts[0].text += `\n\n${value}`;
    } else {
      turns.push({ role: geminiRole, parts: [{ text: value }] });
    }
  };

  for (const msg of history) {
    if (msg && (msg.role === 'user' || msg.role === 'assistant')) push(msg.role, msg.content);
  }
  push('user', userMessage);

  // Attach images to the final user turn as inline data parts.
  if (Array.isArray(images) && images.length) {
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].role === 'user') {
        for (const img of images) {
          if (img && img.base64 && img.mimeType) {
            turns[i].parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } });
          }
        }
        break;
      }
    }
  }

  while (turns.length && turns[0].role !== 'user') turns.shift();
  return turns;
}

/**
 * A 400 that reads like "this model cannot take images".
 *
 * Deliberately narrow: a 400 can mean many things (bad generationConfig, an
 * oversized body, a malformed request), and treating any 4xx as "drop images"
 * would silently lose vision on a model that supports it. Require an explicit
 * image/vision/multimodal signal next to the "unsupported/invalid" wording.
 */
function isImageRejection(err) {
  if (!err || err.status !== 400) return false;
  const message = String(err.message || '');
  if (!/unsupported|not support|invalid|cannot|doesn't accept|no image/i.test(message)) return false;
  return /image|vision|inline[_ ]?data|multimodal|media|blob/i.test(message);
}

/**
 * Resolve the system prompt for a given image mode. Callers may pass either a
 * plain string (the common case) or a function `({ withImages }) => string` so
 * the prompt can drop its image instructions when a model cannot see images.
 */
function resolveSystemPrompt(systemPrompt, withImages) {
  return typeof systemPrompt === 'function' ? systemPrompt({ withImages }) : systemPrompt;
}

async function readError(res) {
  let detail = '';
  try {
    const body = await res.text();
    const parsed = JSON.parse(body);
    detail = parsed?.error?.message || body;
  } catch {
    detail = 'unreadable response body';
  }
  return `Gemini HTTP ${res.status}: ${String(detail).slice(0, 300)}`;
}

/** Call a single model once. Throws with .status and .fatal attached. */
async function callModel(model, key, payload) {
  const url = `${API_HOST}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const err = new Error(await readError(res));
      err.status = res.status;
      throw err;
    }

    const data = await res.json();
    const candidate = data?.candidates?.[0];

    if (candidate?.finishReason === 'SAFETY' || candidate?.finishReason === 'RECITATION') {
      const err = new Error(`Gemini blocked the response: ${candidate.finishReason}`);
      err.fatal = true;
      throw err;
    }

    const text = (candidate?.content?.parts || []).map((p) => p?.text || '').join('').trim();
    if (!text) {
      const err = new Error('Gemini returned an empty response');
      err.fatal = true;
      throw err;
    }
    return text;
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeout = new Error(`Gemini timed out after ${TIMEOUT_MS}ms`);
      timeout.status = 504;
      throw timeout;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Send one turn and return the reply text.
 *
 * Retries each model on transient failures, then moves to the next model.
 */
async function askGemini({ systemPrompt, history, userMessage, onModel, images }) {
  const key = apiKey();
  if (!key) throw new Error('GEMINI_API_KEY is not set');

  if (!toGeminiContents(history, userMessage, []).length) {
    throw new Error('no message content to send');
  }

  const allImages = Array.isArray(images) ? images.filter((i) => i && i.base64 && i.mimeType) : [];
  // Vision support is per model, not per request. Remember which models rejected
  // images so each model gets a fair chance with them, while avoiding an
  // infinite retry loop on the same model.
  const textOnlyModels = new Set();
  let lastError;

  for (const model of MODELS) {
    if (isCoolingOff(model)) {
      console.warn(`[gemini] ${model} in quota cool-off, skipping`);
      lastError = lastError || new Error(`${model} is in quota cool-off`);
      continue;
    }

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      const withImages = allImages.length > 0 && !textOnlyModels.has(model);
      const useImages = withImages ? allImages : [];
      const payload = {
        systemInstruction: { parts: [{ text: resolveSystemPrompt(systemPrompt, withImages) }] },
        contents: toGeminiContents(history, userMessage, useImages),
        generationConfig: { temperature: 0.3, maxOutputTokens: 1024 },
      };
      try {
        const text = await callModel(model, key, payload);
        if (model !== MODEL) console.warn(`[gemini] served by fallback model ${model}`);
        if (typeof onModel === 'function') onModel(model, { fallback: model !== MODEL, withImages });
        return text;
      } catch (err) {
        lastError = err;
        // Some models cannot accept images: retry THIS model once text-only,
        // with a prompt that no longer promises any images. Other models still
        // get the images — their vision support is independent.
        if (withImages && isImageRejection(err)) {
          textOnlyModels.add(model);
          console.warn(`[gemini] ${model} rejected images; retrying text-only`);
          attempt = -1; // restart this model's attempts without images
          continue;
        }
        // A quota error puts this model in cool-off rather than being retried.
        if (err.status === 429) {
          noteCooldown(model);
          break;
        }
        const transient = TRANSIENT.has(err.status) && !err.fatal;
        if (!transient || attempt === MAX_RETRIES) break;
        await delay(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
      }
    }

    // A 4xx that is not 429 means the key or request is wrong, so every
    // remaining model would fail the same way. Stop.
    if (lastError?.status && lastError.status < 500 && lastError.status !== 429) break;
    console.warn(`[gemini] ${model} unavailable, trying the next model`);
  }

  // If the only reason we are here is 429, that is the useful thing to say.
  // Reporting a later model's 404 instead would point at the wrong problem.
  if (lastError?.status === 429) {
    const err = new Error(
      `All configured Gemini models are rate limited (${MODELS.join(', ')}). ` +
        'Wait for the quota window to reset, or check which models your key can use.',
    );
    err.status = 429;
    throw err;
  }

  throw lastError || new Error('Gemini call failed');
}

/* ------------------------------------------------------------------ */
/* Streaming                                                           */
/* ------------------------------------------------------------------ */

const STREAM_PATH = ':streamGenerateContent?alt=sse';

/**
 * Read a Gemini `alt=sse` response, forwarding each text delta to onText.
 *
 * The response is a sequence of `data: {json}` lines. A chunk boundary can
 * split a line (or even a multi-byte character), so bytes are buffered and
 * decoded with {stream:true} and only complete lines are parsed. Returns the
 * full text and the finishReason so the caller can spot a safety block.
 */
async function consumeSse(res, onText) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  let finishReason = '';

  const handleLine = (rawLine) => {
    let line = rawLine;
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;

    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }

    const candidate = parsed?.candidates?.[0];
    if (!candidate) return;

    const text = (candidate.content?.parts || []).map((part) => part?.text || '').join('');
    if (text) {
      full += text;
      onText(text);
    }
    if (candidate.finishReason) finishReason = candidate.finishReason;
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      handleLine(line);
    }
  }

  // Flush any final line the stream ended without a trailing newline on.
  buffer += decoder.decode();
  if (buffer) handleLine(buffer);

  return { text: full, finishReason };
}

/** Call one model with streaming. Throws with .status/.fatal/.code attached. */
async function streamModel(model, key, payload, { onText, signal }) {
  const url = `${API_HOST}/v1beta/models/${encodeURIComponent(model)}${STREAM_PATH}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  const abortFromClient = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', abortFromClient, { once: true });
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'x-goog-api-key': key,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const err = new Error(await readError(res));
      err.status = res.status;
      throw err;
    }

    const { text, finishReason } = await consumeSse(res, onText);

    if (!text && (finishReason === 'SAFETY' || finishReason === 'RECITATION')) {
      const err = new Error(`Gemini blocked the response: ${finishReason}`);
      err.fatal = true;
      throw err;
    }
    if (!text) {
      const err = new Error('Gemini returned an empty response');
      err.fatal = true;
      throw err;
    }
    return text;
  } catch (err) {
    if (err.name === 'AbortError') {
      // A client that hung up is not a server fault and must not trigger the
      // model fallback chain or a retry.
      if (signal?.aborted) {
        const disconnect = new Error('client disconnected');
        disconnect.code = 'CLIENT_DISCONNECT';
        throw disconnect;
      }
      const timeout = new Error(`Gemini timed out after ${TIMEOUT_MS}ms`);
      timeout.status = 504;
      throw timeout;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', abortFromClient);
  }
}

/**
 * Stream one turn, mirroring askGemini's model fallback.
 *
 * onText receives each text delta as it arrives. If a model fails BEFORE any
 * text has been emitted, the next model is tried, so a dead model never
 * surfaces as a broken stream. Once text has been emitted a failure throws:
 * the caller cannot silently restart without duplicating output.
 *
 * @param {{systemPrompt: string, history: Array, userMessage: string,
 *          onText: (delta: string) => void, signal?: AbortSignal}} args
 */
async function streamGemini({ systemPrompt, history, userMessage, onText, signal, onModel, images }) {
  const key = apiKey();
  if (!key) throw new Error('GEMINI_API_KEY is not set');

  if (!toGeminiContents(history, userMessage, []).length) {
    throw new Error('no message content to send');
  }

  const allImages = Array.isArray(images) ? images.filter((i) => i && i.base64 && i.mimeType) : [];
  const textOnlyModels = new Set();
  let emitted = false;
  const forward = (delta) => {
    emitted = true;
    onText(delta);
  };

  let lastError;

  for (const model of MODELS) {
    if (isCoolingOff(model)) {
      console.warn(`[gemini] ${model} in quota cool-off, skipping`);
      lastError = lastError || new Error(`${model} is in quota cool-off`);
      continue;
    }

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      const withImages = allImages.length > 0 && !textOnlyModels.has(model);
      const useImages = withImages ? allImages : [];
      const payload = {
        systemInstruction: { parts: [{ text: resolveSystemPrompt(systemPrompt, withImages) }] },
        contents: toGeminiContents(history, userMessage, useImages),
        generationConfig: { temperature: 0.3, maxOutputTokens: 1024 },
      };
      try {
        const text = await streamModel(model, key, payload, { onText: forward, signal });
        if (model !== MODEL) console.warn(`[gemini] streamed by fallback model ${model}`);
        if (typeof onModel === 'function') onModel(model, { fallback: model !== MODEL, withImages });
        return text;
      } catch (err) {
        if (err.code === 'CLIENT_DISCONNECT') throw err;
        lastError = err;
        // Text already went to the client: restarting would duplicate it.
        if (emitted) throw err;
        // Vision support is per model: retry only this one text-only, with a
        // prompt that no longer promises images. Later models still see them.
        if (withImages && isImageRejection(err)) {
          textOnlyModels.add(model);
          console.warn(`[gemini] ${model} rejected images; retrying text-only`);
          attempt = -1;
          continue;
        }
        if (err.status === 429) {
          noteCooldown(model);
          break;
        }
        const transient = TRANSIENT.has(err.status) && !err.fatal;
        if (!transient || attempt === MAX_RETRIES) break;
        await delay(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
      }
    }

    if (lastError?.status && lastError.status < 500 && lastError.status !== 429) break;
    console.warn(`[gemini] ${model} unavailable, trying the next model`);
  }

  if (lastError?.status === 429) {
    const err = new Error(
      `All configured Gemini models are rate limited (${MODELS.join(', ')}). ` +
        'Wait for the quota window to reset, or check which models your key can use.',
    );
    err.status = 429;
    throw err;
  }

  throw lastError || new Error('Gemini call failed');
}

module.exports = {
  askGemini,
  streamGemini,
  hasKey,
  MODEL,
  MODELS,
  // Exposed for unit tests: image parts and the vision-fallback decision are
  // the risky bits of this module and deserve direct coverage.
  toGeminiContents,
  isImageRejection,
  resolveSystemPrompt,
};
