/**
 * The attention model: where people are likely to look, frame by frame.
 *
 * It is a prediction built from what eye-tracking research keeps finding,
 * not a recording of real viewers:
 *
 *   contrast  areas that differ from their surroundings in brightness or
 *             colour draw the eye (centre-surround contrast, two scales)
 *   motion    whatever moves between frames draws it more
 *   faces     people look at faces first
 *   text      on-screen words are read
 *   centre    with nothing else to go on, people look near the middle
 *
 * The brand and the product get no boost of their own. They earn attention
 * the way they would on a phone: by being large, contrasting, moving, central
 * or next to a face. That is what makes "attention on the brand" a fair test.
 *
 * Pure functions on typed arrays. No ffmpeg, no network.
 *
 *   frames   Buffer of RGB frames, w * h * 3 bytes each
 *   things   for each frame, what is on screen: [{ kind, box: [x0, y0, x1, y1] }]
 *            with box edges as 0 to 1 shares of the picture
 */

// How much each part counts. Faces and motion lead, as they do in viewing studies.
const W = { contrast: 1.0, motion: 1.3, face: 1.5, text: 0.8, centreFloor: 0.35, carry: 0.35 };

/** Mean of a square window around every pixel, by summed-area table. */
function boxBlur(src, w, h, r) {
  const sat = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = sat[y1 * (w + 1) + x1] - sat[y0 * (w + 1) + x1] - sat[y1 * (w + 1) + x0] + sat[y0 * (w + 1) + x0];
      out[y * w + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/** How much each pixel differs from its surroundings, at two sizes. */
function contrast(ch, w, h) {
  const m = Math.min(w, h);
  const out = new Float32Array(w * h);
  for (const [a, b] of [[Math.max(1, Math.round(m * 0.03)), Math.round(m * 0.14)], [Math.max(1, Math.round(m * 0.07)), Math.round(m * 0.3)]]) {
    const near = boxBlur(ch, w, h, a), far = boxBlur(ch, w, h, b);
    for (let i = 0; i < out.length; i++) out[i] += Math.abs(near[i] - far[i]);
  }
  return out;
}

/**
 * Scale a map to 0..1 and favour maps with a few strong peaks over maps that
 * are busy everywhere (a busy map says little about where the eye goes).
 */
function peaky(map) {
  let max = 0, sum = 0;
  for (let i = 0; i < map.length; i++) { if (map[i] > max) max = map[i]; sum += map[i]; }
  if (max <= 1e-6) return map.fill(0);
  const mean = sum / map.length / max;
  const k = (1 - mean) * (1 - mean) / max;
  for (let i = 0; i < map.length; i++) map[i] *= k;
  return map;
}

function centreMap(w, h) {
  const out = new Float32Array(w * h);
  const sx = w * 0.38, sy = h * 0.34;
  // A little above the middle: where the subject sits in vertical video.
  const cx = (w - 1) / 2, cy = (h - 1) * 0.46;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const g = Math.exp(-(((x - cx) ** 2) / (2 * sx * sx) + ((y - cy) ** 2) / (2 * sy * sy)));
      out[y * w + x] = W.centreFloor + (1 - W.centreFloor) * g;
    }
  }
  return out;
}

function clampBox(box) {
  if (!Array.isArray(box) || box.length !== 4) return null;
  const [x0, y0, x1, y1] = box.map(v => Math.max(0, Math.min(1, Number(v))));
  if (!(x1 > x0) || !(y1 > y0)) return null;
  return [x0, y0, x1, y1];
}

/** Adds a soft blob over a face: strongest around the eyes. */
function addFace(map, w, h, box, weight) {
  const cx = ((box[0] + box[2]) / 2) * w, cy = (box[1] + (box[3] - box[1]) * 0.42) * h;
  const sx = Math.max(1.5, ((box[2] - box[0]) * w) / 2.2), sy = Math.max(1.5, ((box[3] - box[1]) * h) / 2.2);
  const x0 = Math.max(0, Math.floor(cx - 3 * sx)), x1 = Math.min(w - 1, Math.ceil(cx + 3 * sx));
  const y0 = Math.max(0, Math.floor(cy - 3 * sy)), y1 = Math.min(h - 1, Math.ceil(cy + 3 * sy));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      map[y * w + x] += weight * Math.exp(-(((x - cx) ** 2) / (2 * sx * sx) + ((y - cy) ** 2) / (2 * sy * sy)));
    }
  }
}

/** Adds an even lift over a block of text, fading at its edges. */
function addText(map, w, h, box, weight) {
  const x0 = Math.floor(box[0] * w), x1 = Math.min(w - 1, Math.ceil(box[2] * w));
  const y0 = Math.floor(box[1] * h), y1 = Math.min(h - 1, Math.ceil(box[3] * h));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) map[y * w + x] += weight;
}

/** Share of a frame's attention that falls inside a box (with a small margin). */
function shareIn(map, w, h, box, pad = 0.015) {
  const x0 = Math.max(0, Math.floor((box[0] - pad) * w)), x1 = Math.min(w, Math.ceil((box[2] + pad) * w));
  const y0 = Math.max(0, Math.floor((box[1] - pad) * h)), y1 = Math.min(h, Math.ceil((box[3] + pad) * h));
  let s = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += map[y * w + x];
  return s;
}

/** Share of attention on any of several boxes, counting overlaps once. */
function shareInAny(map, w, h, boxes, pad = 0.015) {
  if (!boxes.length) return 0;
  if (boxes.length === 1) return shareIn(map, w, h, boxes[0], pad);
  const hit = new Uint8Array(w * h);
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor((b[0] - pad) * w)), x1 = Math.min(w, Math.ceil((b[2] + pad) * w));
    const y0 = Math.max(0, Math.floor((b[1] - pad) * h)), y1 = Math.min(h, Math.ceil((b[3] + pad) * h));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hit[y * w + x] = 1;
  }
  let s = 0;
  for (let i = 0; i < hit.length; i++) if (hit[i]) s += map[i];
  return s;
}

/** How concentrated a frame's attention is: the share held by its strongest tenth. */
function focusOf(map) {
  const sorted = Float32Array.from(map).sort();
  let s = 0;
  for (let i = Math.floor(sorted.length * 0.9); i < sorted.length; i++) s += sorted[i];
  return s;
}

/**
 * Attention maps for every frame.
 *
 *   opts.cutFrames  Set of frame indexes that start a new scene (attention
 *                   does not carry over a cut)
 * Returns { maps: [Float32Array summing to 1], motion: [0..1 per frame] }.
 */
function attentionMaps(frames, n, w, h, things = [], opts = {}) {
  const px = w * h;
  const centre = centreMap(w, h);
  const cutFrames = opts.cutFrames || new Set();
  const maps = [];
  const motionLevel = [];
  let prevI = null, prevMap = null;

  for (let f = 0; f < n; f++) {
    const off = f * px * 3;
    const I = new Float32Array(px), RG = new Float32Array(px), BY = new Float32Array(px);
    for (let i = 0; i < px; i++) {
      const r = frames[off + i * 3], g = frames[off + i * 3 + 1], b = frames[off + i * 3 + 2];
      I[i] = (r + g + b) / 3;
      RG[i] = r - g;
      BY[i] = b - (r + g) / 2;
    }
    const cI = peaky(contrast(I, w, h));
    const cRG = contrast(RG, w, h), cBY = contrast(BY, w, h);
    for (let i = 0; i < px; i++) cRG[i] += cBY[i];
    const cC = peaky(cRG);

    // Motion: what changed since the last frame, less the change that is
    // everywhere (a camera move shifts every pixel and tells the eye little).
    const mot = new Float32Array(px);
    let level = 0;
    const isCut = cutFrames.has(f);
    if (prevI && !isCut) {
      let mean = 0;
      for (let i = 0; i < px; i++) { mot[i] = Math.abs(I[i] - prevI[i]); mean += mot[i]; }
      mean /= px;
      level = Math.min(1, mean / 18);
      for (let i = 0; i < px; i++) mot[i] = Math.max(0, mot[i] - mean * 0.8);
      const soft = boxBlur(mot, w, h, Math.max(1, Math.round(Math.min(w, h) * 0.03)));
      for (let i = 0; i < px; i++) mot[i] = Math.min(1, soft[i] / 28);
    } else if (isCut) {
      level = 1;
    }
    motionLevel.push(level);
    prevI = I;

    const map = new Float32Array(px);
    let bmax = 0;
    for (let i = 0; i < px; i++) {
      map[i] = W.contrast * (cI[i] + cC[i]) / 2 + W.motion * mot[i];
      if (map[i] > bmax) bmax = map[i];
    }
    if (bmax > 1e-6) for (let i = 0; i < px; i++) map[i] /= bmax;

    for (const t of things[f] || []) {
      const box = clampBox(t.box);
      if (!box) continue;
      if (t.kind === 'face') addFace(map, w, h, box, W.face);
      else if (t.kind === 'text' || t.kind === 'cta') addText(map, w, h, box, W.text);
    }

    let sum = 0;
    for (let i = 0; i < px; i++) {
      const v = map[i] * centre[i];
      map[i] = v * Math.sqrt(v);          // sharpen: the eye picks, it does not average
      sum += map[i];
    }
    if (sum <= 1e-9) { map.set(centre); sum = 0; for (let i = 0; i < px; i++) sum += map[i]; }
    for (let i = 0; i < px; i++) map[i] /= sum;

    // The eye lags: part of where it was carries into this frame.
    if (prevMap && !isCut) for (let i = 0; i < px; i++) map[i] = (1 - W.carry) * map[i] + W.carry * prevMap[i];
    prevMap = map;
    maps.push(map);
  }
  return { maps, motion: motionLevel };
}

/** Heatmap colours for one frame: RGBA, clear where attention is low. */
function heatRGBA(map, out, offset = 0) {
  let max = 0;
  for (let i = 0; i < map.length; i++) if (map[i] > max) max = map[i];
  const stops = [[0.18, 40, 120, 255], [0.42, 30, 210, 130], [0.66, 255, 215, 30], [1, 255, 45, 20]];
  for (let i = 0; i < map.length; i++) {
    const v = max > 0 ? Math.sqrt(map[i] / max) : 0;
    const o = offset + i * 4;
    if (v < 0.18) { out[o] = 0; out[o + 1] = 0; out[o + 2] = 0; out[o + 3] = 0; continue; }
    let k = 1;
    while (k < stops.length - 1 && v > stops[k][0]) k++;
    const a = stops[k - 1], b = stops[k];
    const t = Math.max(0, Math.min(1, (v - a[0]) / (b[0] - a[0])));
    out[o] = Math.round(a[1] + (b[1] - a[1]) * t);
    out[o + 1] = Math.round(a[2] + (b[2] - a[2]) * t);
    out[o + 2] = Math.round(a[3] + (b[3] - a[3]) * t);
    out[o + 3] = Math.round(Math.min(1, (v - 0.18) / 0.5) * 175);
  }
  return out;
}

module.exports = { attentionMaps, shareIn, shareInAny, focusOf, heatRGBA, clampBox, boxBlur, WEIGHTS: W };
