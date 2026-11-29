/**
 * The in-house Pre-test Score: every check, its pass mark, and how the
 * checks add up. Pure functions, no database, no network, so a result can
 * be worked out again from stored evidence and every number can be tested.
 *
 * Evidence comes from four places (server/engine/service.js gathers it):
 *
 *   measured  from the file: length, shape, scene changes, movement
 *   located   what is on screen at each sampled moment (brand, product,
 *             faces, text, call to action) and where
 *   attention the attention model's share on each of those, frame by frame
 *   judged    eleven questions answered from the whole video with its sound,
 *             each on a 0 to 3 scale with what was seen and when
 *
 * The result has the same shape as the scoring service's summary
 * (server/brainsuite/summary.js): total, categories, placements, kpis.
 * So the report, the objective scores (server/lens/score.js) and Ask Lens
 * read it without knowing which engine made it. Category names and the check
 * ids the objective scores look up are kept the same on purpose.
 *
 * Every pass mark is in this file. They are starting values, set from
 * published guidance for short social video, and are meant to be tuned
 * against real results as tests build up.
 */

const ENGINE_VERSION = 1;
const GREEN = 70, AMBER = 50;

// Share of the total. Persuasion is scored but left out of the total, as in
// the scoring service: it counts in the consideration and conversion scores.
const CATEGORY_WEIGHT = { 'Attention': 30, 'Branding': 30, 'Processing Ease': 20, 'Emotional Engagement': 20 };
const CATEGORY_ORDER = ['Attention', 'Branding', 'Processing Ease', 'Emotional Engagement', 'Persuasion'];

// ── Placements ───────────────────────────────────────────────────────────────
// What each placement asks of a video. Areas the app covers with its own
// buttons and captions are shares of the picture: top, bottom, and a strip
// down the right edge (from `rightFrom` down).
const PLACE = {
  tiktok:          { vertical: true,  len: [7, 34],  pace: [2, 9],   cover: { top: 0.11, bottom: 0.24, right: 0.14, rightFrom: 0.35 } },
  instagram_reel:  { vertical: true,  len: [7, 30],  pace: [2, 9],   cover: { top: 0.12, bottom: 0.26, right: 0.14, rightFrom: 0.5 } },
  facebook_reel:   { vertical: true,  len: [7, 30],  pace: [2, 9],   cover: { top: 0.12, bottom: 0.26, right: 0.14, rightFrom: 0.5 } },
  instagram_story: { vertical: true,  len: [5, 15],  pace: [2, 9],   cover: { top: 0.14, bottom: 0.2, right: 0, rightFrom: 1 } },
  facebook_story:  { vertical: true,  len: [5, 15],  pace: [2, 9],   cover: { top: 0.14, bottom: 0.2, right: 0, rightFrom: 1 } },
  instagram_feed:  { vertical: false, len: [6, 30],  pace: [1.5, 8], cover: null },
  facebook_feed:   { vertical: false, len: [6, 30],  pace: [1.5, 8], cover: null },
  youtube:         { vertical: false, wide: true, len: [6, 30], pace: [1, 7], cover: null },
  youtube_shorts:  { vertical: true,  len: [7, 35],  pace: [2, 9],   cover: { top: 0.1, bottom: 0.25, right: 0.14, rightFrom: 0.45 } },
};
const FAMILY = {
  social: ['tiktok', 'instagram_reel', 'instagram_story', 'instagram_feed', 'facebook_reel', 'facebook_story', 'facebook_feed'],
  youtube: ['youtube', 'youtube_shorts'],
};

const round = (v, dp = 0) => (v == null || !isFinite(v) ? null : Number(Number(v).toFixed(dp)));
const clamp01 = v => Math.max(0, Math.min(1, v));
const secs = t => (t == null ? '' : `${t < 10 ? round(t, 1) : Math.round(t)}s`);
const ragWord = s => (s == null ? 'notAvailable' : s >= GREEN ? 'positive' : s >= AMBER ? 'medium' : 'negative');

// ── Turning a value into points (0 to 1) and a rating ────────────────────────
function traffic(value, low, high, { full = null, highPositive = true } = {}) {
  if (value == null) return { points: null, rating: 'notAvailable' };
  if (!highPositive) {
    // Lower is better: green at or under `low`, red over `high`.
    const points = value <= low ? 0.75 + 0.25 * clamp01((low - value) / Math.max(low, 1e-6))
      : value <= high ? 0.75 - 0.3 * ((value - low) / (high - low))
      : 0.45 * clamp01(1 - (value - high) / Math.max(high, 1e-6));
    return { points, rating: value <= low ? 'positive' : value <= high ? 'medium' : 'negative' };
  }
  const top = full == null ? high * 1.6 : full;
  const points = value >= high ? 0.75 + 0.25 * clamp01((value - high) / Math.max(top - high, 1e-6))
    : value >= low ? 0.45 + 0.3 * ((value - low) / (high - low))
    : 0.45 * clamp01(value / Math.max(low, 1e-6));
  return { points, rating: value >= high ? 'positive' : value >= low ? 'medium' : 'negative' };
}

function band(value, lo, hi) {
  if (value == null) return { points: null, rating: 'notAvailable' };
  if (value >= lo && value <= hi) return { points: 0.92, rating: 'positive' };
  if (value < lo) {
    const p = 0.25 + 0.5 * clamp01(value / Math.max(lo, 1e-6));
    return { points: p, rating: p >= 0.55 ? 'medium' : 'negativeTooLow' };
  }
  const p = Math.max(0.2, 0.75 - 0.5 * ((value - hi) / Math.max(hi, 1e-6)));
  return { points: p, rating: p >= 0.55 ? 'medium' : 'negativeTooHigh' };
}

const yesNo = v => (v == null ? { points: null, rating: 'notAvailable' }
  : v >= 1 ? { points: 1, rating: 'positive' } : v > 0 ? { points: 0.55, rating: 'medium' } : { points: 0, rating: 'negative' });

// A judged answer: 3 strong, 2 fair, 1 weak, 0 missing.
const JUDGED_POINTS = [0, 0.35, 0.68, 1];
const JUDGED_WORD = ['Missing', 'Weak', 'Fair', 'Strong'];
function judgedOf(j) {
  const s = j && Number.isFinite(Number(j.score)) ? Math.round(Number(j.score)) : null;
  if (s == null || s < 0 || s > 3) return { points: null, rating: 'notAvailable', value: null, why: '', at: null };
  return {
    points: JUDGED_POINTS[s], rating: s === 3 ? 'positive' : s === 2 ? 'medium' : 'negative', value: s,
    why: String(j.why || '').replace(/\s+/g, ' ').trim().slice(0, 220),
    at: Number.isFinite(Number(j.at)) && Number(j.at) >= 0 ? Number(j.at) : null,
  };
}

// ── Facts from the located frames ────────────────────────────────────────────
const words = s => String(s || '').trim().split(/\s+/).filter(Boolean);
const normText = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** How long each sampled moment stands for: half way to its neighbours. */
function spans(stills, duration) {
  return stills.map((s, i) => {
    const from = i === 0 ? 0 : (stills[i - 1].t + s.t) / 2;
    const to = i === stills.length - 1 ? duration : (s.t + stills[i + 1].t) / 2;
    return Math.max(0, to - from);
  });
}

const has = (still, kind) => (still.things || []).some(x => x.kind === kind);
const centreOf = b => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

function inCover(box, cover) {
  if (!cover) return false;
  const [cx, cy] = centreOf(box);
  if (cy < cover.top || cy > 1 - cover.bottom) return true;
  return cover.right > 0 && cx > 1 - cover.right && cy > cover.rightFrom;
}

/**
 * Everything the checks need, worked out once from the evidence. Nothing in
 * here depends on the placement.
 */
function factsOf(ev) {
  const duration = Number(ev.duration) || 0;
  const stills = (ev.stills || []).slice().sort((a, b) => a.t - b.t);
  const span = spans(stills, duration);
  const frames = ev.frames || [];
  const cuts = (ev.cuts || []).filter(t => t > 0 && t < duration);

  const timeWith = kind => stills.reduce((t, s, i) => t + (has(s, kind) ? span[i] : 0), 0);
  const firstAt = kind => { const s = stills.find(x => has(x, kind)); return s ? s.t : null; };
  const pct = kind => (duration ? (100 * timeWith(kind)) / duration : null);

  // The last scene: after the last cut, and at least the last 1.5 seconds.
  const lastCut = cuts.length ? cuts[cuts.length - 1] : 0;
  const lastFrom = Math.max(0, Math.min(lastCut, duration - 1.5));
  const lastStills = stills.filter(s => s.t >= lastFrom - 0.01);
  const lastFrames = frames.filter(f => f.t >= lastFrom - 0.01);
  const mean = (xs, k) => (xs.length ? xs.reduce((t, x) => t + (k ? x[k] : x), 0) / xs.length : null);
  const shareMean = (xs, kind) => (xs.length ? (100 * xs.reduce((t, f) => t + (f.shares[kind] || 0), 0)) / xs.length : null);

  const open = frames.filter(f => f.t < 3);
  const openStills = stills.filter(s => s.t < 3);

  // The longest stretch where nothing changes: no cut and almost no movement.
  let still = 0, longestStill = 0;
  const dt = frames.length > 1 ? frames[1].t - frames[0].t : 0.25;
  for (const f of frames) {
    const cutHere = cuts.some(c => Math.abs(c - f.t) <= dt / 2);
    if (!cutHere && f.motion < 0.05) { still += dt; if (still > longestStill) longestStill = still; } else still = 0;
  }

  // On-screen text: each distinct block, how many words, how long it stays.
  const blocks = new Map();
  let maxWords = 0;
  stills.forEach((s, i) => {
    let here = 0;
    for (const x of s.things || []) {
      if (x.kind !== 'text' && x.kind !== 'cta') continue;
      const key = normText(x.text);
      const n = words(x.text).length;
      if (!key || !n) continue;
      here += n;
      const b = blocks.get(key) || { text: String(x.text).trim(), words: n, time: 0, first: s.t };
      b.time += span[i];
      blocks.set(key, b);
    }
    if (here > maxWords) maxWords = here;
  });
  const texts = [...blocks.values()];
  const wordsAll = texts.reduce((t, b) => t + b.words, 0);
  // People read about three words a second on a phone, and need a moment to find the text.
  const need = b => Math.max(1, b.words / 3 + 0.3);
  const readable = wordsAll ? (100 * texts.filter(b => b.time + 0.01 >= need(b)).reduce((t, b) => t + b.words, 0)) / wordsAll : null;
  const hardest = texts.filter(b => b.time + 0.01 < need(b)).sort((a, b) => (need(b) - b.time) - (need(a) - a.time))[0] || null;

  // The call to action: on screen for how long, and how much attention it gets.
  const ctaFrames = frames.filter(f => (f.shares.cta || 0) > 0);

  return {
    duration, cuts, cutsPer10s: duration ? (cuts.length / duration) * 10 : null,
    aspect: ev.pic && ev.pic.w ? ev.pic.h / ev.pic.w : null,
    stills, span, frames,
    brand: { first: firstAt('brand'), pct: pct('brand'), attention: shareMean(frames, 'brand'),
      last: lastStills.some(s => has(s, 'brand')), lastAttention: shareMean(lastFrames, 'brand') },
    product: { first: firstAt('product'), pct: pct('product'), attention: shareMean(frames, 'product'),
      last: lastStills.some(s => has(s, 'product')), lastAttention: shareMean(lastFrames, 'product') },
    face: { first: firstAt('face'), pct: pct('face') },
    text: { first: firstAt('text'), blocks: texts, readable, hardest, maxWords },
    cta: { first: firstAt('cta'), time: timeWith('cta'), attention: ctaFrames.length ? shareMean(ctaFrames, 'cta') : null },
    open: {
      motion: mean(open, 'motion'), cut: cuts.some(c => c < 3),
      face: openStills.some(s => has(s, 'face')), text: openStills.some(s => has(s, 'text')),
    },
    focus: frames.length ? 100 * mean(frames, 'focus') : null,
    longestStill, lastFrom,
  };
}

// ── The checks ───────────────────────────────────────────────────────────────
/**
 * Every check for one placement. Each is
 *   { id, name, category, weight, value, display, norm, points, rating, tip, at }
 * points is null when the check does not apply.
 */
function checksFor(ev, F, channel) {
  const P = PLACE[channel] || PLACE.instagram_reel;
  const a = ev.analysis || {};
  const J = ev.judged || {};
  const creator = ev.contentOrigin === 'Creator';
  const out = [];
  const add = (id, name, category, weight, r, extra = {}) => out.push({
    id, name, category, weight,
    value: extra.value == null ? null : extra.value,
    display: r.rating === 'notAvailable' ? 'N/A' : extra.display,
    norm: extra.norm || { type: 'undefined' },
    points: r.points, rating: r.rating,
    tip: ['positive', 'notAvailable'].includes(r.rating) ? null : (extra.tip || null),
    at: extra.at == null ? null : round(extra.at, 1),
  });
  const judged = (id, name, category, weight, key, fix) => {
    const j = judgedOf(J[key]);
    add(id, name, category, weight, j, {
      value: j.value, display: j.value == null ? 'N/A' : JUDGED_WORD[j.value], norm: { type: 'judged' },
      tip: [j.why, fix].filter(Boolean).join(' '), at: j.at,
    });
  };
  const num = (v, unit = '') => (v == null ? 'N/A' : `${round(v, v < 10 ? 1 : 0)}${unit}`);

  // ---- Attention ---------------------------------------------------------
  // The opening: half judged from the video, the rest measured.
  const hook = judgedOf(J.hook);
  let opening = null;
  if (hook.value != null || F.frames.length) {
    const parts = [];
    if (hook.value != null) parts.push([JUDGED_POINTS[hook.value], 50]);
    if (F.open.motion != null) parts.push([F.open.cut ? 1 : clamp01(F.open.motion / 0.18), 25]);
    parts.push([F.open.face ? 1 : 0, 15]);
    parts.push([F.open.text || (a.voiceover && speechIn(a, 0, 3)) ? 1 : 0, 10]);
    const d = parts.reduce((t, p) => t + p[1], 0);
    opening = (100 * parts.reduce((t, p) => t + p[0] * p[1], 0)) / d;
  }
  add('engagingBeginning', 'Strong opening', 'Attention', 4, traffic(opening, 45, 70, { full: 100 }), {
    value: round(opening), display: num(opening), norm: { type: 'traffic', low: 45, high: 70 }, at: 0,
    tip: [hook.why, !F.open.cut && (F.open.motion || 0) < 0.1 ? 'Almost nothing moves in the first 3 seconds.' : '',
      !F.open.face ? 'No person appears in the first 3 seconds.' : '',
      'Open on movement, a person or a line that makes people want the next second.'].filter(Boolean).join(' '),
  });
  add('attentionHeld', 'Keeps changing', 'Attention', 2, traffic(F.frames.length ? F.longestStill : null, 3, 5, { highPositive: false }), {
    value: round(F.longestStill, 1), display: `${round(F.longestStill, 1)}s`,
    norm: { type: 'traffic', low: 3, high: 5, highPositive: false },
    tip: `The longest stretch where nothing changes is ${secs(F.longestStill)}. Add a cut, a move or new text so no stretch runs past 3 seconds.`,
  });
  add('scenePace', 'Scene pace', 'Attention', 1, band(F.duration >= 4 ? F.cutsPer10s : null, P.pace[0], P.pace[1]), {
    value: round(F.cutsPer10s, 1), display: `${num(F.cutsPer10s)} cuts per 10s`,
    norm: { type: 'invertedU', tooLow: P.pace[0], tooHigh: P.pace[1] },
    tip: F.cutsPer10s != null && F.cutsPer10s < P.pace[0]
      ? `${F.cuts.length} scene change${F.cuts.length === 1 ? '' : 's'} in ${secs(F.duration)}. A few more cuts would keep it moving.`
      : 'The cuts come very fast. Hold the key shots a little longer so they land.',
  });
  add('attentionFocus', 'Clear focal point', 'Attention', 2, traffic(F.focus, 40, 55, { full: 80 }), {
    value: round(F.focus), display: num(F.focus, '%'), norm: { type: 'traffic', low: 40, high: 55 },
    tip: 'Attention is spread across the frame. Give each shot one clear subject on a calmer background.',
  });
  judged('nativeFeel', 'Made for the feed', 'Attention', 2, 'native', 'Shoot and cut it the way people post on this platform, not as a cut-down TV ad.');
  judged('memorability', 'Memorable', 'Attention', 2, 'distinctive', 'Add one distinctive moment or brand cue people will remember.');

  // ---- Branding ----------------------------------------------------------
  // Creator content is judged a little more gently on how early the brand
  // shows: a creator opening on the logo stops looking like a creator.
  const earlyBy = creator ? 5 : 3;
  const bw = creator ? 0.6 : 1;
  add('brandAvailableFirstNSeconds', `Brand in the first ${earlyBy} seconds`, 'Branding', 4 * bw,
    yesNo(F.stills.length ? (F.brand.first != null && F.brand.first < earlyBy ? 1 : 0) : null), {
      value: F.brand.first, display: F.brand.first == null ? 'Never shown' : F.brand.first < earlyBy ? 'Yes' : `First at ${secs(F.brand.first)}`,
      norm: { type: 'binary', threshold: 1 }, at: F.brand.first,
      tip: F.brand.first == null ? 'The brand is never shown on screen. Add the logo or the pack early.'
        : `The brand first appears at ${secs(F.brand.first)}. Bring it into the first ${earlyBy} seconds; most people scroll on before then.`,
    });
  add('brandAttention', 'Attention on the brand', 'Branding', 4, traffic(F.brand.attention, 1.5, 4, { full: 10 }), {
    value: round(F.brand.attention, 1), display: num(F.brand.attention, '%'), norm: { type: 'traffic', low: 1.5, high: 4 },
    tip: `The brand draws ${num(F.brand.attention, '%')} of predicted attention across the video. Make it larger, closer to the middle, or put it next to the person on screen.`,
  });
  add('brandScreenTime', 'Brand on screen long enough', 'Branding', 3, traffic(F.brand.pct, 10, 30, { full: 70 }), {
    value: round(F.brand.pct), display: num(F.brand.pct, '%'), norm: { type: 'traffic', low: 10, high: 30 },
    tip: `The brand is on screen for ${num(F.brand.pct, '%')} of the video. Keep it visible for longer, or in more scenes.`,
  });
  add('brandAttentionLastScene', 'Ends on the brand', 'Branding', 2,
    yesNo(F.stills.length ? (F.brand.last ? ((F.brand.lastAttention || 0) >= 3 ? 1 : 0.5) : 0) : null), {
      value: round(F.brand.lastAttention, 1), display: !F.brand.last ? 'No' : (F.brand.lastAttention || 0) >= 3 ? 'Yes' : 'Small',
      norm: { type: 'binary', threshold: 1 }, at: F.lastFrom,
      tip: F.brand.last ? 'The brand is in the last scene but easy to miss. Make the closing logo or pack larger.'
        : 'The video ends without the brand. Close on a clear logo and pack shot.',
    });
  judged('brandIntegration', 'Brand is part of the story', 'Branding', 3, 'brand_role', 'Make the brand do something in the story, not only sign off at the end.');
  add('productAvailableFirstNSeconds', 'Product in the first seconds', 'Branding', 2 * bw,
    yesNo(F.stills.length ? (F.product.first != null && F.product.first < earlyBy ? 1 : 0) : null), {
      value: F.product.first, display: F.product.first == null ? 'Never shown' : F.product.first < earlyBy ? 'Yes' : `First at ${secs(F.product.first)}`,
      norm: { type: 'binary', threshold: 1 }, at: F.product.first,
      tip: F.product.first == null ? 'The product is never shown.' : `The product first appears at ${secs(F.product.first)}. Bring it into the opening seconds.`,
    });
  add('productAttentionVideoTime', 'Product on screen long enough', 'Branding', 2, traffic(F.product.pct, 15, 30, { full: 80 }), {
    value: round(F.product.pct), display: num(F.product.pct, '%'), norm: { type: 'traffic', low: 15, high: 30 },
    tip: `The product is on screen for ${num(F.product.pct, '%')} of the video. Show it for longer, or in more scenes.`,
  });
  add('productAttention', 'Attention on the product', 'Branding', 2, traffic(F.product.attention, 4, 10, { full: 25 }), {
    value: round(F.product.attention, 1), display: num(F.product.attention, '%'), norm: { type: 'traffic', low: 4, high: 10 },
    tip: `The product draws ${num(F.product.attention, '%')} of predicted attention. Bring it closer, hold it in hand, or clear the space around it.`,
  });
  add('productAttentionLastScene', 'Product in the last scene', 'Branding', 1, yesNo(F.stills.length ? (F.product.last ? 1 : 0) : null), {
    value: F.product.last ? 1 : 0, display: F.product.last ? 'Yes' : 'No', norm: { type: 'binary', threshold: 1 }, at: F.lastFrom,
    tip: 'Close on the product so people know what to look for.',
  });

  // ---- Processing Ease ---------------------------------------------------
  add('readingTime', 'Text easy to read in time', 'Processing Ease', 3, traffic(F.text.readable, 60, 85, { full: 100 }), {
    value: round(F.text.readable), display: num(F.text.readable, '%'), norm: { type: 'traffic', low: 60, high: 85 },
    at: F.text.hardest ? F.text.hardest.first : null,
    tip: F.text.hardest
      ? `"${F.text.hardest.text.slice(0, 60)}" (${F.text.hardest.words} words) is up for about ${secs(F.text.hardest.time)}. Cut the words or hold it longer: people read about three words a second.`
      : 'Shorten on-screen text or hold it longer.',
  });
  add('textLoad', 'Not too much text at once', 'Processing Ease', 2, traffic(F.stills.length ? F.text.maxWords : null, 12, 20, { highPositive: false }), {
    value: F.text.maxWords, display: `${F.text.maxWords} words`, norm: { type: 'traffic', low: 12, high: 20, highPositive: false },
    tip: `Up to ${F.text.maxWords} words are on screen at once. Keep it to 12 or fewer.`,
  });
  const cov = coverOf(F, P);
  add('safeZone', "Text and logo clear of the app's buttons", 'Processing Ease', 2, traffic(cov.clear, 70, 90, { full: 100 }), {
    value: round(cov.clear), display: num(cov.clear, '%'), norm: { type: 'traffic', low: 70, high: 90 }, at: cov.at,
    tip: cov.what ? `${cov.what} sits where the app puts its own buttons and caption. Move text and logos toward the middle of the frame.`
      : 'Keep text and logos away from the top, the bottom and the right edge.',
  });
  const soundOff = !a.voiceover ? 1 : a.captions ? 1 : a.has_text_overlay ? 0.5 : 0;
  add('idealAudioSetting', 'Works with the sound off', 'Processing Ease', 3, yesNo(a.voiceover === undefined ? null : soundOff), {
    value: soundOff, display: !a.voiceover ? 'No speech to miss' : a.captions ? 'Captions' : a.has_text_overlay ? 'Some text' : 'No captions',
    norm: { type: 'binary', threshold: 1 },
    tip: 'Add captions or on-screen text for the key lines; most feed video is watched muted.',
  });
  judged('singleMessage', 'One clear message', 'Processing Ease', 3, 'one_message', 'Cut it down to one thing you want people to remember.');
  if (ev.keyMessage) {
    judged('fitToMessageVisual', 'Visuals fit the key message', 'Processing Ease', 3, 'message_shown', 'Use visuals that say the key message directly.');
    judged('messageDelivered', 'Key message said or written', 'Processing Ease', 2, 'message_said', 'Say or write the key message in plain words.');
  }
  const shape = shapeOf(F.aspect, P);
  add('formatFit', 'Shaped for the placement', 'Processing Ease', 2, yesNo(shape.v), {
    value: round(F.aspect, 2), display: shape.word, norm: { type: 'binary', threshold: 1 },
    tip: shape.tip,
  });
  add('lengthFit', 'Right length for the placement', 'Processing Ease', 2, band(F.duration || null, P.len[0], P.len[1]), {
    value: round(F.duration, 1), display: secs(F.duration), norm: { type: 'invertedU', tooLow: P.len[0], tooHigh: P.len[1] },
    tip: F.duration > P.len[1] ? `It runs ${secs(F.duration)}. Cut a version of ${P.len[1]} seconds or less for this placement.`
      : `At ${secs(F.duration)} it is very short. Give the message at least ${P.len[0]} seconds.`,
  });

  // ---- Emotional Engagement ---------------------------------------------
  judged('emotion', 'Makes people feel something', 'Emotional Engagement', 3, 'emotion', 'Build one clear feeling: a laugh, a relief, a moment people recognise.');
  add('humanPresence', 'People on screen', 'Emotional Engagement', 2, traffic(F.stills.length ? F.face.pct : null, 15, 40, { full: 90 }), {
    value: round(F.face.pct), display: num(F.face.pct, '%'), norm: { type: 'traffic', low: 15, high: 40 },
    tip: `A face is on screen for ${num(F.face.pct, '%')} of the video. People connect with people: show a person using or reacting to the product.`,
  });
  judged('storyPayoff', 'Builds to a payoff', 'Emotional Engagement', 2, 'payoff', 'Set something up early and pay it off before the end.');
  judged('musicFit', 'Music fits the mood', 'Emotional Engagement', 1, 'music_fit', 'Choose music that carries the feeling of the story.');

  // ---- Persuasion (not in the total) -------------------------------------
  const reasons = Array.isArray(a.reasons) ? a.reasons.length : null;
  add('reasonsGiven', 'Gives reasons to choose it', 'Persuasion', 3, traffic(reasons, 1, 2, { full: 4 }), {
    value: reasons, display: reasons == null ? 'N/A' : `${reasons} reason${reasons === 1 ? '' : 's'}`, norm: { type: 'traffic', low: 1, high: 2 },
    tip: 'Add one or two concrete reasons to buy: a benefit, an ingredient, a result.',
  });
  judged('benefitShown', 'Shows the benefit, not only says it', 'Persuasion', 3, 'benefit_shown', 'Show the product doing what it promises.');
  judged('credibility', 'Gives a reason to believe', 'Persuasion', 2, 'proof', 'Add proof: a demonstration, a result, a number or someone who vouches for it.');
  const ctaSeen = F.cta.first != null;
  const ctaAny = ctaSeen || a.cta === true;
  const ctaClear = (ctaSeen && F.cta.time >= 1.5 && (F.cta.attention || 0) >= 4) || (!ctaSeen && a.cta === true && !!String(a.cta_text || '').trim());
  add('conceptCallToActionAttention', 'Clear call to action', 'Persuasion', 3,
    yesNo(a.cta === undefined && !F.stills.length ? null : ctaClear ? 1 : ctaAny ? 0.5 : 0), {
      value: ctaClear ? 1 : ctaAny ? 0.5 : 0, display: ctaClear ? 'Yes' : ctaAny ? 'Easy to miss' : 'None',
      norm: { type: 'binary', threshold: 1 }, at: F.cta.first,
      tip: ctaAny ? `The call to action is on screen for ${secs(F.cta.time)} and draws little attention. Hold it for at least 2 seconds and make it larger.`
        : 'End with a short call to action on screen.',
    });

  return out;
}

function speechIn(a, from, to) {
  const attrs = Array.isArray(a.timeline_attrs) ? a.timeline_attrs : [];
  return attrs.some(x => Number(x.t) >= from && Number(x.t) < to && (x.audio === 'speech' || x.audio === 'both'));
}

/** How much of the on-screen text, logos and calls to action stay clear of the app's own buttons. */
function coverOf(F, P) {
  if (!P.cover || !P.vertical || !(F.aspect >= 1.5)) return { clear: null };
  let all = 0, hidden = 0, what = null, at = null;
  F.stills.forEach((s, i) => {
    for (const x of s.things || []) {
      if (!['text', 'cta', 'brand'].includes(x.kind)) continue;
      all += F.span[i];
      if (inCover(x.box, P.cover)) {
        hidden += F.span[i];
        if (!what) {
          what = x.kind === 'brand' ? `The logo at ${secs(s.t)}` : `"${String(x.text || 'Text').slice(0, 40)}" at ${secs(s.t)}`;
          at = s.t;
        }
      }
    }
  });
  return all ? { clear: (100 * (all - hidden)) / all, what, at } : { clear: null };
}

function shapeOf(aspect, P) {
  if (aspect == null) return { v: null, word: 'N/A', tip: '' };
  const word = aspect >= 1.5 ? 'Vertical' : aspect >= 1.1 ? 'Portrait' : aspect >= 0.9 ? 'Square' : 'Landscape';
  if (P.wide) {
    return aspect < 0.7 ? { v: 1, word } : { v: aspect < 1.1 ? 0.5 : 0, word, tip: 'This placement plays landscape video. Export a 16:9 version.' };
  }
  if (P.vertical) {
    return aspect >= 1.5 ? { v: 1, word } : { v: aspect >= 0.9 ? 0.5 : 0, word, tip: 'This placement is full-screen vertical. Export a 9:16 version so it fills the phone.' };
  }
  return aspect >= 0.9 ? { v: 1, word } : { v: 0.5, word, tip: 'Landscape video is small in the feed. Export a 4:5 or 1:1 version.' };
}

// ── Adding up ────────────────────────────────────────────────────────────────
function categoryScores(checks) {
  const out = [];
  for (const name of CATEGORY_ORDER) {
    let n = 0, d = 0;
    for (const k of checks) if (k.category === name && k.points != null) { n += k.points * k.weight; d += k.weight; }
    const score = d ? Math.round((100 * n) / d) : null;
    out.push({ name, unweighted: !(name in CATEGORY_WEIGHT), score, rating: ragWord(score) });
  }
  return out;
}

function totalOf(categories) {
  let n = 0, d = 0;
  for (const c of categories) {
    const w = CATEGORY_WEIGHT[c.name];
    if (w && c.score != null) { n += c.score * w; d += w; }
  }
  const score = d ? Math.round(n / d) : null;
  return { score, rating: ragWord(score) };
}

/** Attention on each kind of thing, second by second, for the chart. */
function attentionSeries(F) {
  const d = F.duration;
  if (!F.frames.length || !d) return null;
  const step = Math.max(1, Math.ceil(d / 60));
  const n = Math.ceil(d / step);
  const kinds = ['brand', 'product', 'face', 'text'];
  const sum = kinds.map(() => new Array(n).fill(0));
  const count = new Array(n).fill(0);
  for (const f of F.frames) {
    const i = Math.min(n - 1, Math.floor(f.t / step));
    count[i]++;
    kinds.forEach((k, j) => { sum[j][i] += f.shares[k] || 0; });
  }
  const series = {};
  kinds.forEach((k, j) => { series[k] = sum[j].map((v, i) => (count[i] ? Math.round((100 * v) / count[i]) : 0)); });
  return { step, ...series };
}

/**
 * The whole result for one test.
 *
 *   ev = { channel, duration, pic, cuts, frames, stills, judged, analysis,
 *          keyMessage, contentOrigin }
 */
function scoreEngine(ev) {
  const F = factsOf(ev);
  const channel = PLACE[ev.channel] ? ev.channel : 'instagram_reel';
  const mine = checksFor(ev, F, channel);
  const categories = categoryScores(mine);
  const total = totalOf(categories);

  const placements = {};
  for (const p of (FAMILY.youtube.includes(channel) ? FAMILY.youtube : FAMILY.social)) {
    const cs = p === channel ? categories : categoryScores(checksFor(ev, F, p));
    const t = p === channel ? total : totalOf(cs);
    placements[p] = { total: t.score, rating: t.rating, categories: Object.fromEntries(cs.map(c => [c.name, c.score])) };
  }

  const order = CATEGORY_ORDER;
  const kpis = mine.map(k => ({
    id: k.id, name: k.name, category: k.category,
    score: k.value == null ? null : k.value,
    display: k.display, rating: k.rating, norm: k.norm,
    weighted: k.category in CATEGORY_WEIGHT, tip: k.tip, at: k.at,
  })).sort((x, y) => order.indexOf(x.category) - order.indexOf(y.category));

  const J = ev.judged || {};
  return {
    version: 1,
    engine: 'lens', engineVersion: ENGINE_VERSION,
    channel,
    total, categories, placements, kpis,
    // What only this engine has: attention over time, and what a viewer takes away.
    attention: attentionSeries(F),
    takeaway: String(J.takeaway || '').replace(/\s+/g, ' ').trim().slice(0, 240) || null,
    feeling: String(J.feeling || '').replace(/\s+/g, ' ').trim().slice(0, 40) || null,
    facts: {
      duration: round(F.duration, 1), cuts: F.cuts.length, cutsPer10s: round(F.cutsPer10s, 1),
      shape: shapeOf(F.aspect, PLACE[channel]).word,
      brandFirst: F.brand.first, productFirst: F.product.first, faceFirst: F.face.first,
      brandAttention: round(F.brand.attention, 1), productAttention: round(F.product.attention, 1),
    },
  };
}

module.exports = {
  scoreEngine, factsOf, checksFor, categoryScores, totalOf, traffic, band, attentionSeries,
  PLACE, CATEGORY_WEIGHT, ENGINE_VERSION,
};
