/**
 * Images for the PDF of a pre-test report.
 *
 * A PDF cannot play the attention heatmap video, so six moments of it are
 * taken out as stills, spread evenly from start to end. The video is read
 * once per test and the frames are kept in memory for 20 minutes, so the
 * six image requests of one download (and a second download soon after)
 * do the work once.
 *
 * The heatmap images (stills and scene montage) come through the same
 * fetch: some image hosts answer without an image content type, so the
 * first bytes decide what the file is.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const ffmpeg = require('../lens/ffmpeg');

const FRAME_COUNT = 6;
const KEEP_MS = 20 * 60 * 1000;
const MAX_VIDEO_BYTES = 120 * 1024 * 1024;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

/** What an image file is, from its first bytes. */
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.slice(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  return null;
}

/** Fetches one image from the scoring host. Throws with a status the route can pass on. */
async function fetchImage(url) {
  const r = await axios.get(url, {
    responseType: 'arraybuffer', timeout: 30000, maxContentLength: MAX_IMAGE_BYTES, maxRedirects: 3,
    validateStatus: () => true,
  });
  if (r.status >= 400) {
    const e = new Error(`Image host answered ${r.status}`);
    e.upstream = r.status;
    throw e;
  }
  const buf = Buffer.from(r.data);
  const type = sniff(buf);
  if (!type) {
    const e = new Error(`Not an image (${String(r.headers['content-type'] || 'no type')}, ${buf.length} bytes)`);
    e.upstream = 502;
    throw e;
  }
  return { type, buf };
}

// ── Frames from the heatmap video ───────────────────────────────────────────
const frameCache = new Map();   // key -> { at, promise }

function tidy() {
  const t = Date.now();
  for (const [k, v] of frameCache) if (t - v.at > KEEP_MS) frameCache.delete(k);
}

async function download(url, file) {
  const r = await axios.get(url, { responseType: 'stream', timeout: 60000, maxRedirects: 3, validateStatus: () => true });
  if (r.status >= 400) {
    r.data.destroy();
    const e = new Error(`Video host answered ${r.status}`);
    e.upstream = r.status;
    throw e;
  }
  await new Promise((resolve, reject) => {
    let size = 0;
    const out = fs.createWriteStream(file);
    r.data.on('data', (d) => {
      size += d.length;
      if (size > MAX_VIDEO_BYTES) { r.data.destroy(); out.destroy(); reject(new Error('The heatmap video is too large.')); }
    });
    r.data.on('error', reject);
    out.on('error', reject);
    out.on('finish', resolve);
    r.data.pipe(out);
  });
}

async function extract(url) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-heat-'));
  try {
    const video = path.join(dir, 'heat.mp4');
    await download(url, video);
    const info = await ffmpeg.probe(video);
    if (!info.hasVideo || !info.duration) throw new Error('The heatmap video could not be read.');
    const d = info.duration;
    const times = Array.from({ length: FRAME_COUNT }, (_, i) => Math.min(d - 0.05, ((i + 0.5) / FRAME_COUNT) * d));
    const frames = [];
    for (let i = 0; i < times.length; i++) {
      const out = path.join(dir, `f${i}.jpg`);
      await ffmpeg.run(['-hide_banner', '-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file',
        '-ss', times[i].toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', '-y', out],
        { timeoutMs: 30000 });
      if (fs.existsSync(out)) frames.push({ t: Number(times[i].toFixed(1)), buf: fs.readFileSync(out) });
    }
    if (!frames.length) throw new Error('No frames could be taken from the heatmap video.');
    return { duration: Number(d.toFixed(1)), frames };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Six stills from the heatmap video at `url`, cached by `key` (the test).
 * Resolves { duration, frames: [{ t, buf }] }.
 */
function heatFrames(key, url) {
  tidy();
  const k = `${key}:${crypto.createHash('sha1').update(String(url).split('?')[0]).digest('hex').slice(0, 12)}`;
  const hit = frameCache.get(k);
  if (hit) return hit.promise;
  const promise = extract(url);
  frameCache.set(k, { at: Date.now(), promise });
  promise.catch(() => frameCache.delete(k));
  return promise;
}

module.exports = { sniff, fetchImage, heatFrames, FRAME_COUNT };
