/**
 * Ask Lens - chat panel
 *
 * Wiring, in your dashboard shell:
 *
 *   <script src="/js/markers.js"></script>
 *   <script src="/js/chat-cards.js"></script>
 *   <script src="/js/chat-panel.js"></script>
 *   <link rel="stylesheet" href="/css/chat-panel.css">
 *
 *   AskLens.init({
 *     getBrand:     function () { return currentBrand; },
 *     getRangeDays: function () { return currentRangeDays; },
 *     mountHero:    document.getElementById('page-creatives'),
 *   });
 *
 * The button floats at the bottom right (#cl-dock, shared with Activity).
 * Call AskLens.onBrandChange() from your existing brand switcher so the
 * panel resets its session to the new brand.
 */

(function (global) {
  'use strict';

  var Markers = global.AskLensMarkers;
  var Cards = global.AskLensCards;

  var STARTERS = [
    'What are our best performing creatives?',
    'Which Poor creatives are still running?',
    'How does Brand Say compare to Others Say?',
    'What is validated but not boosted yet?',
  ];

  var state = {
    open: false,
    sessionId: null,
    brand: null,
    rangeDays: 30,
    busy: false,
    store: null,
    getBrand: function () { return null; },
    getRangeDays: function () { return 30; },
  };

  var nodes = {};

  // ---- DOM helpers ---------------------------------------------

  function el(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  function scrollToEnd() {
    if (nodes.messages) nodes.messages.scrollTop = nodes.messages.scrollHeight;
  }

  // ---- The Ask Lens mark ----------------------------------------
  //
  // A lens with an aperture inside and a spark at its centre. Six blades,
  // clipped to the glass: scaling them opens and closes
  // the iris, turning them turns it, so "thinking" is the lens focusing.
  //
  //   lensMark(size)            at rest: a light sweeps the rim now and then
  //   lensMark(size, 'think')   while an answer is being worked out
  //   lensMark(size, 'hero')    the empty state: the iris breathes slowly
  //
  // Each copy gets its own ids, so several can sit on one page. Motion is
  // all CSS (chat-panel.css) and stops under prefers-reduced-motion.
  var markSeq = 0;
  function lensMark(size, mode) {
    var id = 'alm' + (++markSeq);
    var blades = '';
    for (var i = 0; i < 6; i++) {
      // One edge of the opening, carried on past one corner to the rim:
      // six of them make the pinwheel of a camera iris.
      blades += '<line x1="-3" y1="-5.2" x2="20" y2="-5.2" transform="rotate(' + (i * 60) + ')"/>';
    }
    return '<svg class="al-mark' + (mode ? ' al-mark-' + mode : '') + '" viewBox="0 0 32 32" width="' + size +
      '" height="' + size + '" aria-hidden="true" focusable="false">' +
      '<defs>' +
        '<linearGradient id="' + id + 'r" x1="0" y1="0" x2="1" y2="1">' +
          '<stop offset="0" stop-color="#3B8BA5"/><stop offset="1" stop-color="#0A4F66"/></linearGradient>' +
        '<radialGradient id="' + id + 'g" cx=".34" cy=".3" r=".85">' +
          '<stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#D9EAF0"/></radialGradient>' +
        '<clipPath id="' + id + 'c"><circle cx="16" cy="16" r="12"/></clipPath>' +
      '</defs>' +
      '<circle cx="16" cy="16" r="13" fill="url(#' + id + 'g)"/>' +
      '<g clip-path="url(#' + id + 'c)"><g transform="translate(16 16)">' +
        '<g class="al-mark-turn"><g class="al-mark-iris" stroke="#0F6E8C" stroke-width="1.6" stroke-linecap="round" fill="none">' +
          blades + '</g></g></g></g>' +
      '<circle cx="16" cy="16" r="13" fill="none" stroke="url(#' + id + 'r)" stroke-width="2.2"/>' +
      '<circle class="al-mark-glint" cx="16" cy="16" r="13" fill="none" stroke="#FFFFFF" stroke-width="1.1"' +
        ' stroke-linecap="round" pathLength="100" stroke-dasharray="9 91" transform="rotate(200 16 16)"/>' +
      '<g transform="translate(16 16)"><path class="al-mark-spark" fill="#0F6E8C"' +
        ' d="M0-4.2C.4-1.2 1.2-.4 4.2 0 1.2.4.4 1.2 0 4.2-.4 1.2-1.2.4-4.2 0-1.2-.4-.4-1.2 0-4.2Z"/></g>' +
      '</svg>';
  }

  // ---- Panel shell ---------------------------------------------

  function buildPanel() {
    var panel = el('aside', 'al-panel');
    panel.setAttribute('aria-label', 'Ask Lens');
    panel.hidden = true;

    var head = el('header', 'al-head');
    var title = el('div', 'al-head-title');
    title.innerHTML = lensMark(22) + '<span>Ask Lens</span>';
    var context = el('div', 'al-head-context', '');
    var titleWrap = el('div');
    titleWrap.appendChild(title);
    titleWrap.appendChild(context);

    var actions = el('div', 'al-head-actions');
    var histBtn = el('button', 'al-btn-outline al-hbtn', 'History');
    histBtn.type = 'button';
    histBtn.addEventListener('click', toggleHistory);
    actions.appendChild(histBtn);
    var reviewBtn = el('button', 'al-btn-outline', 'Review');
    reviewBtn.type = 'button';
    reviewBtn.hidden = true; // shown only if the server allows this user
    reviewBtn.title = 'Insights the fact checker rejected';
    reviewBtn.addEventListener('click', toggleReview);
    actions.appendChild(reviewBtn);
    var newBtn = el('button', 'al-btn-outline al-hbtn', 'New chat');
    newBtn.type = 'button';
    newBtn.addEventListener('click', function () { startSession(true); });
    var closeBtn = el('button', 'al-btn-icon', '');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close Ask Lens');
    closeBtn.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">' +
      '<path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>';
    closeBtn.addEventListener('click', close);
    actions.appendChild(newBtn);
    actions.appendChild(closeBtn);

    head.appendChild(titleWrap);
    head.appendChild(actions);

    var messages = el('div', 'al-messages');
    messages.setAttribute('role', 'log');
    messages.setAttribute('aria-live', 'polite');

    var chips = el('div', 'al-chips');

    var form = el('form', 'al-form');
    var input = el('textarea', 'al-input');
    input.rows = 1;
    input.placeholder = 'Ask about this brand';
    input.setAttribute('aria-label', 'Ask about this brand');
    input.addEventListener('input', function () {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 120) + 'px';
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        form.requestSubmit();
      }
    });

    var send = el('button', 'al-btn-send', '');
    send.type = 'submit';
    send.setAttribute('aria-label', 'Send');
    send.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';

    form.appendChild(input);
    form.appendChild(send);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text || state.busy) return;
      input.value = '';
      input.style.height = 'auto';
      ask(text);
    });

    var usage = el('div', 'al-usage');
    var usageBar = el('div', 'al-usage-bar');
    var usageFill = el('div', 'al-usage-fill');
    usageBar.appendChild(usageFill);
    var usageText = el('span', 'al-usage-text', '');
    usage.appendChild(usageBar);
    usage.appendChild(usageText);
    usage.title = 'Your daily question limit';

    var stale = el('div', 'al-stale');
    stale.hidden = true;

    var history = el('div', 'al-history');
    history.hidden = true;

    panel.appendChild(head);
    panel.appendChild(usage);
    panel.appendChild(stale);
    panel.appendChild(history);
    panel.appendChild(messages);
    panel.appendChild(chips);
    panel.appendChild(form);

    nodes = {
      panel: panel, messages: messages, chips: chips,
      input: input, send: send, context: context, history: history,
      usageFill: usageFill, usageText: usageText, usage: usage, stale: stale,
      reviewBtn: reviewBtn,
    };

    document.body.appendChild(panel);
    return panel;
  }

  // The Ask Lens button floats at the bottom right with the Activity bell,
  // so it is in reach on every page, not only at the foot of the sidebar.
  function buildToggle() {
    var dock = document.getElementById('cl-dock');
    if (!dock) {
      dock = el('div', 'cl-dock');
      dock.id = 'cl-dock';
      document.body.appendChild(dock);
    }
    var btn = el('button', 'dock-btn dock-ask');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Ask Lens');
    btn.innerHTML = lensMark(26) + '<span class="dock-ask-label">Ask Lens</span>';
    btn.addEventListener('click', function () { state.open ? close() : open(); });
    dock.appendChild(btn);
    return btn;
  }

  // ---- The Ask Lens bar on the Creative Hub ----------------------
  //
  // Besides the floating button, this puts the question box itself at the top of the home page:
  // type and press Ask, and the panel opens with the question already
  // asked. Three starter questions sit under it.
  function brandName() {
    var sel = document.getElementById('brand-switcher');
    var opt = sel && sel.selectedOptions && sel.selectedOptions[0];
    return opt ? opt.textContent.trim() : 'this brand';
  }

  function buildHero(mount) {
    if (!mount) return;
    var hero = el('section', 'al-hero');
    hero.setAttribute('aria-label', 'Ask Lens');

    var mark = el('div', 'al-hero-mark');
    mark.innerHTML = lensMark(40);

    var form = el('form', 'al-hero-form');
    var input = el('input', 'al-hero-input');
    input.type = 'text';
    input.setAttribute('aria-label', 'Ask Lens a question');
    var go = el('button', 'al-hero-send', 'Ask');
    go.type = 'submit';
    form.appendChild(input);
    form.appendChild(go);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var text = input.value.trim();
      if (!text) { input.focus(); return; }
      input.value = '';
      askNow(text);
    });

    var body = el('div', 'al-hero-body');
    var title = el('div', 'al-hero-title');
    title.innerHTML = '<b>Ask Lens</b><span>Answers from this brand\'s live creative and campaign data</span>';
    body.appendChild(title);
    body.appendChild(form);

    var tries = el('div', 'al-hero-try');
    STARTERS.slice(0, 3).forEach(function (q) {
      var b = el('button', 'al-hero-chip', q);
      b.type = 'button';
      b.addEventListener('click', function () { askNow(q); });
      tries.appendChild(b);
    });
    body.appendChild(tries);

    hero.appendChild(mark);
    hero.appendChild(body);
    mount.insertBefore(hero, mount.firstChild);

    function placeholder() { input.placeholder = 'Ask anything about ' + brandName() + '\u2019s creatives, campaigns or spend'; }
    placeholder();
    var sel = document.getElementById('brand-switcher');
    if (sel) sel.addEventListener('change', placeholder);
    nodes.heroPlaceholder = placeholder;
  }

  /** Open the panel and ask straight away, once the session exists. */
  function askNow(text) {
    if (!state.open) open();
    if (state.busy) return;
    ask(text);
  }

  function refreshUsage() {
    fetch('/api/chat/usage', { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (u) {
        if (!u) return;
        var pct = Math.min(100, Math.round((u.day.used / u.day.limit) * 100));
        nodes.usageFill.style.width = pct + '%';
        nodes.usage.classList.toggle('warn', pct >= 80);
        nodes.usage.classList.toggle('full', u.day.used >= u.day.limit);
        nodes.usageText.textContent = u.day.used + ' / ' + u.day.limit + ' today';
        nodes.usage.title = u.hour.used + ' of ' + u.hour.limit + ' this hour, ' + u.day.used + ' of ' + u.day.limit + ' today';
      })
      .catch(function () {});
  }

  function open() {
    state.open = true;
    nodes.panel.hidden = false;
    // Two frames: the first paints the panel off-screen, the second starts
    // the slide. Without this the browser has nothing to animate from.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { nodes.panel.classList.add('al-in'); });
    });
    document.body.classList.add('al-open');
    syncContext();
    refreshUsage();
    probeReview();
    if (!state.sessionId) startSession(false);
    setTimeout(function () { nodes.input.focus(); }, 60);
  }

  function close() {
    state.open = false;
    nodes.panel.classList.remove('al-in');
    document.body.classList.remove('al-open');
    // Stay in the DOM until the slide finishes, then hide it properly so it
    // is out of the tab order and invisible to screen readers.
    var done = false;
    function finish() {
      if (done || state.open) return;
      done = true;
      nodes.panel.hidden = true;
      nodes.panel.removeEventListener('transitionend', finish);
    }
    nodes.panel.addEventListener('transitionend', finish);
    setTimeout(finish, 350);   // fallback if the transition never fires
  }

  // ---- Context -------------------------------------------------

  function syncContext() {
    var brand = state.getBrand();
    var range = state.getRangeDays();
    state.brand = brand;
    state.rangeDays = range;

    fetch('/api/chat/context?brand=' + encodeURIComponent(brand) + '&rangeDays=' + range,
      { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        nodes.context.textContent = data.brandLabel;
        state.store.merge(data.records);
        if (data.stale) {
          nodes.stale.textContent = 'Data last updated ' + fmtDate(data.dataThrough) + '. The pipeline may not have run.';
          nodes.stale.hidden = false;
        } else {
          nodes.stale.hidden = true;
        }
      })
      .catch(function () { /* header text is cosmetic */ });
  }

  // ---- Sessions ------------------------------------------------

  function startSession(clear) {
    if (state.starting) return state.starting;
    if (clear) {
      nodes.messages.innerHTML = '';
      state.store = new Cards.Store();
      syncContext();
    }
    // Remembered while in flight, so opening the panel and asking from the
    // home page bar at the same moment share one session, not two.
    state.starting = fetch('/api/chat/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ brand: state.getBrand(), rangeDays: state.getRangeDays() }),
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.session) state.sessionId = data.session.id;
        if (!nodes.messages.children.length) renderEmptyState();
      })
      .catch(function () {
        showSystem('Could not start a chat session. Reload the page and try again.');
      })
      .then(function () { state.starting = null; });
    return state.starting;
  }

  function renderEmptyState() {
    var empty = el('div', 'al-empty');
    var hero = el('div', 'al-empty-mark');
    hero.innerHTML = lensMark(56, 'hero');
    empty.appendChild(hero);
    empty.appendChild(el('h3', 'al-empty-h', 'Ask about ' + brandName()));
    empty.appendChild(el('p', 'al-empty-lead',
      'Creative and campaign performance, in plain answers with the creatives behind them.'));
    nodes.messages.appendChild(empty);
    renderChips(STARTERS);
  }

  // ---- Chips ---------------------------------------------------

  function renderChips(list) {
    nodes.chips.innerHTML = '';
    list.forEach(function (label) {
      var chip = el('button', 'al-suggest', label);
      chip.type = 'button';
      chip.addEventListener('click', function () {
        if (state.busy) return;
        ask(label);
      });
      nodes.chips.appendChild(chip);
    });
  }

  /**
   * Refinements are derived from what the answer contained, not asked
   * of the model. Zero token cost, and they mostly hit the answer cache.
   */
  function refineChips(markers, question) {
    var q = question.toLowerCase();
    var kinds = markers.map(function (m) { return m.kind; });
    var out = [];

    if (kinds.indexOf('creative') !== -1) {
      if (!/why|working/.test(q)) out.push('Why are these working?');
      if (!/hook/.test(q)) out.push('Rank them by hook rate instead');
      if (!/good/.test(q)) out.push('Show only Good rated creatives');
    }
    if (/platform|meta|tiktok/.test(q)) out.push('Break that down by format');
    if (!/brand say|others say|creator/.test(q)) out.push('How does Brand Say compare to Others Say?');
    if (!/organic/.test(q)) out.push('What about organic?');
    if (!/pause|stop|waste|poor/.test(q)) out.push('What should we pause?');
    return out.slice(0, 4);
  }

  // ---- Message rendering ---------------------------------------

  function addUserMessage(text) {
    var empty = nodes.messages.querySelector('.al-empty');
    if (empty) empty.remove();
    var row = el('div', 'al-msg al-msg-user');
    row.appendChild(el('div', 'al-bubble', text));
    nodes.messages.appendChild(row);
    scrollToEnd();
  }

  function addAssistantShell() {
    var row = el('div', 'al-msg al-msg-bot');
    var body = el('div', 'al-body');
    var para = el('p', 'al-para');
    body.appendChild(para);
    row.appendChild(body);
    nodes.messages.appendChild(row);
    scrollToEnd();
    return { row: row, body: body, para: para };
  }

  function showSystem(text) {
    var row = el('div', 'al-msg al-msg-system');
    row.appendChild(el('div', 'al-system', text));
    nodes.messages.appendChild(row);
    scrollToEnd();
  }

  function showThinking(shell) {
    var dots = el('span', 'al-thinking');
    dots.innerHTML = lensMark(20, 'think') + '<span class="al-thinking-text">Working it out</span>';
    shell.para.appendChild(dots);
    return dots;
  }

  function showToolNote(shell, name) {
    var pretty = {
      rank_creatives: 'Ranking creatives',
      get_creative: 'Pulling creative detail',
      get_series: 'Fetching the trend',
      compare_creatives: 'Comparing creatives',
      get_lineage: 'Tracing lineage',
    }[name] || 'Fetching data';
    var note = el('div', 'al-tool-note', pretty);
    shell.body.appendChild(note);
    scrollToEnd();
    return note;
  }

  /** Append one parsed token into the streaming message body. */
  function appendToken(shell, token, ctx) {
    if (token.type === 'text') {
      var text = token.value;
      // Blank lines start a new paragraph.
      var chunks = text.split(/\n{2,}/);
      chunks.forEach(function (chunk, i) {
        if (i > 0) {
          shell.para = el('p', 'al-para');
          shell.body.appendChild(shell.para);
        }
        if (chunk) shell.para.appendChild(document.createTextNode(chunk.replace(/\n/g, ' ')));
      });
      return;
    }

    var node = Cards.render(token.marker, state.store, ctx);
    if (Cards.isBlock(token.marker)) {
      shell.body.appendChild(node);
      shell.para = el('p', 'al-para');
      shell.body.appendChild(shell.para);
    } else {
      shell.para.appendChild(node);
    }
  }

  // ---- SSE over POST -------------------------------------------

  function ask(text) {
    if (state.busy) return;
    if (!state.sessionId) {
      // One wait for a session, then ask only if it was made; a failed
      // start already said so and must not loop.
      startSession(false).then(function () { if (state.sessionId) ask(text); });
      return;
    }

    state.busy = true;
    nodes.send.disabled = true;
    nodes.chips.innerHTML = '';

    addUserMessage(text);
    var shell = addAssistantShell();
    var thinking = showThinking(shell);
    var toolNote = null;

    var ctx = { brand: state.getBrand(), rangeDays: state.getRangeDays() };
    var parser = new Markers.MarkerStream();
    var seenText = false;
    var collected = [];

    fetch('/api/chat/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({
        sessionId: state.sessionId,
        brand: ctx.brand,
        rangeDays: ctx.rangeDays,
        message: text,
      }),
    })
      .then(function (res) {
        if (!res.ok) {
          return res.json().then(function (e) {
            if (e.code === 'TURN_CAP') {
              var err = new Error(e.error); err.turnCap = true; throw err;
            }
            throw new Error(e.error || 'Request failed.');
          });
        }
        return readStream(res.body);
      })
      .catch(function (err) {
        if (thinking && thinking.parentNode) thinking.remove();
        if (err.turnCap) {
          shell.para.textContent = 'This chat has run long. Start a new one to keep answers sharp.';
          var nb = el('button', 'al-btn-outline al-inline-btn', 'New chat');
          nb.type = 'button';
          nb.addEventListener('click', function () { startSession(true); });
          shell.body.appendChild(nb);
          return;
        }
        shell.para.textContent = err.message || 'Something went wrong. Try again.';
        shell.para.classList.add('al-error-text');
      })
      .finally(function () {
        state.busy = false;
        nodes.send.disabled = false;
        nodes.input.focus();
        refreshUsage();
      });

    function readStream(body) {
      var reader = body.getReader();
      var decoder = new TextDecoder();
      var buf = '';

      function pump() {
        return reader.read().then(function (r) {
          if (r.done) return finish();
          buf += decoder.decode(r.value, { stream: true });

          var parts = buf.split('\n\n');
          buf = parts.pop();

          parts.forEach(function (block) {
            var evMatch = block.match(/^event:\s*(.+)$/m);
            var dataMatch = block.match(/^data:\s*(.+)$/m);
            if (!evMatch || !dataMatch) return;
            var event = evMatch[1].trim();
            var data;
            try { data = JSON.parse(dataMatch[1]); } catch (e) { return; }
            handleEvent(event, data);
          });

          return pump();
        });
      }

      function handleEvent(event, data) {
        switch (event) {
          case 'records':
            state.store.merge(data);
            break;

          case 'meta': {
            var b = state.store.get('brand');
            nodes.context.textContent = (b && b.name) || data.brand;
            break;
          }

          case 'series':
            state.store.series = data;
            break;

          case 'tool':
            if (!toolNote) toolNote = showToolNote(shell, data.name);
            break;

          case 'text':
            if (!seenText) {
              seenText = true;
              if (thinking && thinking.parentNode) thinking.remove();
              if (toolNote && toolNote.parentNode) toolNote.remove();
            }
            parser.feed(data.delta).forEach(function (token) {
              collected.push(token);
              appendToken(shell, token, ctx);
            });
            scrollToEnd();
            break;

          case 'error':
            if (thinking && thinking.parentNode) thinking.remove();
            shell.para.textContent = data.message;
            shell.para.classList.add('al-error-text');
            break;

          default:
            break;
        }
      }

      function finish() {
        parser.flush().forEach(function (token) {
          collected.push(token);
          appendToken(shell, token, ctx);
        });
        if (thinking && thinking.parentNode) thinking.remove();

        // Tidy up the trailing empty paragraph a block marker leaves.
        var last = shell.body.lastElementChild;
        if (last && last.tagName === 'P' && !last.textContent.trim() && !last.children.length) {
          last.remove();
        }

        var markers = collected
          .filter(function (t) { return t.type === 'marker'; })
          .map(function (t) { return t.marker; });

        styleSections(shell.body);
        addCopyButton(shell, collected);
        if (markers.length) renderChips(refineChips(markers, text));
        scrollToEnd();
      }

      return pump();
    }
  }

  // Analytical answers come in three labelled parts. Once an answer has
  // finished streaming, set each label in bold so the parts are easy to scan.
  var SECTION_RE = /^(Insight|What the data shows|Examples|Why|What to test):\s*/;
  function styleSections(body) {
    body.querySelectorAll('.al-para').forEach(function (p) {
      var first = p.firstChild;
      if (!first || first.nodeType !== 3) return;
      var m = first.nodeValue.match(SECTION_RE);
      if (!m) return;
      first.nodeValue = first.nodeValue.slice(m[0].length);
      var label = el('span', 'al-section', m[1]);
      p.insertBefore(label, first);
      p.classList.add('al-para-section');
    });
  }

  // ---- Copy ----------------------------------------------------

  /** Plain-text version of an answer: markers become their rendered values. */
  function plainText(tokens) {
    return tokens.map(function (t) {
      if (t.type === 'text') return t.value;
      var m = t.marker, rec;
      switch (m.kind) {
        case 'creative': rec = state.store.get(m.id); return rec ? (rec.name || m.id) : m.id;
        case 'metric':   rec = state.store.get(m.id); return rec ? Cards.formatMetric(m.metric, rec[m.metric]) + ' ' + Cards.metricLabel(m.metric) : '';
        case 'compare':  return '[comparison of ' + m.ids.length + ' creatives]';
        case 'chart':    return '[chart: ' + Cards.metricLabel(m.metric) + ']';
        case 'cohort':   return '[' + m.key + ' summary]';
        default: return '';
      }
    }).join('').replace(/\n{3,}/g, '\n\n').trim();
  }

  function addCopyButton(shell, tokens) {
    var btn = el('button', 'al-copy', 'Copy');
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Copy answer');
    btn.addEventListener('click', function () {
      var txt = plainText(tokens);
      var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy'; }, 1500); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, done);
      else { var ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) {} ta.remove(); done(); }
    });
    shell.body.appendChild(btn);
  }


  // ---- Review list (admins only) --------------------------------
  // Insights the fact checker rejected, with its reason, so nothing is lost
  // silently and an over-strict checker is easy to spot.

  function probeReview() {
    fetch('/api/chat/review', { credentials: 'same-origin' })
      .then(function (r) { if (r.ok) nodes.reviewBtn.hidden = false; })
      .catch(function () {});
  }

  function toggleReview() {
    if (!nodes.history.hidden && nodes.history.dataset.mode === 'review') { nodes.history.hidden = true; return; }
    nodes.history.innerHTML = '';
    nodes.history.dataset.mode = 'review';
    nodes.history.hidden = false;
    fetch('/api/chat/review', { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : { items: [] }; })
      .then(function (data) {
        var items = data.items || [];
        if (!items.length) { nodes.history.appendChild(el('div', 'al-history-empty', 'Nothing rejected in the last 30 days.')); return; }
        items.forEach(function (it) {
          var row = el('div', 'al-review-item');
          row.appendChild(el('div', 'al-review-head', (it.brandLabel || it.brand) + ' · ' + it.topic));
          if (it.headline) row.appendChild(el('div', 'al-review-card', it.headline));
          row.appendChild(el('div', 'al-review-why', 'Rejected: ' + (it.reason || 'no reason given')));
          nodes.history.appendChild(row);
        });
      })
      .catch(function () { nodes.history.appendChild(el('div', 'al-history-empty', 'Could not load the review list.')); });
  }

  // ---- History -------------------------------------------------

  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return iso;
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  }

  function fmtWhen(iso) {
    var d = new Date(iso), now = new Date();
    var days = Math.floor((now - d) / 86400000);
    if (days === 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 7) return days + 'd ago';
    return fmtDate(iso);
  }

  function toggleHistory() {
    if (!nodes.history.hidden && nodes.history.dataset.mode !== 'review') { nodes.history.hidden = true; return; }
    loadHistoryList();
  }

  function loadHistoryList() {
    nodes.history.dataset.mode = 'history';
    nodes.history.innerHTML = '';
    nodes.history.hidden = false;
    fetch('/api/chat/sessions?brand=' + encodeURIComponent(state.getBrand()), { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : { sessions: [] }; })
      .then(function (data) {
        var list = (data.sessions || []).filter(function (s) { return s.turn_count > 0; });
        if (!list.length) {
          nodes.history.appendChild(el('div', 'al-history-empty', 'No past chats for this brand yet.'));
          return;
        }
        list.forEach(function (sess) {
          var item = el('button', 'al-history-item' + (sess.id === state.sessionId ? ' active' : ''));
          item.type = 'button';
          item.appendChild(el('span', 'al-history-title', sess.title || 'Untitled chat'));
          item.appendChild(el('span', 'al-history-when', fmtWhen(sess.updated_at)));
          item.addEventListener('click', function () { openSession(sess.id); });
          nodes.history.appendChild(item);
        });
      })
      .catch(function () {
        nodes.history.appendChild(el('div', 'al-history-empty', 'Could not load history.'));
      });
  }

  /** Replay a stored conversation, rendering markers from the records store. */
  function openSession(id) {
    nodes.history.hidden = true;
    nodes.messages.innerHTML = '';
    nodes.chips.innerHTML = '';
    state.sessionId = id;
    var ctx = { brand: state.getBrand(), rangeDays: state.getRangeDays() };
    fetch('/api/chat/sessions/' + encodeURIComponent(id) + '/messages', { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : { messages: [] }; })
      .then(function (data) {
        (data.messages || []).forEach(function (m) {
          if (m.role === 'user') { addUserMessage(m.content); return; }
          var shell = addAssistantShell();
          var toks = Markers.parseAll(m.content);
          toks.forEach(function (t) { appendToken(shell, t, ctx); });
          var last = shell.body.lastElementChild;
          if (last && last.tagName === 'P' && !last.textContent.trim() && !last.children.length) last.remove();
          styleSections(shell.body);
          addCopyButton(shell, toks);
        });
        scrollToEnd();
      });
  }

  // ---- Public API ----------------------------------------------

  function defaultGetBrand() {
    var sel = document.getElementById('brand-switcher');
    return sel ? sel.value : null;
  }

  function init(opts) {
    opts = opts || {};
    state.getBrand = opts.getBrand || defaultGetBrand;
    state.getRangeDays = opts.getRangeDays || function () { return 30; };
    state.store = new Cards.Store();

    // Follow the dashboard's brand switch. The native <select id="brand-switcher">
    // fires change on switch, so listening to it keeps the panel in sync without
    // touching dashboard.js.
    var sel = document.getElementById('brand-switcher');
    if (sel) sel.addEventListener('change', function () { onBrandChange(); });

    buildPanel();
    buildToggle();
    buildHero(opts.mountHero);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.open) close();
    });
  }

  /** Call from the brand switcher. A session belongs to one brand. */
  function onBrandChange() {
    state.sessionId = null;
    if (state.open) startSession(true);
  }

  global.AskLens = {
    mark: lensMark,
    init: init,
    open: open,
    close: close,
    ask: askNow,
    onBrandChange: onBrandChange,
    onRangeChange: onBrandChange,
  };
})(window);
