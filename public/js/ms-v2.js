/**
 * ms-v2.js — Media Summary, redesigned. Loaded after kpi-dashboard.js and
 * replaces four of its pieces; everything else on the page (paid, what
 * worked, creators, the CQR rates card) keeps its own rules and logic and
 * only takes the new look from v2.css.
 *
 *   msSectionOutput   the period in brief: two plain sentences and four
 *                     numbers, on the dark ground, in place of five tiles.
 *   msSectionTrend    organic views by the week posted (or by month, when
 *                     the selection runs longer than ten weeks), as thin
 *                     columns with the value on the cap.
 *   msSectionOrganic  where the organic views came from as one segmented
 *                     bar, then the platform table with the rating mix as
 *                     three counts instead of a bar in every row.
 *   msCqrBar          a rating mix: a 24px bar with the count inside each
 *                     segment wide enough to hold it, and the key below.
 *
 * Colours: the platform fills are the validated three-slot set from the
 * redesign (Facebook #257DE0, Instagram #F47230, TikTok #00B894). Text is
 * never in a series colour.
 */
(function () {
  const PLAT_FILL = { fb: '#257DE0', ig: '#F47230', tt: '#00B894' };
  const PLAT_INK = { fb: '#fff', ig: '#111318', tt: '#111318' };
  const RATE_FILL = { Good: '#1F8A5B', Average: '#D9A440', Poor: '#C2414B', none: '#D5D9DE' };
  const RATE_INK = { Good: '#fff', Average: '#111318', Poor: '#fff', none: '#111318' };
  const viewsOf = (d) => MS_PLATFORMS.reduce((t, p) => t + msViews(d[p.key]), 0);
  const andList = (a) => a.length <= 1 ? (a[0] || '') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
  const fmtV = (n) => { n = Number(n) || 0; return n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(Math.round(n)); };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayLabel = (t) => { const d = new Date(t); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };

  /** One whole, a few parts: a 24px bar, labels inside where they fit. */
  function segBar(parts, aria, tall) {
    const total = parts.reduce((s, p) => s + p.n, 0);
    if (!total) return '';
    return `<div class="ms2-seg${tall ? ' is-tall' : ''}" role="img" aria-label="${msEsc(aria)}">${parts.filter(p => p.n).map(p => {
      const w = p.n / total * 100;
      return `<span style="width:${w}%;background:${p.fill};color:${p.ink}" title="${msEsc(p.title)}">${w >= (tall ? 6 : 9) ? msEsc(p.label) : ''}</span>`;
    }).join('')}</div>`;
  }
  const key = (fill, text) => `<span class="ms2-key"><i style="background:${fill}"></i>${text}</span>`;

  // ── The period in brief ──────────────────────────────────────────────
  window.msSectionOutput = function (data) {
    const by = { brand: 0, creator: 0, community: 0 };
    data.forEach(d => by[msBucket(d)]++);
    const others = by.creator + by.community;
    const views = data.reduce((s, d) => s + viewsOf(d), 0);
    const perPlat = MS_PLATFORMS.map(p => ({ p, v: data.reduce((s, d) => s + msViews(d[p.key]), 0) })).sort((a, b) => b.v - a.v);
    const top = perPlat[0];
    const boosted = data.filter(d => d.boostState !== 'never').length;
    const running = data.filter(d => d.boostState === 'running').length;
    const graded = data.map(d => bestOrganicGrade(d)).filter(Boolean);
    const good = graded.filter(g => g === 'Good').length;

    // Two sentences, both counted, nothing judged.
    const s1 = `${data.length} creative${data.length === 1 ? '' : 's'} went out and earned ${fmtV(views)} organic views${views && top.v ? `, ${msPct(top.v, views)}% of them on ${top.p.label}` : ''}.`;
    const rate = (arr) => { const g = arr.map(d => bestOrganicGrade(d)).filter(Boolean); return g.length ? { n: g.length, good: g.filter(x => x === 'Good').length } : null; };
    const bs = rate(data.filter(d => msBucket(d) === 'brand'));
    const os = rate(data.filter(d => msBucket(d) !== 'brand'));
    let s2 = '';
    if (bs && os && bs.n >= 3 && os.n >= 3) {
      s2 = ` On organic, ${msPct(bs.good, bs.n)}% of Brand Say rated Good against ${msPct(os.good, os.n)}% of Others Say.`;
    } else if (graded.length) {
      s2 = ` ${good} of ${graded.length} rated on organic came out Good.`;
    }
    const s3 = boosted ? ` ${boosted} went on paid${running ? `, and ${running} ${running === 1 ? 'is' : 'are'} running now` : ''}.` : '';

    const big = (k, v, s) => `<div class="ms2-big"><div class="ms2-big-k">${k}</div><div class="ms2-big-v">${v}</div><div class="ms2-big-s">${s}</div></div>`;
    return `<section class="ms2-story" aria-labelledby="ms2-story-h">
      <div class="ms2-story-text">
        <h2 id="ms2-story-h">In brief</h2>
        <p>${msEsc(s1 + s2 + s3)}</p>
      </div>
      <div class="ms2-bigs">
        ${big('Creatives published', data.length, `${by.brand} Brand Say · ${others} Others Say`)}
        ${big('Organic views', fmtV(views), views && top.v ? `${top.p.label} ${msPct(top.v, views)}%` : 'None yet')}
        ${big('Rated Good on organic', good, graded.length ? `of ${graded.length} rated` : 'Nothing rated yet')}
        ${big('On paid', boosted, boosted ? `${running} running now` : 'Nothing boosted')}
      </div>
    </section>`;
  };

  // ── Organic views by the week posted ──────────────────────────────────
  function columns(points, aria) {
    const max = Math.max(...points.map(p => p.v), 0);
    if (!max) return `<div class="ms-bar-empty">Nothing in this period</div>`;
    const stepRaw = max / 3;
    const mag = Math.pow(10, Math.floor(Math.log10(stepRaw)));
    const step = [1, 2, 2.5, 5, 10].map(x => x * mag).find(x => x >= stepRaw);
    const top = step * 3;
    const ticks = [0, step, step * 2, step * 3];
    return `<div class="ms2-cols">
      <div class="ms2-yaxis" aria-hidden="true">${ticks.map(t => `<span style="bottom:${t / top * 100}%">${fmtV(t)}</span>`).join('')}</div>
      <div class="ms2-plot" role="img" aria-label="${msEsc(aria)}">
        ${ticks.slice(1).map(t => `<span class="ms2-grid" style="bottom:${t / top * 100}%"></span>`).join('')}
        <span class="ms2-base"></span>
        <div class="ms2-bars" style="grid-template-columns:repeat(${points.length},minmax(0,1fr))">${points.map(p => `
          <div class="ms2-col" title="${msEsc(p.title)}">
            <span class="ms2-cap">${p.v ? fmtV(p.v) : ''}</span>
            <span class="ms2-bar" style="height:${p.v ? Math.max(0.6, p.v / top * 100) : 0}%"></span>
          </div>`).join('')}</div>
      </div>
      <div></div>
      <div class="ms2-xaxis" style="grid-template-columns:repeat(${points.length},minmax(0,1fr))" aria-hidden="true">${points.map(p => `
        <div><span>${msEsc(p.k)}</span><span class="ms2-xsub">${msEsc(p.n)}</span></div>`).join('')}</div>
    </div>`;
  }

  window.msSectionTrend = function (data) {
    const dated = data.filter(d => d.date && !isNaN(Date.parse(d.date)));
    if (dated.length < 2) return '';
    const monday = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
    const times = dated.map(d => Date.parse(d.date));
    const first = monday(Math.min(...times)), last = monday(Math.max(...times));
    const weeks = Math.round((last - first) / (7 * 864e5)) + 1;

    let points, title, aria;
    if (weeks <= 10) {
      points = [];
      for (let w = 0; w < weeks; w++) {
        const start = first + w * 7 * 864e5;
        const inWeek = dated.filter(d => monday(Date.parse(d.date)) === start);
        const v = inWeek.reduce((s, d) => s + viewsOf(d), 0);
        points.push({ k: dayLabel(start), n: `${inWeek.length} post${inWeek.length === 1 ? '' : 's'}`, v,
          title: `Week of ${dayLabel(start)}: ${inWeek.length} post${inWeek.length === 1 ? '' : 's'}, ${v.toLocaleString()} organic views` });
      }
      title = 'Organic views, by the week posted';
    } else {
      const keys = [...new Set(data.map(d => d.month).filter(m => m && m !== 'Unknown'))].sort((a, b) => msMonthKey(a) - msMonthKey(b)).slice(-6);
      if (keys.length < 2) return '';
      points = keys.map(m => {
        const inM = data.filter(d => d.month === m);
        const v = inM.reduce((s, d) => s + viewsOf(d), 0);
        return { k: m.replace(/^(\w{3})\w*\s+\d\d(\d\d)$/, '$1 ’$2'), n: `${inM.length} post${inM.length === 1 ? '' : 's'}`, v,
          title: `${m}: ${inM.length} posts, ${v.toLocaleString()} organic views` };
      });
      title = 'Organic views, by the month posted';
    }
    aria = `${title}: ${points.map(p => `${p.k} ${fmtV(p.v)}`).join(', ')}`;
    return `<div class="ms-sec">
      <div class="ms2-h"><h2 class="ms-sec-h">${title}</h2><span>Views to date, so earlier ${weeks <= 10 ? 'weeks' : 'months'} have had longer</span></div>
      <div class="ms-card ms2-chart">${columns(points, aria)}</div>
    </div>`;
  };

  // ── Organic by platform ─────────────────────────────────────────────
  window.msSectionOrganic = function (data) {
    const rows = MS_PLATFORMS.map(p => {
      const posts = data.filter(d => d[p.key]);
      if (!posts.length) return null;
      const o = posts.map(d => d[p.key]);
      const views = o.reduce((s, x) => s + msViews(x), 0);
      const inter = o.reduce((s, x) => s + msNum(x.totalInteractions || (msNum(x.likes) + msNum(x.comments) + msNum(x.shares) + msNum(x.saves))), 0);
      const watchVals = o.map(x => msNum(x.avgWatchTime)).filter(v => v > 0);
      const watch = watchVals.length ? watchVals.reduce((a, b) => a + b, 0) / watchVals.length : 0;
      const mix = { Good: 0, Average: 0, Poor: 0, none: 0 };
      o.forEach(x => { if (isGrade(x.cqr)) mix[x.cqr]++; else mix.none++; });
      return { p, posts: posts.length, views, inter, watch, mix };
    }).filter(Boolean);

    if (!rows.length) {
      return `<div class="ms-sec"><div class="ms2-h"><h2 class="ms-sec-h">Organic, by platform</h2></div>
        <div class="ms-card"><div class="ms-bar-empty">No organic numbers have come back yet for this selection.</div></div></div>`;
    }
    const total = rows.reduce((s, r) => s + r.views, 0);
    const byViews = rows.slice().sort((a, b) => b.views - a.views);
    const share = total ? `<div class="ms-card ms2-share">
        <div class="ms2-card-h">Where the ${fmtV(total)} organic views came from</div>
        ${segBar(byViews.map(r => ({ n: r.views, fill: PLAT_FILL[r.p.code], ink: PLAT_INK[r.p.code], label: `${msPct(r.views, total)}%`,
          title: `${r.p.label}, ${fmtV(r.views)} views, ${msPct(r.views, total)}%` })),
          byViews.map(r => `${r.p.label} ${msPct(r.views, total)} percent, ${fmtV(r.views)} views`).join('. '), true)}
        <div class="ms2-keys">${byViews.map(r => key(PLAT_FILL[r.p.code], `${r.p.label}, ${fmtV(r.views)} from ${r.posts} post${r.posts === 1 ? '' : 's'}`)).join('')}</div>
      </div>` : '';

    const n = (v, cls) => `<span class="ms2-n"><b class="${v ? cls : 'rw-none'}">${v}</b></span>`;
    const table = `<div class="ms-card ms2-tcard"><div class="ms2-table" role="table" aria-label="Organic, by platform">
      <div role="row" class="ms2-tr ms2-th"><span role="columnheader">Platform</span><span role="columnheader" class="n">Posts</span>
        <span role="columnheader">Share of organic views</span><span role="columnheader" class="n">Interactions</span><span role="columnheader" class="n">Avg watch</span>
        <span role="columnheader" class="n">Good</span><span role="columnheader" class="n">Average</span><span role="columnheader" class="n">Poor</span><span role="columnheader" class="n">Not rated</span></div>
      ${byViews.map(r => `<div role="row" class="ms2-tr">
        <span role="rowheader" class="ms-plat ms2-pn">${typeof platformIcon === 'function' ? platformIcon(r.p.code, 20) : ''}${r.p.label}</span>
        <span role="cell" class="n">${r.posts}</span>
        <span role="cell" class="ms2-sharecell"><b>${msPct(r.views, total)}%</b><span>${fmtV(r.views)} views</span></span>
        <span role="cell" class="n">${fmtV(r.inter)}</span>
        <span role="cell" class="n">${r.watch ? r.watch.toFixed(1) + 's' : '–'}</span>
        <span role="cell" class="n">${n(r.mix.Good, 'rw-good')}</span>
        <span role="cell" class="n">${n(r.mix.Average, 'rw-avg')}</span>
        <span role="cell" class="n">${n(r.mix.Poor, 'rw-poor')}</span>
        <span role="cell" class="n"><span class="ms2-n"><b class="rw-none">${r.mix.none}</b></span></span>
      </div>`).join('')}
    </div></div>`;

    return `<div class="ms-sec">
      <div class="ms2-h"><h2 class="ms-sec-h">Organic, by platform</h2><span>Counted per post, each against its platform</span></div>
      ${share}${table}
    </div>`;
  };

  // ── A rating mix ─────────────────────────────────────────────────────
  window.msCqrBar = function (counts, total) {
    const order = ['Good', 'Average', 'Poor', 'none'];
    const n = total || order.reduce((s, g) => s + (counts[g] || 0), 0);
    if (!n) return `<div class="ms-bar-empty">Nothing rated yet</div>`;
    const word = (g) => g === 'none' ? 'Not rated' : g;
    const bar = segBar(order.filter(g => counts[g]).map(g => ({ n: counts[g], fill: RATE_FILL[g], ink: RATE_INK[g], label: String(counts[g]), title: `${word(g)}: ${counts[g]}` })),
      order.filter(g => counts[g]).map(g => `${word(g)} ${counts[g]}`).join(', '));
    const keys = order.filter(g => counts[g]).map(g => key(RATE_FILL[g], `${word(g)} ${counts[g]}`)).join('');
    return `${bar}<div class="ms2-keys">${keys}</div>`;
  };
})();
