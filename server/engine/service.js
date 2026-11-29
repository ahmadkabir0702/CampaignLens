/**
 * The in-house pre-test engine: one video in, one scored report out.
 *
 * It replaces the outside scoring service for accounts it is switched on for
 * (app_users.use_own_pretest, migration 049) and for nobody else. The result
 * has the same shape, so the report, the objective scores and Ask Lens do
 * not change.
 *
 * What it does with a video, in order:
 *   1. measures it: size, length, scene changes, movement (ffmpeg)
 *   2. takes up to fifty stills and has the model box the brand, the
 *      product, faces, text and any call to action on each
 *   3. runs the attention model over the whole video, four frames a second
 *   4. has the model answer eleven fixed questions about the whole video
 *   5. turns all of that into checks, category scores and a total against
 *      fixed pass marks (score.js)
 *   6. renders the attention heatmap over the video, and stills from it
 *
 * Steps 2 and 4 run side by side. A 30 second video takes about a minute.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const frames = require('./frames');
const attention = require('./attention');
const observe = require('./observe');
const { scoreEngine } = require('./score');

/** The things on screen at each attention frame: taken from the nearest still in the same scene. */
function thingsOnGrid(located, n, fps, cuts) {
  const scene = t => cuts.reduce((k, c) => (t >= c ? k + 1 : k), 0);
  const out = [];
  for (let f = 0; f < n; f++) {
    const t = f / fps;
    let best = null, bestGap = Infinity;
    for (const s of located) {
      const gap = Math.abs(s.t - t) + (scene(s.t) === scene(t) ? 0 : 1000);
      if (gap < bestGap) { best = s; bestGap = gap; }
    }
    // A still from another scene says nothing about this one.
    out.push(best && bestGap < 1000 ? best.things : []);
  }
  return out;
}

/** Measures, locates, models attention and judges. Returns the evidence score.js reads. */
async function gather({ filePath, info, ai, dir, brandName, keyMessage, placement, contentOrigin, onStep = () => {} }) {
  const duration = info.duration || 0;
  if (!duration) throw new Error('The length of the video could not be read.');
  if (!ai) throw new Error('Video analysis is not connected on this server.');

  onStep('measuring');
  const pic = await frames.size(filePath);
  const [cuts, g] = [await frames.cuts(filePath), frames.grid(duration, pic)];
  const raw = await frames.sampleRaw(filePath, g, dir);

  onStep('looking');
  const stillFiles = await frames.stills(filePath, frames.stillTimes(duration), dir);
  if (!stillFiles.length) throw new Error('No frames could be taken from the video.');
  const [loc, jud] = await Promise.all([
    observe.locate(ai, stillFiles, { brandName }),
    observe.judge(ai, filePath, { brandName, keyMessage, placement, contentOrigin }),
  ]);
  for (const s of stillFiles) { try { fs.unlinkSync(s.file); } catch (e) { /* temp file */ } }

  onStep('attention');
  const things = thingsOnGrid(loc.stills, raw.n, g.fps, cuts);
  const cutFrames = new Set(cuts.map(c => Math.round(c * g.fps)));
  const { maps, motion } = attention.attentionMaps(raw.buf, raw.n, g.w, g.h, things, { cutFrames });

  const boxesOf = (list, kinds) => list.filter(x => kinds.includes(x.kind)).map(x => x.box);
  const perFrame = maps.map((map, f) => {
    const here = things[f];
    const share = kinds => attention.shareInAny(map, g.w, g.h, boxesOf(here, kinds));
    return {
      t: f / g.fps,
      shares: { brand: share(['brand']), product: share(['product']), face: share(['face']), text: share(['text', 'cta']), cta: share(['cta']) },
      focus: attention.focusOf(map),
      motion: motion[f],
    };
  });

  return {
    ev: { duration, pic, cuts, frames: perFrame, stills: loc.stills, judged: jud.judged },
    maps, grid: g, pic,
    costUsd: (loc.costUsd || 0) + (jud.costUsd || 0),
  };
}

/** The heatmap video, four labelled stills and six evenly spaced frames (for the PDF). */
async function renderMedia({ filePath, maps, grid: g, pic, ev, dir }) {
  const px = g.w * g.h * 4;
  const heat = Buffer.alloc(maps.length * px);
  maps.forEach((m, f) => attention.heatRGBA(m, heat, f * px));
  const heatFile = path.join(dir, 'heat.rgba');
  const movie = path.join(dir, 'heat.mp4');
  fs.writeFileSync(heatFile, heat);
  await frames.renderHeat(filePath, heatFile, g, pic, movie);
  fs.unlinkSync(heatFile);

  const d = ev.duration;
  const best = kind => {
    let top = null;
    for (const f of ev.frames) if ((f.shares[kind] || 0) > 0 && (!top || f.shares[kind] > top.shares[kind])) top = f;
    return top ? top.t : null;
  };
  const picks = [
    ['The opening', Math.min(1, d / 4)],
    ['Brand at its clearest', best('brand')],
    ['Product at its clearest', best('product')],
    ['The last scene', Math.max(0, d - 0.6)],
  ].filter(p => p[1] != null);

  const media = [];
  for (let i = 0; i < picks.length; i++) {
    const buf = await frames.frameAt(movie, Math.min(picks[i][1], d - 0.1), dir, `st${i}`);
    if (buf) media.push({ k: `still${i}`, label: picks[i][0], t: Math.round(picks[i][1] * 10) / 10, mime: 'image/jpeg', data: buf });
  }
  for (let i = 0; i < 6; i++) {
    const t = Math.min(d - 0.05, ((i + 0.5) / 6) * d);
    const buf = await frames.frameAt(movie, t, dir, `fr${i}`);
    if (buf) media.push({ k: `frame${i}`, label: null, t: Math.round(t * 10) / 10, mime: 'image/jpeg', data: buf });
  }
  media.push({ k: 'heatmovie', label: 'Attention heatmap', t: null, mime: 'video/mp4', data: fs.readFileSync(movie) });
  fs.unlinkSync(movie);
  return media;
}

/**
 * One whole test. `analysis` is the creative analysis the worker already ran
 * (captions, reasons, call to action, what is said).
 * Returns { summary, media, costUsd }.
 */
async function run({ filePath, info, ai, analysis, channel, brandName, keyMessage, placement, contentOrigin, onStep }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-engine-'));
  try {
    const got = await gather({ filePath, info, ai, dir, brandName, keyMessage, placement, contentOrigin, onStep });
    const summary = scoreEngine({ ...got.ev, channel, analysis: analysis || {}, keyMessage: keyMessage || null, contentOrigin });
    let media = [];
    try {
      if (onStep) onStep('heatmap');
      media = await renderMedia({ filePath, maps: got.maps, grid: got.grid, pic: got.pic, ev: got.ev, dir });
    } catch (e) {
      // The scores stand without the heatmap; the report says it is missing.
      console.error(`[engine] heatmap not made: ${e.message}`);
    }
    return { summary, media, costUsd: got.costUsd };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { run, gather, renderMedia, thingsOnGrid };
