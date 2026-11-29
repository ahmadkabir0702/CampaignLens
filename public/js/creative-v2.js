/**
 * creative-v2.js — the creative page, rebuilt around what to do with it.
 *
 * Loaded after dashboard.js and replaces renderDetail. The order follows
 * the questions someone opening a creative has:
 *
 *   1. Which creative, where it is live, and how to play it (left).
 *   2. Three verdicts: paid, organic, pre-test. One line each.
 *   3. What to change in the next cut, when there is a recommendation.
 *   4. Why paid is rated the way it is: hook and hold against every other
 *      video of the brand running on paid now, as strip charts.
 *   5. Organic as one table, one row a platform.
 *   6. Everything else folded: pre-test report, brief, paid numbers by
 *      platform, how it is holding up, the full organic read.
 *
 * Every loader it calls (organic validation, fatigue, pre-test, the
 * repurposing block) is the existing one, so nothing new is asked of the
 * server.
 */
(function () {
  const esc = (s) => escapeHtml(s == null ? '' : String(s));
  const GRADE = { Good: 'rw-good', Average: 'rw-avg', Poor: 'rw-poor' };
  const TINT = { Good: 'cv-t-good', Average: 'cv-t-avg', Poor: 'cv-t-poor' };
  const isG = (g) => !!GRADE[g];
  const fmtV = (n) => { n = Number(n) || 0; return n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(Math.round(n)); };
  const day = (iso, year) => iso ? new Date(iso).toLocaleDateString('en-GB', year ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }) : '';
  const andList = (a) => a.length <= 1 ? (a[0] || '') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  const clock = (s) => { const n = Math.round(Number(s) || 0); return n < 60 ? `${n}s` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
  const ICON = {
    back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
    out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8"/></svg>',
    copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    keep: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    change: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  };
  const PLAT = [
    { key: 'igOrganic', link: 'igLink', code: 'ig', name: 'Instagram', ab: 'IG', views: (o) => o.views },
    { key: 'fbOrganic', link: 'fbLink', code: 'fb', name: 'Facebook', ab: 'FB', views: (o) => o.videoViews },
    { key: 'ttOrganic', link: 'ttLink', code: 'tt', name: 'TikTok', ab: 'TT', views: (o) => o.views },
  ];
  const orgViews = (d) => PLAT.reduce((n, p) => n + ((d[p.key] && p.views(d[p.key])) || 0), 0);

  // ── 1. The creative ────────────────────────────────────────────────
  function mediaHTML(d) {
    const links = platformLinks(d);
    const first = links[0];
    const dur = d.isStatic ? (d.slideCount > 1 ? `${d.slideCount} slides` : 'Photo') : (d.duration ? clock(d.duration) : '');
    const pic = `<div class="cv-pic">
        ${d.thumbnail ? `<img src="${esc(d.thumbnail)}" alt="" onerror="this.remove()">` : ''}
        ${first ? `<button type="button" class="cv-play" aria-label="Open on ${esc(first.name)}" onclick="window.open(${jsq(safeUrl(first.url))},'_blank','noopener')">${d.isStatic ? ICON.out : ICON.play}</button>` : ''}
        ${dur ? `<span class="cv-dur">${esc(dur)}</span>` : ''}
      </div>`;
    const live = PLAT.filter(p => d[p.link] || d[p.key]).map(p => {
      const o = d[p.key];
      const v = o ? p.views(o) : null;
      const url = safeUrl(d[p.link]);
      const inner = `<span class="cv-pi" aria-hidden="true">${platformIcon(p.code, 24)}</span><span>${p.name}</span>
        <span class="cv-live-n">${v ? `${fmtV(v)} views` : ''}</span>${url ? ICON.out : ''}`;
      return url
        ? `<a class="cv-live-row" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`
        : `<div class="cv-live-row">${inner}</div>`;
    }).join('');
    const missing = PLATFORM_LINKS.filter(p => !d[p.key]).length;
    const admin = CURRENT_ROLE === 'admin';
    const canLink = admin || (FEATURES.addCreative && missing && linkWindowOpen(d));
    const linkWord = missing ? (missing === 3 ? 'Add links' : 'Add a link') : 'Edit links';
    return `<aside class="cv-side">
      ${pic}
      ${live ? `<div class="cv-live"><div class="cv-live-h">Live on</div>${live}</div>` : ''}
      ${canLink ? `<button type="button" class="cv-btn" onclick="openLinksModal(${jsq(d.id)})">${linkWord}</button>` : ''}
    </aside>`;
  }

  function headHTML(d) {
    const type = d.type === 'Others Say'
      ? (d.source === 'community' ? 'Others Say, community' : 'Others Say')
      : (d.creatorLed ? 'Brand Say, creator-led' : 'Brand Say');
    const kind = d.isStatic ? (d.slideCount > 1 ? `${d.slideCount}-slide carousel` : 'photo') : (d.duration ? `${clock(d.duration)} video` : 'video');
    const meta = [d.campaign, d.date ? `posted ${day(d.date, true)}` : '', kind].filter(Boolean);
    let by = '';
    if (d.type === 'Others Say') {
      const c = creatorInfo(d);
      if (c && c.username) {
        const u = safeUrl(c.profileUrl);
        by = `<div class="cv-by">By ${u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(c.username)}</a>` : esc(c.username)}</div>`;
      }
    }
    return `<header class="cv-head">
      <div class="cv-kick"><span class="cv-type">${esc(type)}</span><span>${esc(meta.join(' · '))}</span></div>
      <h1 class="cv-name">${esc(creativeName(d))}</h1>
      ${by}
      <div class="cv-id"><code>${esc(d.id)}</code><button type="button" aria-label="Copy the creative ID" title="Copy the creative ID" onclick="cvCopyId(${jsq(d.id)})">${ICON.copy}</button></div>
    </header>`;
  }
  window.cvCopyId = function (id) {
    const done = () => toast('Creative ID copied.');
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(id).then(done, () => toast("Couldn't copy it.", 'error'));
  };

  // ── 2. Three verdicts ──────────────────────────────────────────────
  function verdictsHTML(d) {
    const ps = paidState(d);
    const v = (k, val, ink, sub, tint) => `<div class="cv-ver ${tint || ''}">
        <div class="cv-ver-k">${k}</div><div class="cv-ver-v ${ink}">${val}</div><div class="cv-ver-s">${sub}</div></div>`;

    let paid;
    if (d.boostState === 'never' && !d.isBoosted) {
      paid = v('Paid', 'Not on paid', 'rw-none', 'No spend yet', '');
    } else {
      const k = ps.running.length ? `Paid, running on ${andList(ps.running)}` : d.boostState === 'ended' ? `Paid, ended${d.boostEnded ? ' ' + day(d.boostEnded) : ''}` : 'Paid';
      const g = isG(d.cqr) ? d.cqr : null;
      const word = g || (d.cqr && d.cqr !== 'Invalid' ? stateShort(d.cqr) : 'Not rated');
      const bits = [d.spend ? `${fmt(Math.round(d.spend))} spent` : '', d.reach ? `${fmtV(d.reach)} reached` : '', d.impressions ? `${fmtV(d.impressions)} impressions` : ''].filter(Boolean);
      paid = v(esc(k), esc(word), g ? GRADE[g] : 'rw-none', bits.join(' · ') || 'No delivery yet', g ? TINT[g] : '');
    }

    const on = PLAT.filter(p => d[p.key]);
    const og = typeof bestOrganicGrade === 'function' ? bestOrganicGrade(d) : null;
    const ov = orgViews(d);
    const state = on.map(p => d[p.key].cqr).find(x => x && !isG(x));
    const organic = v(`Organic${on.length ? `, ${on.length} platform${on.length === 1 ? '' : 's'}` : ''}`,
      og || esc(state ? stateShort(state) : 'Not rated'), og ? GRADE[og] : 'rw-none',
      ov ? `${fmtV(ov)} views${on.length > 1 ? ` on ${andList(on.map(p => p.name))}` : ''}` : 'No views yet',
      og ? TINT[og] : '');

    const score = d.lensFit != null ? d.lensFit : (d.bsScore != null ? Math.round(d.bsScore) : null);
    const word = score == null ? '' : score >= 70 ? 'Strong' : score >= 50 ? 'Mixed' : 'Weak';
    const tone = score == null ? 'rw-none' : score >= 70 ? 'rw-good' : score >= 50 ? 'rw-avg' : 'rw-poor';
    const pre = score == null
      ? v('Pre-test', 'Not scored', 'rw-none', d.lensIntent ? `Reads as ${esc(d.lensIntent.toLowerCase())}` : 'Score it from Pre-tests', 'cv-t-none')
      : v('Pre-test', score, tone, `${word}, out of 100.${d.lensIntent ? ` Built for ${esc(d.lensIntent.toLowerCase())}.` : ''}`, 'cv-t-none');
    return `<div class="cv-vers">${paid}${organic}${pre}</div>`;
  }

  // ── 3. What to change ──────────────────────────────────────────────
  function recSource(d) {
    if (d.platform !== 'both') return d.recommendation ? { item: d, label: d.platform === 'tiktok' ? 'TikTok' : 'Meta' } : null;
    const ps = paidState(d);
    const order = ps.running.includes('TikTok') && !ps.running.includes('Meta') ? [['_tt', 'TikTok'], ['_meta', 'Meta']] : [['_meta', 'Meta'], ['_tt', 'TikTok']];
    for (const [k, label] of order) if (d[k] && d[k].recommendation) return { item: d[k], label, both: true };
    return null;
  }
  function readyHTML(d) {
    if (!d.needsBoostWarning) return '';
    const on = PLAT.filter(p => d[p.key] && isG(d[p.key].cqr) && d[p.key].cqr === 'Good').map(p => p.name);
    const ov = orgViews(d);
    return `<article class="cv-todo cv-todo-ready" aria-labelledby="cv-ready-h">
      <div class="cv-todo-top"><h2 id="cv-ready-h">Ready to boost</h2></div>
      <p class="cv-todo-lead">Rated Good${on.length ? ` on ${andList(on)}` : ' on organic'}, with no paid spend behind it yet.</p>
      ${ov ? `<p class="cv-todo-why">${fmtV(ov)} organic views so far.</p>` : ''}
    </article>`;
  }
  function inShortHTML(d) {
    const src = recSource(d);
    const r = src && src.item.rec;
    if (!r || !r.verdict) return '';
    return `<section class="cv-short" aria-label="In short"><div class="cv-short-k">In short</div><p>${esc(r.verdict)}</p></section>`;
  }

  // What changes with where the creative stands.
  const runningGood = (d) => d.boostState === 'running' && d.cqr === 'Good';
  const ended = (d) => d.boostState === 'ended';

  function todoHTML(d) {
    const src = recSource(d);
    if (!src) return '';
    const it = src.item, r = it.rec;
    const pr = r && REC_PRIORITY[r.priority];
    const title = ended(d) ? 'What it taught for the next brief'
      : !r || r.actionType === 'edit' || d.cqr === 'Poor' ? 'What to change in the next cut' : 'What to do next';
    const done = it.actionStatus && it.actionStatus.toLowerCase() === 'actioned'
      ? `<div class="cv-todo-done">Actioned by ${esc(it.actionBy || 'someone')}${it.actionDate ? ` on ${esc(it.actionDate)}` : ''}${it.agency ? `, with ${esc(it.agency)}` : ''}.</div>` : '';
    if (!r) {
      return `<article class="cv-todo" aria-labelledby="cv-todo-h"><div class="cv-todo-top"><h2 id="cv-todo-h">${title}</h2>
        <span class="cv-todo-src">From the ${esc(src.label)} results</span></div>
        <p class="cv-todo-lead">${esc(it.recommendation)}</p>${done}</article>`;
    }
    const lead = r.action || r.verdict || '';
    const side = (cls, icon, label, text) => text ? `<div class="cv-todo-col ${cls}"><div class="cv-todo-k">${icon}${label}</div><p>${esc(text)}</p></div>` : '';
    const ev = Array.isArray(r.evidence) && r.evidence.length
      ? `<div class="cv-todo-ev">Seen at ${r.evidence.map(e => `<span title="${esc(e.why)}">${esc(fmtTs(e.t))}</span>`).join('')}</div>` : '';
    return `<article class="cv-todo" aria-labelledby="cv-todo-h">
      <div class="cv-todo-top"><h2 id="cv-todo-h">${title}</h2>
        ${pr ? `<span class="cv-pri cv-pri-${esc(r.priority)}">${esc(pr.label)}</span>` : ''}
        ${r.confidence === 'low' ? '<span class="cv-pri cv-pri-low">Low confidence</span>' : ''}
        <span class="cv-todo-src">From the ${esc(src.label)} results</span></div>
      ${lead ? `<p class="cv-todo-lead">${esc(lead)}</p>` : ''}
      <div class="cv-todo-cols">${side('cv-keep', ICON.keep, 'Keep', r.working)}${side('cv-change', ICON.change, 'Change', r.notWorking)}</div>
      <div class="cv-todo-foot">${ev}${(r.working || r.notWorking || lead.length > 220)
        ? '<button type="button" class="cv-more" aria-expanded="false" onclick="cvToggleNotes(this)">Read the full notes</button>' : ''}</div>
      ${done}
    </article>`;
  }

  window.cvToggleNotes = function (btn) {
    const card = btn.closest('.cv-todo');
    const open = card.classList.toggle('is-open');
    btn.setAttribute('aria-expanded', String(open));
    btn.textContent = open ? 'Show less' : 'Read the full notes';
  };

  // ── 4. Hook and hold against the brand's running videos ─────────────
  function stripHTML(o) {
    const pct = (x) => `${Math.max(0, Math.min(100, x / o.max * 100)).toFixed(1)}%`;
    const tone = o.me < o.mean * 0.8 ? 'rw-poor' : o.me > o.mean * 1.2 ? 'rw-good' : 'rw-ink';
    return `<div class="cv-strip-card">
      <div class="cv-strip-h"><span>${o.k}</span><span class="cv-strip-hint">${o.hint}</span></div>
      <div class="cv-strip-nums">
        <div><div class="cv-strip-l">This creative</div><div class="cv-strip-v ${tone}">${o.fmt(o.me)}</div></div>
        <div><div class="cv-strip-l">${esc(BRAND_NAME || 'Brand')} average</div><div class="cv-strip-v">${o.fmt(o.mean)}</div></div>
      </div>
      <div class="cv-strip" role="img" aria-label="${esc(`${o.k}: this creative ${o.fmt(o.me)}, average ${o.fmt(o.mean)}, across ${o.n} running videos`)}">
        <span class="cv-strip-axis"></span>
        ${o.others.map(x => `<span class="cv-tick" style="left:${pct(x.v)}" title="${esc(`${x.name}, ${o.fmt(x.v)}`)}"></span>`).join('')}
        <span class="cv-avg" style="left:${pct(o.mean)}"></span>
        <span class="cv-avg-l" style="left:${pct(o.mean)}">Average</span>
        <span class="cv-me ${tone}" style="left:${pct(o.me)}" title="This creative, ${esc(o.fmt(o.me))}"></span>
        <span class="cv-me-l" style="left:${pct(o.me)}">This ad</span>
      </div>
      <div class="cv-strip-ends" aria-hidden="true"><span>${o.fmt(0)}</span><span>${o.fmt(o.max)}</span></div>
      <p class="cv-strip-read">${esc(o.read)}</p>
    </div>`;
  }
  function readOf(me, vals, mean) {
    const n = vals.length;
    const below = vals.filter(v => v < me).length;
    if (vals.every(v => v >= me)) return `The lowest of all ${n} running videos${me < mean / 2 ? ', under half the average' : ''}.`;
    if (vals.every(v => v <= me)) return `The highest of all ${n} running videos.`;
    const side = me < mean ? 'below' : 'above';
    return `Higher than ${below} of the other ${n - 1} running videos, ${side} the average.`;
  }
  const num1 = (x) => { x = Number(x) || 0; return Number.isInteger(x) ? String(x) : x.toFixed(1); };
  function niceMax(v) {
    const steps = [1, 2, 2.5, 5, 10];
    const p = Math.pow(10, Math.floor(Math.log10(v || 1)));
    for (const s of steps) if (s * p >= v) return s * p;
    return 10 * p;
  }
  async function fillWhy(d) {
    const box = document.getElementById('cv-why');
    if (!box) return;
    try {
      const qs = new URLSearchParams({ status: 'RUNNING', limit: '200', sort: 'date', dir: 'desc' });
      const data = await fetchHub(qs.toString());
      if (panelFor !== d.id) return;
      const vids = (data.items || []).filter(x => !x.isStatic && Number(x.hookRate) > 0);
      if (!vids.some(x => x.id === d.id)) vids.push(d);
      if (vids.length < 4) { box.remove(); return; }
      const build = (key, k, hint, fmtFn) => {
        const all = vids.map(x => Number(x[key]) || 0);
        const mean = all.reduce((a, b) => a + b, 0) / all.length;
        const me = Number(d[key]) || 0;
        return stripHTML({
          k, hint, me, mean, n: vids.length, fmt: fmtFn, max: niceMax(Math.max(...all) * 1.08),
          others: vids.filter(x => x.id !== d.id).map(x => ({ v: Number(x[key]) || 0, name: creativeName(x) })),
          read: readOf(me, all, mean),
        });
      };
      const g = isG(d.cqr) ? d.cqr : null;
      box.innerHTML = `<h2 class="cv-h2">${g === 'Poor' ? 'Why paid is rated Poor' : 'How the opening compares on paid'}</h2>
        <p class="cv-sub">Against the other ${vids.length - 1} ${esc(BRAND_NAME || '')} videos running on paid now. Each grey mark is one ad.</p>
        <div class="cv-strips">
          ${build('hookRate', 'Hook rate', 'stopped in the first seconds', (x) => `${num1(x)}%`)}
          ${build('holdRate', 'Hold rate', 'kept watching after the hook', num1)}
        </div>`;
      box.hidden = false;
    } catch (e) {
      box.remove();
    }
  }

  // ── 5. Organic, one table ───────────────────────────────────────────
  function organicShell(d) {
    const on = PLAT.filter(p => d[p.key] || d[p.link]);
    if (!on.length) return '';
    const sub = d.isBoosted ? 'Rated on its organic numbers from before the boost started.' : 'Ranked against the brand’s own posts this quarter.';
    return `<section class="cv-sec" aria-labelledby="cv-org-h">
      <div class="cv-sec-top"><h2 class="cv-h2" id="cv-org-h">Organic, by platform</h2><span class="cv-sub">${sub}</span></div>
      <div class="cv-table" role="table" aria-label="Organic, by platform" id="cv-org">${organicRows(d, null)}</div>
    </section>`;
  }
  function organicRows(d, v) {
    const byCode = {};
    if (v && Array.isArray(v.platforms)) for (const p of v.platforms) if (p && p.platform) byCode[p.platform] = p;
    const head = `<div role="row" class="cv-tr cv-th"><span role="columnheader">Platform</span><span role="columnheader" class="cv-num">Views</span>
      <span role="columnheader" class="cv-num">Avg watch</span><span role="columnheader">Strongest</span><span role="columnheader">Weakest</span><span role="columnheader" class="cv-num">Rating</span></div>`;
    const rows = PLAT.filter(p => d[p.key] || d[p.link]).map(p => {
      const o = d[p.key] || {};
      const vp = byCode[p.code];
      const dims = (vp && vp.dimensions) || [];
      const sorted = dims.slice().sort((a, b) => b.percentile - a.percentile);
      const best = sorted[0], worst = sorted.length > 1 ? sorted[sorted.length - 1] : null;
      const g = vp ? vp.cqr : o.cqr;
      const rating = isG(g) ? `<span class="${GRADE[g]}">${g}</span>` : `<span class="rw-none">${esc(vp && vp.state ? stateShort(vp.state) : (g ? stateShort(g) : 'Not rated'))}</span>`;
      const pending = v ? '–' : '<span class="cv-wait">…</span>';
      const views = p.views(o);
      return `<div role="row" class="cv-tr">
        <span role="rowheader" class="cv-plat"><span class="cv-pi" aria-hidden="true">${platformIcon(p.code, 20)}</span>${p.name}</span>
        <span role="cell" class="cv-num">${views != null ? fmtV(views) : '–'}</span>
        <span role="cell" class="cv-num">${o.avgWatchTime ? `${Number(o.avgWatchTime).toFixed(0)}s` : '–'}</span>
        <span role="cell">${best ? `${esc(best.label)}, ${ordinal(best.percentile)}` : pending}</span>
        <span role="cell">${worst ? `${esc(worst.label)}, ${ordinal(worst.percentile)}` : pending}</span>
        <span role="cell" class="cv-num cv-rate">${rating}</span>
      </div>`;
    }).join('');
    return head + rows;
  }
  async function fillOrganic(d) {
    const box = document.getElementById('cv-org');
    if (!box) return;
    try {
      let data = orgValCache.get(d.id);
      if (!data) {
        const res = await fetch(`/api/organic-validation?creative_id=${encodeURIComponent(d.id)}`);
        data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(panelError(res, data));
        orgValCache.set(d.id, data);
      }
      if (panelFor !== d.id) return;
      box.innerHTML = organicRows(d, data);
    } catch (e) {
      if (panelFor === d.id) box.innerHTML = organicRows(d, { platforms: [] });
    }
  }

  // ── 6. Folded detail ────────────────────────────────────────────────
  function fold(title, hint, body, extra) {
    return `<details class="org-details cv-fold"${extra || ''}>
      <summary class="org-summary">${title}${hint ? ` <span class="org-hint">${hint}</span>` : ''}</summary>
      <div class="org-content">${body}</div></details>`;
  }
  function retentionSVG(d) {
    const series = d.platform === 'both'
      ? [{ name: 'Meta', ret: d._meta && d._meta.ret, c: '#257DE0' }, { name: 'TikTok', ret: d._tt && d._tt.ret, c: '#00B894' }]
      : [{ name: d.platform === 'tiktok' ? 'TikTok' : 'Meta', ret: d.ret, c: d.platform === 'tiktok' ? '#00B894' : '#257DE0' }];
    const ok = series.filter(s => Array.isArray(s.ret) && s.ret.length >= 2);
    if (!ok.length) return '';
    const W = 560, H = 170, L = 34, R = 56, T = 10, B = 26;
    const labels = ['Start', d.platform === 'tiktok' ? '2s' : '3s', '25%', '50%', '75%', 'End'];
    const x = (i, n) => L + (W - L - R) * (i / (n - 1));
    const y = (v) => T + (H - T - B) * (1 - Math.min(100, Math.max(0, v)) / 100);
    const grid = [0, 50, 100].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="cv-grid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="cv-axis">${v}%</text>`).join('');
    const xl = labels.map((l, i) => `<text x="${x(i, labels.length)}" y="${H - 6}" text-anchor="middle" class="cv-axis">${l}</text>`).join('');
    const lines = ok.map(s => {
      const pts = s.ret.map((v, i) => `${x(i, s.ret.length).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
      const lv = s.ret[s.ret.length - 1];
      return `<polyline points="${pts}" fill="none" stroke="${s.c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        <text x="${W - R + 6}" y="${y(lv) + 4}" class="cv-end">${Math.round(lv)}%${ok.length > 1 ? ` ${s.name}` : ''}</text>`;
    }).join('');
    const legend = ok.length > 1 ? `<div class="cv-legend">${ok.map(s => `<span><i style="background:${s.c}"></i>${s.name}</span>`).join('')}</div>` : '';
    return `<div class="cv-ret"><div class="cv-ret-h">Who is still watching, from start to end</div>${legend}
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Retention through the video">${grid}${xl}${lines}</svg></div>`;
  }
  function holdingUpHTML(d, open) {
    return `<details class="org-details cv-fold${open ? ' cv-fold-lead' : ''}"${open ? ' open' : ''} ontoggle="loadFatigue(this, ${jsq(d.id)})">
        <summary class="org-summary">How it is holding up <span class="org-hint">Paid rating week by week</span></summary>
        <div class="org-content"><div class="organic-empty">Loading…</div></div></details>`;
  }
  function foldsHTML(d, extra) {
    const parts = [];
    if (extra) parts.push(extra);
    if (typeof PreTest !== 'undefined') {
      parts.push(PreTest.detailSection(d));
      if (PreTest.lensSection) parts.push(PreTest.lensSection(d));
    }
    const brief = buildCreativeBriefHTML(d);
    if (brief) parts.push(fold('Creative brief', 'What the video sets out to do, scene by scene', brief));
    if (d.isBoosted || d.boostState !== 'never') {
      const stats = d.platform === 'both'
        ? getMetricsHTML(d._meta, 'Meta', d.isStatic) + getMetricsHTML(d._tt, 'TikTok', d.isStatic)
        : getMetricsHTML(d, d.platform === 'tiktok' ? 'TikTok' : 'Meta', d.isStatic);
      parts.push(fold('Paid numbers', 'Spend, reach, hook and hold, by platform', stats + (d.isStatic ? '' : retentionSVG(d))));
      if (!runningGood(d)) parts.push(holdingUpHTML(d, false));
    }
    if (PLAT.some(p => d[p.key])) {
      parts.push(`<details class="org-details cv-fold" ontoggle="loadOrganicValidation(this, ${jsq(d.id)})">
        <summary class="org-summary">Organic detail <span class="org-hint">What people did, and whether to boost</span></summary>
        <div class="org-content" data-fallback="${encodeURIComponent(buildOrganicHTML(d))}"><div class="organic-empty">Loading…</div></div></details>`);
    }
    const body = parts.filter(Boolean).join('');
    return body ? `<section class="cv-folds" aria-label="More detail">${body}</section>` : '';
  }

  // ── The page ─────────────────────────────────────────────────────────
  window.renderDetail = function renderDetail(d) {
    const ctx = typeof hubContextLabel === 'function' ? hubContextLabel() : '';
    const panel = document.getElementById('creativeModalContent');
    panel.classList.add('cv-modal');
    panel.innerHTML = `
      <div class="cm-body cv">
        <div class="detail-header cv-top">
          <button type="button" class="cv-crumb" onclick="closeCreativeModal({target:{id:'creativeModalOverlay'}})">${ICON.back}Creative Hub</button>
          ${ctx ? `<span class="cv-crumb-sep" aria-hidden="true">/</span><span class="cv-crumb-here">${esc(ctx)}</span>` : ''}
          <div class="detail-nav cv-nav">${panelNavHTML(d.id)}
            <button type="button" class="detail-step cv-x" aria-label="Close" onclick="closeCreativeModal({target:{id:'creativeModalOverlay'}})">${ICON.close}</button>
          </div>
        </div>
        <div class="cv-cols">
          ${mediaHTML(d)}
          <section class="cv-main">
            ${headHTML(d)}
            ${verdictsHTML(d)}
            ${readyHTML(d)}
            ${inShortHTML(d)}
            ${runningGood(d) ? `<section class="cv-folds">${holdingUpHTML(d, true)}</section>` : ''}
            ${d.isStatic || !(d.isBoosted || d.boostState !== 'never') || !(Number(d.hookRate) > 0) ? '' : '<section class="cv-sec" id="cv-why" hidden></section>'}
            ${organicShell(d)}
            ${runningGood(d) ? '' : (recSource(d) ? todoHTML(d) : '')}
            ${FEATURES.repurpose && typeof Repurpose !== 'undefined' ? Repurpose.panelBlock(d) : ''}
            ${buildLineageHTML(d)}
            ${foldsHTML(d, runningGood(d) && recSource(d) ? `<details class="org-details cv-fold"><summary class="org-summary">What to do next <span class="org-hint">From the latest paid results</span></summary><div class="org-content">${todoHTML(d)}</div></details>` : '')}
          </section>
        </div>
      </div>`;

    // The row behind the panel follows the creative on screen.
    document.querySelectorAll('#card-grid .hr.is-sel').forEach(r => r.classList.remove('is-sel'));
    const row = document.querySelector(`#card-grid .hr[data-id="${CSS.escape(String(d.id))}"]`);
    if (row) row.classList.add('is-sel');

    if (typeof retChart !== 'undefined' && retChart) { retChart.destroy(); retChart = null; }
    if (typeof radarChart !== 'undefined' && radarChart) { radarChart.destroy(); radarChart = null; }
    fillWhy(d);
    fillOrganic(d);
    // An open section's ontoggle does not fire on first draw.
    const lead = panel.querySelector('.cv-fold-lead[open]');
    if (lead) loadFatigue(lead, d.id);
  };
})();
