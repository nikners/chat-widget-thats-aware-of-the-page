'use strict';

/**
 * Unit tests for the Gemini client's image handling and model fallback.
 *
 * These stub global.fetch and set a dummy API key before loading lib/gemini.js,
 * so no real request ever leaves the machine. Run: node test-gemini.js
 */

let pass = 0;
let fail = 0;

function check(label, actual, expectation) {
  if (actual === expectation) {
    pass += 1;
    console.log(`  ok   ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${label}\n       expected: ${JSON.stringify(expectation)}\n       actual:   ${JSON.stringify(actual)}`);
  }
}

process.env.GEMINI_API_KEY = 'test-key-not-real';
process.env.GEMINI_MODEL = 'model-a,model-b';

const gemini = require('./lib/gemini');

const IMAGE = { mimeType: 'image/png', base64: 'QUJD' };

/**
 * Replace fetch with a responder. Each call records the model and whether its
 * payload carried inlineData, then returns the scripted response for that model.
 */
function mockFetch(responder) {
  const calls = [];
  global.fetch = async (url, init) => {
    const model = decodeURIComponent(String(url).match(/\/models\/([^:]+):/)[1]);
    const payload = JSON.parse(init.body);
    const contents = payload.contents || [];
    const withImages = contents.some((turn) =>
      (turn.parts || []).some((part) => part.inlineData),
    );
    calls.push({ model, withImages, systemPrompt: payload.systemInstruction.parts[0].text });
    return responder(model, withImages, calls.length);
  };
  return calls;
}

function okResponse(text) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
  };
}

function imageRejectResponse() {
  return {
    ok: false,
    status: 400,
    text: async () => JSON.stringify({
      error: { message: '400 Bad Request: inline_data is not supported for this model' },
    }),
  };
}

(async () => {
  console.log('image fallback chain');

  // Model A rejects images; it must be retried text-only and succeed there.
  // Model B is never reached in this case.
  let calls = mockFetch((model, withImages) => {
    if (model === 'model-a' && withImages) return imageRejectResponse();
    return okResponse(`answer from ${model} (images=${withImages})`);
  });
  let reply = await gemini.askGemini({
    systemPrompt: ({ withImages }) => (withImages ? 'WITH_IMAGES' : 'NO_IMAGES'),
    history: [],
    userMessage: 'what is this?',
    images: [IMAGE],
  });
  check('first model retried text-only', reply, 'answer from model-a (images=false)');
  check('first attempt had images', calls[0].withImages, true);
  check('second attempt dropped images', calls[1].withImages, false);
  check('prompt dropped image instructions', calls[1].systemPrompt, 'NO_IMAGES');
  check('no third call', calls.length, 2);

  // Vision support is per model: when A rejects images and fails even text-only
  // with a transient error, model B must still be tried WITH images.
  calls = mockFetch((model, withImages, n) => {
    if (model === 'model-a') {
      if (withImages) return imageRejectResponse();
      return {
        ok: false,
        status: 500,
        text: async () => JSON.stringify({ error: { message: 'server error' } }),
      };
    }
    return okResponse(`answer from ${model} (images=${withImages})`);
  });
  reply = await gemini.askGemini({
    systemPrompt: ({ withImages }) => (withImages ? 'WITH_IMAGES' : 'NO_IMAGES'),
    history: [],
    userMessage: 'what is this?',
    images: [IMAGE],
  });
  check('fallback model used', reply, 'answer from model-b (images=true)');
  const b = calls.find((c) => c.model === 'model-b');
  check('fallback model still gets images', b.withImages, true);
  check('fallback prompt keeps images', b.systemPrompt, 'WITH_IMAGES');

  // Both models reject images: both succeed on their text-only retry, and the
  // first one wins. Neither should loop forever.
  calls = mockFetch((model, withImages) => {
    if (withImages) return imageRejectResponse();
    return okResponse(`text only from ${model}`);
  });
  reply = await gemini.askGemini({
    systemPrompt: 'plain prompt',
    history: [],
    userMessage: 'what is this?',
    images: [IMAGE],
  });
  check('both models reject images, first wins', reply, 'text only from model-a');
  check('no infinite retry', calls.length, 2);

  // A text-only request never gets inlineData, regardless of model.
  calls = mockFetch(() => okResponse('plain answer'));
  reply = await gemini.askGemini({
    systemPrompt: 'plain prompt',
    history: [],
    userMessage: 'hello',
  });
  check('text-only reply', reply, 'plain answer');
  check('no images attached', calls[0].withImages, false);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
