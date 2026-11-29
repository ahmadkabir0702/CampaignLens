/**
 * activity.js — the Activity panel.
 *
 * Long jobs show here, on every page, instead of inside the card or dialog
 * that started them. The bell at the bottom right opens it; its badge is
 * the number of jobs running, or of jobs that finished while it was shut:
 *   pre-tests    from the end of the upload until the report is ready
 *   creatives    from "queued" until the creative is added (or fails)
 *   PDFs         while a report is being drawn and saved
 *
 * The dialogs keep the part that has to finish first (choosing the file
 * and uploading it, checking links and queueing the creative); only after
 * that is the job handed here and the dialog can be minimised.
 *
 * Pre-tests and creatives are kept in this browser's storage, so a reload
 * picks their progress up again. Each is checked against the server on its
 * own timer; nothing here writes anything.
 *
 *   Activity.start({ kind, title, step, pct })        -> id      (any job)
 *   Activity.update(id, { step, pct })                            progress
 *   Activity.finish(id, { step, action })   Activity.fail(id, msg)
 *   Activity.trackPretest({ id, name })                           pre-test
 *   Activity.trackCreative({ jobId, title, brand })               creative
 */
(function () {
  const KEY = 'cl.activity.v1';
  const KEEP_MS = 24 * 3600 * 1000;           // finished jobs are kept a day
  const tasks = new Map();
  const timers = {};
  let expanded = false;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const now = () => Date.now();

  const ICON = {
    pretest: '<path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3"/>',
    creative: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M17.5 14v7M14 17.5h7"/>',
    pdf: '<path d="M12 4v11M7 10l5 5 5-5M5 19h14"/>',
  };
  const KIND_WORD = { pretest: 'Pre-test', creative: 'New creative', pdf: 'PDF' };

  // What a finished job's button does. Kept by name so it survives a reload.
  const ACTIONS = {
    openPretest: (id) => { if (window.PreTest) window.PreTest.openReport(id); },
    openCreative: (id) => { if (typeof selectCard === 'function') selectCard(id); },
    openPretests: () => { if (typeof setNav === 'function') setNav('pretests'); },
  };

  // ── Storage ────────────────────────────────────────────────────────────
  function save() {
    try {
      const keep = [...tasks.values()].filter(t => t.kind !== 'pdf' && (t.state === 'running' || now() - t.updatedAt < KEEP_MS));
      localStorage.setItem(KEY, JSON.stringify(keep.slice(-30)));
    } catch (e) { /* private window or storage blocked: works for this page only */ }
  }
  function load() {
    try {
      const list = JSON.parse(localStorage.getItem(KEY) || '[]');
      for (const t of list) if (t && t.id && (t.state === 'running' || now() - t.updatedAt < KEEP_MS)) tasks.set(t.id, t);
    } catch (e) { /* nothing kept */ }
  }

  // ── The dock ───────────────────────────────────────────────────────────
  // Bottom right on every page: the Activity bell, and Ask Lens under it
  // when this account has it (chat-panel.js puts its button in the same
  // dock). Built once; updates change the parts that moved, so a step or a
  // percentage never redraws the card or replays its opening.
  function dock() {
    let d = document.getElementById('cl-dock');
    if (!d) {
      d = document.createElement('div');
      d.id = 'cl-dock';
      d.className = 'cl-dock';
      document.body.appendChild(d);
    }
    return d;
  }

  const BELL = '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>';
  let justOpened = false;
  let el = null, bell = null, panel = null, listEl = null, foot = null, unseen = 0;

  function build() {
    if (el) return;
    el = document.createElement('div');
    el.id = 'cl-act';
    el.className = 'act';
    el.innerHTML = `
      <section class="act-panel" id="act-panel" role="region" aria-label="Activity" aria-live="polite">
        <header class="act-head">
          <span class="act-h">Activity</span>
          <button type="button" class="act-min" data-act="toggle" aria-label="Minimise">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg></button>
        </header>
        <ul class="act-list"></ul>
        <footer class="act-foot" hidden><button type="button" class="act-link" data-act="clear">Clear finished</button></footer>
      </section>`;
    el.addEventListener('click', onClick);
    document.body.appendChild(el);
    panel = el.querySelector('.act-panel');
    listEl = el.querySelector('.act-list');
    foot = el.querySelector('.act-foot');

    bell = document.createElement('button');
    bell.type = 'button';
    bell.className = 'dock-btn act-bell';
    bell.dataset.act = 'toggle';
    bell.setAttribute('aria-controls', 'act-panel');
    bell.innerHTML = `<svg class="act-bell-ic" viewBox="0 0 24 24" aria-hidden="true">${BELL}</svg>
      <span class="act-ring" aria-hidden="true"></span>
      <span class="act-count" hidden></span>
      <span class="dock-tip" aria-hidden="true">Activity</span>`;
    bell.addEventListener('click', onClick);
    const d = dock();
    d.insertBefore(bell, d.firstChild);
  }

  // One row, created once and then only changed where it differs.
  function makeRow(t) {
    const li = document.createElement('li');
    li.dataset.id = t.id;
    li.innerHTML = `
      <span class="act-ic" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON[t.kind] || ICON.pdf}</svg></span>
      <div class="act-body">
        <div class="act-kind"></div>
        <div class="act-title"></div>
        <div class="act-step"><b class="act-mark"></b><span class="act-step-text"></span> <span class="act-pct"></span></div>
        <div class="act-bar" role="progressbar"><span></span></div>
        <div class="act-actions" hidden><button type="button" class="act-btn" data-act="run"></button></div>
      </div>
      <button type="button" class="act-x" data-act="dismiss" aria-label="Dismiss">×</button>`;
    li.querySelector('.act-btn').dataset.id = t.id;
    li.querySelector('.act-x').dataset.id = t.id;
    return li;
  }
  const setText = (n, v) => { if (n.textContent !== v) n.textContent = v; };

  function paintRow(li, t) {
    const run = t.state === 'running';
    const det = run && t.pct != null;
    const cls = `act-item is-${t.state}`;
    if (li.className !== cls) li.className = cls;
    setText(li.querySelector('.act-kind'), KIND_WORD[t.kind] || '');
    setText(li.querySelector('.act-title'), t.title || '');
    const mark = li.querySelector('.act-mark');
    setText(mark, t.state === 'done' ? '✓ ' : t.state === 'failed' ? '! ' : '');
    mark.className = 'act-mark ' + (t.state === 'done' ? 'act-ok' : t.state === 'failed' ? 'act-no' : '');
    setText(li.querySelector('.act-step-text'), t.step || '');
    setText(li.querySelector('.act-pct'), det ? `${Math.round(t.pct)}%` : '');
    const bar = li.querySelector('.act-bar');
    bar.hidden = !run;
    bar.classList.toggle('is-busy', run && !det);
    bar.setAttribute('aria-label', t.title || '');
    if (det) {
      bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(Math.round(t.pct)));
      bar.firstElementChild.style.width = `${Math.max(3, Math.min(100, t.pct))}%`;
    } else {
      bar.removeAttribute('aria-valuenow');
      bar.firstElementChild.style.width = '';
    }
    const acts = li.querySelector('.act-actions');
    const show = !!(t.action && !run);
    acts.hidden = !show;
    if (show) setText(acts.firstElementChild, t.action.label);
    li.querySelector('.act-x').hidden = run;
  }

  function render() {
    build();
    const list = [...tasks.values()].sort((a, b) => (a.state === 'running') - (b.state === 'running') || a.startedAt - b.startedAt).reverse();
    const running = list.filter(t => t.state === 'running').length;
    const finished = list.length - running;

    // Rows: add the new, drop the gone, change the rest in place.
    const have = new Map([...listEl.querySelectorAll('li[data-id]')].map(li => [li.dataset.id, li]));
    const empty = listEl.querySelector('.act-empty');
    list.forEach((t, i) => {
      let li = have.get(t.id);
      if (!li) li = makeRow(t);
      have.delete(t.id);
      paintRow(li, t);
      // Move only when out of place: moving a row restarts its bar.
      if (listEl.children[i] !== li) listEl.insertBefore(li, listEl.children[i] || null);
    });
    have.forEach(li => li.remove());
    if (!list.length && !empty) listEl.insertAdjacentHTML('beforeend', '<li class="act-empty">Nothing in progress.</li>');
    if (list.length && empty) empty.remove();
    foot.hidden = !finished;

    if (expanded) unseen = 0;
    el.classList.toggle('is-open', expanded);
    bell.setAttribute('aria-expanded', String(expanded));
    bell.classList.toggle('is-busy', running > 0);
    bell.classList.toggle('is-unseen', !running && unseen > 0);
    bell.classList.toggle('is-on', expanded);
    const count = bell.querySelector('.act-count');
    const n = running || unseen;
    setText(count, n ? String(n) : '');
    count.hidden = !n;
    bell.setAttribute('aria-label', running ? `Activity: ${running} in progress`
      : unseen ? `Activity: ${unseen} finished` : 'Activity');
  }

  function onClick(e) {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const what = b.dataset.act, id = b.dataset.id;
    if (what === 'toggle') { expanded = !expanded; render(); }
    if (what === 'dismiss') { tasks.delete(id); save(); render(); }
    if (what === 'clear') { for (const [k, t] of tasks) if (t.state !== 'running') tasks.delete(k); save(); render(); }
    if (what === 'run') {
      const t = tasks.get(id);
      const fn = t && t.action && ACTIONS[t.action.run];
      if (fn) { expanded = false; render(); fn(t.action.arg); }
    }
  }

  // ── Jobs ───────────────────────────────────────────────────────────────
  function start({ id, kind, title, step = '', pct = null, ref = null, show = true }) {
    const key = id || `${kind}-${now()}-${Math.random().toString(36).slice(2, 7)}`;
    tasks.set(key, { id: key, kind, title, step, pct, ref, state: 'running', action: null, startedAt: now(), updatedAt: now() });
    if (show) { expanded = true; justOpened = true; setTimeout(() => { justOpened = false; }, 0); }
    save(); render();
    return key;
  }
  function update(id, patch) {
    const t = tasks.get(id);
    if (!t || t.state !== 'running') return;
    Object.assign(t, patch, { updatedAt: now() });
    save(); render();
  }
  function finish(id, { step = 'Done', action = null, autoClear = 0 } = {}) {
    const t = tasks.get(id);
    if (!t) return;
    Object.assign(t, { state: 'done', step, action, pct: 100, updatedAt: now() });
    if (!expanded) { unseen++; nudge(); }
    stop(id); save(); render();
    if (autoClear) setTimeout(() => { const x = tasks.get(id); if (x && x.state === 'done') { tasks.delete(id); save(); render(); } }, autoClear);
  }
  function fail(id, step, action = null) {
    const t = tasks.get(id);
    if (!t) return;
    Object.assign(t, { state: 'failed', step: step || 'Did not finish', action, updatedAt: now() });
    if (!expanded) { unseen++; nudge(); }
    stop(id); save(); render();
  }
  // The bell rings once when something finishes out of sight.
  function nudge() {
    if (!bell) return;
    bell.classList.remove('is-ring');
    void bell.offsetWidth;
    bell.classList.add('is-ring');
  }
  function stop(id) { clearTimeout(timers[id]); delete timers[id]; }
  function again(id, fn, ms) {
    stop(id);
    timers[id] = setTimeout(fn, document.hidden ? Math.max(ms, 60000) : ms);
  }

  async function getJSON(url) {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (r.status === 404) return { _missing: true };
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  // A pre-test, from the end of its upload to its report.
  const PT_MINUTES = 8;   // what "about 5 to 10 minutes" means for the bar
  async function pollPretest(id) {
    const t = tasks.get(id);
    if (!t || t.state !== 'running') return;
    const ptId = t.ref.id;
    try {
      const p = await getJSON(`/api/pretests/${encodeURIComponent(ptId)}`);
      if (p._missing) return fail(id, 'This pre-test was deleted.');
      const lensDone = !!(p.lens && p.lens.status === 'succeeded');
      const mins = (now() - t.startedAt) / 60000;
      if (p.status === 'queued' || p.status === 'uploading') update(id, { step: 'Waiting to be scored', pct: 8 });
      else if (p.status === 'analysing') update(id, { step: 'Being scored and analysed, about 5 to 10 minutes', pct: Math.min(88, 10 + (mins / PT_MINUTES) * 78) });
      else if (p.status === 'succeeded' && p.lensPending) update(id, { step: 'Finishing the report', pct: 94 });
      else if (p.status === 'succeeded') return finish(id, { step: 'Report ready', action: { label: 'Open report', run: 'openPretest', arg: ptId } });
      else if (p.status === 'failed' && lensDone) return finish(id, { step: 'Ready, without the Pre-test Score', action: { label: 'Open report', run: 'openPretest', arg: ptId } });
      else if (p.status === 'failed') return fail(id, p.error ? `Did not finish: ${p.error}` : 'Did not finish.', { label: 'See pre-tests', run: 'openPretests' });
      else if (p.status === 'expired') return fail(id, 'The report has been deleted.');
    } catch (e) { /* network blip: try again */ }
    again(id, () => pollPretest(id), 15000);
  }
  function trackPretest({ id, name }) {
    const key = `pretest-${id}`;
    if (!tasks.has(key)) start({ id: key, kind: 'pretest', title: name || 'Pre-test', step: 'Waiting to be scored', pct: 5, ref: { id } });
    pollPretest(key);
    return key;
  }

  // A creative, from "queued" to added.
  async function pollCreative(id) {
    const t = tasks.get(id);
    if (!t || t.state !== 'running') return;
    try {
      const j = await getJSON(`/api/add-creative/jobs/${encodeURIComponent(t.ref.jobId)}`);
      if (j._missing || j.state === 'gone') {
        return finish(id, { step: 'Finished. It is in the Creative Hub if it was added, and the email has the details.' });
      }
      if (j.state === 'completed') {
        // dashboard.js keeps these as top-level bindings, reachable by name but not on window.
        const here = typeof BRAND_ID !== 'undefined' && BRAND_ID === j.brand;
        if (here && typeof loadHub === 'function' && typeof currentPage !== 'undefined' && currentPage === 'creatives') { try { loadHub(); } catch (e) { /* the next load shows it */ } }
        return finish(id, { step: `Added as ${j.creativeId}`, action: here && j.creativeId ? { label: 'Open', run: 'openCreative', arg: j.creativeId } : null });
      }
      if (j.state === 'failed') return fail(id, 'Could not be added. The email explains why.');
      const retry = j.attempt > 1 ? ` (try ${j.attempt} of ${j.attempts})` : '';
      update(id, { step: j.step + retry, pct: j.state === 'waiting' || j.state === 'delayed' ? null : j.pct });
      return again(id, () => pollCreative(id), j.state === 'active' ? 4000 : 15000);
    } catch (e) { /* network blip */ }
    again(id, () => pollCreative(id), 10000);
  }
  function trackCreative({ jobId, title, brand }) {
    const key = `creative-${jobId}`;
    if (!tasks.has(key)) start({ id: key, kind: 'creative', title: title || 'New creative', step: 'Waiting its turn', pct: null, ref: { jobId, brand } });
    pollCreative(key);
    return key;
  }

  // Pick up where the last page left off.
  function resume() {
    for (const t of tasks.values()) {
      if (t.state !== 'running') continue;
      if (t.kind === 'pretest') pollPretest(t.id);
      else if (t.kind === 'creative') pollCreative(t.id);
    }
  }

  function init() {
    load();
    // A PDF cannot carry on after a reload.
    for (const [k, t] of tasks) if (t.kind === 'pdf') tasks.delete(k);
    render();
    resume();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) resume(); });
    // Like any popover: a click elsewhere or Escape puts it away. The click
    // that started a job (and opened the panel) does not count.
    document.addEventListener('click', (e) => {
      if (!expanded || justOpened) return;
      if (el.contains(e.target) || bell.contains(e.target)) return;
      expanded = false; render();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && expanded) { expanded = false; render(); bell.focus(); }
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.Activity = { start, update, finish, fail, trackPretest, trackCreative,
    open: () => { expanded = true; render(); }, minimise: () => { expanded = false; render(); },
    toggle: () => { expanded = !expanded; render(); } };
})();
