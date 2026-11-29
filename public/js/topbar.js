/**
 * The bar at the top of every page.
 *
 * Ask Lens and the Activity bell used to float at the bottom right, where
 * they were easy to miss. They now sit in a bar that stays at the top of the
 * page while it scrolls: the question box on the left, the bell on the right.
 *
 * activity.js and chat-panel.js still build their own buttons into #cl-dock.
 * This file takes the bell out of the dock and puts it in the bar, and shows
 * the question box once Ask Lens has started for this account (it starts
 * later, after the server confirms the account may use it).
 */
(function () {
  'use strict';

  var bar, askForm, askInput, right;

  function brandName() {
    var sel = document.getElementById('brand-switcher');
    var opt = sel && sel.selectedOptions && sel.selectedOptions[0];
    return opt ? opt.textContent.trim() : 'this brand';
  }

  function placeholder() {
    if (!askInput) return;
    askInput.placeholder = window.innerWidth < 640 ? 'Ask Lens about ' + brandName()
      : 'Ask Lens about ' + brandName() + '’s creatives, campaigns or spend';
  }

  function build() {
    var main = document.querySelector('.shell .main');
    if (!main || bar) return;
    bar = document.createElement('div');
    bar.className = 'tbar';
    bar.id = 'cl-tbar';
    bar.innerHTML =
      '<div class="tbar-in">' +
        '<form class="tbar-ask" hidden role="search" aria-label="Ask Lens">' +
          '<span class="tbar-ask-mark" aria-hidden="true"></span>' +
          '<input class="tbar-ask-input" type="text" autocomplete="off" aria-label="Ask Lens a question">' +
          '<kbd class="tbar-key" aria-hidden="true">/</kbd>' +
          '<button class="tbar-ask-go" type="submit">Ask</button>' +
        '</form>' +
        '<div class="tbar-right"></div>' +
      '</div>';
    main.insertBefore(bar, main.firstChild);
    askForm = bar.querySelector('.tbar-ask');
    askInput = bar.querySelector('.tbar-ask-input');
    right = bar.querySelector('.tbar-right');

    askForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = askInput.value.trim();
      if (!window.AskLens) return;
      if (!text) { window.AskLens.open(); return; }
      askInput.value = '';
      askInput.blur();
      window.AskLens.ask(text);
    });

    // A line under the bar once the page has scrolled under it.
    main.addEventListener('scroll', function () {
      bar.classList.toggle('is-stuck', main.scrollTop > 4);
    }, { passive: true });

    // "/" jumps to the question box from anywhere but a text field.
    document.addEventListener('keydown', function (e) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || askForm.hidden) return;
      var t = e.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      askInput.focus();
    });

    var sel = document.getElementById('brand-switcher');
    if (sel) sel.addEventListener('change', placeholder);
    placeholder();
  }

  // The Activity panel opens under the bell, wherever the bell now is.
  function placePanel() {
    var bell = right && right.querySelector('.act-bell');
    var act = document.getElementById('cl-act');
    if (!bell || !act) return;
    var r = bell.getBoundingClientRect();
    act.style.top = Math.round(r.bottom + 10) + 'px';
    act.style.right = Math.max(12, Math.round(window.innerWidth - r.right)) + 'px';
  }

  function adopt() {
    if (!bar) build();
    if (!bar) return;
    var dock = document.getElementById('cl-dock');
    if (!dock) return;
    var bell = dock.querySelector('.act-bell');
    if (bell) {
      right.appendChild(bell);
      bell.addEventListener('click', placePanel, true);
      placePanel();
    }
    if (dock.querySelector('.dock-ask') && askForm.hidden) {
      askForm.hidden = false;
      var mark = document.querySelector('.dock-ask .al-mark');
      if (mark) bar.querySelector('.tbar-ask-mark').appendChild(mark.cloneNode(true));
      placeholder();
    }
  }

  function start() {
    build();
    adopt();
    // Both buttons arrive later; take them as they do.
    new MutationObserver(adopt).observe(document.body, { childList: true, subtree: false });
    var watchDock = function () {
      var dock = document.getElementById('cl-dock');
      if (dock && !dock.__tbar) { dock.__tbar = true; new MutationObserver(adopt).observe(dock, { childList: true }); }
    };
    watchDock();
    new MutationObserver(watchDock).observe(document.body, { childList: true });
    window.addEventListener('resize', function () { placePanel(); placeholder(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
