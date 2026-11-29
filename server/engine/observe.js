/**
 * The two things the pre-test engine asks a model to do, and nothing else:
 *
 *   locate  on a set of still frames, draw a box around the brand, the
 *           product, every face, every block of text and any call to action
 *   judge   watch the whole video with its sound and answer eleven fixed
 *           questions on a 0 to 3 scale, each with what was seen and when
 *
 * The model never gives a score out of 100 and never does arithmetic. It
 * reports what is there; server/engine/score.js turns that into numbers
 * against fixed pass marks. That keeps a score the same from run to run and
 * lets every number be traced to something on screen.
 *
 * Uses the same Gemini client and model as the creative worker.
 */
const fs = require('fs');

const MODEL = process.env.ENGINE_MODEL || process.env.GEMINI_MODEL || 'gemini-3.6-flash';
const TRANSIENT = /\b(429|500|502|503|504)\b|INTERNAL|UNAVAILABLE|RESOURCE_EXHAUSTED|ECONNRESET|ETIMEDOUT|socket hang up/i;
const IN_RATE = Number(process.env.GEMINI_IN_RATE || 0.75) / 1e6;
const OUT_RATE = Number(process.env.GEMINI_OUT_RATE || 3.75) / 1e6;

async function call(label, fn, tries = 3) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try { return await fn(); } catch (e) {
      last = e;
      const msg = (e && e.message) || String(e);
      if (!TRANSIENT.test(msg) || i === tries) { e.message = `Video analysis (${label}) failed: ${msg}`; throw e; }
      await new Promise(r => setTimeout(r, 4000 * 2 ** (i - 1)));
    }
  }
  throw last;
}

function costOf(result) {
  const u = (result && result.usageMetadata) || {};
  return (u.promptTokenCount || 0) * IN_RATE + ((u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0)) * OUT_RATE;
}

const parse = result => JSON.parse(String(result.text || '').replace(/```json|```/g, '').trim());
const clean = (s, max) => String(s == null ? '' : s).replace(/["\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

// ── Locate ───────────────────────────────────────────────────────────────────
const KINDS = ['brand', 'product', 'face', 'text', 'cta'];
const LOCATE_SCHEMA = {
  type: 'object',
  properties: {
    frames: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          i: { type: 'number' },
          things: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', enum: KINDS },
                box_2d: { type: 'array', items: { type: 'number' } },
                text: { type: 'string' },
              },
              required: ['kind', 'box_2d', 'text'],
            },
          },
        },
        required: ['i', 'things'],
      },
    },
  },
  required: ['frames'],
};

function locatePrompt(from, to, brandName) {
  const brand = clean(brandName, 80);
  return `These are still frames ${from} to ${to} of one video ad, in order. Each is labelled "Frame N".

For every frame, list what is visible, each with a tight bounding box.

Kinds:
  "brand"   ${brand ? `the brand "${brand}"` : 'the brand'}: its logo or its name written anywhere, including on the pack, on a label or in an end card. Box only the logo or the name itself.
  "product" the product or its pack. Box the whole product. A pack usually gets a "product" box and a smaller "brand" box for the logo on it.
  "face"    every human face that is clearly visible. Box the face only, not the body.
  "text"    every block of text added on screen: titles, captions, subtitles, stickers, prices. One box for each block. Do not list text printed on the product itself.
  "cta"     a call to action: a button or a line asking the viewer to act (for example "Shop now", "Order today", "Link in bio").

For each thing:
  "kind"    one of the kinds above
  "box_2d"  [ymin, xmin, ymax, xmax], each 0 to 1000, relative to that frame
  "text"    for "text" and "cta": the words exactly as written, in their own language and script, not translated. For the others: an empty string.

Return {"frames": [{"i": <frame number>, "things": [...]}]} with one entry for every frame, in order. A frame with nothing to list gets an empty "things" array. Only list what you can actually see in that frame. Do not carry things over from other frames.`;
}

function toBox(b) {
  if (!Array.isArray(b) || b.length !== 4) return null;
  const v = b.map(Number);
  if (v.some(x => !Number.isFinite(x))) return null;
  const s = v.some(x => x > 1.5) ? 1000 : 1;
  const [ymin, xmin, ymax, xmax] = v.map(x => Math.max(0, Math.min(1, x / s)));
  const box = [Math.min(xmin, xmax), Math.min(ymin, ymax), Math.max(xmin, xmax), Math.max(ymin, ymax)];
  // Too small to matter, or the whole frame (a model's way of saying "somewhere").
  const area = (box[2] - box[0]) * (box[3] - box[1]);
  if (area < 0.0004) return null;
  return box;
}

/** What the model returned, checked and put on the frames it belongs to. */
function readLocated(parsed, stills, firstIndex = 0) {
  const by = new Map();
  for (const f of (parsed && Array.isArray(parsed.frames) ? parsed.frames : [])) {
    const i = Math.round(Number(f.i));
    if (!Number.isFinite(i)) continue;
    const things = [];
    for (const x of (Array.isArray(f.things) ? f.things : []).slice(0, 30)) {
      if (!KINDS.includes(x.kind)) continue;
      const box = toBox(x.box_2d);
      if (!box) continue;
      const area = (box[2] - box[0]) * (box[3] - box[1]);
      if (x.kind !== 'product' && area > 0.85) continue;
      things.push({ kind: x.kind, box, text: x.kind === 'text' || x.kind === 'cta' ? String(x.text || '').trim().slice(0, 200) : '' });
    }
    by.set(i, things);
  }
  return stills.map((s, k) => ({ t: s.t, things: by.get(firstIndex + k + 1) || [] }));
}

/**
 * Boxes for every still. Sent in batches so a long list never gets cut short.
 * Returns { stills: [{ t, things }], costUsd }.
 */
async function locate(ai, stills, { brandName } = {}) {
  const BATCH = 24;
  const batches = [];
  for (let i = 0; i < stills.length; i += BATCH) batches.push({ first: i, items: stills.slice(i, i + BATCH) });
  let costUsd = 0;
  const done = await Promise.all(batches.map(async (b) => {
    const parts = [];
    b.items.forEach((s, k) => {
      parts.push({ text: `Frame ${b.first + k + 1}` });
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: fs.readFileSync(s.file).toString('base64') } });
    });
    parts.push({ text: locatePrompt(b.first + 1, b.first + b.items.length, brandName) });
    const result = await call('locating', () => ai.models.generateContent({
      model: MODEL,
      contents: [{ role: 'user', parts }],
      config: { responseMimeType: 'application/json', responseSchema: LOCATE_SCHEMA, maxOutputTokens: 16000, temperature: 0 },
    }));
    costUsd += costOf(result);
    return readLocated(parse(result), b.items, b.first);
  }));
  return { stills: done.flat(), costUsd };
}

// ── Judge ────────────────────────────────────────────────────────────────────
const QUESTIONS = {
  hook: `The first 2 seconds. 3 = something happens straight away that makes a person want the next second (a question, a surprise, a bold line, a face reacting, movement toward the camera). 2 = clear and pleasant, but ordinary. 1 = a slow start: a logo card, a still pack shot, a scene being set. 0 = nothing happens.`,
  native: `Does it look made for a phone feed? 3 = it looks and moves like the best posts on the platform: vertical, close, direct, fast to the point. 2 = made for social but stiff. 1 = a TV or print ad cut down. 0 = clearly made for another screen.`,
  distinctive: `Is there a moment or a brand cue people would remember and tie to this brand? 3 = a clear, unusual moment or a strong brand asset (a character, a sound, a colour, a line) used well. 2 = something mildly memorable. 1 = generic: could be any brand in the category. 0 = nothing to remember.`,
  brand_role: `What part does the brand play? 3 = the brand or product is what the story is about and it appears through the video. 2 = it has a clear role but only in part of the video. 1 = it only signs off at the end. 0 = it is hardly there.`,
  one_message: `Is there one clear message? 3 = one idea, easy to say back in a sentence. 2 = one main idea with extra points around it. 1 = several messages competing. 0 = no message can be made out.`,
  message_shown: `With the sound off and ignoring on-screen words, do the pictures alone get the key message across? 3 = clearly. 2 = partly. 1 = barely. 0 = not at all.`,
  message_said: `Is the key message said aloud or written on screen in plain words, in any language? 3 = said or written clearly and early. 2 = said or written, but late or only once and quickly. 1 = only hinted at. 0 = never.`,
  emotion: `How strongly would a viewer feel something (joy, warmth, relief, pride, surprise, humour, tension)? 3 = a clear feeling that builds. 2 = pleasant, mild. 1 = flat, information only. 0 = off-putting or confusing.`,
  payoff: `Does it build to something? 3 = it sets something up and pays it off (a problem solved, a reveal, a punchline, a before and after). 2 = a loose arc. 1 = a string of shots with no build. 0 = it stops without an ending.`,
  music_fit: `Does the music or sound design fit the mood and help the story? 3 = clearly lifts it. 2 = fits. 1 = generic or distracting. 0 = works against it. Use -1 if there is no music.`,
  benefit_shown: `Is the product's benefit shown, not only claimed? 3 = you see the product do what it promises. 2 = shown briefly or indirectly. 1 = only claimed in words. 0 = no benefit given.`,
  proof: `Is there a reason to believe it? 3 = clear proof: a demonstration, a visible result, a number, an expert or a real person vouching. 2 = some support. 1 = a bare claim. 0 = no claim at all.`,
};
const JUDGE_KEYS = Object.keys(QUESTIONS);

const answer = { type: 'object', properties: { score: { type: 'number' }, why: { type: 'string' }, at: { type: 'number' } }, required: ['score', 'why', 'at'] };
function judgeSchema(keys) {
  return {
    type: 'object',
    properties: { ...Object.fromEntries(keys.map(k => [k, answer])), takeaway: { type: 'string' }, feeling: { type: 'string' } },
    required: [...keys, 'takeaway', 'feeling'],
    propertyOrdering: [...keys, 'takeaway', 'feeling'],
  };
}

function judgePrompt({ keys, brandName, keyMessage, placement, contentOrigin }) {
  const brand = clean(brandName, 80);
  const msg = clean(keyMessage, 600);
  return `You are checking a video ad before it runs${placement ? ` on ${clean(placement, 40)}` : ''}. Watch it from start to end with the sound on.
${brand ? `Brand: "${brand}".` : ''}${contentOrigin === 'Creator' ? ' It was made by a creator for the brand, in the creator\'s own style.' : ''}
${msg ? `The key message the brand wants to land: "${msg}".` : ''}

Answer each question below with:
  "score"  a whole number from 0 to 3, using the scale given for that question
  "why"    one plain sentence, 25 words or fewer, saying what in the video made you choose that score. Name what is on screen or said. Write it in English, for the person who made the video. No praise, no hedging.
  "at"     the second in the video where that is best seen, or -1 if it is about the whole video

Be strict and consistent. 3 is for work that clearly does the thing; most ads earn a 2 on most questions. Judge only what is in the video: do not assume anything about the brand, the market or results. Speech may be in Sinhala, Tamil or English; judge the meaning in whatever language it is in.

Questions:
${keys.map(k => `"${k}": ${QUESTIONS[k]}`).join('\n')}

Then two more:
"takeaway": in one sentence of 20 words or fewer, what a viewer who watched once would say this ad was about. Write what they would actually take away, even if it is not what the brand intended.
"feeling": the main feeling it leaves, in one or two words (for example "warm", "amused", "reassured", "nothing much").

Return one JSON object with exactly these keys. No markdown, no commentary.`;
}

/** The model's answers, checked. Anything out of range is dropped, not guessed. */
function readJudged(parsed, keys) {
  const out = {};
  for (const k of keys) {
    const j = parsed && parsed[k];
    const s = j ? Math.round(Number(j.score)) : NaN;
    if (!Number.isFinite(s) || s < 0 || s > 3) continue;
    out[k] = { score: s, why: clean(j.why, 220), at: Number.isFinite(Number(j.at)) ? Number(j.at) : -1 };
  }
  out.takeaway = clean(parsed && parsed.takeaway, 240);
  out.feeling = clean(parsed && parsed.feeling, 40);
  return out;
}

async function withVideo(ai, videoPath, fn) {
  const file = await call('upload', () => ai.files.upload({ file: videoPath, mimeType: 'video/mp4' }));
  try {
    let state = await call('upload status', () => ai.files.get({ name: file.name }));
    const deadline = Date.now() + 5 * 60 * 1000;
    while (state.state === 'PROCESSING') {
      if (Date.now() > deadline) throw new Error('The video took too long to read.');
      await new Promise(r => setTimeout(r, 3000));
      state = await call('upload status', () => ai.files.get({ name: file.name }));
    }
    if (state.state === 'FAILED') throw new Error('The video could not be read for analysis.');
    return await fn({ fileData: { fileUri: file.uri, mimeType: 'video/mp4' } });
  } finally {
    try { await ai.files.delete({ name: file.name }); } catch (e) { /* cleaned up by the provider after 48 hours anyway */ }
  }
}

/**
 * The judged answers for one video. The key-message questions are only asked
 * when a key message was given. Returns { judged, costUsd }.
 */
async function judge(ai, videoPath, ctx = {}) {
  const keys = JUDGE_KEYS.filter(k => ctx.keyMessage || !k.startsWith('message_'));
  return withVideo(ai, videoPath, async (videoPart) => {
    const result = await call('judging', () => ai.models.generateContent({
      model: MODEL,
      contents: [{ role: 'user', parts: [videoPart, { text: judgePrompt({ ...ctx, keys }) }] }],
      config: { responseMimeType: 'application/json', responseSchema: judgeSchema(keys), maxOutputTokens: 6000, temperature: 0 },
    }));
    return { judged: readJudged(parse(result), keys), costUsd: costOf(result) };
  });
}

module.exports = { locate, judge, readLocated, readJudged, locatePrompt, judgePrompt, toBox, JUDGE_KEYS, KINDS, MODEL };
