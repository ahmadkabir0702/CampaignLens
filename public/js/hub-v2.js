/**
 * hub-v2.js — the Creative Hub, rebuilt around decisions.
 *
 * Loaded after dashboard.js and replaces the parts of it that draw the hub:
 *
 *   1. Needs a decision: three groups the page opens on (ready to boost,
 *      running and rated Poor, wearing out), each with the creatives behind
 *      it and one button that shows them in the list below.
 *   2. At a glance: five numbers on one quiet line.
 *   3. The library: tabs (All, Running, Not boosted, Brand Say, Others Say),
 *      then one row per creative with its status, organic and paid verdicts
 *      and its pre-test score in their own columns. The picture grid is kept
 *      as a view switch.
 *
 * The decision groups and the glance line always describe the whole brand
 * (with the filters), never just the open tab, so they are read from their
 * own summary request. The server works the groups out (summarize in
 * server/hub.js); nothing here counts.
 */
(function () {
  const VIEW_KEY = 'cl.hub.view';
  const TABS = {
    all: { label: 'All', params: {} },
    running: { label: 'Running', params: { status: 'RUNNING' } },
    never: { label: 'Not boosted', params: { status: 'NEVER' } },
    brand: { label: 'Brand Say', params: { type: 'Brand Say' } },
    others: { label: 'Others Say', params: { type: 'Others Say' } },
  };
  const V = { tab: 'all', view: 'list', counts: null };
  try { V.view = localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list'; } catch (e) { /* storage blocked */ }

  // Views to two figures under 10K: 1.8K, not 2K.
  const fmtV = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(n);
  const esc = (s) => (typeof escapeHtml === 'function' ? escapeHtml(s) : String(s == null ? '' : s));
  const GRADE_CLASS = { Good: 'rw-good', Average: 'rw-avg', Poor: 'rw-poor' };
  const grade = (g) => (g && GRADE_CLASS[g] ? g : null);

  // ── The query: the filters, plus the open tab ────────────────────────
  const baseParams = window.hubParams;
  window.hubParams = function () {
    const p = baseParams();
    for (const [k, v] of Object.entries(TABS[V.tab].params)) p.set(k, v);
    return p;
  };
  function paramsWithoutTab() {
    const p = baseParams();
    p.delete('sort'); p.delete('dir');
    return p;
  }

  // ── Loading: the list for the tab, the summary for the whole brand ──
  window.loadHub = async function loadHub() {
    const base = hubParams();
    const first = new URLSearchParams(base);
    first.set('limit', String(CARD_PAGE));
    const top = paramsWithoutTab();
    top.set('limit', '0');
    top.set('summary', '1');
    const seq = ++HUB.seq;
    const grid = document.getElementById('card-grid');
    const row = document.getElementById('kpi-row');
    const slow = setTimeout(() => {
      if (seq !== HUB.seq) return;
      grid && grid.classList.add('hub-busy');
      row && row.classList.add('hub-busy');
    }, 300);
    try {
      const [data, sum] = await Promise.all([fetchHub(first.toString()), fetchHub(top.toString())]);
      if (seq !== HUB.seq) return;
      remember(data.items);
      remember(sum.summaryItems);
      HUB.base = base.toString();
      HUB.items = data.items.slice();
      HUB.total = data.total;
      HUB.nextOffset = data.nextOffset;
      HUB.pending = null;
      HUB.shownFor = BRAND_ID;
      renderKPIs(sum.summary);
      renderCards();
    } catch (err) {
      if (seq !== HUB.seq) return;
      console.error('[hub]', err);
      if (grid) grid.innerHTML = `<div class="load-msg load-msg-error">Couldn't load the creatives. ${esc(connectionMessage(err))}
        <button class="load-retry" onclick="render()">Try again</button></div>`;
    } finally {
      clearTimeout(slow);
      if (seq === HUB.seq) {
        grid && grid.classList.remove('hub-busy');
        row && row.classList.remove('hub-busy');
      }
    }
  };

  // ── 1 and 2: decisions and the glance line ───────────────────────────
  const orgViews = (d) => ((d.igOrganic || {}).views || 0) + ((d.fbOrganic || {}).videoViews || 0) + ((d.ttOrganic || {}).views || 0);
  const thumbs = (ids) => (ids || []).map(id => LOADED.get(id)).filter(d => d && d.thumbnail).slice(0, 3)
    .map(d => `<img src="${esc(d.thumbnail)}" alt="" loading="lazy" onerror="this.remove()">`).join('');
  const andList = (a) => a.length <= 1 ? (a[0] || '') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;

  window.renderKPIs = function renderKPIs(sum) {
    sum = sum || {};
    const row = document.getElementById('kpi-row');
    if (!row) return;
    const dec = sum.decisions || {};
    const ready = dec.ready || { n: 0, ids: [] };
    const recut = dec.recut || { n: 0, ids: [] };
    const wearing = dec.wearing || { n: 0, ids: [] };

    const lead = ready.ids.slice(0, 2).map(id => LOADED.get(id)).filter(Boolean);
    const readyWhy = ready.n
      ? `Earning views on their own. ${andList(lead.map(d => creativeName(d)))} ${lead.length > 1 ? 'lead with' : 'leads with'} ${andList(lead.map(d => fmtV(orgViews(d))))} organic views.`
      : 'Nothing rated Good is waiting for spend.';
    const recutWhy = recut.n
      ? 'Weak hook or hold once paid. Each one says what to change for the next edit.'
      : 'Nothing running is rated Poor on paid.';
    // Brand Say only by name: a creator is never named next to a slipping result.
    const wearNamed = wearing.ids.map(id => LOADED.get(id)).filter(d => d && d.type === 'Brand Say').slice(0, 2).map(d => creativeName(d));
    const wearWhy = !wearing.n
      ? 'Nothing running has slipped since launch.'
      : wearNamed.length === wearing.n
        ? `${andList(wearNamed)} ${wearing.n > 1 ? 'are' : 'is'} still running and slipping since launch.`
        : 'Still running on paid, and rated lower now than in the first days.';

    const card = (k, tag, n, title, why, cta, filter, ids) => `
      <article class="dec dec-${k}${n ? '' : ' is-zero'}">
        <span class="dec-tag">${tag}</span>
        <div class="dec-n"><b>${n}</b><span>${title}</span></div>
        <p>${esc(why)}</p>
        <div class="dec-foot">
          <span class="dec-thumbs" aria-hidden="true">${thumbs(ids)}</span>
          ${n ? `<button type="button" class="dec-go" onclick="hubDecision('${filter}')">${cta}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>` : ''}
        </div>
      </article>`;

    const total = (ready.n || 0) + (recut.n || 0) + (wearing.n || 0);
    const glance = (k, v, s) => `<div class="gl"><div class="gl-k">${k}</div><div class="gl-v">${v}</div><div class="gl-s">${s}</div></div>`;
    const totalViews = (sum.orgViews || 0) + (sum.paidViews || 0);
    row.innerHTML = `
      <section class="hub-dec" aria-labelledby="dec-h">
        <div class="hub-h"><h2 id="dec-h">Needs a decision</h2><span>${total ? `${total} creative${total === 1 ? '' : 's'} across three calls` : 'Nothing waiting on you'}</span></div>
        <div class="dec-grid">
          ${card('ready', 'Boost', ready.n, 'rated Good, no spend yet', readyWhy, `Review ${ready.n}`, 'READY', ready.ids)}
          ${card('recut', 'Needs a new cut', recut.n, 'running, rated Poor on paid', recutWhy, 'See what to change', 'RECUT', recut.ids)}
          ${card('wear', 'Wearing out', wearing.n, 'rated worse than at launch', wearWhy, `Review ${wearing.n}`, 'WEARING', wearing.ids)}
        </div>
      </section>
      <section class="glance" aria-label="At a glance">
        ${glance('Creatives', (sum.total || 0).toLocaleString(), `${sum.brandSay || 0} Brand Say · ${sum.othersSay || 0} Others Say`)}
        ${glance('Running on paid', sum.running || 0, `${sum.ended || 0} ended · ${sum.never || 0} never boosted`)}
        ${glance('Organic views', fmtN(sum.orgViews || 0), totalViews ? `${Math.round((sum.orgViews || 0) / totalViews * 100)}% of all views` : 'No views yet')}
        ${glance('Paid reach', fmtN(sum.paidReach || 0), 'Meta and TikTok')}
        ${glance('Pre-tested', sum.pretested || 0, `of ${sum.total || 0} creatives`)}
      </section>`;

    V.counts = { all: sum.total || 0, running: sum.running || 0, never: sum.never || 0, brand: sum.brandSay || 0, others: sum.othersSay || 0 };
    paintTabs();
    if (typeof closeKpiList === 'function') closeKpiList();
  };

  window.hubDecision = function (filter) {
    V.tab = 'all';
    paintTabs();
    if (typeof hubTileFilter === 'function') hubTileFilter(filter);
    const lib = document.getElementById('lib-head');
    if (lib) lib.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // ── 3. The library ──────────────────────────────────────────────────
  function paintTabs() {
    const wrap = document.getElementById('lib-tabs');
    if (!wrap) return;
    wrap.innerHTML = Object.entries(TABS).map(([k, t]) => `
      <button type="button" role="tab" class="lib-tab${V.tab === k ? ' on' : ''}" aria-selected="${V.tab === k}"
        onclick="hubTab('${k}')">${t.label}${V.counts ? ` <span>${(V.counts[k] || 0).toLocaleString()}</span>` : ''}</button>`).join('');
  }
  window.hubTab = function (k) {
    if (!TABS[k] || V.tab === k) return;
    V.tab = k;
    paintTabs();
    selectedId = null;
    render();
  };

  window.hubView = function (v) {
    V.view = v === 'grid' ? 'grid' : 'list';
    try { localStorage.setItem(VIEW_KEY, V.view); } catch (e) { /* storage blocked */ }
    paintView();
    renderCards();
  };
  function paintView() {
    document.querySelectorAll('[data-hub-view]').forEach(b => {
      const on = b.dataset.hubView === V.view;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    const grid = document.getElementById('card-grid');
    if (grid) grid.classList.toggle('is-list', V.view === 'list');
  }

  // Sort and direction from one menu: "date:desc", "cqr:asc".
  window.setSort = function (v) {
    const [s, dir] = String(v).split(':');
    currentSort = s || 'date';
    sortAscending = dir === 'asc';
    const sel = document.getElementById('sort-select');
    const val = `${currentSort}:${sortAscending ? 'asc' : 'desc'}`;
    if (sel && sel.value !== val) sel.value = val;
    render();
  };

  /**
   * A name people recognise. Creatives have no display name yet, so it is
   * read from the ID: Others Say uses the creator's handle, Brand Say the
   * middle of the ID without the brand code and the number.
   */
  window.creativeName = function (d) {
    if (d.displayName) return d.displayName;
    if (d.type === 'Others Say') {
      const ci = typeof creatorInfo === 'function' ? creatorInfo(d) : null;
      if (ci && ci.username) return ci.username;
    }
    const parts = String(d.id || '').split('_');
    let core = parts.length > 2 ? parts.slice(2).join(' ') : String(d.id || '');
    core = core.replace(/\d+$/, '');
    const brand = String(parts[0] || '');
    if (brand && core.toUpperCase().startsWith(brand.toUpperCase()) && core.length > brand.length + 2) core = core.slice(brand.length);
    core = core.replace(/^INFLUENCER/i, '');
    if (!core) return d.id;
    return core.charAt(0).toUpperCase() + core.slice(1).toLowerCase();
  };

  const PLATFORM_WORD = { igOrganic: 'Instagram', fbOrganic: 'Facebook', ttOrganic: 'TikTok' };
  function organicNote(d) {
    const by = {};
    for (const k of ['igOrganic', 'fbOrganic', 'ttOrganic']) {
      const g = grade((d[k] || {}).cqr);
      if (g) (by[g] = by[g] || []).push(PLATFORM_WORD[k]);
    }
    const gs = Object.keys(by);
    if (!gs.length) return '';
    const all = gs.reduce((n, g) => n + by[g].length, 0);
    if (gs.length === 1) return all > 1 ? `${gs[0]} on all ${all} platforms` : `${gs[0]} on ${by[gs[0]][0]}`;
    return ['Good', 'Average', 'Poor'].filter(g => by[g]).map(g => `${g} on ${andList(by[g])}`).join(', ');
  }

  function rowHTML(d) {
    const ps = paidState(d);
    const run = d.boostState === 'running';
    const status = run
      ? `<span class="hr-st is-live"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/><path d="M12 12h.01" class="hr-st-c"/></svg>Running</span>
         <span class="hr-2">${ps.running.length ? `On ${andList(ps.running)}` : 'On paid'}</span>`
      : d.boostState === 'ended'
        ? `<span class="hr-st">Boost ended</span><span class="hr-2">${d.boostEnded ? 'Ended ' + new Date(d.boostEnded).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'No longer running'}</span>`
        : `<span class="hr-st">Not boosted</span><span class="hr-2">Organic only</span>`;
    const flag = d.fatiguing && run ? '<span class="hr-flag">Wearing out since launch</span>' : '';

    const og = typeof bestOrganicGrade === 'function' ? bestOrganicGrade(d) : null;
    const ov = orgViews(d);
    const orgState = ['igOrganic', 'fbOrganic', 'ttOrganic'].map(k => (d[k] || {}).cqr).find(v => v && !grade(v));
    const organic = og
      ? `<span class="hr-v ${GRADE_CLASS[og]}">${og}</span><span class="hr-2">${ov ? `${fmtV(ov)} views` : 'No views yet'}</span><span class="hr-3">${esc(organicNote(d))}</span>`
      : `<span class="hr-v rw-none">${esc(orgState ? stateShort(orgState) : 'No numbers yet')}</span><span class="hr-2">${ov ? `${fmtV(ov)} views` : ''}</span>`;

    const pg = grade(d.cqr);
    const boosted = d.isBoosted || d.boostState !== 'never';
    const paid = !boosted
      ? `<span class="hr-v rw-none">Not on paid</span><span class="hr-2">No spend yet</span>`
      : `<span class="hr-v ${pg ? GRADE_CLASS[pg] : 'rw-none'}">${pg || esc(d.cqr && d.cqr !== 'Invalid' ? stateShort(d.cqr) : 'Not rated')}</span>
         <span class="hr-2">${d.spend ? `${fmt(d.spend)}${d.reach ? ` · ${fmtV(d.reach)} reached` : ''}` : 'No spend yet'}</span>
         <span class="hr-3">${d.hookRate ? `Hook ${Number(d.hookRate).toFixed(1)}%` : ''}</span>`;

    const score = d.lensFit != null ? d.lensFit : (d.bsScore != null ? Math.round(d.bsScore) : null);
    const word = score == null ? '' : score >= 70 ? 'Strong' : score >= 50 ? 'Mixed' : 'Weak';
    const tone = score == null ? 'rw-none' : score >= 70 ? 'rw-good' : score >= 50 ? 'rw-avg' : 'rw-poor';
    const pre = score == null
      ? `<span class="hr-pt rw-none">–</span><span class="hr-3">Not scored</span>`
      : `<span class="hr-pt ${tone}">${score}</span><span class="hr-3">${word}</span>`;

    const who = d.type === 'Others Say'
      ? `Others Say${d.campaign ? ' · ' + esc(d.campaign) : ''}`
      : `Brand Say${d.creatorLed ? ', creator-led' : ''}${d.campaign ? ' · ' + esc(d.campaign) : ''}`;
    const posted = d.date ? 'Posted ' + new Date(d.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
    const dur = d.isStatic ? (d.slideCount > 1 ? `${d.slideCount} slides` : 'Photo') : (d.duration ? fmtClock(d.duration) : '');

    return `<a role="row" href="#" class="hr${d.id === selectedId ? ' is-sel' : ''}" data-id="${esc(d.id)}"
        onclick="event.preventDefault();selectCard(${jsq(d.id)}, this)" aria-label="${esc(creativeName(d))}">
      <span role="cell" class="hr-c">
        <span class="hr-img">${d.thumbnail ? `<img src="${esc(d.thumbnail)}" alt="" loading="lazy" onerror="this.remove()">` : ''}${dur ? `<span class="hr-dur">${esc(dur)}</span>` : ''}</span>
        <span class="hr-id"><span class="hr-name">${esc(creativeName(d))}</span><span class="hr-who">${who}</span><span class="hr-3">${posted}</span></span>
      </span>
      <span role="cell" class="hr-col">${status}${flag}</span>
      <span role="cell" class="hr-col">${organic}</span>
      <span role="cell" class="hr-col">${paid}</span>
      <span role="cell" class="hr-col hr-r">${pre}</span>
      <span role="cell" class="hr-go" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></span>
    </a>`;
  }
  const fmtClock = (s) => { const n = Math.round(Number(s) || 0); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };

  const LIST_HEAD = `<div role="row" class="hr-head">
      <span role="columnheader">Creative</span><span role="columnheader">Status now</span>
      <span role="columnheader">Organic</span><span role="columnheader">Paid</span>
      <span role="columnheader" class="hr-r">Pre-test</span><span></span></div>`;

  window.renderCards = function renderCards() {
    const count = document.getElementById('grid-count');
    if (count) count.textContent = `${HUB.total.toLocaleString()} creative${HUB.total === 1 ? '' : 's'}`;
    CARD_SHOWN = 0;
    const grid = document.getElementById('card-grid');
    paintView();
    grid.innerHTML = V.view === 'list' && HUB.total ? LIST_HEAD : '';
    if (!HUB.total) {
      grid.innerHTML = `<div class="hub-empty">${V.tab === 'all' ? 'No creatives match these filters.' : `No ${TABS[V.tab].label.toLowerCase()} creatives match these filters.`}</div>`;
      const more = document.getElementById('card-more');
      if (more) more.remove();
      return;
    }
    appendCards();
  };

  window.appendCards = async function appendCards() {
    const grid = document.getElementById('card-grid');
    if (!grid || appending) return;
    appending = true;
    const seq = HUB.seq;
    try {
      if (CARD_SHOWN >= HUB.items.length && HUB.nextOffset !== null) {
        paintMore('loading');
        if (!(await fetchNextPage()) || seq !== HUB.seq) return;
      }
      const next = HUB.items.slice(CARD_SHOWN, CARD_SHOWN + CARD_PAGE);
      grid.insertAdjacentHTML('beforeend', next.map(V.view === 'list' ? rowHTML : cardHTML).join(''));
      CARD_SHOWN += next.length;
      paintMore();
      if (HUB.items.length - CARD_SHOWN < CARD_PAGE) fetchNextPage().catch(() => {});
    } catch (err) {
      console.error('[hub] next page failed', err);
      if (seq === HUB.seq) paintMore('error');
    } finally {
      appending = false;
    }
  };

  // Keep the open row marked, as the grid marks its card.
  const baseSelect = window.selectCard;
  window.selectCard = function (id, trigger) {
    selectedId = id;
    document.querySelectorAll('#card-grid .hr.is-sel').forEach(r => r.classList.remove('is-sel'));
    const row = document.querySelector(`#card-grid .hr[data-id="${CSS.escape(String(id))}"]`);
    if (row) row.classList.add('is-sel');
    return baseSelect(id, trigger);
  };

  // What the list behind an open creative is showing, for its breadcrumb.
  window.hubContextLabel = function () {
    const sel = document.getElementById('status-filter');
    if (sel && sel.value && sel.value !== 'all' && sel.selectedOptions[0]) return sel.selectedOptions[0].textContent.trim();
    return V.tab === 'all' ? 'All creatives' : TABS[V.tab].label;
  };

  // Loading placeholders in the shape of what arrives: three decision
  // cards, the glance line, and list rows (or picture cards).
  const baseSkeleton = window.showSkeleton;
  window.showSkeleton = function () {
    if (currentPage !== 'creatives') return baseSkeleton();
    const k = document.getElementById('kpi-row');
    const g = document.getElementById('card-grid');
    const c = document.getElementById('grid-count');
    const dec = `<div class="dec sk-dec"><div class="sk" style="width:84px;height:24px;border-radius:99px"></div>
      <div class="sk" style="width:62%;height:40px"></div><div class="sk" style="width:90%;height:14px"></div>
      <div class="sk" style="width:70%;height:14px"></div><div class="sk" style="width:120px;height:40px;margin-top:auto;margin-left:auto;border-radius:10px"></div></div>`;
    if (k) k.innerHTML = `<section class="hub-dec"><div class="hub-h"><div class="sk" style="width:180px;height:22px"></div></div>
      <div class="dec-grid">${dec}${dec}${dec}</div></section>
      <section class="glance">${Array.from({ length: 5 }, () => `<div class="gl"><div class="sk" style="width:60%;height:12px"></div>
        <div class="sk" style="width:46%;height:24px;margin-top:8px"></div><div class="sk" style="width:74%;height:11px;margin-top:8px"></div></div>`).join('')}</section>`;
    if (g) {
      paintView();
      g.innerHTML = V.view === 'list'
        ? Array.from({ length: 6 }, () => `<div class="hr sk-row"><span class="hr-c"><span class="hr-img sk"></span>
            <span class="hr-id"><span class="sk" style="width:120px;height:16px"></span><span class="sk" style="width:160px;height:12px;margin-top:6px"></span></span></span>
            ${'<span class="hr-col"><span class="sk" style="width:80px;height:15px"></span><span class="sk" style="width:100px;height:12px;margin-top:6px"></span></span>'.repeat(3)}
            <span class="hr-col hr-r"><span class="sk" style="width:36px;height:22px"></span></span><span></span></div>`).join('')
        : baseSkeleton.skeletonCardsOnly ? '' : (typeof skeletonCards === 'function' ? skeletonCards() : '');
    }
    if (c) c.textContent = '';
  };

  function init() { paintTabs(); paintView(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
