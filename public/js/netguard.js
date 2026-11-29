/**
 * netguard.js — keeps Campaign Lens working behind a company web filter.
 *
 * On networks that have not approved Campaign Lens yet (Unilever's Zscaler,
 * for one), the filter shows a "continue at your own risk" page. Clicking
 * through lets the page open, but the approval runs out after a while, and
 * from then on the filter answers the page's own data requests with a
 * redirect to its warning page. The browser refuses that redirect, and the
 * request fails with "Failed to fetch".
 *
 * This wraps fetch for requests to this site only:
 *   1. a request that fails at the network is tried once more
 *   2. if it fails again, a quick check says why: the filter (it answers
 *      with a redirect or its own page) or no connection at all
 *   3. for the filter, a banner asks the person to continue once more, in a
 *      small window that passes through the warning page; the waiting
 *      requests are then sent again and the page carries on where it was
 *   4. otherwise the error goes back to the caller, as before
 *
 * A request the filter turned away never reached Campaign Lens, so sending
 * it again (a save or an upload included) does not do anything twice. A
 * request that may have reached the server is never re-sent unless it only
 * reads (GET or HEAD).
 */
(function () {
  if (!window.fetch || window.__clNetGuard) return;
  window.__clNetGuard = true;
  const orig = window.fetch.bind(window);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const WAIT_MAX_MS = 15 * 60 * 1000;
  let waiters = [];
  let banner = null;

  const sameSite = (input) => {
    try { return new URL(typeof input === 'string' ? input : input.url, location.href).origin === location.origin; }
    catch (e) { return false; }
  };
  const methodOf = (input, init) => String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
  const aborted = (e, init) => (e && (e.name === 'AbortError' || e.name === 'TimeoutError')) || (init && init.signal && init.signal.aborted);

  // Why did it fail? The health route needs no login and never redirects.
  async function diagnose() {
    try {
      const r = await orig(`/api/health?net=${Date.now()}`, { redirect: 'manual', cache: 'no-store', credentials: 'same-origin' });
      if (r.type === 'opaqueredirect' || r.status === 0) return 'filter';
      const type = r.headers.get('content-type') || '';
      if (!/json/i.test(type)) return 'filter';
      return r.ok ? 'ok' : 'server';
    } catch (e) {
      return navigator.onLine === false ? 'offline' : 'blocked';
    }
  }

  // A page from the filter where data was expected (some filters answer
  // with their own page rather than a redirect).
  async function isFilterPage(res) {
    const type = res.headers.get('content-type') || '';
    if (!/text\/html/i.test(type) || !/\/api\//.test(res.url || '')) return false;
    try {
      const text = await res.clone().text();
      return /zscaler|netskope|websense|forcepoint|blue ?coat|fortiguard|palo ?alto|continue at your own risk|access (is )?(denied|blocked)|caution/i.test(text);
    } catch (e) { return false; }
  }

  function showBanner(kind) {
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'net-banner';
      banner.setAttribute('role', 'alert');
      document.body.appendChild(banner);
      banner.addEventListener('click', (e) => {
        const b = e.target.closest('[data-net]');
        if (!b) return;
        if (b.dataset.net === 'continue') {
          // A small window goes through the filter's page, where "continue" is
          // clicked; when it reaches Campaign Lens it tells this page and closes.
          const w = window.open('/net-ok.html', 'cl-net-ok', 'width=560,height=680');
          if (!w) location.reload();
          banner.querySelector('.net-msg').textContent = 'In the window that opened, choose to continue. This page picks up as soon as you do.';
        }
        if (b.dataset.net === 'retry') resolveAll();
        if (b.dataset.net === 'reload') location.reload();
      });
    }
    banner.innerHTML = kind === 'filter'
      ? `<span class="net-msg">Your company's web filter paused Campaign Lens. Continue through it once more and the page picks up where it was.</span>
         <button type="button" class="net-btn" data-net="continue">Continue</button>
         <button type="button" class="net-link" data-net="reload">Reload instead</button>`
      : `<span class="net-msg">${kind === 'offline' ? 'You seem to be offline.' : 'Campaign Lens could not be reached.'} Check the connection, then try again.</span>
         <button type="button" class="net-btn" data-net="retry">Try again</button>`;
    banner.classList.add('is-on');
  }
  function hideBanner() { if (banner) banner.classList.remove('is-on'); }

  function waitToResume() {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { waiters = waiters.filter((x) => x.resolve !== resolve); reject(new Error('Failed to fetch')); }, WAIT_MAX_MS);
      waiters.push({ resolve: () => { clearTimeout(t); resolve(); } });
    });
  }
  async function resolveAll() {
    const why = await diagnose();
    if (why !== 'ok') { showBanner(why); return; }
    hideBanner();
    const list = waiters; waiters = [];
    list.forEach((w) => w.resolve());
  }
  // The small window reached Campaign Lens: the filter has let it through.
  window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data === 'cl-net-ok') resolveAll(); });
  window.addEventListener('storage', (e) => { if (e.key === 'cl.net.ok') resolveAll(); });
  window.addEventListener('online', () => { if (waiters.length) resolveAll(); });

  async function handle(input, init, err, why) {
    const method = methodOf(input, init);
    if (why === 'filter' || ((why === 'offline' || why === 'blocked') && (method === 'GET' || method === 'HEAD'))) {
      showBanner(why);
      await waitToResume();
      return window.fetch(input, init);
    }
    throw err;
  }

  window.fetch = async function (input, init) {
    if (!sameSite(input)) return orig(input, init);
    let res;
    try {
      res = await orig(input, init);
    } catch (e) {
      if (aborted(e, init)) throw e;
      const method = methodOf(input, init);
      if (method === 'GET' || method === 'HEAD') {
        await sleep(1200);
        try { return await orig(input, init); } catch (e2) { if (aborted(e2, init)) throw e2; }
      }
      const why = await diagnose();
      if (why === 'ok') {
        // The connection is fine again: a read can simply go again.
        if (method === 'GET' || method === 'HEAD') return orig(input, init);
        throw e;
      }
      return handle(input, init, e, why);
    }
    if (await isFilterPage(res)) return handle(input, init, new Error('Failed to fetch'), 'filter');
    return res;
  };
})();
