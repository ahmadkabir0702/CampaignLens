/**
 * What the in-house engine keeps (server/049_own_pretest_engine.sql): which
 * accounts use it, and the heatmap video and stills of each test.
 * Plain queries, no logic.
 */
const { query } = require('../../db');

/** True when this account's pre-tests are scored in-house. False before 049 has run. */
async function onFor(username) {
  if (!username) return false;
  try {
    const { rows } = await query(
      `select to_jsonb(u) ->> 'use_own_pretest' as v from app_users u where u.username = $1`, [username]);
    return !!rows[0] && rows[0].v === 'true';
  } catch (e) {
    return false;
  }
}

/** In-house pre-tests started today (Colombo time), for the daily limit. */
async function startedToday() {
  const { rows } = await query(
    `select count(*)::int as n from brainsuite_jobs j
      where j.kind = 'pretest' and to_jsonb(j) ->> 'engine' = 'lens'
        and j.started_at >= (date_trunc('day', now() at time zone 'Asia/Colombo') at time zone 'Asia/Colombo')`);
  return rows[0].n;
}

async function saveMedia(jobId, items) {
  for (const m of items) {
    await query(
      `insert into lens_media (job_id, k, label, t, mime, data) values ($1,$2,$3,$4,$5,$6)
       on conflict (job_id, k) do update set label = excluded.label, t = excluded.t,
         mime = excluded.mime, data = excluded.data, created_at = now()`,
      [jobId, m.k, m.label || null, m.t == null ? null : m.t, m.mime, m.data]);
  }
}

/** What a test has, without the bytes. */
async function listMedia(jobId) {
  const { rows } = await query(
    `select k, label, t, mime, octet_length(data) as bytes from lens_media where job_id = $1 order by k`, [jobId]);
  return rows;
}

async function getMedia(jobId, k) {
  const { rows } = await query(`select k, mime, data from lens_media where job_id = $1 and k = $2`, [jobId, k]);
  return rows[0] || null;
}

async function removeMedia(jobId) {
  await query(`delete from lens_media where job_id = $1`, [jobId]);
}

// Heatmaps go when their report goes.
async function expire() {
  const { rows } = await query(
    `delete from lens_media m using brainsuite_jobs j
      where m.job_id = j.id and j.status in ('expired', 'failed') returning m.k`);
  return rows.length;
}

module.exports = { onFor, startedToday, saveMedia, listMedia, getMedia, removeMedia, expire };
