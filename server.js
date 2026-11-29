const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const youtubedl = require('youtube-dl-exec');
const { GoogleGenAI } = require('@google/genai');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { query, brandsForUser } = require('./db');
const { loadFeatures } = require('./server/features');
const SEC = require('./server/security');

const app = express();

// ── Version and reliability ───────────────────────────────────────────────
// Every response says which build answered it. A tab left open across a
// deploy is still running the old page; when the browser sees a newer
// version it offers a refresh instead of failing in odd ways.
const APP_VERSION = (process.env.RENDER_GIT_COMMIT || '').slice(0, 7) || Date.now().toString(36);
app.use((req, res, next) => { res.setHeader('X-App-Version', APP_VERSION); next(); });
app.disable('x-powered-by');
// Render terminates TLS at its proxy, so without this Express sees the request
// as plain HTTP and a secure cookie would never be set on the custom domain.
app.set('trust proxy', 1);
app.use(SEC.headers());
// Gzip every response. The dashboard payload is repetitive JSON and
// shrinks several times over, which is most of what a first load costs.
try { app.use(require('compression')()); }
catch (e) { console.warn('[server] compression not installed, responses go uncompressed'); }
// No CORS: the browser app and the API share one origin, and nothing else
// should be reading the API from a web page.
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));

// Where sign-in sessions are kept.
//
// Postgres by default. Sessions used to live in Redis, which also holds the
// video analysis and pre-test queues; Redis is memory only, and when it
// filled up it could drop sessions to make room, signing people out every
// few minutes. Postgres keeps them on disk, so they survive restarts and
// are never dropped for space. See server/pg-session-store.js for why the
// load on the database is small.
//
// SESSION_STORE=redis switches back to Redis without a code change. With
// neither available, sessions live in this process and every restart
// signs everyone out.
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
let sessionStore;
const wantStore = (process.env.SESSION_STORE || (process.env.DATABASE_URL ? 'postgres' : 'redis')).toLowerCase();
if (wantStore === 'postgres' && process.env.DATABASE_URL) {
  try {
    const PgSessionStore = require('./server/pg-session-store')(session);
    sessionStore = new PgSessionStore({ ttlMs: SESSION_TTL_MS });
    console.log('[session] using Postgres store');
  } catch (e) {
    console.error('[session] Postgres store unavailable:', e.message);
  }
}
if (!sessionStore && process.env.REDIS_URL) {
  try {
    const RedisStore = require('connect-redis').default || require('connect-redis');
    const IORedis = require('ioredis');
    const sessionRedis = new IORedis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
    sessionRedis.on('error', e => console.error('[session] redis:', e.message));
    sessionStore = new RedisStore({ client: sessionRedis, prefix: 'sess:' });
    console.log('[session] using Redis store');
  } catch (e) {
    console.error('[session] Redis store unavailable, falling back to memory:', e.message);
  }
}
if (!sessionStore) {
  console.warn('[session] no shared store, using memory: sessions reset on every restart.');
}

// The key that signs session cookies. Without one set, a random key is made
// for this run: nobody can forge a cookie, but every restart signs everyone
// out, so set SESSION_SECRET on Render.
const SESSION_SECRET = process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32
  ? process.env.SESSION_SECRET
  : (() => {
      console.error('[security] SESSION_SECRET is missing or shorter than 32 characters. Using a random key for this run; set it on Render.');
      return crypto.randomBytes(48).toString('hex');
    })();

app.use(session({
  store: sessionStore,
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  // Eight hours from the last request, not from signing in.
  //
  // Without this the cookie is only sent back when the session is created
  // or changed, and with resave:false an ordinary GET changes nothing. So
  // the eight hours ran from login and expired mid-afternoon no matter how
  // much the dashboard was being used. Nothing looked broken, because the
  // page already had its data; the only things that call the server after
  // load are the two panels that open on demand, so the whole thing showed
  // up as "Not authenticated" on some creatives and not others.
  //
  // rolling re-sends the cookie on every response, and express-session
  // calls store.touch() for unmodified sessions, so the stored expiry moves
  // with it (at most once every five minutes in Postgres).
  rolling: true,
  cookie: {
    maxAge: SESSION_TTL_MS,
    httpOnly: true,
    sameSite: 'lax',
    // HTTPS only in production. 'auto' follows the request, so local runs
    // over plain HTTP still work.
    secure: SEC.PROD ? true : 'auto'
  }
}));

// Requests that carry their own secret instead of a session (n8n). They are
// let past the login check and the cross-site check; each checks its token.
const TOKEN_ROUTE = p => p === '/api/sov/automation' || p.startsWith('/api/sov/runs')
  || /^\/api\/sov\/periods\/\d+\/publish$/.test(p) || p === '/api/chat/warm';

// Refuse posts from other sites before anything else reads the body.
app.use(SEC.sameOrigin({ exempt: TOKEN_ROUTE }));

// Auth middleware — skips login/logout routes
function requireAuth(req, res, next) {
  if (req.path === '/login' || req.path === '/logout' || req.path === '/api/health') return next();
  if (req.path.startsWith('/img/') || req.path.startsWith('/fonts/')) return next();
  // Reached through the company web filter's warning page (public/js/netguard.js).
  if (req.path === '/net-ok.html') return next();
  if (req.path === '/api/chat/warm') return next();
  // Share of voice runs, started by n8n. Protected by x-sov-token
  // (server/sov/automation.js), not by a login session.
  if (req.path === '/api/sov/automation' || req.path.startsWith('/api/sov/runs')
      || /^\/api\/sov\/periods\/\d+\/publish$/.test(req.path)) return next();
  if (req.session && req.session.user) return next();
  // API calls get 401, not redirect
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  res.redirect('/login');
}

app.use(requireAuth);
// Re-reads the account once a minute: deactivation, a password change and
// brand access take effect within a minute (server/security.js).
app.use(SEC.revalidate({ query, brandsForUser, loadFeatures }));
// Ask Lens questions per login, for the admin page's usage view.
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/chat/message' && req.session && req.session.user) {
    res.on('finish', () => { if (res.statusCode < 400) require('./server/ops').countUse(req.session.user, 'ask-lens-question'); });
  }
  next();
});

// Role isolation. An influencer coordinator gets exactly one page and the
// handful of API routes it needs; anything else bounces them back to it.
// Everyone else never sees that page.
const COORD_ROLE = 'influencer_coordinator';
const COORD_API = new Set([
  '/api/brands', '/api/switch-brand',
  '/api/others-say-pending', '/api/add-creative',
  '/api/campaigns', '/api/check-links',
]);
// Deny by default: a coordinator may reach their own page, the assets it
// needs, and the allowlisted APIs. Everything else bounces. Nothing here
// depends on remembering to name a new page, so adding pages elsewhere in
// the app cannot accidentally expose them to this role.
const COORD_ASSET_RE = /^\/(img|fonts)\//;
// Named individually rather than opening all of /js/, which holds the full
// dashboard code this role must never load.
const COORD_SCRIPTS = new Set(['/js/links.js']);
app.use((req, res, next) => {
  const role = req.session && req.session.role;
  const p = req.path;
  if (role !== COORD_ROLE) return next();

  // /change-password is open to every role, including this one. It is the
  // one page a coordinator must be able to reach besides their own, and a
  // forced rotation would otherwise bounce them in a loop.
  const ok = p === '/coordinator' || p === '/logout' || p === '/change-password'
    || COORD_ASSET_RE.test(p) || COORD_SCRIPTS.has(p) || COORD_API.has(p);
  if (ok) return next();
  if (p.startsWith('/api/')) return res.status(403).json({ error: 'Not permitted for this role' });
  return res.redirect('/coordinator');
});

// ---------------------------------------------------------------------
//  Per-account feature access
//
//  The UI hides the controls an account cannot use, but hiding a button
//  is not access control: anyone can call the endpoint directly. This is
//  where the decision is actually enforced, and the UI is only there so
//  people are not offered things that will fail.
//
//  Each gate names its API surface by prefix rather than by listing
//  routes, so a new endpoint added under one of these is covered the day
//  it is written instead of the day somebody remembers it exists.
//
//  A session with no features object predates this change. Those are let
//  through rather than locked out, so a deploy does not log out everyone
//  mid-session; they pick the flags up on their next sign-in.
// ---------------------------------------------------------------------
const FEATURE_GATES = [
  { flag: 'askLens',     label: 'Ask Lens',
    covers: p => p.startsWith('/api/chat/') },
  { flag: 'addCreative', label: 'Add creative',
    covers: p => p === '/api/add-creative' || p === '/api/check-links'
      || p === '/api/regenerate-description' || p === '/api/creative-links' },
  { flag: 'pretest',     label: 'Pre-tests',
    covers: p => p.startsWith('/api/pretests') || p.startsWith('/api/pretest-scores/') },
  { flag: 'sov',         label: 'Share of voice',
    covers: p => p === '/api/sov' },
  { flag: 'signoff',     label: 'Campaign sign-off',
    covers: p => p.startsWith('/api/signoffs') },
  { flag: 'repurpose',   label: 'Repurposing',
    covers: p => p.startsWith('/api/repurpose') },
  { flag: 'media',       label: 'Media Summary',
    covers: p => p.startsWith('/api/cqr-rates') },
  // Apart from the CQR rates above, Media Summary and Creators are drawn from the same creative data the
  // Creative Hub uses, so there is no endpoint of their own to refuse.
  // The page removes them, and /api/dashboard-data leaves out the
  // account-level media numbers for accounts without Media Summary.
];

app.use(async (req, res, next) => {
  let f = (req.session && req.session.features) || null;
  if (!f) return next();
  // A session signed in before the media, creators and share of voice
  // flags existed has no value for them. Read the account's flags once so
  // a change of access applies now, not only at the next sign-in.
  if ((f.sov === undefined || f.signoff === undefined || f.repurpose === undefined) && req.session.user) {
    try {
      f = req.session.features = await loadFeatures(req.session.user);
    } catch (e) {
      console.warn('[features] could not refresh flags:', e.message);
    }
  }
  for (const g of FEATURE_GATES) {
    if (f[g.flag] === false && g.covers(req.path)) {
      return res.status(403).json({ error: `${g.label} is not available on this account.` });
    }
  }
  next();
});

// Served from views/, not public/. The static handler cannot reach it, so the
// only way to this page is through this route, which is behind requireAuth
// and the role check below.
// Read at boot so the page is served from memory, but never fatally: this
// runs at module load, so an unreadable file here would stop the whole app
// from starting rather than just breaking one page.
const COORDINATOR_HTML = (() => {
  for (const p of [path.join(__dirname, 'views', 'coordinator.html'),
                   path.join(__dirname, 'coordinator.html')]) {
    try { return fs.readFileSync(p, 'utf8'); } catch (e) { /* try the next */ }
  }
  console.error('[server] coordinator.html not found in views/ or repo root — /coordinator will 503');
  return null;
})();

app.get('/coordinator', (req, res) => {
  if (req.session && req.session.user) require('./server/ops').countUse(req.session.user, 'coordinator');
  if (!COORDINATOR_HTML) {
    return res.status(503).send('Coordinator page is not installed on this deploy.');
  }
  if (!req.session || req.session.role !== COORD_ROLE) return res.redirect('/');
  res.type('html').send(COORDINATOR_HTML);
});

const LOGIN_HTML = fs.readFileSync(path.join(__dirname, 'public', 'login.html'), 'utf8');

const LOGIN_ERRORS = {
  locked: 'Too many sign-in attempts. Wait 15 minutes and try again.',
  ended: 'Your session ended. Sign in again.',
};
app.get('/login', (req, res) => {
  if (req.session && req.session.user) return res.redirect('/');
  const msg = req.query.error ? (LOGIN_ERRORS[req.query.error] || 'Incorrect username or password.') : '';
  const err = msg ? `<div class="err">${msg}</div>` : '';
  res.send(LOGIN_HTML.replace('<!-- ERROR_BLOCK -->', err));
});

function logout(req, res) {
  const done = () => { res.clearCookie('connect.sid'); res.redirect('/login'); };
  if (!req.session) return done();
  req.session.destroy(done);
}
app.get('/logout', logout);
app.post('/logout', logout);

// ---------------------------------------------------------------------
//  Changing your own password
//
//  There was no way to do this except editing the hash by hand. With 24
//  shared logins across a client and eight agencies, that made every
//  departure, every suspected leak and every routine rotation a database
//  job, and it meant the password somebody was handed on day one was
//  still their password a year later.
//
//  Served from here rather than public/, so the static handler cannot
//  reach it and the only route in is this one, behind requireAuth.
// ---------------------------------------------------------------------
const CHANGE_PW_HTML = fs.readFileSync(path.join(__dirname, 'public', 'change-password.html'), 'utf8');

const escHtml = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderChangePw(req, message) {
  const err = message ? `<div class="err">${escHtml(message)}</div>` : '';
  const shared = req.session.mustChangePassword
    ? 'This account needs a new password before you can continue.'
    : 'If several people share this login, everyone will need the new password.';
  return CHANGE_PW_HTML
    .replace('<!-- ERROR_BLOCK -->', err)
    .replace('<!-- USERNAME -->', escHtml(req.session.user || ''))
    .replace('<!-- SHARED_NOTE -->', shared);
}

app.get('/change-password', (req, res) => res.type('html').send(renderChangePw(req, null)));

app.post('/change-password', async (req, res) => {
  const user = req.session.user;
  const current = String(req.body.current || '');
  const next = String(req.body.next || '');
  const confirm = String(req.body.confirm || '');

  const fail = (m) => res.type('html').send(renderChangePw(req, m));

  const device = SEC.deviceKey(req, user);
  if (SEC.pwChangeByUser.blocked(device)) {
    return fail('Too many wrong attempts. Wait 15 minutes and try again.');
  }
  if (next !== confirm) return fail('The two new passwords do not match.');
  const problem = passwordProblem(next, user);
  if (problem) return fail(problem);
  if (next === current) return fail('The new password is the same as the current one.');

  try {
    const { rows } = await query(
      `select password_hash from app_users where username = $1 and is_active = true`, [user]);
    if (!rows.length) return res.redirect('/logout');
    if (!await bcrypt.compare(current, rows[0].password_hash)) {
      SEC.pwChangeByUser.hit(device);
      console.warn(`[change-password] wrong current password for ${user}`);
      return fail('That is not the current password.');
    }
    SEC.pwChangeByUser.reset(device);
    const hash = await bcrypt.hash(next, 12);
    const { rows: upd } = await query(
      `update app_users
          set password_hash = $2, password_changed_at = now(), must_change_password = false
        where username = $1
        returning password_changed_at`, [user, hash]);

    // The flag lives on the session too, so clear it here or the gate
    // below keeps redirecting until they sign in again.
    req.session.mustChangePassword = false;
    // This session carries the new change time, so it stays signed in;
    // every other session on this login is signed out within a minute.
    req.session.pwAt = upd[0] && upd[0].password_changed_at
      ? new Date(upd[0].password_changed_at).getTime() : 0;
    console.log(`[change-password] ${user} changed their password`);
    res.redirect('/');
  } catch (e) {
    console.error('[change-password] failed:', e.message);
    fail('Could not change the password. Try again, and tell Kabir if it keeps failing.');
  }
});

// Rules for a new password. bcrypt reads only the first 72 bytes, so
// longer ones are refused rather than silently cut.
const COMMON = new Set(['password', 'password1', 'password123', 'qwertyuiop', '1234567890',
  '12345678910', 'iloveyou12', 'welcome123', 'unilever123', 'mindshare1', 'campaignlens']);
function passwordProblem(pw, user) {
  if (pw.length < 12) return 'Use at least 12 characters.';
  if (Buffer.byteLength(pw) > 72) return 'Use 72 characters or fewer.';
  if (pw.trim() !== pw) return 'The password cannot start or end with a space.';
  const low = pw.toLowerCase();
  if (COMMON.has(low)) return 'That password is too common. Choose another.';
  if (user && low.includes(String(user).toLowerCase())) return 'The password cannot contain the username.';
  if (/^(.)\1+$/.test(pw)) return 'The password cannot be one repeated character.';
  return null;
}

// A forced change is not optional. Anyone carrying the flag goes to the
// form and stays there, including on API calls, which would otherwise let
// the dashboard keep working around it.
app.use((req, res, next) => {
  if (!req.session || !req.session.mustChangePassword) return next();
  const p = req.path;
  if (p === '/change-password' || p === '/logout' || p.startsWith('/img/') || p.startsWith('/fonts/')) return next();
  if (p.startsWith('/api/')) return res.status(403).json({ error: 'Password change required' });
  res.redirect('/change-password');
});

// The app page, with every script and stylesheet tagged with this build's
// version. The page itself is never cached; the files it names can be,
// because a new deploy names new URLs. Without this a browser could mix an
// old script with a new server and only a hard refresh would fix it.
const INDEX_HTML = (() => {
  try {
    return fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8')
      .replace(/((?:src|href)="\/(?:js|css|vendor)\/[^"?]+)"/g, `$1?v=${APP_VERSION}"`);
  } catch (e) { return null; }
})();
function sendIndex(res) {
  res.setHeader('Cache-Control', 'no-cache');
  if (INDEX_HTML) return res.type('html').send(INDEX_HTML);
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
}
app.get(['/', '/index.html'], (req, res) => sendIndex(res));

// Serve static files — only after auth middleware. A versioned URL can be
// kept for a year (private: these are behind the login, so never on a
// shared cache); anything else is checked with the server every time.
app.use((req, res, next) => {
  if (req.method === 'GET' && /^\/(js|css|vendor)\//.test(req.path)) {
    res.setHeader('Cache-Control', req.query.v ? 'private, max-age=31536000, immutable' : 'no-cache');
  }
  next();
});
app.use(express.static(path.join(__dirname, 'public'), { cacheControl: false, index: false }));

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });





// Background analysis queue (Redis). No routes of its own: add-creative
// reaches it through app.get('mediaQueue').
require('./media-queue').mountMediaQueue(app);

// Run the queue worker inside this process. At current volume a dedicated
// Render Background Worker costs $7/month and buys nothing; the downloads are
// I/O bound and never block the event loop. To split it out later, set
// RUN_WORKER_IN_PROCESS=false here and deploy a worker service with the start
// command `node worker.js` — same file, no code change.
if (String(process.env.RUN_WORKER_IN_PROCESS || 'true') !== 'false') {
  require('./worker').startWorker(ai);
}

// All Postgres-backed API routes live in routes.js
require('./routes')(app, { ai, youtubedl });
// Brainsuite pre-tests and creative scores. Its queue worker starts with the
// creative worker (worker.js), wherever that runs.
require('./server/brainsuite/routes')(app);
// Digital share of voice: shares by category, read-only.
require('./server/sov/routes')(app);
require('./server/sov/automation')(app);
// Campaign sign-off: checklists, the media head's review, approval.
require('./server/signoff/routes')(app);
// Assign agency for repurposing: requests, agency progress, Unilever approval.
require('./server/repurpose/routes')(app);
// Ask Lens chat routes
require('./server/chat/routes')(app);
// Admin: logins, access, usage and health. Admin role only.
require('./server/admin/routes')(app);

// An API path nothing answered is a 404, not the app's page.
app.all('/api/*', (req, res) => res.status(404).json({ error: 'Not found.' }));

app.get('*', (req, res) => sendIndex(res));

// Last resort: an error nothing caught is logged, never shown.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[server] unhandled:', err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err);
  if (!(err.status < 500)) require('./server/ops').logError('unhandled', err, req);
  if (res.headersSent) return;
  const status = err.status || err.statusCode || 500;
  if (req.path.startsWith('/api/')) return res.status(status).json({ error: status < 500 ? 'Bad request.' : 'Something went wrong. Try again.' });
  res.status(status).send(status < 500 ? 'Bad request.' : 'Something went wrong.');
});

const PORT = process.env.PORT || 8080;
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on port ${PORT} (version ${APP_VERSION})`);
  // One line per start on the admin page, so frequent restarts show up.
  require('./server/ops').logError('server-start', new Error(`Server started, version ${APP_VERSION}`));
});

// Render's proxy keeps connections to this server open and reuses them. Node
// closes an idle one after 5 seconds by default, so the proxy can send a
// request down a connection Node is closing at that moment, and the browser
// gets a dropped request ("Failed to fetch"). Idle connections now stay open
// longer than the proxy's, so the proxy is always the one to close them.
server.keepAliveTimeout = 120 * 1000;
server.headersTimeout = 125 * 1000;

// A promise nobody caught used to stop the whole server (Node's default),
// taking every open page down with it until Render restarted it. Now it is
// recorded on the admin page and the server carries on.
process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  console.error('[server] unhandled rejection:', err.stack ? err.stack.split('\n').slice(0, 4).join(' | ') : err.message);
  try { require('./server/ops').logError('unhandled-rejection', err); } catch (e) { /* recording is best effort */ }
});
// A thrown error nothing caught leaves the process in an unknown state, so
// it still restarts, but the reason is recorded first.
process.on('uncaughtException', (err) => {
  console.error('[server] crash:', err && err.stack ? err.stack.split('\n').slice(0, 6).join(' | ') : err);
  try { require('./server/ops').logError('crash', err); } catch (e) { /* recording is best effort */ }
  setTimeout(() => process.exit(1), 1500).unref();
});

// Render sends SIGTERM on every deploy. The queue worker runs inside this
// process, so a hard exit kills any analysis in flight and burns one of its
// retries. Stop accepting new HTTP connections first, then let worker.js's
// own handler drain the jobs it already has. Render allows ~30s before
// SIGKILL; anything still running past that is picked up as a stalled job
// and retried by the next instance rather than lost.
let shuttingDown = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] ${signal} — closing HTTP listener, draining in-flight work`);
    server.close(() => console.log('[server] HTTP listener closed'));
  });
}
