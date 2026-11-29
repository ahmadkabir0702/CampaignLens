/**
 * Builds the demo brand's data as SQL.
 *
 *   node scripts/demo/build.js > server/demo/demo_seed.sql
 *
 * The output creates one database function, demo_seed(). Running
 *   select demo_seed();
 * removes whatever demo data is there and loads it again with every date
 * counted back from today, so "running now" and "last week" stay true
 * however long the demo account is kept. The server calls it once a night
 * when it exists (server/chat/scheduler.js).
 *
 * Nothing is random at load time: the same build gives the same demo.
 * Ratings are not written anywhere. Each creative's numbers are set so the
 * database's own views rate it the way scripts/demo/data.js asks, against
 * benchmarks the seed adds for the demo brand only.
 */
const { BRAND, CAMPAIGNS, CREATORS, CREATIVES, SOV } = require('./data');
const { scoreEngine } = require('../../server/engine/score');
const { scoreSound, scoreFunnel } = require('../../server/lens/score');

// ── Small tools ──────────────────────────────────────────────────────────────
function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hash = s => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const R = key => rng(hash(key));
const between = (r, lo, hi) => lo + (hi - lo) * r();
const round = (v, dp = 0) => Number(Number(v).toFixed(dp));
const q = v => (v === null || v === undefined ? 'null' : typeof v === 'number' ? String(v) : typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
const J = v => `${q(JSON.stringify(v))}::jsonb`;
const day = n => `(current_date - ${n})`;
const ts = hours => `(now() - interval '${Math.round(hours)} hours')`;
const uuid = key => { const r = R('uuid' + key); const h = n => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join(''); return `${h(8)}-${h(4)}-4${h(3)}-a${h(3)}-${h(12)}`; };

const out = [];
const sql = s => out.push(s.trim().replace(/;?$/, ';'));
function insert(table, cols, rows) {
  if (!rows.length) return;
  for (let i = 0; i < rows.length; i += 200) {
    sql(`insert into ${table} (${cols.join(', ')}) values\n  ${rows.slice(i, i + 200).map(r => `(${r.join(', ')})`).join(',\n  ')}`);
  }
}

const B = BRAND.id;
const ID = c => `SOLARA_${c.type}_SOLARA${c.key}${String(c.n).padStart(4, '0')}`;
CREATIVES.forEach((c, i) => { c.n = i + 1; c.id = ID(c); c.isVideo = c.ct === 'Video'; c.typeName = c.type === 'OS' ? 'Others Say' : 'Brand Say'; });
const byKey = Object.fromEntries(CREATIVES.map(c => [c.key, c]));
const creatorOf = c => (c.creator ? CREATORS.find(x => x.handle === c.creator) : null);

// ── The demo brand's benchmarks ──────────────────────────────────────────────
const HOOK = { meta: [10, 18], tt: [12, 22] };
const HOLD = [[0, 10, 1.8, 4.8], [10, 15, 2.0, 6.0], [15, 60, 2.4, 4.9], [60, null, 10.8, 13.8]];
const RETENTION = [[0, 15, 16.7, 25], [15, 30, 12, 18], [30, 60, 10, 15], [60, null, 6.7, 10]];
const OS_BAR = { ig: [0.5, 2.3], fb: [0.4, 2.5], tt: [3.0, 5.3] };
// Photos and carousels are rated in code against the shared bars (static_thresholds).
const STATIC_BAR = { BS: { ig: [1, 3], fb: [0.5, 2], tt: [2, 5] }, BSC: { ig: [1.5, 4], fb: [0.5, 2], tt: [2, 5] }, OS: { ig: [0.8, 3], fb: [0.5, 2], tt: [0.8, 3] } };

const bucket = (table, dur) => table.find(b => dur >= b[0] && (b[1] === null || dur < b[1]));
/** A value that lands in the wanted band between a poor and a good mark. */
function inBand(rating, poor, good, r) {
  if (rating === 'G') return good * between(r, 1.15, 1.5);
  if (rating === 'P') return poor * between(r, 0.5, 0.85);
  return poor + (good - poor) * between(r, 0.3, 0.7);
}

// ── Reset ────────────────────────────────────────────────────────────────────
sql(`delete from lens_checks where brand_id = ${q(B)} and kind = 'creative'`);
sql(`delete from brainsuite_jobs where brand_id = ${q(B)} and file_sha256 = 'demo-seed'`);
sql(`delete from recommendations where creative_id in (select creative_id from creatives where brand_id = ${q(B)})`);
sql(`delete from cqr_history where brand_id = ${q(B)}`);
sql(`delete from paid_meta where brand_id = ${q(B)}`);
sql(`delete from paid_tiktok where brand_id = ${q(B)}`);
sql(`delete from paid_reach where brand_id = ${q(B)}`);
sql(`delete from organic_perf_history where creative_id in (select creative_id from creatives where brand_id = ${q(B)})`);
sql(`delete from repurpose_task_events where task_id in (select id from repurpose_tasks where brand_id = ${q(B)})`);
sql(`delete from repurpose_tasks where brand_id = ${q(B)}`);
sql(`delete from sign_off_events where sign_off_id in (select id from sign_offs where brand_id = ${q(B)})`);
sql(`delete from sign_off_notes where sign_off_id in (select id from sign_offs where brand_id = ${q(B)})`);
sql(`delete from sign_offs where brand_id = ${q(B)}`);
sql(`delete from creatives where brand_id = ${q(B)}`);
sql(`delete from campaigns where brand_id = ${q(B)}`);
sql(`delete from creators where notes = 'demo-seed'`);
sql(`delete from account_monthly where brand_id = ${q(B)}`);
sql(`delete from cqr_thresholds where brand_id = ${q(B)}`);
sql(`delete from cqr_os_benchmarks where brand_id = ${q(B)}`);
sql(`delete from sov_categories where category_id = ${q(SOV.id)}`);

// ── Brand, benchmarks, people ────────────────────────────────────────────────
sql(`update brands set name = ${q(BRAND.name)}, is_active = true where brand_id = ${q(B)}`);

const thr = [];
for (const [plat, [p, g]] of Object.entries(HOOK)) {
  for (const sfx of ['_bs', '_os']) {
    thr.push([q(B), q(`${plat}_paid${sfx}`), q('hook_rate'), 'null', 'null', p, g]);
    for (const [lo, hi, hp, hg] of HOLD) thr.push([q(B), q(`${plat}_paid${sfx}`), q('hold_rate'), lo, q(hi), hp, hg]);
  }
}
for (const plat of ['ig', 'fb', 'tt']) for (const [lo, hi, p, g] of RETENTION) thr.push([q(B), q(`${plat}_organic`), q('retention_rate'), lo, q(hi), p, g]);
insert('cqr_thresholds', ['brand_id', 'platform', 'metric', 'min_duration', 'max_duration', 'poor_lt', 'good_gte'], thr);
insert('cqr_os_benchmarks', ['platform', 'poor_below', 'good_from', 'basis', 'posts', 'brand_id'],
  Object.entries(OS_BAR).map(([p, [lo, hi]]) => [q(p), lo, hi, q('demo'), 20, q(B)]));

insert('campaigns', ['brand_id', 'name', 'is_active', 'created_by'], CAMPAIGNS.map(c => [q(B), q(c.name), c.active, q('khalid')]));
insert('creators', ['name', 'notes'], CREATORS.map(c => [q(c.handle), q('demo-seed')]));
const creatorId = h => `(select id from creators where notes = 'demo-seed' and name = ${q(h)})`;
const campaignId = n => `(select id from campaigns where brand_id = ${q(B)} and name = ${q(n)})`;
insert('creator_profiles', ['creator_id', 'platform', 'handle', 'profile_url'],
  CREATORS.flatMap(c => [[creatorId(c.handle), q('ig'), q(c.handle), q(`https://www.instagram.com/${c.handle}/`)],
    [creatorId(c.handle), q('tt'), q(c.handle), q(`https://www.tiktok.com/@${c.handle}`)]]));
const pairs = new Set(CREATIVES.filter(c => c.creator).map(c => `${c.camp}|${c.creator}`));
insert('campaign_creators', ['campaign_id', 'creator_id'], [...pairs].map(p => { const [k, h] = p.split('|'); return [campaignId(CAMPAIGNS[k].name), creatorId(h)]; }));

// ── Creatives ────────────────────────────────────────────────────────────────
const PRODUCT_ROLE = { product_demo: 'hero', tutorial: 'featured', animation: 'hero', lifestyle: 'featured', talking_head: 'featured', testimonial: 'featured', ugc: 'incidental', music_video: 'incidental', other: 'featured' };
const NARRATIVE = { product_demo: 'demo', tutorial: 'tips', animation: 'montage', lifestyle: 'story', talking_head: 'tips', testimonial: 'testimonial_arc', ugc: 'story', music_video: 'performance', other: 'montage' };
const HOOK_SUBJECT = { product_in_use: 'product', product_reveal: 'product', face_to_camera: 'person', question: 'person', everyday_moment: 'scene', text_overlay: 'text', bold_claim: 'text', dance_performance: 'person', unexpected_visual: 'scene', problem: 'person' };
const SPEAKS = new Set(['talking_head', 'testimonial', 'tutorial', 'ugc']);

/** What the analysis would have found: the fields the cards, Ask Lens and the checks read. */
function attributes(c) {
  const r = R('attr' + c.key);
  const role = c.role || PRODUCT_ROLE[c.format];
  const voiceover = SPEAKS.has(c.format) || c.hookDev === 'question';
  const fast = ['animation', 'music_video', 'product_demo'].includes(c.format) || c.q > 0.75;
  const productPct = { hero: 78, featured: 46, incidental: 18, absent: 0 }[role] + Math.round(between(r, -8, 8));
  const timeToProduct = c.key === 'HAULVLOG' ? 31 : c.key === 'BRANDFILM' ? 8 : role === 'hero' ? 0 : c.q > 0.7 ? 0 : c.q > 0.5 ? 2 : 6;
  const logoEarly = c.key === 'LOGOCARD' || c.key === 'MANGORUSHSIX' || c.q > 0.74;
  const a = {
    role, voiceover, music: c.format !== 'talking_head', captions: voiceover && c.q > 0.55,
    textOverlay: c.q > 0.4 && c.format !== 'lifestyle' || c.intent === 'promote_offer',
    cta: c.intent === 'promote_offer' || c.q > 0.62,
    ctaText: c.intent === 'promote_offer' ? 'Get yours this week' : c.q > 0.62 ? 'Find it in stores now' : '',
    offer: c.key === 'PRICEDROP' ? 'Rs. 150 this week only' : c.key === 'MEALDEAL' ? 'Lunch combo Rs. 690' : '',
    direct: c.intent === 'promote_offer', urgency: c.key === 'PRICEDROP',
    reasons: c.key.includes('ZERO') || c.key === 'GYMBAG' ? ['zero sugar', 'real lime', '35 calories'] : c.intent === 'educate' || c.intent === 'demonstrate' ? ['real mango pulp', 'lightly sparkling'] : c.intent === 'prove' ? ['real mango pulp', 'chosen in a blind taste test'] : c.intent === 'promote_offer' ? ['Rs. 150'] : [],
    hookPace: fast ? 'fast_cut' : 'single_shot',
    opensProduct: timeToProduct === 0, opensFace: ['face_to_camera', 'question', 'problem', 'dance_performance'].includes(c.hookDev),
    productPct: Math.max(0, productPct), timeToProduct, logoEarly,
    cuts: round(fast ? between(r, 3.5, 7) : between(r, 0.6, 2.4), 1),
    brandSaid: voiceover ? (c.q > 0.7 ? 2 : c.q > 0.5 ? 7 : -1) : -1,
  };
  if (c.isVideo) {
    const step = c.dur > 120 ? 3 : 2;
    a.timeline = [];
    for (let t = 0; t < c.dur; t += step) {
      const product = t >= timeToProduct && r() * 100 < productPct + 12;
      a.timeline.push({ t, on_screen: product ? (r() < 0.5 ? 'product' : 'mixed') : a.opensFace || c.talent !== 'none' ? 'person' : 'scene',
        audio: voiceover ? (a.music ? 'both' : 'speech') : a.music ? 'music' : 'silent', product_visible: product });
    }
  }
  return a;
}

/** The described timeline shown in a creative's brief. */
function story(c, a) {
  if (!c.isVideo) return [];
  const beats = [c.hook,
    a.timeToProduct > 3 ? 'The scene carries on without the product on screen.' : `The ${BRAND.name} can is in frame and easy to read.`,
    `${c.idea}.`,
    a.voiceover ? 'The speaker carries on to camera while the scene changes behind.' : 'The music builds and the shots get shorter.',
    a.reasons.length ? `On-screen text reads "${a.reasons[0]}".` : 'A close shot of the drink being poured.',
    a.cta ? `The end card shows the can, the logo and "${a.ctaText || 'Find it in stores now'}".` : 'It ends on the last scene with no end card.'];
  const step = c.dur > 120 ? 3 : 2, n = Math.ceil(c.dur / step);
  return Array.from({ length: n }, (_, i) => ({ t: i * step, d: i === 0 ? beats[0] : i === n - 1 ? beats[5] : beats[1 + ((i - 1) % 4)] }));
}

const handleOf = c => c.handle || c.creator || BRAND.handle;
const link = {
  ig: c => `https://www.instagram.com/${c.isVideo ? 'reel' : 'p'}/SOLARA${String(c.n).padStart(3, '0')}demo/`,
  fb: c => `https://www.facebook.com/${BRAND.handle}/${c.isVideo ? 'videos' : 'posts'}/9000000000${String(c.n).padStart(3, '0')}`,
  tt: c => `https://www.tiktok.com/@${handleOf(c)}/video/7600000000000000${String(c.n).padStart(3, '0')}`,
};

const creativeCols = ['creative_id', 'brand_id', 'date', 'posted_at', 'created_at', 'campaign', 'type', 'source', 'creator_led', 'is_repurposed', 'original_creative_id',
  'content_type', 'duration_s', 'content_hook', 'seg1', 'seg2', 'seg3', 'seg4', 'segments', 'format', 'product_role', 'format_note',
  'creator_profile', 'creator_handle', 'creator_id', 'ig_handle', 'tt_handle', 'fb_handle', 'ig_link', 'fb_link', 'tt_link', 'tracking_mode',
  'content_intent', 'narrative_structure', 'hook_device', 'hook_subject', 'hook_pace', 'opens_with_product', 'opens_with_face', 'has_text_overlay',
  'timeline_attrs', 'time_to_product_s', 'product_screen_pct', 'cuts_per_10s', 'attrs_version', 'logo_first_3s', 'captions', 'voiceover', 'music', 'cta',
  'language', 'talent', 'production_style', 'aspect_ratio', 'thumbnail_url', 'slides', 'slide_count'];

const creativeRows = CREATIVES.map(c => {
  const a = c.a = attributes(c);
  const seg = story(c, a);
  const quarter = k => (seg.length ? seg[Math.min(seg.length - 1, Math.floor((seg.length * k) / 4))].d : null);
  const who = c.type === 'OS' ? handleOf(c) : c.creatorLed || null;
  const slides = c.ct === 'Carousel' ? Array.from({ length: c.slides }, (_, i) => ({ i: i + 1,
    d: i === 0 ? c.hook : i === c.slides - 1 ? 'The three cans together with "Find your flavour" and the logo.' : `Slide ${i + 1} pairs one flavour with a meal: a photo of the can next to the dish and two lines of text.`,
    on_screen: i === 0 ? 'text' : 'mixed', product_visible: i > 0, has_text: true }))
    : c.ct === 'Photo' ? [{ i: 1, d: c.hook, on_screen: c.talent === 'none' ? 'product' : 'person', product_visible: true, has_text: c.intent === 'promote_offer' }] : null;
  return [q(c.id), q(B), day(c.day), ts(c.day * 24 - 9), ts(c.day * 24 - 11), q(CAMPAIGNS[c.camp].name), q(c.typeName),
    q(c.type === 'OS' ? (c.source || 'creator') : null), q(c.type === 'BS' ? !!c.creatorLed : null), !!c.from, q(c.from ? byKey[c.from].id : null),
    q(c.ct), q(c.isVideo ? c.dur : null), q(c.hook), q(quarter(0)), q(quarter(1)), q(quarter(2)), q(quarter(3)), seg.length ? J(seg) : 'null',
    q(c.format), q(a.role), q(`${c.idea}. ${a.role === 'hero' ? 'The product is the subject throughout.' : a.role === 'incidental' ? 'The product appears briefly as a prop.' : 'The product has a clear moment but is not on screen throughout.'}`),
    q(who), q(who), c.creator ? creatorId(c.creator) : c.creatorLed ? creatorId(c.creatorLed) : 'null',
    q(c.on.ig ? handleOf(c) : null), q(c.on.tt ? handleOf(c) : null), q(c.on.fb ? handleOf(c) : null),
    q(c.on.ig ? link.ig(c) : null), q(c.on.fb ? link.fb(c) : null), q(c.on.tt ? link.tt(c) : null), 'null',
    q(c.intent), q(NARRATIVE[c.format]), q(c.hookDev), q(HOOK_SUBJECT[c.hookDev] || 'scene'), q(c.isVideo ? a.hookPace : null),
    a.opensProduct, a.opensFace, a.textOverlay, c.isVideo ? J(a.timeline) : 'null', q(c.isVideo ? a.timeToProduct : null), a.productPct, q(c.isVideo ? a.cuts : null), 2,
    a.logoEarly, a.captions, a.voiceover, a.music, a.cta, q(c.lang), q(c.talent), q(c.style), q(c.isVideo ? 'vertical' : 'square'),
    q(`/img/demo/${c.key.toLowerCase()}.jpg`), slides ? J(slides) : 'null', q(slides ? slides.length : null)];
});
insert('creatives', creativeCols, creativeRows);

// ── Organic results ──────────────────────────────────────────────────────────
const organicCols = ['creative_id', 'platform', 'reach', 'views', 'likes', 'comments', 'shares', 'saves', 'total_interactions', 'avg_watch_time', 'time_posted',
  'reaction_like', 'reaction_love', 'reaction_haha', 'reaction_wow', 'reaction_sad', 'reaction_angry', 'followers'];
const organicRows = [], historyRows = [];
const VIEWS = { G: [9000, 42000], A: [2500, 9000], P: [500, 2400] };

for (const c of CREATIVES) {
  for (const [plat, rating] of Object.entries(c.on)) {
    const r = R(`org${c.key}${plat}`);
    const cr = creatorOf(c);
    const followers = cr ? Math.round(cr.f * (plat === 'tt' ? 1.4 : plat === 'fb' ? 0.5 : 1)) : c.type === 'OS' ? 21000 : null;
    let views = Math.round(between(r, ...VIEWS[rating]) * (plat === 'tt' ? 1.8 : plat === 'fb' ? 0.7 : 1) * (c.type === 'OS' && cr ? Math.max(0.6, cr.f / 150000) : 1));
    let likes, comments, shares, saves, watch = null, reach = Math.round(views * between(r, 0.78, 0.9));
    if (c.isVideo && c.type === 'BS') {
      const [, , p, g] = bucket(RETENTION, c.dur);
      watch = round((c.dur * inBand(rating, p, g, r)) / 100, 2);
      likes = Math.round(views * between(r, 0.018, 0.05)); comments = Math.round(likes * between(r, 0.03, 0.09));
    } else if (c.isVideo) {
      // Creator video: likes plus twice the comments, for every 100 views.
      const sig = inBand(rating, ...OS_BAR[plat], r);
      comments = Math.round((views * sig) / 100 / 18); likes = Math.round((views * sig) / 100 - 2 * comments);
      watch = round(c.dur * between(r, 0.14, 0.32), 2);
    } else {
      // Photos and carousels: engagement on reach (brand) or on followers (creator).
      const bar = c.type === 'OS' ? STATIC_BAR.OS[plat] : (c.ct === 'Carousel' ? STATIC_BAR.BSC : STATIC_BAR.BS)[plat];
      const val = inBand(rating, bar[0], bar[1], r);
      if (c.type === 'OS') { reach = Math.round(followers * between(r, 0.2, 0.4)); views = Math.round(reach * 1.2); comments = Math.round((views * val) / 100 / 14); likes = Math.round((views * val) / 100 - 2 * comments); }
      else { reach = Math.round(between(r, 6000, 30000)); views = Math.round(reach * 1.2); const eng = (reach * val) / 100; likes = Math.round(eng * 0.8); comments = Math.round(eng * 0.05); }
    }
    shares = c.type === 'BS' && !c.isVideo ? Math.round(likes * 0.1 / 0.8) : Math.round(likes * between(r, 0.04, 0.12));
    saves = c.type === 'BS' && !c.isVideo ? Math.round(likes * 0.05 / 0.8) : Math.round(likes * between(r, 0.03, 0.1));
    const total = likes + comments + shares + saves;
    const fb = plat === 'fb';
    organicRows.push([q(c.id), q(plat), reach, q(views), likes, comments, shares, saves, total, q(watch), ts(c.day * 24 - 9),
      q(fb ? Math.round(likes * 0.72) : null), q(fb ? Math.round(likes * 0.2) : null), q(fb ? Math.round(likes * 0.05) : null),
      q(fb ? Math.round(likes * 0.02) : null), q(fb ? 0 : null), q(fb ? Math.round(likes * 0.01) : null), q(c.type === 'OS' ? followers : null)]);
    // How it grew: readings at six hours, then days one, two, four and seven.
    for (const [h, share] of [[6, 0.24], [24, 0.55], [48, 0.74], [96, 0.9], [168, 0.97]]) {
      const ago = c.day * 24 - 9 - h;
      if (ago <= 2) break;
      const part = v => (v === null ? 'null' : Math.round(v * share));
      historyRows.push([q(c.id), q(plat), ts(ago), part(views), part(reach), part(likes), part(comments), part(shares), part(saves), part(total), q(watch), ts(c.day * 24 - 9)]);
    }
  }
}
insert('organic_perf_history', ['creative_id', 'platform', 'captured_at', 'views', 'reach', 'likes', 'comments', 'shares', 'saves', 'total_interactions', 'avg_watch_time', 'time_posted'], historyRows);
insert('organic_perf', organicCols, organicRows);

// ── Paid results, day by day ─────────────────────────────────────────────────
const metaCols = ['brand_id', 'date', 'creative_id', 'campaign_name', 'adset_name', 'ad_name', 'ad_id', 'ad_type', 'spend', 'reach', 'impressions', 'clicks', 'link_clicks',
  'ctr_percent', 'post_engagements', 'engagement_rate_percent', 'video_plays', 'views_3s', 'hook_rate', 'vtr_percent', 'w25', 'w50', 'w75', 'w100', 'avg_watch_time', 'ad_status',
  'currency', 'eng_reactions', 'eng_comments', 'eng_shares', 'eng_saves', 'eng_link_clicks', 'eng_ig_follows', 'eng_page_likes', 'engagements'];
const ttCols = ['brand_id', 'date', 'creative_id', 'campaign_id', 'campaign_name', 'adgroup_name', 'ad_name', 'ad_id', 'ad_type', 'spend', 'reach', 'impressions', 'clicks',
  'ctr_percent', 'video_plays', 'hooks_2s', 'hook_rate', 'vtr_percent', 'w25', 'w50', 'w75', 'w100', 'avg_watch_time', 'ad_status', 'currency',
  'eng_likes', 'eng_comments', 'eng_shares', 'eng_follows', 'eng_clicks', 'engagements', 'engagement_rate_percent'];
const metaRows = [], ttRows = [], reachRows = [];
const totals = { meta: { imp: 0, spend: 0 }, tt: { imp: 0, spend: 0 } };
const QUART = [1, 0.62, 0.42, 0.3];                    // shape of a typical watch-through curve
const holdIndex = dur => (dur >= 60 ? 0 : dur >= 15 ? 1 : dur >= 10 ? 2 : 3);
const worse = { G: 'A', A: 'P', P: 'P' };

for (const c of CREATIVES) {
  for (const [plat, p] of Object.entries(c.paid || {})) {
    const r = R(`paid${c.key}${plat}`);
    const [, , hp, hg] = bucket(HOLD, c.dur);
    const hookAt = rating => inBand(rating, ...HOOK[plat], R(`hk${c.key}${plat}${rating}`));
    const holdAt = rating => inBand(rating, hp, hg, R(`hd${c.key}${plat}${rating}`));
    const running = p.to <= 1;
    const days = p.from - p.to + 1;
    let imp = 0, spend = 0, first = null;
    const reachShare = between(r, 0.42, 0.58);            // different people, as a share of impressions
    for (let d = p.from; d >= p.to; d--) {
      const age = p.from - d;                             // days since the ads started
      // Wearing out: the first week as planned, the last week at the slipped rating, a slide between.
      let hookR = p.hook, holdR = p.hold, mix = 0;
      if (p.fade) {
        const left = d - p.to;
        if (left < 7) { hookR = p.fade; holdR = p.fade === 'P' ? worse[p.hold] : p.hold; }
        else if (age >= 7) mix = (age - 7) / Math.max(1, days - 14);
      }
      let hook = hookAt(hookR), hold = holdAt(holdR);
      if (mix) { hook = hook + (hookAt(p.fade) - hook) * mix; if (p.fade === 'P') hold = hold + (holdAt(worse[p.hold]) - hold) * mix; }
      hook *= between(r, 0.95, 1.05); hold *= between(r, 0.93, 1.07) * (1 + 0.05 * Math.sin(age / 2.3));
      hold = Math.min(hold, hook * 0.9);
      const k = holdIndex(c.dur);
      const w = QUART.map(x => (hold * x) / QUART[k]);
      for (let i = 0; i < 4; i++) w[i] = Math.min(w[i], i === 0 ? hook * 0.95 : w[i - 1]);
      w[k] = hold;
      const i = Math.round((plat === 'meta' ? 9000 : 12000) * p.scale * between(r, 0.82, 1.18) * (age < 2 ? 0.7 : 1));
      const s = round((i / 1000) * (plat === 'meta' ? 118 : 86) * between(r, 0.92, 1.08), 2);
      const clicks = Math.round(i * between(r, 0.004, 0.009));
      const eng = Math.round(i * between(r, 0.009, 0.02) * (0.6 + c.q));
      const status = running ? 'ACTIVE' : 'PAUSED';
      const name = `${CAMPAIGNS[c.camp].name} | ${c.id}`;
      const adId = `demo_${plat}_${c.n}`;
      const watch = round(c.dur * between(r, 0.14, 0.26) * (0.7 + c.q * 0.5), 2);
      if (plat === 'meta') {
        metaRows.push([q(B), day(d), q(c.id), q(CAMPAIGNS[c.camp].name), q('Sri Lanka 18 to 34'), q(name), q(adId), q('VIDEO'), s, Math.round((imp + i) * reachShare), i, clicks, Math.round(clicks * 0.7),
          round((clicks / i) * 100, 2), eng, round((eng / i) * 100, 2), Math.round(i * 0.56), Math.round((i * hook) / 100), round(hook, 2), round(w[3], 2),
          round(w[0], 2), round(w[1], 2), round(w[2], 2), round(w[3], 2), watch, q(status), q('LKR'),
          Math.round(eng * 0.62), Math.round(eng * 0.05), Math.round(eng * 0.06), Math.round(eng * 0.05), Math.round(clicks * 0.7), Math.round(eng * 0.02), Math.round(eng * 0.01), eng]);
      } else {
        ttRows.push([q(B), day(d), q(c.id), q(`demo_c${c.camp}`), q(CAMPAIGNS[c.camp].name), q('Sri Lanka 18 to 34'), q(name), q(adId), q('VIDEO'), s, Math.round((imp + i) * reachShare), i, clicks,
          round((clicks / i) * 100, 2), Math.round(i * 0.9), Math.round((i * hook) / 100), round(hook, 2), round(w[3], 2),
          round(w[0], 2), round(w[1], 2), round(w[2], 2), round(w[3], 2), watch, q(status), q('LKR'),
          Math.round(eng * 0.78), Math.round(eng * 0.04), Math.round(eng * 0.07), Math.round(eng * 0.03), clicks, eng, round((eng / i) * 100, 2)]);
      }
      imp += i; spend += s; if (first === null) first = d;
    }
    totals[plat].imp += imp; totals[plat].spend += spend;
    p.imp = imp; p.spend = spend;
    reachRows.push([q(B), q(plat === 'tt' ? 'tiktok' : 'meta'), q(''), q(c.id), q('lifetime'), day(p.from), day(p.to), Math.round(imp * reachShare), 1, q('demo')]);
  }
}
insert('paid_meta', metaCols, metaRows);
insert('paid_tiktok', ttCols, ttRows);
// True reach for the whole brand, for the periods Media Summary offers.
for (const [plat, name] of [['meta', 'meta'], ['tt', 'tiktok']]) {
  const all = Math.round(totals[plat].imp * 0.36);
  reachRows.push([q(B), q(name), q(''), q(''), q('all_time'), day(60), day(0), all, 13, q('demo')]);
  reachRows.push([q(B), q(name), q(''), q(''), q('this_year'), `date_trunc('year', current_date)::date`, day(0), all, 13, q('demo')]);
  reachRows.push([q(B), q(name), q(''), q(''), q('last_30'), day(30), day(1), Math.round(all * 0.78), 11, q('demo')]);
  reachRows.push([q(B), q(name), q(''), q(''), q('this_month'), `date_trunc('month', current_date)::date`, day(0), Math.round(all * 0.55), 9, q('demo')]);
  reachRows.push([q(B), q(name), q(''), q(''), q('last_month'), `(date_trunc('month', current_date) - interval '1 month')::date`, `(date_trunc('month', current_date) - interval '1 day')::date`, Math.round(all * 0.6), 8, q('demo')]);
}
insert('paid_reach', ['brand_id', 'platform', 'campaign', 'creative_id', 'period', 'period_start', 'period_end', 'reach', 'ad_count', 'basis'], reachRows);

// Media Summary: six months of plan against actual.
const monthly = [];
for (let m = 5; m >= 0; m--) {
  const r = R('month' + m);
  const plan = 900000 + (5 - m) * 140000;
  const act = Math.round(plan * between(r, 0.86, 1.06) * (m === 0 ? 0.7 : 1));
  const reach = Math.round(act * between(r, 2.2, 2.9)), impr = Math.round(reach * between(r, 2.6, 3.4));
  monthly.push([q(B), `(date_trunc('month', current_date) - interval '${m} month')::date`, act, reach, impr, round(impr / reach, 2), round(between(r, 1.4, 2.6), 2),
    round((act / impr) * 1000, 2), plan, Math.round(plan * 2.5), Math.round(plan * 7.4), 3.0, 1.8, Math.round(impr * 0.014)]);
}
insert('account_monthly', ['brand_id', 'month', 'act_spend', 'act_reach', 'act_impressions', 'act_frequency', 'act_engagement_rate', 'act_cpm',
  'kpi_spend', 'kpi_reach', 'kpi_impressions', 'kpi_frequency', 'kpi_engagement_rate', 'act_engagements'], monthly);

// ── What to do next, per boosted creative ────────────────────────────────────
const recRows = [];
for (const c of CREATIVES) {
  for (const [plat, p] of Object.entries(c.paid || {})) {
    const good = p.hook === 'G' && p.hold === 'G', poor = p.hook === 'P' || (p.hook === 'A' && p.hold === 'P');
    const fading = !!p.fade;
    const verdict = fading ? 'Started strong and has slipped in the last week.' : good ? 'Stops the scroll and keeps people watching.' : poor ? 'Loses most people in the first seconds.' : 'Holds some attention but leaves room to improve.';
    const working = c.a.opensProduct ? 'The product is on screen from the first second.' : c.a.opensFace ? 'A person looks to camera straight away.' : 'The idea is clear once it gets going.';
    const notWorking = poor ? (c.a.timeToProduct > 3 ? `The product does not appear until ${c.a.timeToProduct} seconds in.` : 'The opening is a static frame with nothing happening.') : fading ? 'The same audience has now seen it several times.' : c.a.captions ? 'The ending runs a little long.' : 'There are no captions for people watching muted.';
    const action = fading ? 'Swap in a fresh cut or pause it and move the budget to a creative rated Good.' : good ? 'Keep it running and move budget toward it.' : poor ? 'Re-cut it to open on the product or a person within the first second.' : 'Tighten the first three seconds and add captions.';
    recRows.push([q(c.id), q(plat === 'tt' ? 'tiktok' : 'meta'), q(p.to <= 1 ? 'ACTIVE' : 'PAUSED'), q(`${verdict} ${action}`), q(verdict), q(working), q(notWorking), q(action),
      q(fading ? 'repurpose' : good ? 'scale' : poor ? 'edit' : 'monitor'), q(poor || fading ? 'high' : good ? 'medium' : 'low'), q('high'),
      J([{ t: 0, why: 'The opening frame' }, { t: Math.min(c.dur - 1, Math.max(2, c.a.timeToProduct)), why: 'Where the product first appears' }]), q('demo')]);
  }
}
insert('recommendations', ['creative_id', 'platform', 'ad_status', 'recommendation', 'verdict', 'working', 'not_working', 'action', 'action_type', 'priority', 'confidence', 'evidence', 'model'], recRows);

// The rating changes behind "wearing out", so the history shows the slide.
const hist = [];
for (const c of CREATIVES) for (const [plat, p] of Object.entries(c.paid || {})) {
  if (!p.fade) continue;
  const pl = plat === 'tt' ? 'tiktok' : 'meta';
  hist.push([q(c.id), q(B), q('paid'), q(pl), q('Good'), q('Good'), ts((p.from - 6) * 24), true]);
  hist.push([q(c.id), q(B), q('paid'), q(pl), q(p.fade === 'P' ? 'Poor' : 'Average'), q('Average'), ts(4 * 24), false]);
}
insert('cqr_history', ['creative_id', 'brand_id', 'channel', 'platform', 'cqr', 'cqr_lifetime', 'changed_at', 'is_first'], hist);

// ── Pre-test scores ──────────────────────────────────────────────────────────
/** The evidence the in-house engine would have gathered, shaped by how well made the creative is. */
function evidence(c, channel, keyMessage) {
  const a = c.a, r = R('ev' + c.key + channel), d = c.dur;
  const brandFirst = a.logoEarly ? 0 : c.q > 0.6 ? 2 : c.q > 0.45 ? 5 : Math.round(d * 0.6);
  const hasFace = c.talent !== 'none';
  const stills = [];
  for (let t = 0; t < d; t += d > 42 ? 1.5 : 1) {
    const things = [];
    const product = t >= a.timeToProduct && (a.role === 'hero' || r() * 100 < a.productPct + 10);
    if (hasFace && (a.opensFace || t > 1) && r() < 0.8) things.push({ kind: 'face', box: [0.3, 0.16, 0.7, 0.42], text: '' });
    if (product) things.push({ kind: 'product', box: [0.34, 0.48, 0.66, 0.78], text: '' });
    if (t >= brandFirst && (product || t > d - 2.5 || c.key === 'LOGOCARD')) things.push({ kind: 'brand', box: c.q > 0.6 ? [0.38, 0.54, 0.62, 0.62] : [0.72, 0.9, 0.94, 0.96], text: '' });
    if (a.captions && t % 2 < 1.5) things.push({ kind: 'text', box: [0.12, 0.66, 0.88, 0.74], text: `caption line ${Math.floor(t / 2) + 1} about the drink` });
    else if (a.textOverlay && t > 1 && t < d * 0.6) things.push({ kind: 'text', box: c.q > 0.5 ? [0.14, 0.2, 0.86, 0.28] : [0.1, 0.84, 0.9, 0.95], text: c.key === 'PRICEDROP' ? 'Rs. 150 this week only at all leading supermarkets and corner shops island wide' : (a.reasons[0] || 'New from Solara') });
    if (a.cta && t >= d - 2.5) things.push({ kind: 'cta', box: [0.2, 0.42, 0.8, 0.5], text: a.ctaText || 'Find it in stores now' });
    stills.push({ t, things });
  }
  const frames = [];
  for (let i = 0; i < d * 4; i++) {
    const t = i / 4;
    const at = stills.reduce((b, s) => (Math.abs(s.t - t) < Math.abs(b.t - t) ? s : b), stills[0]);
    const has = k => at.things.some(x => x.kind === k);
    frames.push({ t, shares: {
      brand: has('brand') ? (0.004 + c.q * c.q * 0.07) * between(r, 0.8, 1.2) : 0,
      product: has('product') ? (0.02 + c.q * c.q * 0.16) * between(r, 0.8, 1.2) : 0,
      face: has('face') ? between(r, 0.26, 0.4) : 0,
      text: has('text') || has('cta') ? between(r, 0.08, 0.2) : 0, cta: has('cta') ? between(r, 0.05, 0.12) : 0,
    }, focus: 0.28 + c.q * 0.3 + between(r, -0.04, 0.04), motion: a.hookPace === 'fast_cut' ? between(r, 0.1, 0.3) : c.q < 0.5 && t < 4 ? 0.02 : between(r, 0.04, 0.14) });
  }
  const cuts = [];
  for (let t = 10 / a.cuts; t < d - 0.5; t += 10 / a.cuts) cuts.push(round(t, 1));
  const score = (key, bias = 0) => Math.max(0, Math.min(3, Math.round(c.q * 3.1 - 0.25 + bias + between(R(`j${c.key}${key}`), -0.55, 0.55))));
  const why = (s, strong, weak) => (s >= 3 ? strong : s === 2 ? `${strong.replace(/\.$/, '')}, but it is ordinary.` : weak);
  const j = (key, bias, strong, weak, at = -1) => { const s = score(key, bias); return { score: s, why: why(s, strong, weak), at }; };
  const judged = {
    hook: j('hook', a.hookPace === 'fast_cut' || a.opensFace ? 0.2 : -0.4, c.hook, `${c.hook} Nothing pulls a viewer into the next second.`, 0),
    native: j('native', c.style === 'phone_shot' ? 0.4 : -0.3, 'It is shot close and vertical, like a post made for the feed.', 'It looks like a TV ad cut down for social.'),
    distinctive: j('dist', 0, 'The mango burst and the yellow can are easy to remember.', 'Nothing in it is specific to Solara.'),
    brand_role: j('role', a.role === 'hero' ? 0.5 : a.role === 'incidental' ? -0.6 : 0, 'The drink is what the story is about.', a.timeToProduct > 3 ? `The drink only appears from ${a.timeToProduct} seconds.` : 'The brand only signs off at the end.', Math.max(0, a.timeToProduct)),
    one_message: j('msg', c.intent === 'promote_offer' ? -0.2 : 0.1, `One idea comes through: ${c.idea.toLowerCase()}.`, 'Several points compete and none lands.'),
    emotion: j('emo', ['entertain', 'inspire'].includes(c.intent) ? 0.3 : -0.3, 'It is fun to watch and the mood builds.', 'It gives information and little feeling.'),
    payoff: j('pay', 0, 'It sets something up and pays it off before the end.', 'It is a run of shots with no build.', Math.round(d * 0.8)),
    benefit_shown: j('ben', a.role === 'hero' ? 0.4 : -0.2, 'You see the drink poured and enjoyed.', 'The benefit is only said, not shown.', Math.max(1, a.timeToProduct)),
    proof: j('proof', c.intent === 'prove' ? 0.8 : -0.4, 'People choose it on camera, which gives a reason to believe.', 'It makes a claim with nothing to back it.'),
    takeaway: c.q > 0.6 ? `${BRAND.name} is ${a.reasons[0] ? `the drink with ${a.reasons[0]}` : 'the drink for moments like this'}.` : c.q > 0.45 ? 'A soft drink ad; the brand is not clear until the end.' : 'A nice-looking video, but it is hard to say what it was for.',
    feeling: c.q > 0.7 ? 'upbeat' : c.q > 0.5 ? 'pleasant' : 'nothing much',
  };
  if (a.music) judged.music_fit = j('music', 0.2, 'The music carries the mood.', 'The music is generic.');
  if (keyMessage) {
    judged.message_shown = j('mshown', a.role === 'hero' ? 0.3 : -0.3, 'The pictures alone get the message across.', 'Without the words the message is not clear.');
    judged.message_said = j('msaid', a.voiceover || a.textOverlay ? 0.3 : -0.8, 'The message is said and written in plain words.', 'The message is never said or written.');
  }
  return { channel, duration: d, pic: { w: 1080, h: 1920 }, cuts, frames, stills, judged,
    analysis: analysisOf(c), keyMessage: keyMessage || null, contentOrigin: c.type === 'OS' ? 'Creator' : 'Brand' };
}

function analysisOf(c) {
  const a = c.a;
  return { duration: c.dur, format: c.format, product_role: a.role, hook: c.hook, content_intent: c.intent, narrative_structure: NARRATIVE[c.format],
    hook_device: c.hookDev, hook_subject: HOOK_SUBJECT[c.hookDev] || 'scene', hook_pace: a.hookPace, opens_with_product: a.opensProduct, opens_with_face: a.opensFace,
    has_text_overlay: a.textOverlay, logo_first_3s: a.logoEarly, captions: a.captions, voiceover: a.voiceover, music: a.music, cta: a.cta, language: c.lang,
    timeline_attrs: a.timeline, time_to_product_s: a.timeToProduct, product_screen_pct: a.productPct,
    reasons: a.reasons, offer: a.offer, cta_text: a.ctaText, direct_action: a.direct, urgency: a.urgency, brand_spoken_first_s: a.brandSaid };
}

function loudness(c) {
  const r = R('loud' + c.key);
  const integrated = round(c.q > 0.65 ? between(r, -15.5, -12.5) : c.q > 0.45 ? between(r, -18.5, -16.2) : between(r, -22, -19.5), 1);
  const series = [];
  for (let t = 0; t < c.dur; t += 0.1) {
    const k = c.a.timeline[Math.min(c.a.timeline.length - 1, Math.floor(t / 2))];
    const speech = k.audio === 'speech' || k.audio === 'both';
    series.push([round(t, 1), round(integrated + (speech ? (c.q > 0.6 ? 3.2 : 0.8) : -1.5) + between(r, -1.2, 1.2), 1)]);
  }
  return { integrated, truePeak: round(c.q > 0.5 ? between(r, -2.4, -1.05) : between(r, -0.6, 0.3), 1), range: round(between(r, 3, 8), 1), series };
}

const jobCols = ['id', 'kind', 'creative_id', 'brand_id', 'requested_by', 'status', 'channel', 'briefing', 'asset_name', 'file_name', 'file_bytes', 'file_sha256',
  'error', 'created_at', 'started_at', 'completed_at', 'expires_at', 'objective', 'engine'];
const jobRows = [], resultRows = [], lensRows = [];
const lensCols = ['kind', 'creative_id', 'pretest_id', 'brand_id', 'status', 'analysis', 'sound', 'funnel', 'sound_score', 'funnel_intent', 'funnel_fit', 'cost_usd', 'expires_at'];

function test({ c, kind, id, channel, objective, keyMessage, hoursAgo, name }) {
  const ev = evidence(c, channel, keyMessage);
  const summary = scoreEngine(ev);
  const a = ev.analysis;
  const sound = scoreSound({ a, loud: loudness(c), bs: summary, meta: { duration: c.dur } });
  const funnel = scoreFunnel({ a, bs: summary, sound, meta: { duration: c.dur }, objective: objective || null });
  const focus = funnel.focus || funnel.intent;
  const briefing = { channel, projectName: `${CAMPAIGNS[c.camp].name} · ${name}`, assetName: name, contentOrigin: ev.contentOrigin, brandNames: [BRAND.name],
    ...(keyMessage ? { intendedMessages: [keyMessage] } : {}) };
  jobRows.push([q(id), q(kind), q(kind === 'creative' ? c.id : null), q(B), q(kind === 'pretest' ? 'khalid' : null), q('succeeded'), q(channel), J(briefing), q(name),
    q(`${c.key.toLowerCase()}.mp4`), 4200000 + c.n * 31000, q('demo-seed'), 'null', ts(hoursAgo + 0.1), ts(hoursAgo + 0.1), ts(hoursAgo),
    kind === 'pretest' ? `(now() + interval '30 days')` : 'null', q(objective || null), q('lens')]);
  resultRows.push([q(id), summary.total.score, q(summary.total.rating), J(summary)]);
  lensRows.push([q(kind), q(kind === 'creative' ? c.id : null), q(kind === 'pretest' ? id : null), q(B), q('succeeded'), J(a), J(sound), J(funnel),
    q(sound && sound.score != null ? sound.score : null), q(focus), q(funnel.stages[focus] ? funnel.stages[focus].score : null), 0.12,
    kind === 'pretest' ? `(now() + interval '31 days')` : 'null']);
  return summary.total.score;
}

const scores = {};
for (const c of CREATIVES.filter(x => x.isVideo)) {
  const channel = c.on.tt && !c.on.ig ? 'tiktok' : c.on.ig ? 'instagram_reel' : 'facebook_reel';
  scores[c.key] = test({ c, kind: 'creative', id: uuid('cr' + c.key), channel, hoursAgo: c.day * 24 - 12, name: c.id });
}
// Finished pre-tests on the Pre-tests page: work not live yet, each against an objective.
const PRETESTS = [
  { like: 'ICEPOUR', name: 'Lime Zero pour 8s v2', channel: 'tiktok', objective: 'Awareness', message: 'Lime Zero: all the fizz, zero sugar', hours: 5 },
  { like: 'ZEROSUGAR', name: 'Zero sugar explainer 20s', channel: 'instagram_reel', objective: 'Consideration', message: 'Zero sugar, real lime, 35 calories', hours: 28 },
  { like: 'PRICEDROP', name: 'New Year offer 10s', channel: 'facebook_feed', objective: 'Conversion', message: 'Rs. 150 this week only', hours: 51 },
  { like: 'BRANDFILM', name: 'New Year film 45s', channel: 'youtube', objective: 'Awareness', message: 'Solara is made with real Sri Lankan mango', hours: 76 },
  { like: 'DANCEBREAK', name: 'Creator dance cut 22s', channel: 'tiktok', objective: 'Awareness', message: null, hours: 100 },
];
for (const p of PRETESTS) test({ c: byKey[p.like], kind: 'pretest', id: uuid('pt' + p.name), channel: p.channel, objective: p.objective, keyMessage: p.message, hoursAgo: p.hours, name: p.name });
// One that did not finish and one whose report has been deleted, so the list shows every state.
jobRows.push([q(uuid('ptfail')), q('pretest'), 'null', q(B), q('khalid'), q('failed'), q('tiktok'), J({ channel: 'tiktok', assetName: 'Sampling recap 35s', contentOrigin: 'Creator' }), q('Sampling recap 35s'),
  q('sampling.mov'), 88000000, q('demo-seed'), q('The file is not a video that can be read. Export it as MP4 and try again.'), ts(123), 'null', ts(123), 'null', q('Awareness'), q('lens')]);
jobRows.push([q(uuid('ptgone')), q('pretest'), 'null', q(B), q('khalid'), q('expired'), q('instagram_reel'), J({ channel: 'instagram_reel', assetName: 'Launch teaser 6s', contentOrigin: 'Brand' }), q('Launch teaser 6s'),
  q('teaser.mp4'), 3100000, q('demo-seed'), 'null', ts(900), ts(900), ts(899), ts(820), q('Awareness'), q('lens')]);
insert('brainsuite_jobs', jobCols, jobRows);
insert('brainsuite_results', ['job_id', 'total_score', 'total_rating', 'summary'], resultRows);
insert('lens_checks', lensCols, lensRows);

// ── Campaign sign-off ────────────────────────────────────────────────────────
const plan = (budget, done) => ({
  funnel: { tofu: 'Reach and video views', mofu: 'Engagement', bofu: done ? 'Traffic to retailer pages' : '', budget: { tofu: budget[0], mofu: budget[1], bofu: budget[2] }, bid: { TOFU: 'CPM', MOFU: 'CPV', BOFU: done ? 'CPR' : '' } },
  delivery: done ? { impressions: 12500000, reach: 3100000, vtr: 18, er: 1.9, cvr: 0.6, frequency: 4, thruplays: 2100000, postEng: 235000, clicks: 96000 } : { impressions: 9000000, reach: 2400000 },
  setup: { audienceDone: done ? 'Yes' : '', startDate: null, endDate: null, tgSize: done ? '2.8M' : '', creativeTypes: ['Video', 'Static', 'UGC'], landingLinks: done ? 'Yes' : '' },
  costs: done ? { platform: 2600000, data: 0, adServing: 45000, verification: 30000, pd1: 0, retainer: 180000, ustore: 0, google: ['Not used'], other: 0 } : { platform: 1800000 },
});
insert('sign_offs', ['brand_id', 'status', 'campaign_name', 'market', 'go_live_date', 'client_lead_name', 'variant', 'format', 'date_prepared', 'fields', 'created_by', 'created_at',
  'approved_by', 'approved_at', 'submitted_by', 'submitted_at', 'campaign_id', 'updated_by', 'updated_at'], [
  [q(B), q('approved'), q('Lime Zero Summer'), q('Sri Lanka'), day(14), q('Demo client lead'), q('Lime Zero 250ml'), q('Video and static'), day(21), J(plan([55, 30, 15], true)), q('khalid'), ts(21 * 24),
    q('khalid'), ts(18 * 24), q('khalid'), ts(20 * 24), campaignId('Lime Zero Summer'), q('khalid'), ts(18 * 24)],
  [q(B), q('submitted'), q('New Year Fizz 2027'), q('Sri Lanka'), `(current_date + 18)`, q('Demo client lead'), q('Mango Fizz 400ml'), q('Video'), day(2), J(plan([60, 25, 15], true)), q('khalid'), ts(52),
    'null', 'null', q('khalid'), ts(30), 'null', q('khalid'), ts(30)],
  [q(B), q('draft'), q('School holidays burst'), q('Sri Lanka'), `(current_date + 40)`, 'null', q('Mango Fizz multipack'), 'null', day(0), J(plan([70, 30, 0], false)), q('khalid'), ts(6),
    'null', 'null', 'null', 'null', 'null', q('khalid'), ts(3)],
]);
const so = n => `(select id from sign_offs where brand_id = ${q(B)} and campaign_name = ${q(n)})`;
insert('sign_off_events', ['sign_off_id', 'action', 'actor', 'actor_name', 'detail', 'at'], [
  [so('Lime Zero Summer'), q('created'), q('khalid'), q('Khalid'), J({}), ts(21 * 24)],
  [so('Lime Zero Summer'), q('submitted'), q('khalid'), q('Khalid'), J({}), ts(20 * 24)],
  [so('Lime Zero Summer'), q('approved'), q('khalid'), q('Khalid'), J({}), ts(18 * 24)],
  [so('New Year Fizz 2027'), q('created'), q('khalid'), q('Khalid'), J({}), ts(52)],
  [so('New Year Fizz 2027'), q('submitted'), q('khalid'), q('Khalid'), J({}), ts(30)],
  [so('School holidays burst'), q('created'), q('khalid'), q('Khalid'), J({}), ts(6)],
]);
insert('sign_off_notes', ['sign_off_id', 'item_key', 'author', 'author_name', 'is_reviewer', 'body', 'created_at'], [
  [so('New Year Fizz 2027'), q('funnel_budget'), q('khalid'), q('Khalid'), false, q('Weighted to the top of the funnel for the first two weeks, then moving 10 points to engagement.'), ts(31)],
]);

// ── Repurposing ──────────────────────────────────────────────────────────────
sql(`insert into agencies (agency_id, name, is_active) values ('demo-agency', 'Brightside Studio', true) on conflict (agency_id) do update set name = excluded.name, is_active = true`);
insert('repurpose_tasks', ['creative_id', 'brand_id', 'agency_key', 'agency_name', 'status', 'due_date', 'assigned_by', 'assigned_at', 'done_by', 'done_at', 'approved_by', 'approved_at', 'updated_at'], [
  [q(byKey.BRANDFILM.id), q(B), q('demo-agency'), q('Brightside Studio'), q('approved'), day(5), q('khalid'), ts(12 * 24), q('khalid'), ts(5 * 24), q('khalid'), ts(4 * 24), ts(4 * 24)],
  [q(byKey.BEACHDAY.id), q(B), q('demo-agency'), q('Brightside Studio'), q('done'), day(1), q('khalid'), ts(5 * 24), q('khalid'), ts(20), 'null', 'null', ts(20)],
  [q(byKey.LOGOCARD.id), q(B), q('demo-agency'), q('Brightside Studio'), q('assigned'), `(current_date + 4)`, q('khalid'), ts(30), 'null', 'null', 'null', 'null', ts(30)],
]);
const task = c => `(select id from repurpose_tasks where brand_id = ${q(B)} and creative_id = ${q(byKey[c].id)})`;
insert('repurpose_task_events', ['task_id', 'action', 'actor', 'actor_name', 'note', 'at'], [
  [task('BRANDFILM'), q('assigned'), q('khalid'), q('Khalid'), 'null', ts(12 * 24)],
  [task('BRANDFILM'), q('done'), q('khalid'), q('Brightside Studio'), q('15 second cut that opens on the pour.'), ts(5 * 24)],
  [task('BRANDFILM'), q('approved'), q('khalid'), q('Khalid'), 'null', ts(4 * 24)],
  [task('BEACHDAY'), q('assigned'), q('khalid'), q('Khalid'), 'null', ts(5 * 24)],
  [task('BEACHDAY'), q('done'), q('khalid'), q('Brightside Studio'), q('New opening shot and a shorter middle.'), ts(20)],
  [task('LOGOCARD'), q('assigned'), q('khalid'), q('Khalid'), 'null', ts(30)],
]);

// ── Share of voice ───────────────────────────────────────────────────────────
sql(`insert into sov_categories (category_id, name, sort_order, is_active) values (${q(SOV.id)}, ${q(SOV.name)}, 900, true)`);
insert('sov_category_brands', ['category_id', 'brand_name', 'brand_id', 'owner', 'is_unilever', 'sort_order'],
  SOV.brands.map((b, i) => [q(SOV.id), q(b.name), q(b.ours ? B : null), q(b.owner), false, (i + 1) * 10]));
const us = SOV.brands[0], lead = SOV.brands[1];
const pct = v => `${round(v * 100, 1)}%`;
const mStart = k => `(date_trunc('month', current_date) - interval '${k} month')::date`;
const mEnd = k => `(date_trunc('month', current_date) - interval '${k - 1} month' - interval '1 day')::date`;
const period = k => `(select period_id from sov_periods where category_id = ${q(SOV.id)} and period_start = ${mStart(k)})`;
const last = SOV.brands.map(b => b.share[5]);
const insights = [
  `${us.name} holds ${pct(last[0])} of soft drinks share of voice, ahead of ${lead.name} at ${pct(last[1])} for the first time in six months.`,
  `${us.name} has gained ${round((us.share[5] - us.share[0]) * 100, 1)} points since the Mango Fizz launch, most of it from creator content.`,
  `${lead.name} still leads earned conversation, where people talk about a brand without being prompted.`,
  `Conversation about ${us.name} is ${pct(us.pos)} positive, the second highest in the category.`,
];
for (let k = 6; k >= 1; k--) {
  sql(`insert into sov_periods (category_id, period_start, period_end, label, platforms, insights, is_published, cadence)
       values (${q(SOV.id)}, ${mStart(k)}, ${mEnd(k)}, to_char(${mStart(k)}, 'FMMonth YYYY'), array['Facebook', 'Instagram', 'TikTok'], ${k === 1 ? J(insights) : `'[]'::jsonb`}, true, 'monthly')`);
}
const metric = [];
for (let k = 6; k >= 1; k--) {
  SOV.brands.forEach((b, i) => {
    const r = R(`sov${b.name}${k}`), s = b.share[6 - k];
    const neutral = round(1 - b.pos - b.neg, 3);
    metric.push([period(k), q(b.name), s, round(s * between(r, 0.9, 1.1), 4), round(s * between(r, 0.85, 1.2), 4), round(b.earned * between(r, 0.9, 1.1), 4),
      round(b.earned * 0.2 * between(r, 0.8, 1.2), 4), b.pos, neutral, b.neg, round(between(r, 0.15, 0.35), 3), round(between(r, 0.3, 0.45), 3), round(between(r, 0.25, 0.45), 3)]);
  });
}
insert('sov_brand_metrics', ['period_id', 'brand_name', 'share_of_voice', 'share_no_contest', 'share_engagement', 'share_earned', 'share_public',
  'sentiment_positive', 'sentiment_neutral', 'sentiment_negative', 'share_facebook', 'share_instagram', 'share_tiktok'], metric);

const bd = [];
for (let w = 0; w < 4; w++) {
  const r = R('week' + w);
  const raw = SOV.brands.map((b, i) => b.share[5] * between(r, 0.8, 1.2) * (i === 0 ? 0.85 + w * 0.1 : 1));
  const sum = raw.reduce((t, v) => t + v, 0);
  SOV.brands.forEach((b, i) => bd.push([period(1), q('weekly_share'), `to_char(${mStart(1)} + ${w * 7}, 'YYYY-MM-DD')`, q(b.name), 'null', round(raw[i] / sum, 5), w]));
}
SOV.brands.forEach((b, i) => {
  bd.push([period(1), q('voice_origin'), q('Brand pages'), q(b.name), 'null', round(1 - b.earned, 5), i]);
  bd.push([period(1), q('voice_origin'), q('Earned'), q(b.name), 'null', round(b.earned, 5), i]);
});
const share = (dim, rows) => rows.forEach(([k, v, g], i) => bd.push([period(1), q(dim), q(k), q(''), q(g || null), v, i]));
share('topic', [['Taste and flavour', 0.31], ['Price and offers', 0.22], ['Sugar and health', 0.17], ['Occasions and meals', 0.12], ['Availability', 0.08], ['Packaging', 0.06], ['Ads and campaigns', 0.04]]);
share('comment_type', [['Reactions', 0.41], ['Praise', 0.2], ['Questions', 0.15], ['Purchase intent', 0.09], ['Brand comparison', 0.07], ['Social sharing', 0.05], ['Complaints', 0.03]]);
share('author_type', [['Consumers', 0.52], ['Creators', 0.27], ['Brands', 0.11], ['Small sellers', 0.06], ['Media and publishers', 0.04]]);
share('public_brand', [[lead.name, 0.31, 'Competitor'], [us.name, 0.22, 'Our brand'], ['Frutti Up', 0.18, 'Competitor'], ['Kooler', 0.14, 'Competitor'], ['Zing Soda', 0.09, 'Competitor'], ['Thambi Ginger', 0.06, 'Competitor']]);
insert('sov_breakdowns', ['period_id', 'dimension', 'key', 'brand_name', 'grp', 'value', 'sort_order'], bd);

const quote = (text, kind, translated = false) => ({ text, translated, kind });
const voices = {
  positive: { insight: `People who talk about ${us.name} mostly praise the mango taste and say it is less sweet than they expected.`,
    quotes: [quote('This actually tastes like mango, not like sugar.', 'praise', true), quote('The zero one is my new office drink.', 'praise'), quote('Where can I find the big bottle?', 'purchase intent', true)] },
  negative: { insight: 'The few complaints are about price and finding it outside Colombo.',
    quotes: [quote('Nice but a bit pricey for a small can.', 'complaint', true), quote('Could not find it in Kandy last week.', 'complaint', true)] },
};
const imp = (implication, next_step) => ({ [us.name]: { implication, next_step } });
const panels = {
  'section:share': { read: insights[0], drivers: [`${us.name} posted more often than any other brand in the category this month.`, 'Creator content for Lime Zero brought in conversation the brand page alone did not.', `${lead.name} ran no new campaign in the period.`],
    implications: imp(`${us.name} leads the category for the first time, on the back of its own content.`, 'Keep creator content running between campaign bursts so the lead does not depend on one launch.') },
  'section:trend': { read: `${us.name} rose from ${pct(us.share[0])} to ${pct(us.share[5])} over six months while ${lead.name} fell from ${pct(lead.share[0])} to ${pct(lead.share[5])}.`,
    drivers: ['The biggest monthly gain came with the Mango Fizz launch.', 'Share held in the month after launch instead of dropping back.', 'The other brands were flat.'],
    implications: imp('The gain is holding, not just a launch spike.', 'Plan the next burst before share starts to drift.') },
  'section:origin': { read: `${pct(1 - us.earned)} of ${us.name}'s voice comes from its own pages and ${pct(us.earned)} is earned. ${lead.name} earns ${pct(lead.earned)}.`,
    drivers: ['Earned voice is people talking about a brand without being prompted by its posts.', `${lead.name} is still the brand people name when they talk about soft drinks in general.`],
    implications: imp('Most of the conversation still starts with the brand itself.', 'Give people a reason to post on their own: a serve, a challenge or a recipe.') },
  'section:sentiment': { read: `Conversation about ${us.name} is ${pct(us.pos)} positive and ${pct(us.neg)} negative. Thambi Ginger is the most positive at ${pct(0.81)}.`,
    drivers: ['Praise is about taste and lower sweetness.', 'Negative comments are about price and availability, not the product.'],
    implications: imp('The product is liked; the friction is in buying it.', 'Answer availability questions in comments and point to stockists.') },
  'section:public': { read: `In conversation not prompted by any brand, ${lead.name} is named most (31%), then ${us.name} (22%).`,
    drivers: ['This is the share that reflects what people already think of.', `${us.name} moved up from fourth to second in six months.`],
    implications: imp(`${us.name} is now part of everyday soft drink conversation.`, 'Track this share monthly; it moves slower than campaign-driven voice.') },
  'section:topics': { read: 'Taste and flavour is the largest topic at 31%, followed by price and offers at 22% and sugar and health at 17%.',
    drivers: ['Sugar and health has grown since Lime Zero launched.', 'Price talk rises in weeks when a competitor runs an offer.'],
    implications: imp('Health is a growing conversation the brand has a product for.', 'Lead Lime Zero content with the zero sugar message.') },
  'section:intent': { read: '9% of comments show an intent to buy: asking where to find it or saying they will try it.',
    drivers: ['Most of these are on creator posts, not brand posts.', 'Recipe and serve content draws the most.'],
    implications: imp('Creator content is doing the selling.', 'Add a clear where-to-buy line to creator briefs.') },
  'section:source': { read: 'Consumers write 52% of the conversation and creators 27%.', drivers: ['Small sellers and media are a minor part of this category.'],
    implications: imp('This is a consumer-led category.', 'Prioritise replies and community management over press.') },
};
for (const b of SOV.brands) {
  panels[`brand:${b.name}`] = { read: `${b.name} holds ${pct(b.share[5])} of share of voice, ${pct(b.pos)} positive.`,
    drivers: b.ours ? ['Its own content drives most of its voice.', 'Creator posts add the conversation the brand page does not.'] : ['Its voice comes mostly from its own page.'],
    ...(b.ours ? { implications: imp('The brand is growing through content it controls.', 'Build earned conversation next.') } : {}) };
}
insert('sov_panels', ['period_id', 'panel_key', 'content'], Object.entries(panels).map(([k, c]) => [period(1), q(k), J({ ...c, quotes: [], voices })]));

// ── The demo login sees every section ────────────────────────────────────────
for (const [col, val] of [['can_pretest', true], ['can_media', true], ['can_creators', true], ['can_sov', true], ['can_signoff', true], ['can_repurpose', true],
  ['can_ask_lens', true], ['can_add_creative', false], ['use_own_pretest', true]]) {
  sql(`if exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'app_users' and column_name = ${q(col)}) then
         execute 'update app_users set ${col} = ${val} where username = ''khalid''';
       end if`);
}
sql(`if exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'app_users' and column_name = 'org') then
       execute 'update app_users set org = ''mindshare'' where username = ''khalid''';
     end if`);

// ── Output ───────────────────────────────────────────────────────────────────
const body = out.join('\n\n');
if (body.includes('$demo$')) throw new Error('The body must not contain the quoting tag.');
process.stdout.write(`-- =====================================================================
--  Demo data for the pitching account (brand '${B}', shown as ${BRAND.name}).
--
--  Built by scripts/demo/build.js from scripts/demo/data.js. Do not edit
--  by hand: change the data file and build again.
--
--  Everything in it is invented: the brand, the creators, the posts, the
--  competitors and every number. It touches only rows that belong to the
--  demo brand, and leaves every other brand alone.
--
--  It creates a function and runs it once:
--      select demo_seed();    load, or reset, with dates counted from today
--      select demo_remove();  take all of it out again
--  The server runs demo_seed() once a night so "running now" stays true.
--
--  ${CREATIVES.length} creatives, ${metaRows.length + ttRows.length} days of paid results, ${Object.keys(scores).length} pre-test scores.
-- =====================================================================

create or replace function public.demo_seed() returns text
language plpgsql as $demo$
begin
  if not exists (select 1 from brands where brand_id = ${q(B)}) then
    insert into brands (brand_id, name, is_active) values (${q(B)}, ${q(BRAND.name)}, true);
  end if;

${body.split('\n').map(l => '  ' + l).join('\n')}

  return 'Demo data loaded for ${BRAND.name}: ${CREATIVES.length} creatives.';
end
$demo$;

create or replace function public.demo_remove() returns text
language plpgsql as $demo$
begin
${out.filter(s => /^delete from/.test(s)).map(l => '  ' + l).join('\n')}
  return 'Demo data removed. The brand and the login are kept.';
end
$demo$;

select demo_seed();
`);
process.stderr.write(`creatives ${CREATIVES.length}, paid rows ${metaRows.length + ttRows.length}, organic ${organicRows.length}, pre-test scores ${JSON.stringify(scores)}\n`);
