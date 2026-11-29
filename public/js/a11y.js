/**
 * a11y.js — keyboard access for controls that are built from plain divs.
 *
 * The sidebar, the platform toggle, the sort buttons, the clickable summary
 * tiles, the creative cards and the admin rows are divs (or rows) with an
 * onclick. A mouse can use them; the Tab key could not reach them and a
 * screen reader did not know they were buttons.
 *
 * This gives each one a place in the tab order and a role, says which
 * toggle is on (aria-pressed) and which page is open (aria-current), and
 * makes Enter and Space press it. New ones are picked up as pages render.
 * Nothing about how they look or what they do changes.
 */
(function () {
  const PRESSABLE = '.nav-item, .pt, .sort-btn, .kpi-click, .card[onclick], #page-admin tr[onclick]';
  const TOGGLE = '.pt, .sort-btn';

  function name(el) {
    if (el.matches('.card')) {
      const id = el.querySelector('.card-name');
      return id ? `Open ${id.textContent.trim()}` : null;
    }
    return null;
  }

  function mark(el) {
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '0');
    if (!el.hasAttribute('role')) el.setAttribute('role', el.matches('.nav-item') ? 'link' : 'button');
    el.setAttribute('data-kb', '');
    const n = name(el);
    if (n && !el.hasAttribute('aria-label')) el.setAttribute('aria-label', n);
    sync(el);
  }

  function sync(el) {
    const on = el.classList.contains('active');
    if (el.matches(TOGGLE)) el.setAttribute('aria-pressed', String(on));
    if (el.matches('.nav-item')) { if (on) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); }
  }

  function sweep(root) {
    if (root.nodeType !== 1) return;
    if (root.matches(PRESSABLE)) mark(root);
    root.querySelectorAll(PRESSABLE).forEach(mark);
  }

  // Enter and Space press it, like a button. Space must not scroll the page.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target;
    if (!el || !el.matches || !el.matches('[data-kb]')) return;
    e.preventDefault();
    el.click();
  });

  function init() {
    sweep(document.body);
    let queued = [];
    let timer = null;
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'attributes') { if (m.target.matches && m.target.matches('[data-kb]')) sync(m.target); continue; }
        m.addedNodes.forEach((n) => queued.push(n));
      }
      if (queued.length && !timer) {
        timer = setTimeout(() => { const q = queued; queued = []; timer = null; q.forEach(sweep); }, 50);
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
