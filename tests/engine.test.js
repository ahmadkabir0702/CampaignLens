/**
 * The in-house pre-test engine (server/engine): the attention model, the
 * readers that check what the model returns, and the scoring. All pure, so
 * nothing here needs ffmpeg, a database or a model.
 */
const test = require('node:test');
const assert = require('node:assert');

const A = require('../server/engine/attention');
const O = require('../server/engine/observe');
const S = require('../server/engine/score');
const { thingsOnGrid } = require('../server/engine/service');
const L = require('../server/lens/score');

// Flat grey frames with one bright square that can move.
function frames(n, w, h, at) {
  const buf = Buffer.alloc(n * w * h * 3, 90);
  for (let f = 0; f < n; f++) {
    const [bx, by] = at(f);
    for (let y = by; y < by + 10; y++) for (let x = bx; x < bx + 10; x++) {
      const o = (f * w * h + y * w + x) * 3;
      buf[o] = 250; buf[o + 1] = 210; buf[o + 2] = 40;
    }
  }
  return buf;
}
const sum = m => m.reduce((t, v) => t + v, 0);

test('attention: every frame adds up to 1 and follows the thing that stands out', () => {
  const w = 54, h = 96, n = 6;
  const { maps } = A.attentionMaps(frames(n, w, h, f => [10 + f * 4, 40]), n, w, h);
  for (const m of maps) assert.ok(Math.abs(sum(m) - 1) < 1e-3);
  const f = 4;
  const box = [(10 + f * 4) / w, 40 / h, (20 + f * 4) / w, 50 / h];
  const on = A.shareIn(maps[f], w, h, box);
  const area = (10 * 10) / (w * h);
  assert.ok(on > area * 5, `the square holds ${on.toFixed(2)} of attention on ${area.toFixed(3)} of the frame`);
});

test('attention: a face pulls attention; the brand gets no boost of its own', () => {
  const w = 54, h = 96, n = 2;
  const buf = frames(n, w, h, () => [5, 5]);
  const box = [0.55, 0.6, 0.85, 0.8];
  const plain = A.attentionMaps(buf, n, w, h).maps[1];
  const asFace = A.attentionMaps(buf, n, w, h, [[{ kind: 'face', box }], [{ kind: 'face', box }]]).maps[1];
  const asBrand = A.attentionMaps(buf, n, w, h, [[{ kind: 'brand', box }], [{ kind: 'brand', box }]]).maps[1];
  assert.ok(A.shareIn(asFace, w, h, box) > A.shareIn(plain, w, h, box) * 3);
  assert.strictEqual(A.shareIn(asBrand, w, h, box), A.shareIn(plain, w, h, box));
});

test('attention: nothing carries over a cut, and overlapping boxes are counted once', () => {
  const w = 54, h = 96, n = 3;
  const buf = frames(n, w, h, f => (f < 2 ? [5, 5] : [40, 80]));
  const carried = A.attentionMaps(buf, n, w, h).maps[2];
  const cut = A.attentionMaps(buf, n, w, h, [], { cutFrames: new Set([2]) }).maps[2];
  const old = [5 / w, 5 / h, 15 / w, 15 / h];
  assert.ok(A.shareIn(cut, w, h, old) < A.shareIn(carried, w, h, old));
  const b = [0.2, 0.2, 0.6, 0.6];
  assert.ok(Math.abs(A.shareInAny(cut, w, h, [b, b]) - A.shareIn(cut, w, h, b)) < 1e-9);
});

test('readers: boxes are checked, never guessed', () => {
  assert.deepStrictEqual(O.toBox([100, 200, 300, 400]), [0.2, 0.1, 0.4, 0.3]);
  assert.strictEqual(O.toBox([1, 2, 3]), null);
  assert.strictEqual(O.toBox([500, 500, 505, 505]), null);          // too small to matter
  const stills = [{ t: 0 }, { t: 1 }];
  const out = O.readLocated({ frames: [
    { i: 1, things: [{ kind: 'face', box_2d: [100, 100, 300, 300], text: 'x' }, { kind: 'logo', box_2d: [0, 0, 10, 10], text: '' }] },
    { i: 2, things: [{ kind: 'text', box_2d: [0, 0, 1000, 1000], text: 'whole frame' }, { kind: 'cta', box_2d: [800, 100, 900, 600], text: 'Shop now' }] },
  ] }, stills);
  assert.strictEqual(out[0].things.length, 1);
  assert.strictEqual(out[0].things[0].text, '');                    // only text and calls to action keep words
  assert.deepStrictEqual(out[1].things.map(x => x.kind), ['cta']);  // a box over the whole frame is dropped
});

test('readers: judged answers outside 0 to 3 are dropped', () => {
  const j = O.readJudged({ hook: { score: 3, why: 'A face reacts at once.', at: 0 }, emotion: { score: 7, why: '', at: -1 },
    music_fit: { score: -1, why: 'No music.', at: -1 }, takeaway: 'A soap that lasts.', feeling: 'warm' }, ['hook', 'emotion', 'music_fit']);
  assert.strictEqual(j.hook.score, 3);
  assert.strictEqual(j.emotion, undefined);
  assert.strictEqual(j.music_fit, undefined);
  assert.strictEqual(j.takeaway, 'A soap that lasts.');
});

test('the key-message questions are only asked when there is a key message', () => {
  assert.ok(!O.judgePrompt({ keys: O.JUDGE_KEYS.filter(k => !k.startsWith('message_')) }).includes('"message_shown"'));
  assert.ok(O.judgePrompt({ keys: O.JUDGE_KEYS, keyMessage: 'Lasts all day' }).includes('Lasts all day'));
});

test('things are taken from the nearest still in the same scene only', () => {
  const located = [{ t: 0, things: ['a'] }, { t: 4.5, things: ['b'] }];
  const out = thingsOnGrid(located, 6, 1, [4]);       // frames at 0..5s, one cut at 4s
  assert.deepStrictEqual(out[3], ['a']);              // 3s is before the cut
  assert.deepStrictEqual(out[4], ['b']);              // 4s is after it
});

// ── Scoring ──────────────────────────────────────────────────────────────────
const box = (x0, y0, x1, y1) => [x0, y0, x1, y1];
function evidence(over = {}) {
  const duration = 15;
  const stills = [];
  for (let t = 0; t < duration; t += 1) {
    stills.push({ t, things: [
      { kind: 'face', box: box(0.3, 0.2, 0.7, 0.45), text: '' },
      { kind: 'product', box: box(0.35, 0.5, 0.65, 0.75), text: '' },
      { kind: 'brand', box: box(0.4, 0.55, 0.6, 0.62), text: '' },
      ...(t >= 12 ? [{ kind: 'cta', box: box(0.25, 0.4, 0.75, 0.48), text: 'Order now' }] : []),
    ] });
  }
  const fr = [];
  for (let i = 0; i < duration * 4; i++) {
    fr.push({ t: i / 4, shares: { brand: 0.06, product: 0.14, face: 0.35, text: i / 4 >= 12 ? 0.1 : 0, cta: i / 4 >= 12 ? 0.1 : 0 }, focus: 0.6, motion: 0.2 });
  }
  const j = s => ({ score: s, why: 'Seen in the video.', at: 2 });
  return {
    channel: 'tiktok', duration, pic: { w: 1080, h: 1920 }, cuts: [2, 5, 8, 11, 13], frames: fr, stills,
    judged: { hook: j(3), native: j(3), distinctive: j(2), brand_role: j(3), one_message: j(3), emotion: j(2), payoff: j(2), music_fit: j(2), benefit_shown: j(3), proof: j(2), takeaway: 'It keeps you fresh all day.', feeling: 'reassured' },
    analysis: { voiceover: true, captions: true, has_text_overlay: true, cta: true, cta_text: 'Order now', reasons: ['48 hour protection', 'no stains'], direct_action: true, offer: '', urgency: false },
    keyMessage: null, contentOrigin: 'Brand', ...over,
  };
}

test('pass marks: more is better, and the bands hold', () => {
  assert.strictEqual(S.traffic(5, 1.5, 4).rating, 'positive');
  assert.strictEqual(S.traffic(2, 1.5, 4).rating, 'medium');
  assert.strictEqual(S.traffic(1, 1.5, 4).rating, 'negative');
  assert.ok(S.traffic(5, 1.5, 4).points > S.traffic(2, 1.5, 4).points && S.traffic(2, 1.5, 4).points > S.traffic(1, 1.5, 4).points);
  assert.strictEqual(S.traffic(2, 3, 5, { highPositive: false }).rating, 'positive');
  assert.strictEqual(S.traffic(8, 3, 5, { highPositive: false }).rating, 'negative');
  assert.strictEqual(S.band(4, 2, 9).rating, 'positive');
  assert.strictEqual(S.band(0, 2, 9).rating, 'negativeTooLow');
  assert.strictEqual(S.traffic(null, 1, 2).points, null);
});

test('a result has the shape the report and the objective scores read', () => {
  const s = S.scoreEngine(evidence());
  assert.strictEqual(s.engine, 'lens');
  assert.deepStrictEqual(s.categories.map(c => c.name), ['Attention', 'Branding', 'Processing Ease', 'Emotional Engagement', 'Persuasion']);
  assert.ok(s.total.score >= 70 && s.total.score <= 100, `a strong video scores ${s.total.score}`);
  assert.strictEqual(s.categories.find(c => c.name === 'Persuasion').unweighted, true);
  assert.ok(s.placements.tiktok && s.placements.instagram_feed && !s.placements.youtube);
  for (const k of s.kpis) {
    assert.ok(['positive', 'medium', 'negative', 'negativeTooLow', 'negativeTooHigh', 'notAvailable'].includes(k.rating), k.id);
    if (k.rating === 'positive') assert.strictEqual(k.tip, null);
  }
  // The objective scores are built from it without knowing which engine made it.
  const funnel = L.scoreFunnel({ a: evidence().analysis, bs: s, sound: null, meta: { duration: 15 }, objective: 'Conversion' });
  assert.strictEqual(funnel.basis, 'full');
  assert.ok(funnel.stages.Conversion.score > 0 && funnel.stages.Awareness.score > 0);
  assert.strictEqual(L.kpiScore(s, 'brandAvailableFirstNSeconds'), 1);
});

test('a weak video scores low, and each miss says what and when', () => {
  const ev = evidence();
  ev.stills = ev.stills.map(st => ({ t: st.t, things: st.t >= 13 ? [{ kind: 'brand', box: box(0.8, 0.9, 0.95, 0.96), text: '' }] : [] }));
  ev.frames = ev.frames.map(f => ({ ...f, shares: { brand: f.t >= 13 ? 0.01 : 0, product: 0, face: 0, text: 0, cta: 0 }, focus: 0.3, motion: 0.01 }));
  ev.cuts = [];
  const j = s => ({ score: s, why: 'Nothing happens.', at: 0 });
  ev.judged = { hook: j(1), native: j(1), distinctive: j(1), brand_role: j(1), one_message: j(1), emotion: j(1), payoff: j(1), benefit_shown: j(0), proof: j(0) };
  ev.analysis = { voiceover: true, captions: false, has_text_overlay: false, cta: false, reasons: [] };
  const weak = S.scoreEngine(ev), strong = S.scoreEngine(evidence());
  assert.ok(weak.total.score < 50 && weak.total.score < strong.total.score - 25, `weak ${weak.total.score}, strong ${strong.total.score}`);
  const early = weak.kpis.find(k => k.id === 'brandAvailableFirstNSeconds');
  assert.strictEqual(early.rating, 'negative');
  assert.match(early.tip, /first appears at 13s/);
  assert.strictEqual(early.at, 13);
  // The logo in the bottom corner sits under the app's own buttons.
  assert.strictEqual(weak.kpis.find(k => k.id === 'safeZone').rating, 'negative');
});

test('the same video is judged for each placement on that placement\'s rules', () => {
  const s = S.scoreEngine(evidence({ pic: { w: 1920, h: 1080 }, duration: 15 }));
  const yt = S.scoreEngine(evidence({ pic: { w: 1920, h: 1080 }, channel: 'youtube' }));
  assert.strictEqual(s.kpis.find(k => k.id === 'formatFit').rating, 'negative');     // landscape on TikTok
  assert.strictEqual(yt.kpis.find(k => k.id === 'formatFit').rating, 'positive');    // landscape on YouTube
  assert.deepStrictEqual(Object.keys(yt.placements), ['youtube', 'youtube_shorts']);
});

test('key-message checks appear only with a key message; creators get more time to show the brand', () => {
  assert.ok(!S.scoreEngine(evidence()).kpis.some(k => k.id === 'fitToMessageVisual'));
  const ev = evidence({ keyMessage: 'Fresh all day' });
  ev.judged.message_shown = { score: 3, why: 'Shown.', at: 4 };
  ev.judged.message_said = { score: 2, why: 'Said once.', at: 9 };
  assert.strictEqual(S.scoreEngine(ev).kpis.find(k => k.id === 'fitToMessageVisual').rating, 'positive');

  const late = evidence();
  late.stills = late.stills.map(st => ({ t: st.t, things: st.things.filter(x => x.kind !== 'brand' || st.t >= 4) }));
  const k = s => s.kpis.find(x => x.id === 'brandAvailableFirstNSeconds');
  assert.strictEqual(k(S.scoreEngine(late)).rating, 'negative');
  assert.strictEqual(k(S.scoreEngine({ ...late, contentOrigin: 'Creator' })).rating, 'positive');
});

test('attention over time is one value a second per kind, capped at sixty columns', () => {
  const s = S.scoreEngine(evidence());
  assert.strictEqual(s.attention.step, 1);
  assert.strictEqual(s.attention.brand.length, 15);
  assert.strictEqual(s.attention.brand[0], 6);
  const long = evidence({ duration: 150 });
  assert.ok(S.scoreEngine(long).attention.brand.length <= 60);
});

test('an in-house briefing needs no business group or category', () => {
  const { buildOwnBriefing } = require('../server/brainsuite/service');
  const b = buildOwnBriefing({ channel: 'tiktok', assetName: 'Launch 15s', brandName: 'Acme', contentType: 'Others Say', keyMessage: 'Fresh all day' });
  assert.strictEqual(b.contentOrigin, 'Creator');
  assert.deepStrictEqual(b.intendedMessages, ['Fresh all day']);
  assert.throws(() => buildOwnBriefing({ channel: 'tv' }), /placement/);
});
