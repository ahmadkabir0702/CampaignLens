/**
 * cr-v2.js — Creators, redesigned. Loaded after creators.js.
 *
 *   crRenderSummary  three findings (rated Good against Brand Say, share of
 *                    organic views, on paid), then organic views per
 *                    creator as ranked bars with the value at the tip.
 *                    The patterns by length, platform and content type
 *                    move under the list, as lessons for the next brief.
 *   crRenderRoster   one row per creator instead of a card: the picture,
 *                    organic views, where, and the organic, paid and
 *                    pre-test verdicts as words. A row opens the profile.
 *
 * Paid shows as the rating a post earned and nothing else: no spend.
 */
(function () {
  const GRADE = { Good: 'rw-good', Average: 'rw-avg', Poor: 'rw-poor' };
  const isG = (g) => !!GRADE[g];
  const fmtV = (n) => { n = Number(n) || 0; return n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(Math.round(n)); };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = (iso) => { const t = Date.parse(iso); if (isNaN(t)) return ''; const d = new Date(t); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
  const BAR_MAX = 12;
  CR.sort = 'views';

  // Sorting gains organic views, the order the list opens in.
  const baseSorted = window.crSorted;
  window.crSorted = function (list) {
    if (CR.sort !== 'views') return baseSorted(list);
    const q = CR.search.trim().toLowerCase();
    if (q) list = list.filter(p => p.name.toLowerCase().includes(q));
    return list.sort((a, b) => b.views - a.views || a.name.localeCompare(b.name));
  };

  // The sort menu offers it too.
  const baseTab = window.renderCreatorTab;
  window.renderCreatorTab = function () {
    baseTab();
    const sel = document.querySelector('#page-creators .cr-toolbar select[onchange^="setCreatorSort"]');
    if (sel && !sel.querySelector('option[value="views"]')) {
      sel.insertAdjacentHTML('afterbegin', '<option value="views">Most organic views</option>');
      sel.value = CR.sort;
      const wrap = sel.closest('.dd');
      if (wrap && wrap._ddRepaint) wrap._ddRepaint();
    }
    const h = document.querySelector('#page-creators .cr-roster-h');
    if (h) h.textContent = `All ${CR_VIEWS[CR.view].many}`;
  };

  function patternsBox() {
    let box = document.getElementById('cr-patterns');
    const roster = document.getElementById('cr-roster');
    if (!box && roster) {
      box = document.createElement('div');
      box.id = 'cr-patterns';
      roster.after(box);
    }
    return box;
  }

  window.crRenderSummary = function () {
    const el = document.getElementById('cr-summary');
    if (!el) return;
    const v = CR_VIEWS[CR.view];
    const posts = crPosts();
    const profiles = crProfiles(posts);
    const pat = patternsBox();
    if (!posts.length) {
      el.innerHTML = `<div class="ms-card"><div class="ms-bar-empty">No ${v.label.toLowerCase()} content matches this selection. Widen a filter above.</div></div>`;
      if (pat) pat.innerHTML = '';
      return;
    }

    // 1. Rated Good on organic, against Brand Say in the same scope.
    const mix = crMix(posts);
    const brand = crBrandPosts();
    const bmix = crMix(brand);
    const goodCard = `<div class="cr2-find">
      <div class="cr2-find-k">Rated Good on organic</div>
      <div class="cr2-pair">
        <div><div class="cr2-big">${mix.Good} <span>of ${crRated(mix)}</span></div><div class="cr2-sub">${v.one.charAt(0).toUpperCase() + v.one.slice(1)} posts rated</div></div>
        ${crRated(bmix) ? `<div><div class="cr2-big">${bmix.Good} <span>of ${crRated(bmix)}</span></div><div class="cr2-sub">Brand Say posts rated</div></div>` : ''}
      </div></div>`;

    // 2. Share of organic views.
    const views = posts.reduce((s, d) => s + crViews(d), 0);
    const scopeAll = (typeof ALL !== 'undefined' ? ALL : [])
      .filter(d => CR.campaign === 'all' || d.campaign === CR.campaign)
      .filter(d => CR.month === 'all' || d.month === CR.month);
    const allViews = scopeAll.reduce((s, d) => s + crViews(d), 0);
    const shareCard = `<div class="cr2-find">
      <div class="cr2-find-k">Share of organic views</div>
      <div class="cr2-big">${msPct(views, allViews)}%</div>
      <p>${fmtV(views)} organic views from ${crPlural(posts.length, 'post')}, about ${fmtV(views / posts.length)} a post.</p></div>`;

    // 3. On paid: the ratings counted, never named.
    const paid = posts.filter(d => d.boostState !== 'never' || d.isBoosted);
    const pm = { Good: 0, Average: 0, Poor: 0, other: 0 };
    paid.forEach(d => { if (isG(d.cqr)) pm[d.cqr]++; else pm.other++; });
    const parts = ['Good', 'Average', 'Poor'].filter(g => pm[g]).map(g => `${pm[g]} rated ${g}`);
    if (pm.other) parts.push(`${pm.other} not rated yet`);
    const paidCard = `<div class="cr2-find">
      <div class="cr2-find-k">On paid</div>
      <div class="cr2-big">${paid.length} <span>boosted</span></div>
      <p>${paid.length ? `${parts.join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : `No ${v.one} post has run on paid in this selection.`}</p></div>`;

    // 4. Organic views per creator, ranked, value at the tip.
    const ranked = profiles.slice().sort((a, b) => b.views - a.views).filter(p => p.views > 0);
    const top = ranked.slice(0, BAR_MAX);
    const max = top.length ? top[0].views : 0;
    const brandViews = brand.map(d => crViews(d)).sort((a, b) => a - b);
    const median = brandViews.length ? brandViews[Math.floor((brandViews.length - 1) / 2)] : null;
    const one = profiles.every(p => p.posts.length === 1);
    const bars = top.length >= 2 ? `<section class="ms-card cr2-bars" aria-labelledby="cr2-bars-h">
      <div class="ms2-h"><h2 class="ms-sec-h" id="cr2-bars-h">Organic views per ${v.one}</h2>
        <span>${one ? 'One post each. ' : ''}${median != null ? `A Brand Say post gets ${fmtV(median)} views at the median.` : ''}${ranked.length > BAR_MAX ? ` The ${BAR_MAX} with the most views.` : ''}</span></div>
      <div class="cr2-rank" role="img" aria-label="${msEsc(`Organic views per ${v.one}: ` + top.map(p => `${p.name} ${fmtV(p.views)}`).join(', '))}">
        ${top.map(p => `<div class="cr2-rank-row" title="${msEsc(`${p.name}, ${p.views.toLocaleString()} organic views`)}">
          <span class="cr2-rank-k">${msEsc(p.name)}</span>
          <span class="cr2-rank-bar"><i style="width:${Math.max(1, p.views / max * 86)}%"></i><b>${fmtV(p.views)}</b></span>
        </div>`).join('')}
      </div></section>` : '';

    const before = typeof msMotionSnapshot === 'function' ? msMotionSnapshot(el) : null;
    el.innerHTML = `<div class="cr2-finds">${goodCard}${shareCard}${paidCard}</div>${bars}`;
    if (typeof msMotionPlay === 'function') msMotionPlay(el, before);

    // Patterns go under the list.
    const compare = [
      { label: 'Creators', posts: crPosts('creators') },
      { label: 'Community', posts: crPosts('community') },
      { label: 'Brand Say', posts: brand },
    ].filter(r => r.posts.length);
    const compareCard = compare.length > 1 ? msCard('Against the rest of the content', `
      <table class="ms-table ms-table-cut"><tbody>${compare.map(r => `
        <tr${r.label === v.label ? ' class="cr-row-on"' : ''}>
          <td class="ms-cut-k">${r.label}<div class="ms-cut-n">${crPlural(r.posts.length, 'post')}</div></td>
          <td class="ms-mixcell">${msCqrBar(crMix(r.posts), r.posts.length)}</td>
        </tr>`).join('')}</tbody></table>`, 'organic rating, one vote per post') : '';
    if (pat) pat.innerHTML = crPatterns(posts, v, compareCard);
  };

  function paidWord(p) {
    const on = p.posts.filter(d => d.boostState !== 'never' || d.isBoosted);
    if (!on.length) return '<span class="rw-none">Not on paid</span>';
    if (on.length === 1) {
      const d = on[0];
      return isG(d.cqr) ? `<span class="${GRADE[d.cqr]}">${d.cqr}</span>` : `<span class="rw-none">${msEsc(d.cqr && d.cqr !== 'Invalid' ? stateShort(d.cqr) : 'Not rated')}</span>`;
    }
    const c = { Good: 0, Average: 0, Poor: 0 };
    on.forEach(d => { if (isG(d.cqr)) c[d.cqr]++; });
    const bits = Object.keys(c).filter(g => c[g]).map(g => `<span class="${GRADE[g]}">${c[g]} ${g}</span>`);
    return bits.length ? bits.join('<span class="cr2-sep">, </span>') : '<span class="rw-none">Not rated</span>';
  }
  function organicWord(p) {
    if (p.posts.length === 1) {
      const g = crGrade(p.posts[0]);
      return g ? `<span class="${GRADE[g]}">${g}</span>` : '<span class="rw-none">Not rated</span>';
    }
    const bits = ['Good', 'Average', 'Poor'].filter(g => p.mix[g]).map(g => `<span class="${GRADE[g]}">${p.mix[g]} ${g}</span>`);
    return bits.length ? bits.join('<span class="cr2-sep">, </span>') : '<span class="rw-none">Not rated</span>';
  }
  function pretest(p) {
    const s = p.posts.map(d => d.lensFit != null ? d.lensFit : (d.bsScore != null ? Math.round(d.bsScore) : null)).filter(x => x != null);
    if (!s.length) return '<span class="rw-none">–</span>';
    const v = Math.round(s.reduce((a, b) => a + b, 0) / s.length);
    return `<span class="${v >= 70 ? 'rw-good' : v >= 50 ? 'rw-avg' : 'rw-poor'}">${v}</span>`;
  }

  window.crRenderRoster = function () {
    const el = document.getElementById('cr-roster');
    if (!el) return;
    const v = CR_VIEWS[CR.view];
    const all = crProfiles(crPosts());
    const list = crSorted(all);
    const shown = list.slice(0, CR.shown);
    const count = document.getElementById('cr-count');
    if (count) count.textContent = list.length === all.length ? crPlural(all.length, v.one, v.many) : `${list.length} of ${crPlural(all.length, v.one, v.many)}`;
    if (!list.length) {
      el.innerHTML = `<div class="ms-card"><div class="ms-bar-empty">${CR.search ? `No ${v.one} matches “${msEsc(CR.search)}”.` : `No ${v.many} in this selection.`}</div></div>`;
      return;
    }
    el.innerHTML = `<div class="cr2-table" role="table" aria-label="All ${v.many}">
      <div role="row" class="cr2-tr cr2-th"><span role="columnheader">${v.title}</span><span role="columnheader" class="n">Organic views</span>
        <span role="columnheader">Where</span><span role="columnheader">Organic</span><span role="columnheader">Paid</span><span role="columnheader" class="n">Pre-test</span></div>
      ${shown.map(p => `<button type="button" role="row" class="cr2-tr" onclick="openCreatorDetail(${crArg(p.name)}, this)">
        <span role="rowheader" class="cr2-who">
          <span class="cr2-img">${p.thumb ? `<img src="${msEsc(p.thumb)}" alt="" loading="lazy" onerror="this.remove()">` : msEsc(p.name.replace(/^@/, '').charAt(0).toUpperCase())}</span>
          <span class="cr2-id"><b>${msEsc(p.name)}</b><span>${crPlural(p.posts.length, 'post')}${p.latest ? ` · ${p.posts.length > 1 ? 'latest' : 'posted'} ${day(p.latest)}` : ''}</span></span>
        </span>
        <span role="cell" class="n cr2-views">${fmtV(p.views)}</span>
        <span role="cell" class="cr2-where">${p.platforms.length ? p.platforms.map(pl => `<span class="cr2-pi" title="${pl.label}">${platformIcon(pl.code, 22)}</span>`).join('') : '–'}</span>
        <span role="cell" class="cr2-v">${organicWord(p)}</span>
        <span role="cell" class="cr2-v">${paidWord(p)}</span>
        <span role="cell" class="n cr2-v">${pretest(p)}</span>
      </button>`).join('')}
    </div>
    ${list.length > shown.length ? `<div class="cr-more"><button class="cr-more-btn" onclick="showMoreCreators()">Show more</button>
      <span>Showing ${shown.length} of ${list.length}</span></div>` : ''}`;
  };

  // ── The profile panel ────────────────────────────────────────────────
  window.crRenderDetail = function (name) {
    const p = crProfiles(crPosts()).find(x => x.name === name);
    if (!p) return;
    const v = CR_VIEWS[CR.view];
    const word = (g) => isG(g) ? `<span class="${GRADE[g]}">${g}</span>` : `<span class="rw-none">${msEsc(g && g !== 'Invalid' ? stateShort(g) : 'Not rated')}</span>`;
    const paid = p.posts.filter(d => d.boostState !== 'never' || d.isBoosted);
    const pm = { Good: 0, Average: 0, Poor: 0 };
    paid.forEach(d => { if (isG(d.cqr)) pm[d.cqr]++; });
    const ver = (k, val, sub, tint) => `<div class="cv-ver ${tint || ''}"><div class="cv-ver-k">${k}</div><div class="cv-ver-v">${val}</div><div class="cv-ver-s">${sub}</div></div>`;
    const gShare = crGoodShare(p.mix);

    const posts = p.posts.slice(0, crPanelShown).map(a => {
      const rows = CR_PLATFORMS.filter(pl => a[pl.key] || a[pl.link]).map(pl => {
        const o = a[pl.key];
        if (!o) return `<div role="row" class="cr2-ptr"><span role="rowheader" class="cr2-pn">${platformIcon(pl.code, 18)}${pl.label}</span><span role="cell" class="cr2-pnone">No numbers yet</span></div>`;
        return `<div role="row" class="cr2-ptr">
          <span role="rowheader" class="cr2-pn">${platformIcon(pl.code, 18)}${pl.label}</span>
          <span role="cell" class="n">${fmtV(o.views || o.videoViews || 0)}</span>
          <span role="cell" class="n">${fmtV(o.likes || o.reactions || 0)}</span>
          <span role="cell" class="n">${fmtV(o.comments || 0)}</span>
          <span role="cell" class="n">${fmtV(o.shares || 0)}</span>
          <span role="cell" class="n">${o.avgWatchTime ? Number(o.avgWatchTime).toFixed(1) + 's' : '–'}</span>
          <span role="cell" class="n cr2-pr">${word(o.cqr)}</span>
        </div>`;
      }).join('');
      const split = (a.paidRatings || []).filter(r => isG(r.cqr));
      const paidLine = split.length > 1 && new Set(split.map(r => r.cqr)).size > 1
        ? split.map(r => `${r.platform === 'meta' ? 'Meta' : 'TikTok'} ${word(r.cqr)}`).join('<span class="cr2-sep">, </span>')
        : (a.boostState !== 'never' || a.isBoosted) ? word(a.cqr) : '<span class="rw-none">Not on paid</span>';
      const meta = [day(a.date), a.campaign, a.isStatic ? (a.slideCount > 1 ? `${a.slideCount} slides` : 'Photo') : (a.duration ? `${Math.round(a.duration)}s video` : 'Video')].filter(Boolean);
      return `<article class="cr2-post">
        <div class="cr2-post-head">
          <span class="cr2-img">${a.thumbnail ? `<img src="${msEsc(a.thumbnail)}" alt="" loading="lazy" onerror="this.remove()">` : ''}</span>
          <div class="cr2-post-id"><b>${msEsc(typeof creativeName === 'function' ? creativeName(a) : (a.short || a.id))}</b><span>${msEsc(meta.join(' · '))}</span>
            <span class="cr2-post-paid">Paid: ${paidLine}</span></div>
          <button type="button" class="cv-btn cr2-open" onclick="selectCard(${crArg(a.id)})">Open creative</button>
        </div>
        ${rows ? `<div class="cr2-ptable" role="table" aria-label="Organic, by platform">
          <div role="row" class="cr2-ptr cr2-pth"><span role="columnheader">Platform</span><span role="columnheader" class="n">Views</span><span role="columnheader" class="n">Likes</span>
            <span role="columnheader" class="n">Comments</span><span role="columnheader" class="n">Shares</span><span role="columnheader" class="n">Avg watch</span><span role="columnheader" class="n">Rating</span></div>
          ${rows}</div>` : ''}
        ${a.contentHook ? `<p class="cr2-hook"><b>Hook</b> ${msEsc(a.contentHook)}</p>` : ''}
      </article>`;
    }).join('');
    const more = p.posts.length > crPanelShown ? `<div class="cr-more"><button class="cr-more-btn" onclick="crShowMorePosts(${crArg(p.name)})">Show more posts</button>
      <span>Showing ${crPanelShown} of ${p.posts.length}</span></div>` : '';
    const url = safeUrl(p.profileUrl);
    const panel = document.getElementById('creativeModalContent');
    panel.classList.add('cv-modal');
    panel.innerHTML = `<div class="cm-body cv">
      <div class="detail-header cv-top">
        <button type="button" class="cv-crumb" onclick="closeCreativeModal({target:{id:'creativeModalOverlay'}})"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>${v.label}</button>
        <div class="detail-nav cv-nav"><button type="button" class="detail-step cv-x" aria-label="Close" onclick="closeCreativeModal({target:{id:'creativeModalOverlay'}})"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
      </div>
      <header class="cv-head">
        <div class="cv-kick"><span class="cv-type">${v.title}</span><span>${crPlural(p.posts.length, 'post')} · ${p.platforms.map(pl => pl.label).join(', ')}</span></div>
        <h1 class="cv-name detail-title">${msEsc(p.name)}</h1>
        ${url ? `<div class="cv-by"><a href="${msEsc(url)}" target="_blank" rel="noopener noreferrer">Open the profile</a></div>` : ''}
      </header>
      <div class="cv-vers cr2-vers">
        ${ver('Organic views', fmtV(p.views), p.posts.length > 1 ? `about ${fmtV(p.views / p.posts.length)} a post` : 'from one post')}
        ${ver('Rated Good on organic', crRated(p.mix) ? `${p.mix.Good} <span class="cr2-of">of ${crRated(p.mix)}</span>` : '–', gShare === null ? 'Nothing rated yet' : p.strongest ? `Strongest on ${p.strongest}` : 'rated posts', p.mix.Good && gShare >= 50 ? 'cv-t-good' : '')}
        ${ver('On paid', paid.length, paid.length ? ['Good', 'Average', 'Poor'].filter(g => pm[g]).map(g => `${pm[g]} ${g}`).join(', ') || 'Not rated yet' : 'Not boosted')}
      </div>
      <h2 class="cv-h2 cr2-posts-h">${p.posts.length === 1 ? 'The post' : 'Posts, newest first'}</h2>
      <div class="cr2-posts">${posts}</div>
      ${more}
    </div>`;
    const shown = p.posts.slice(0, crPanelShown).filter(a => !a._detail).map(a => a.id);
    if (shown.length && typeof ensureDetails === 'function') {
      ensureDetails(shown).then(() => {
        if (shown.some(id => !(p.posts.find(a => a.id === id) || {})._detail)) return;
        const open = document.querySelector('#creativeModalContent .detail-title');
        if (open && open.textContent.trim() === p.name) window.crRenderDetail(name);
      }).catch(err => console.error('[creators] details failed', err));
    }
  };
})();
