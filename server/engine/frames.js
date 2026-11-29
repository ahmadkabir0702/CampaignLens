/**
 * Everything the pre-test engine reads from the video file itself, through
 * ffmpeg (server/lens/ffmpeg.js, with its guard rails: local files only, a
 * time limit on every run, no shell).
 *
 *   size       the picture size as it is shown (after rotation)
 *   cuts       when each scene change happens
 *   sampleRaw  small RGB frames on a fixed time grid, for the attention model
 *   stills     JPEG frames at chosen moments, for locating things on screen
 *   renderHeat the attention heatmap laid over the video
 */
const fs = require('fs');
const path = require('path');
const ffmpeg = require('../lens/ffmpeg');

const SAFE = ['-hide_banner', '-nostdin', '-protocol_whitelist', 'file'];

/** Picture size as shown, and the frame rate. */
async function size(filePath) {
  const { stderr } = await ffmpeg.run([...SAFE, '-i', filePath, '-frames:v', '1', '-vf', 'showinfo', '-f', 'null', '-'],
    { timeoutMs: 30000 });
  const m = stderr.match(/Parsed_showinfo.*?\bs:(\d+)x(\d+)/);
  if (!m) throw new Error('The picture size could not be read.');
  const fps = (stderr.match(/, ([\d.]+) fps/) || [])[1];
  return { w: Number(m[1]), h: Number(m[2]), fps: fps ? Number(fps) : null };
}

/** Scene changes, in seconds from the start. */
async function cuts(filePath, threshold = 0.2) {
  const { stderr } = await ffmpeg.run([...SAFE, '-i', filePath, '-an',
    '-vf', `scale=160:-2,select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-'], { timeoutMs: 180000 });
  const out = [];
  const re = /Parsed_showinfo.*?pts_time:([\d.]+)/g;
  let m;
  while ((m = re.exec(stderr))) {
    const t = Number(m[1]);
    // Two changes inside a quarter second are one cut (a flash or a dissolve).
    if (t > 0.2 && (!out.length || t - out[out.length - 1] > 0.25)) out.push(Math.round(t * 100) / 100);
  }
  return out;
}

/** The sampling grid for the attention model: up to 4 frames a second, 240 frames at most. */
function grid(duration, pic) {
  const fps = Math.max(1, Math.min(4, Math.floor((240 / Math.max(1, duration)) * 2) / 2));
  const long = 96;
  const w = pic.w >= pic.h ? long : Math.max(16, Math.round((long * pic.w) / pic.h / 2) * 2);
  const h = pic.h > pic.w ? long : Math.max(16, Math.round((long * pic.h) / pic.w / 2) * 2);
  return { fps, w, h };
}

/** Small RGB frames on the grid, as one Buffer (w * h * 3 bytes a frame). */
async function sampleRaw(filePath, g, dir) {
  const out = path.join(dir, 'grid.rgb');
  await ffmpeg.run([...SAFE, '-loglevel', 'error', '-i', filePath, '-an',
    '-vf', `fps=${g.fps},scale=${g.w}:${g.h}:flags=area`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-y', out],
    { timeoutMs: 240000 });
  if (!fs.existsSync(out)) throw new Error('The video frames could not be read.');
  const buf = fs.readFileSync(out);
  fs.unlinkSync(out);
  const n = Math.floor(buf.length / (g.w * g.h * 3));
  if (!n) throw new Error('The video has no frames that could be read.');
  return { buf, n };
}

/**
 * The moments to look at closely. The first three seconds every half second
 * (the opening decides most of the result), then evenly to the end, and the
 * last frame. Fifty at most.
 */
function stillTimes(duration) {
  const d = Math.max(0.5, duration);
  const times = [];
  for (let t = 0; t < Math.min(3, d - 0.05); t += 0.5) times.push(t);
  const rest = Math.max(0, d - 3);
  const step = Math.max(1, Math.ceil(rest / 42));
  for (let t = 3; t < d - 0.3; t += step) times.push(t);
  const last = Math.max(0, d - 0.25);
  if (!times.length || last - times[times.length - 1] > 0.4) times.push(last);
  return times.map(t => Math.round(t * 100) / 100);
}

/** One JPEG for each moment. Returns [{ t, file }] for the ones that came out. */
async function stills(filePath, times, dir, maxSide = 512) {
  const out = [];
  const vf = `scale='if(gt(iw,ih),${maxSide},-2)':'if(gt(iw,ih),-2,${maxSide})'`;
  for (let i = 0; i < times.length; i++) {
    const file = path.join(dir, `s${String(i).padStart(3, '0')}.jpg`);
    await ffmpeg.run([...SAFE, '-loglevel', 'error', '-ss', times[i].toFixed(2), '-i', filePath,
      '-frames:v', '1', '-vf', vf, '-q:v', '5', '-y', file], { timeoutMs: 30000 });
    if (fs.existsSync(file) && fs.statSync(file).size > 0) out.push({ t: times[i], file });
  }
  return out;
}

/**
 * The heatmap video: the attention frames (RGBA, grid size) scaled up,
 * softened and laid over the original, 480 pixels on the long side.
 */
async function renderHeat(filePath, heatFile, g, pic, out) {
  const long = 480;
  const W = pic.w >= pic.h ? long : Math.round((long * pic.w) / pic.h / 2) * 2;
  const H = pic.h > pic.w ? long : Math.round((long * pic.h) / pic.w / 2) * 2;
  await ffmpeg.run([...SAFE, '-loglevel', 'error', '-i', filePath,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${g.w}x${g.h}`, '-r', String(g.fps), '-i', heatFile,
    '-filter_complex',
    `[0:v]scale=${W}:${H},fps=12,eq=saturation=0.55:brightness=-0.04[base];` +
    `[1:v]scale=${W}:${H}:flags=bicubic,gblur=sigma=${Math.round(W / 40)},fps=12[heat];` +
    `[base][heat]overlay=shortest=1:format=auto[v]`,
    '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '64k', '-movflags', '+faststart', '-y', out], { timeoutMs: 300000 });
  if (!fs.existsSync(out) || !fs.statSync(out).size) throw new Error('The heatmap video could not be made.');
  return { w: W, h: H };
}

/** One JPEG from a video at a moment, as a Buffer. Null if it did not come out. */
async function frameAt(videoFile, t, dir, name, width = 480) {
  const file = path.join(dir, `${name}.jpg`);
  await ffmpeg.run([...SAFE, '-loglevel', 'error', '-ss', Math.max(0, t).toFixed(2), '-i', videoFile,
    '-frames:v', '1', '-vf', `scale=${width}:-2`, '-q:v', '4', '-y', file], { timeoutMs: 30000 });
  if (!fs.existsSync(file) || !fs.statSync(file).size) return null;
  const buf = fs.readFileSync(file);
  fs.unlinkSync(file);
  return buf;
}

module.exports = { size, cuts, grid, sampleRaw, stillTimes, stills, renderHeat, frameAt };
