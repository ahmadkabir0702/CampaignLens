// =====================================================================
//  routes.js — Postgres-backed API for Campaign Lens
//
//  Replaces the Google Sheets endpoints in server.js. Mount with:
//      require('./routes')(app, { ai, youtubedl });
//
//  BRAND SCOPING: Express connects with a role that bypasses RLS, so
//  every data query is scoped in code. Each handler resolves the brand
//  through assertBrandAllowed() before touching data. Adding a new
//  endpoint without that call leaks another client's data.
// =====================================================================
const express = require('express');
const path = require('path');
const os = require('os');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { pool, query, brandsForUser, assertBrandAllowed } = require('./db');
const { loadFeatures, ALL_ON } = require('./server/features');
const { checkLinks } = require('./link-check');
const { checkContent } = require('./content-check');
const { buildValidation } = require('./organic-validation');
const { fatigueFor } = require('./server/fatigue');
const SEC = require('./server/security');
const { sendError, cleanName } = SEC;

// Review runs the content check; Confirm needs the same answer a moment later.
// Caching by the normalised links means each link is scraped once per add,
// not twice. Entries expire so a stale answer is never reused for long.
const CONTENT_TTL_MS = 20 * 60 * 1000;
const contentCache = new Map();
async function contentFor(links) {
  const key = JSON.stringify({ ig: links.ig || null, tt: links.tt || null, fb: links.fb || null });
  const hit = contentCache.get(key);
  if (hit && Date.now() - hit.at < CONTENT_TTL_MS) return hit.result;
  const result = await checkContent(links);
  contentCache.set(key, { at: Date.now(), result });
  if (contentCache.size > 500) contentCache.delete(contentCache.keys().next().value);
  return result;
}
// Prompt + response schema live in worker.js so the queue, the regenerate
// endpoint and the upload test page all analyse videos identically.
const { buildPrompt, normaliseTimeline, RESPONSE_SCHEMA } = require('./worker');
// Gemini model. Google retires these on their own schedule — 2.5-flash was
// pulled for new users — so it is an env var, changeable without a deploy.
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.6-flash';

// Max characters of the optional description that get folded into the
// creative_id. Kept short because the id is typed by hand into ad names.
const DESCRIPTION_MAX = 20;


module.exports = function mountRoutes(app, deps = {}) {
  // Any successful write through the API may change what the dashboard
  // shows, so the cached payload goes. Cheaper than naming every route that
  // writes, and it cannot miss one added later. The few posts that only
  // read are named, because a brand switch or an Ask Lens question used to
  // throw away every brand's build and make the next page wait on a new one.
  const READ_ONLY_POSTS = p => p === '/switch-brand' || p === '/check-links' || p.startsWith('/chat/');
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET' && !READ_ONLY_POSTS(req.path)) {
      res.on('finish', () => {
        if (res.statusCode < 400) require('./creatives').invalidatePayload();
      });
    }
    next();
  });
  const { ai, youtubedl } = deps;

  // Unilever and Mindshare staff, and the admin. Agencies, the influencer
  // coordinator and the media head (read-only) are not.
  const canManage = (req) => {
    const s = req.session || {};
    if (s.role === 'admin') return true;
    if (s.role === 'media_head' || s.role === 'influencer_coordinator') return false;
    return s.org === 'unilever' || s.org === 'mindshare';
  };
  const notPermitted = (res) => res.status(403).json({ error: 'Not permitted for this account.' });

  // Resolve which brand this request is for: explicit ?brand=, else the
  // session's active brand, else their first allowed brand.
  function resolveBrand(req) {
    const requested = req.query.brand || req.body?.brand_id || req.session.activeBrand;
    const brand = requested || (req.session.brands || [])[0];
    return assertBrandAllowed(req.session, brand);
  }

  // -------------------------------------------------------------------
  //  LOGIN — reads app_users instead of USER_* environment variables
  // -------------------------------------------------------------------
  app.post('/login', async (req, res) => {
    const username = String(req.body.username || '').trim().slice(0, 100);
    // Passwords are compared as typed. Older accounts were set while the
    // form trimmed them, so a trimmed match is still accepted below.
    const password = String(req.body.password || '').slice(0, 200);
    const ip = req.ip || 'unknown';
    const key = username.toLowerCase();
    const device = SEC.deviceKey(req, key);

    // Too many wrong passwords from this browser, on this login or from
    // this address: wait, whatever was typed this time (server/security.js).
    if (SEC.loginByDevice.blocked(device) || SEC.loginByUser.blocked(key) || SEC.loginByIp.blocked(ip)) {
      console.warn(`[login] attempt blocked for ${key || '(blank)'} from ${ip}`);
      return res.redirect('/login?error=locked');
    }

    try {
      const { rows } = await query(
        `select username, password_hash, role, must_change_password, password_changed_at, org
           from app_users
          where username = $1 and is_active = true`,
        [username]
      );

      // Compare even when the user is missing, so a wrong username and a
      // wrong password take the same time and cannot be told apart.
      const hash = rows.length ? rows[0].password_hash
                               : '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidiu';
      let ok = await bcrypt.compare(password, hash);
      if (!ok && password.trim() !== password) ok = await bcrypt.compare(password.trim(), hash);
      if (!rows.length || !ok) {
        SEC.loginByDevice.hit(device);
        SEC.loginByUser.hit(key);
        SEC.loginByIp.hit(ip);
        console.warn(`[login] failed for ${key || '(blank)'} from ${ip}`);
        return res.redirect('/login?error=1');
      }
      const user = rows[0].username;

      const access = await brandsForUser(user);
      if (!access || !access.brands.length) {
        console.warn(`[login] ${user} authenticated but has no brands assigned`);
        return res.redirect('/login?error=2');
      }
      const features = await loadFeatures(user);

      // A new session id at sign-in, so an id planted before login is
      // worth nothing after it.
      req.session.regenerate(err => {
        if (err) { console.error('[login] session regenerate:', err.message); return res.redirect('/login?error=1'); }
        // Only this browser's count is cleared. The login's own count stays,
        // so a correct sign-in by a colleague does not reset an attack.
        SEC.loginByDevice.reset(device);
        const s = req.session;
        s.user = user;
        s.brands = access.brands;
        s.isInternal = access.isInternal;
        s.role = rows[0].role || null;
        s.org = rows[0].org || null;
        s.features = features;
        s.activeBrand = access.brands[0];
        s.mustChangePassword = rows[0].must_change_password === true;
        s.authAt = Date.now();
        s.checkedAt = Date.now();
        s.pwAt = rows[0].password_changed_at ? new Date(rows[0].password_changed_at).getTime() : 0;

        // Not awaited: a slow write here should not stop someone signing in.
        query(`update app_users set last_login_at = now() where username = $1`, [user])
          .catch(e => console.warn('[login] last_login_at not recorded:', e.message));
        console.log(`[login] ${user} signed in from ${ip}`);

        s.save(err2 => {
          if (err2) { console.error('[login] session save:', err2.message); return res.redirect('/login?error=1'); }
          if (s.mustChangePassword) return res.redirect('/change-password');
          res.redirect(s.role === 'influencer_coordinator' ? '/coordinator' : '/');
        });
      });
    } catch (err) {
      console.error('[login] failed:', err.message);
      res.redirect('/login?error=1');
    }
  });

  // -------------------------------------------------------------------
  //  Campaigns. Real rows, so a campaign can exist before any creative
  //  uses it and every form can pick from a list instead of free text.
  // -------------------------------------------------------------------
  app.get('/api/campaigns', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      // id is needed so creators can be scoped to a campaign. Legacy campaign
      // names that only exist on creatives come back with a null id and simply
      // have no creators assigned.
      const { rows } = await query(
        `select c.id, c.name from campaigns c
          where c.brand_id = $1 and c.is_active = true
         union
         select null::bigint as id, x.campaign as name
           from (select distinct campaign from creatives
                  where brand_id = $1 and campaign is not null and campaign <> '') x
          where not exists (select 1 from campaigns c2
                             where c2.brand_id = $1 and c2.name = x.campaign)
         order by name`,
        [brand]
      );
      res.json(rows);
    } catch (err) {
      sendError(res, 'api', err);
    }
  });

  // Which optional columns campaigns has (038 adds who created it and when).
  let campaignCols = null;
  async function campaignHas(col) {
    if (!campaignCols) {
      const { rows } = await query(
        `select column_name from information_schema.columns
          where table_schema = current_schema() and table_name = 'campaigns'`);
      campaignCols = new Set(rows.map(r => r.column_name));
    }
    return campaignCols.has(col);
  }
  const httpErr = (status, message) => Object.assign(new Error(message), { status });

  // Add a campaign to a brand. Unilever, Mindshare and the admin.
  // A name that already exists in any capitalisation is reused (and shown
  // again if it was hidden), so the list does not fill with near-copies.
  app.post('/api/campaigns', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      if (!canManage(req)) return notPermitted(res);
      const name = cleanName(req.body.name, { label: 'Campaign name' });
      const { rows: same } = await query(
        `select id, name, is_active from campaigns where brand_id = $1 and lower(name) = lower($2)`, [brand, name]);
      if (same.length) {
        if (same[0].is_active === false) await query(`update campaigns set is_active = true where id = $1`, [same[0].id]);
        return res.json({ success: true, id: same[0].id, name: same[0].name, existed: true });
      }
      // A name only creatives carry (from before the campaigns list) is
      // adopted with the spelling already in use.
      const { rows: used } = await query(
        `select campaign from creatives where brand_id = $1 and lower(campaign) = lower($2) limit 1`, [brand, name]);
      const finalName = used.length ? used[0].campaign : name;
      const withBy = await campaignHas('created_by');
      const { rows } = await query(
        withBy
          ? `insert into campaigns (brand_id, name, created_by) values ($1, $2, $3) returning id`
          : `insert into campaigns (brand_id, name) values ($1, $2) returning id`,
        withBy ? [brand, finalName, req.session.user] : [brand, finalName]);
      console.log(`[campaigns] ${req.session.user} added "${finalName}" to ${brand}`);
      res.json({ success: true, id: rows[0].id, name: finalName });
    } catch (err) {
      sendError(res, 'campaigns', err);
    }
  });

  // The brand's campaigns for the Campaigns window: each with how many
  // creatives use it, whether it is hidden, and who added it.
  app.get('/api/campaigns/manage', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      if (!canManage(req)) return notPermitted(res);
      const by = await campaignHas('created_by'), at = await campaignHas('created_at');
      const { rows } = await query(
        `with used as (
           select campaign as name, count(*)::int as creatives
             from creatives where brand_id = $1 and campaign is not null and campaign <> ''
            group by campaign)
         select c.id, c.name, c.is_active is not false as is_active,
                coalesce(u.creatives, 0) as creatives,
                ${by ? 'c.created_by' : 'null::text as created_by'},
                ${at ? 'c.created_at' : 'null::timestamptz as created_at'},
                (select count(*)::int from sign_offs s where s.campaign_id = c.id and s.status = 'approved') as signed_off
           from campaigns c left join used u on u.name = c.name
          where c.brand_id = $1
         union all
         select null, u.name, true, u.creatives, null, null, 0
           from used u
          where not exists (select 1 from campaigns c where c.brand_id = $1 and c.name = u.name)
         order by 3 desc, 2`, [brand]);
      res.json({ brand, campaigns: rows });
    } catch (err) {
      if (err.code === '42P01') {
        // sign_offs missing (035 not run): same list without the sign-off count.
        try {
          const brand = resolveBrand(req);
          const { rows } = await query(
            `select c.id, c.name, c.is_active is not false as is_active, 0 as creatives,
                    null as created_by, null as created_at, 0 as signed_off
               from campaigns c where c.brand_id = $1 order by 3 desc, 2`, [brand]);
          return res.json({ brand, campaigns: rows });
        } catch (e) { return sendError(res, 'campaigns', e); }
      }
      sendError(res, 'campaigns', err);
    }
  });

  // Rename a campaign, or put one that was taken out of the pickers back.
  // Campaigns are not hidden from the app: a hidden campaign with creatives
  // would still show in some pickers and not others. A mistaken one is
  // deleted instead (below), which is only allowed while nothing uses it.
  // A rename carries over to every creative and sign-off that uses the old
  // name, in one transaction, so nothing is left under the old spelling.
  app.put('/api/campaigns/:id', async (req, res) => {
    let brand;
    try { brand = resolveBrand(req); } catch (err) { return sendError(res, 'campaigns', err); }
    if (!canManage(req)) return notPermitted(res);
    const client = await pool.connect();
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw httpErr(400, 'Not a campaign.');
      await client.query('begin');
      const { rows } = await client.query(
        `select id, name from campaigns where id = $1 and brand_id = $2 for update`, [id, brand]);
      if (!rows.length) throw httpErr(404, 'Campaign not found for this brand.');
      const old = rows[0].name;
      let name = old;
      if (req.body.name !== undefined) {
        name = cleanName(req.body.name, { label: 'Campaign name' });
        if (name !== old) {
          const { rows: clash } = await client.query(
            `select 1 from campaigns where brand_id = $1 and lower(name) = lower($2) and id <> $3`, [brand, name, id]);
          if (clash.length) throw httpErr(409, 'Another campaign already has that name.');
          await client.query(`update campaigns set name = $2 where id = $1`, [id, name]);
          await client.query(`update creatives set campaign = $3 where brand_id = $1 and campaign = $2`, [brand, old, name]);
          await client.query(`savepoint so`);
          try {
            await client.query(
              `update sign_offs set campaign_name = $3
                where brand_id = $1 and (campaign_id = $4 or campaign_name = $2)`, [brand, old, name, id]);
          } catch (e) {
            if (e.code !== '42P01' && e.code !== '42703') throw e;
            await client.query(`rollback to savepoint so`);
          }
        }
      }
      if (req.body.is_active === true) {
        await client.query(`update campaigns set is_active = true where id = $1`, [id]);
      }
      await client.query('commit');
      console.log(`[campaigns] ${req.session.user} changed "${old}" in ${brand}`
        + (name !== old ? ` to "${name}"` : '') + (req.body.is_active !== undefined ? (req.body.is_active ? ', shown' : ', hidden') : ''));
      res.json({ success: true, id, name });
    } catch (err) {
      try { await client.query('rollback'); } catch (e) { /* not in a transaction */ }
      sendError(res, 'campaigns', err);
    } finally {
      client.release();
    }
  });

  // Delete a campaign added by mistake (a typo, a duplicate). Only while
  // no creative and no sign-off uses it, so nothing can lose its campaign.
  app.delete('/api/campaigns/:id', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      if (!canManage(req)) return notPermitted(res);
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) throw httpErr(400, 'Not a campaign.');
      const { rows } = await query(`select name from campaigns where id = $1 and brand_id = $2`, [id, brand]);
      if (!rows.length) throw httpErr(404, 'Campaign not found for this brand.');
      const name = rows[0].name;
      const { rows: used } = await query(
        `select count(*)::int as n from creatives where brand_id = $1 and campaign = $2`, [brand, name]);
      if (used[0].n) throw httpErr(409, `It has ${used[0].n} creative${used[0].n === 1 ? '' : 's'}, so it cannot be deleted. Rename it instead.`);
      try {
        const { rows: so } = await query(
          `select count(*)::int as n from sign_offs where campaign_id = $1 or (brand_id = $2 and campaign_name = $3)`, [id, brand, name]);
        if (so[0].n) throw httpErr(409, 'It has a sign-off checklist, so it cannot be deleted.');
      } catch (e) { if (e.status) throw e; if (e.code !== '42P01' && e.code !== '42703') throw e; }
      await query(`delete from campaigns where id = $1`, [id]);
      console.log(`[campaigns] ${req.session.user} deleted "${name}" from ${brand}`);
      res.json({ success: true });
    } catch (err) { sendError(res, 'campaigns', err); }
  });

  // -------------------------------------------------------------------
  //  Creators
  //  A creator is a real row rather than free text on a creative, so the
  //  same person can be assigned to several campaigns and still roll up to
  //  one set of overall numbers.
  // -------------------------------------------------------------------

  // Creators assigned to a campaign, for the coordinator's picker.
  // Without campaign_id it returns every active creator, which is what the
  // admin list needs.
  app.get('/api/creators', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      const campaignId = req.query.campaign_id;
      // Creators are shared across brands. Only staff see the whole list;
      // anyone else only a campaign of a brand they can see.
      if (!campaignId && !canManage(req)) return notPermitted(res);
      if (campaignId) {
        const { rows: own } = await query(
          'select 1 from campaigns where id = $1 and brand_id = $2', [campaignId, brand]);
        if (!own.length) return res.status(404).json({ error: 'Campaign not found for this brand.' });
      }
      const params = [];
      let sql = `select c.id, c.name,
                        coalesce(json_agg(json_build_object(
                          'platform', p.platform, 'handle', p.handle, 'url', p.profile_url)
                        ) filter (where p.platform is not null), '[]') as profiles
                   from creators c
                   left join creator_profiles p on p.creator_id = c.id`;
      if (campaignId) {
        params.push(campaignId);
        sql += `\n  join campaign_creators cc on cc.creator_id = c.id and cc.campaign_id = $1`;
      }
      sql += `\n where c.is_active = true
                group by c.id, c.name
                order by c.name`;
      const { rows } = await query(sql, params);
      res.json(rows);
    } catch (err) {
      sendError(res, 'api', err);
    }
  });

  // Create or update a creator and their platform profiles.
  app.post('/api/creators', async (req, res) => {
    try {
      resolveBrand(req);
      if (!canManage(req)) return notPermitted(res);
      const name = cleanName(req.body.name, { label: 'Creator name' });

      const { rows } = await query(
        `insert into creators (name) values ($1)
         on conflict (lower(name)) do update set is_active = true
         returning id`, [name]);
      const id = rows[0].id;

      // profiles: [{ platform, handle, url }]
      for (const p of (req.body.profiles || [])) {
        if (!p || !['ig','fb','tt','yt','other'].includes(p.platform)) continue;
        if (p.url && !/^https:\/\//i.test(String(p.url))) continue;
        p.handle = p.handle ? String(p.handle).slice(0, 100) : null;
        p.url = p.url ? String(p.url).slice(0, 500) : null;
        await query(
          `insert into creator_profiles (creator_id, platform, handle, profile_url)
           values ($1,$2,$3,$4)
           on conflict (creator_id, platform) do update
             set handle = excluded.handle, profile_url = excluded.profile_url`,
          [id, p.platform, p.handle || null, p.url || null]);
      }
      res.json({ success: true, id, name });
    } catch (err) {
      sendError(res, 'api', err);
    }
  });

  // Assign or unassign creators on a campaign.
  app.post('/api/campaign-creators', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      if (!canManage(req)) return notPermitted(res);
      const { campaign_id, creator_ids, remove } = req.body;
      if (!campaign_id) return res.status(400).json({ error: 'campaign_id is required.' });

      // the campaign must belong to a brand this user can see
      const { rows: own } = await query(
        'select 1 from campaigns where id = $1 and brand_id = $2', [campaign_id, brand]);
      if (!own.length) return res.status(403).json({ error: 'Campaign not found for this brand.' });

      const ids = [].concat(creator_ids || []).filter(Boolean);
      if (!ids.length) return res.status(400).json({ error: 'creator_ids is required.' });

      if (remove) {
        await query(
          'delete from campaign_creators where campaign_id = $1 and creator_id = any($2::bigint[])',
          [campaign_id, ids]);
      } else {
        await query(
          `insert into campaign_creators (campaign_id, creator_id)
           select $1, unnest($2::bigint[])
           on conflict do nothing`, [campaign_id, ids]);
      }
      res.json({ success: true, count: ids.length });
    } catch (err) {
      sendError(res, 'api', err);
    }
  });

  // -------------------------------------------------------------------
  //  Which brands can this user see, and which is active
  // -------------------------------------------------------------------
app.get('/api/brands', async (req, res) => {
    try {
      const [b, a] = await Promise.all([
        query(`select brand_id, name from brands
                where brand_id = any($1) and is_active = true order by name`,
              [req.session.brands || []]),
        query(`select agency_id, name from agencies
                where is_active = true order by name`)
      ]);
      const u = await query(
        `select display_name from app_users where username = $1`,
        [req.session.user]
      );
      res.json({
        brands: b.rows,
        active: req.session.activeBrand,
        isInternal: !!req.session.isInternal,
        agencies: a.rows,
        user: { username: req.session.user,
                displayName: u.rows[0]?.display_name || req.session.user,
                role: req.session.role || null },
        // What this account may use. The server refuses these endpoints
        // regardless; this is so the UI does not offer a button that
        // would only return 403.
        // admin and manageCampaigns are not account flags: they follow the
        // role and side, and their routes check them again.
        features: { ...(req.session.features || ALL_ON), admin: req.session.role === 'admin',
                    manageCampaigns: canManage(req) }
      });
    } catch (err) {
      sendError(res, 'api', err);
    }
  });

  app.post('/api/switch-brand', (req, res) => {
    try {
      const brand = assertBrandAllowed(req.session, req.body.brand_id);
      req.session.activeBrand = brand;
      req.session.save(() => res.json({ success: true, active: brand }));
    } catch (err) {
      res.status(403).json({ error: err.message });
    }
  });

  // Campaign sign-off lives in server/signoff/routes.js (mounted in server.js).

  // -------------------------------------------------------------------
  //  DASHBOARD DATA
  //
  //  The browser no longer downloads a brand's creatives up front. The
  //  page gets the brand, campaigns, account numbers and the Creative
  //  Hub's dropdown options here; the hub then asks /api/creatives for one
  //  filtered, sorted page at a time (docs/scaling.md).
  // -------------------------------------------------------------------
  const C = require('./creatives');

  const fail = (tag, res, err) => sendError(res, tag, err);

  // Serialised here rather than by res.json, so the size can be recorded.
  const sendJson = (res, brand, body) => {
    const s = JSON.stringify(body);
    C.notePayloadSent(brand, Buffer.byteLength(s));
    res.type('json').send(s);
  };

  app.get('/api/dashboard-data', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      // ?lite=1 is the current page. Without it the whole list still comes
      // back, so a tab left open across a deploy keeps working until it
      // reloads.
      const lite = req.query.lite === '1';
      const payload = lite ? await C.pageMeta(brand) : await C.listPayload(brand);
      // Account-level media numbers (spend, reach, KPIs) feed only the
      // Media Summary. An account without it does not receive them.
      const f = req.session.features;
      if (f && f.media === false) payload.account = [];
      sendJson(res, brand, payload);
    } catch (err) { fail('dashboard-data', res, err); }
  });

  // One page of the Creative Hub: filters, search and sort as query
  // parameters, and offset/limit for the page. See hubPage in creatives.js.
  app.get('/api/creatives', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      res.json(await C.hubPage(brand, req.query));
    } catch (err) { fail('creatives', res, err); }
  });

  // Every creative, slim, for Media Summary and Creators, which still work
  // their figures out in the browser. Fetched only when one is opened.
  app.get('/api/creatives/library', async (req, res) => {
    try {
      const f = req.session.features;
      if (f && f.media === false && f.creators === false) {
        return res.status(403).json({ error: 'Media Summary and Creators are not available on this account.' });
      }
      const brand = resolveBrand(req);
      sendJson(res, brand, { creatives: await C.libraryPayload(brand) });
    } catch (err) { fail('creatives-library', res, err); }
  });

  // Ids only, for the add form's "repurposed from" picker.
  app.get('/api/creatives/ids', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      res.json({ ids: await C.creativeIds(brand) });
    } catch (err) { fail('creatives-ids', res, err); }
  });

  // How big each brand's build is getting. Admin only; the same figures
  // go to the server log on every build.
  app.get('/api/payload-stats', (req, res) => {
    if (req.session.role !== 'admin') return res.status(403).json({ error: 'Not permitted for this role' });
    res.json({ brands: C.payloadStats() });
  });

  // The fields only the creative panel reads, and each creative's lineage,
  // for one or more creatives: /api/creative-details?ids=A,B.
  app.get('/api/creative-details', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      const ids = String(req.query.ids || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 200);
      if (!ids.length) return res.status(400).json({ error: 'No creative ids given.' });
      res.json({ details: await C.creativeDetails(brand, ids) });
    } catch (err) { fail('creative-details', res, err); }
  });

  // -------------------------------------------------------------------
  //  ADD CREATIVE — writes to `creatives`, then Gemini fills the rest
  // -------------------------------------------------------------------
  // Who is adding this, and where their notification should go. Falls back to
  // the username alone when the account has no address on file; the fixed
  // NOTIFY_TO list still receives everything either way.
  async function resolveAdder(req) {
    const username = (req.session && req.session.user) || null;
    if (!username) return { username: null, displayName: null, email: null };
    try {
      const { rows } = await query(
        'select display_name, email from app_users where username = $1', [username]);
      return {
        username,
        displayName: (rows[0] && rows[0].display_name) || username,
        email: (rows[0] && rows[0].email) || null,
      };
    } catch (err) {
      console.error('[add-creative] could not resolve adder:', err.message);
      return { username, displayName: username, email: null };
    }
  }

  // Inline feedback for the add forms. Same rules add-creative enforces, so
  // what the form shows as valid is exactly what the server will accept.
  app.post('/api/check-links', async (req, res) => {
    try {
      const { ig, fb, tt, source, format } = req.body || {};
      // The form sends what it currently has selected: who posted it, and
      // whether it is a video or a photo or carousel, which decides the
      // link shapes that fit.
      const result = await checkLinks(app, query, { ig, fb, tt }, { source, format });
      // Only worth comparing videos once every link is individually valid.
      if (result.ok) result.content = await contentFor(result.links);
      return res.json(result);
    } catch (err) {
      console.error('[check-links]', err.message);
      return res.status(500).json({ error: 'Could not check links. Try again.' });
    }
  });

 app.post('/api/add-creative', async (req, res) => {
    const adder = await resolveAdder(req);
    // date is no longer taken from the form. The real post date comes from the
    // platform on first sync; until then the row gets today as a placeholder.
    const { campaign, type, repurposed, originalId, creator, creator_id, description } = req.body;
    // What the person said the post is. Decides which links are accepted.
    // Optional, so a form loaded before this change still works.
    const FORMATS = { video: 'Video', photo: 'Photo', carousel: 'Carousel' };
    const format = FORMATS[String(req.body.format || '').toLowerCase()] ? String(req.body.format).toLowerCase() : null;
    // Others Say covers briefed creator content and posts by the public.
    // They are judged and acted on differently, so which one is recorded.
    const source = req.body.source || null;
    // Brand Say content built around a creator. Not Others Say: the brand
    // briefed, shot and published it, so it is brand content that happens
    // to be fronted by a creator.
    const creatorLed = req.body.creator_led === true || req.body.creator_led === 'true';
    const date = null;
    let ig, fb, tt;
    let brand;
    try { brand = resolveBrand(req); }
    catch (err) { return res.status(403).json({ error: err.message }); }

    if (!['Brand Say', 'Others Say'].includes(type)) {
      return res.status(400).json({ error: 'Invalid Type selected.' });
    }
    if (type === 'Others Say' && !['creator', 'community'].includes(source)) {
      return res.status(400).json({ error: 'Choose whether this is creator or community content.' });
    }
    // Brand Say has no sub-type, so a stray value is dropped rather than stored.
    const sourceValue = type === 'Others Say' ? source : null;
    // Null on Others Say: there the creator made it, so the flag says nothing.
    const creatorLedValue = type === 'Brand Say' ? creatorLed : null;
    if (!campaign) return res.status(400).json({ error: 'Campaign is required.' });
    // Free text from the form is checked here too; the browser check can be
    // skipped. A campaign name is shown across the app, so no markup in it.
    let campaignName, creatorName;
    try {
      campaignName = cleanName(campaign, { label: 'Campaign' });
      creatorName = creator ? cleanName(creator, { label: 'Creator', max: 200 }) : null;
    } catch (e) { return res.status(400).json({ error: e.message }); }
    if (description && String(description).length > 200) {
      return res.status(400).json({ error: 'Description must be 200 characters or fewer.' });
    }
    if (originalId) {
      if (!/^[A-Za-z0-9_.-]{1,80}$/.test(String(originalId))) {
        return res.status(400).json({ error: 'Original creative id is not valid.' });
      }
      const { rows: orig } = await query(
        'select 1 from creatives where creative_id = $1 and brand_id = $2', [originalId, brand]);
      if (!orig.length) return res.status(400).json({ error: 'The original creative was not found for this brand.' });
    }

    // Links are checked here as well as in the browser. The browser check is
    // a convenience; this is the one that counts, since it cannot be skipped.
    // Every link is normalised, so what gets stored is always parseable by the
    // matchers, and short TikTok links are resolved to carry the video id.
    let normalised;
    let contentType = 'Video';
    try {
      const lc = await checkLinks(app, query, { ig: req.body.ig, fb: req.body.fb, tt: req.body.tt },
        { source: sourceValue, format });
      if (!lc.ok) {
        const fieldErrors = {};
        for (const [k, v] of Object.entries(lc.fields)) if (!v.ok) fieldErrors[k] = v.error;
        return res.status(400).json({ error: 'Fix the highlighted links.', fieldErrors });
      }
      normalised = lc.links;
      ig = normalised.ig || null; fb = normalised.fb || null; tt = normalised.tt || null;
      // A first guess only. Whether the post is a video, a single image or a
      // carousel is settled by the worker when it fetches the post, since an
      // Instagram /p/ link or a Facebook post can be any of them.
      if (format) contentType = FORMATS[format];
      else if (Object.values(lc.fields).some(f => f && f.kind === 'photo')) contentType = 'Photo';
    } catch (err) {
      console.error('[add-creative] link check failed:', err.message);
      return res.status(500).json({ error: 'Could not verify the links. Try again.' });
    }

    // Are the links the same video? Duration first, caption second.
    // A clear mismatch is a warning the person must confirm, not a block:
    // creators sometimes post a different edit per platform on purpose.
    const content = await contentFor({ ig, fb, tt });
    if (content.verdict === 'different' && !req.body.content_confirmed) {
      return res.status(409).json({
        error: 'These links look like different posts.',
        contentWarning: content.warning, content });
    }
    // Overriding a mismatch lets the creative in, but it is not treated as
    // proof the links are one video, so it never joins creators.
    const linkVerdict = content.verdict === 'different' ? 'different_confirmed' : content.verdict;

    // The creative_id is typed by hand into ad names after the pipe, so it has
    // to be short and readable. A description gives BRAND_BS_SHANUDRIE0042
    // instead of BRAND_BS_0042; either way the trailing number keeps it unique.
    const typeCode = type === 'Brand Say' ? 'BS' : 'OS';
    const prefix = `${brand.toUpperCase()}_${typeCode}`;

    const slug = String(description || '')
      .toUpperCase()
      .replace(/&/g, 'AND')
      .replace(/[^A-Z0-9]+/g, '')
      .slice(0, DESCRIPTION_MAX);

    // Uniqueness has to cover two cases. A row that already exists is the
    // obvious one. The subtle one: the row is not written until the analysis
    // finishes minutes later, so two adds with the same description would
    // both pass a table-only check, and the worker's insert is an upsert —
    // the second would silently overwrite the first. In-flight jobs are
    // therefore checked too.
    const pendingIds = new Set();
    try {
      const q = app.get('mediaQueue');
      if (q && typeof q.getJobs === 'function') {
        // Bounded: if Redis is unreachable this gives up after 5 seconds
        // instead of holding the request open.
        const jobs = await Promise.race([
          q.getJobs(['waiting', 'active', 'delayed', 'paused']),
          new Promise((_, rej) => setTimeout(() => rej(new Error('queue did not answer in 5s')), 5000)),
        ]);
        for (const j of jobs) {
          const id = j && j.data && j.data.creativeId;
          if (id) pendingIds.add(id);
        }
      }
    } catch (e) {
      console.error('[add-creative] could not read pending job ids:', e.message);
    }

    const isTaken = async (id) => {
      if (pendingIds.has(id)) return true;
      const { rows } = await query('select 1 from creatives where creative_id = $1', [id]);
      return rows.length > 0;
    };

    // Every id ends in a per-brand number, attached with NO separator:
    //   PONDS_BS_SHANUDRIE6SEC0042   or   PONDS_OS_0043
    //
    // Two reasons, both about the paid matchers. They find the creative in an
    // ad name with /[A-Z0-9]+_(?:BS|OS)_[A-Z0-9]+/, and that last part stops at
    // the first underscore. The old clash suffix was _M3K9ZQ, so a clashed id
    // was read back as the ORIGINAL creative and its spend booked against it.
    // No underscore means the matcher always reads the whole id.
    //
    // The number comes from an atomic counter, so uniqueness no longer depends
    // on checking the table first: two people adding the same description at
    // the same moment still get different numbers.
    const nextNumber = async () => {
      const { rows } = await query(
        `insert into creative_id_counters (brand_id, last_n) values ($1, 1)
         on conflict (brand_id) do update
           set last_n = creative_id_counters.last_n + 1
         returning last_n`, [brand]);
      return String(rows[0].last_n).padStart(4, '0');
    };
    const buildId = (n) => `${prefix}_${slug}${n}`;

    let creativeId;
    try {
      creativeId = buildId(await nextNumber());
      // Backstop only. An old id can still collide in rare cases, such as an
      // old description ending in four digits (PROMO2024 vs PROMO + 2024).
      for (let i = 0; i < 6 && await isTaken(creativeId); i++) {
        creativeId = buildId(await nextNumber());
      }
    } catch (err) {
      console.error('[add-creative] could not allocate id:', err.message);
      return res.status(500).json({ error: 'Could not create an id for this creative. Try again.' });
    }

    // Record whether the links were proven to be one video. Creator matching
    // reads this: handles on one creative are only joined as the same person
    // when the verdict is 'same', so a wrong link cannot merge two creators.
    try {
      await query(
        `insert into creative_link_checks (creative_id, verdict, analysed_platform, details)
         values ($1, $2, $3, $4)
         on conflict (creative_id) do update
           set verdict = excluded.verdict, analysed_platform = excluded.analysed_platform,
               details = excluded.details, checked_at = now()`,
        [creativeId, linkVerdict, content.analysed || null, JSON.stringify(content)]);
    } catch (err) {
      // Never block an add over bookkeeping. The creative just will not be
      // used as evidence for joining creators.
      console.error('[add-creative] could not record link check:', err.message);
    }

    const videoLink = ig || tt || fb;
    const queue = app.get('mediaQueue');

    // Nothing is written until the analysis succeeds. The row is created by
    // the worker, so a failed job leaves no half-populated creative behind.
    // The id is returned now regardless, because it goes into the ad name.
    if (videoLink && queue) {
      try {
        const job = await queue.add(
          'process-creative',
          {
            creativeId, brand, campaign: campaignName, type, date: date || null,
            repurposed: repurposed === 'Yes', originalId: originalId || null,
            ig: ig || null, fb: fb || null, tt: tt || null,
            source: sourceValue,
            creatorLed: creatorLedValue,
            creator: creatorName,
            creatorId: creator_id || null,
            contentType,
            format,
            mediaUrl: videoLink,
            platform: videoLink.includes('instagram.com') ? 'instagram'
                    : videoLink.includes('tiktok.com') ? 'tiktok' : 'facebook',
            // req.session.user is the username string, not an object — the
            // previous .username read here was always undefined, which is why
            // "Added by" never appeared in the notification.
            addedBy: adder.username,
            addedByName: adder.displayName,
            addedByEmail: adder.email,
          },
          // 60s base gives roughly 1, 2 and 4 minute gaps. The previous 15s
          // base retried inside 105 seconds, which was not long enough to ride
          // out a Gemini-side hiccup: all three attempts failed and the same
          // video then processed fine on a manual retry minutes later.
          { attempts: 3, backoff: { type: 'exponential', delay: 60000 },
            removeOnComplete: 100, removeOnFail: 500 }
        );
        // The id is deliberately not returned here. It only becomes real when
        // the row is written, so it is delivered by email after the analysis
        // succeeds — no id floating around for a creative that may never exist.
        return res.status(202).json({
          success: true, queued: true, jobId: job.id,
          message: 'Queued for analysis. The creative ID will be emailed once processing finishes.'
        });
      } catch (err) {
        console.error('[add-creative] enqueue failed:', err.message);
        return res.status(500).json({ error: 'Could not queue the creative. Try again.' });
      }
    }

    // No link, or no queue configured: write the row directly. There is no
    // analysis to wait for in the first case, and no worker in the second.
    try {
      await query(
        `insert into creatives
           (creative_id, brand_id, date, campaign, type, is_repurposed,
            original_creative_id, content_type, ig_link, fb_link, tt_link,
            creator_profile, creator_id, source, creator_led)
         values ($1,$2,coalesce($3::date, current_date),$4,$5,$6,$7,$15,$8,$9,$10,$11,$12,$13,$14)`,
        [creativeId, brand, date || null, campaignName, type, repurposed === 'Yes',
         originalId || null, ig || null, fb || null, tt || null,
         creatorName, creator_id || null, sourceValue, creatorLedValue, contentType]
      );
      return res.json({
        success: true, creativeId, queued: false,
        message: videoLink ? 'Added without analysis (no worker configured).' : 'Added.'
      });
    } catch (err) {
      return sendError(res, 'add-creative', err);
    }
  });

  // ---------------------------------------------------------------------
  //  How a queued creative is getting on, for the Activity panel. Only the
  //  person's own brands, and only the step and the outcome: never the
  //  links, the worker's error text or anyone else's jobs.
  // ---------------------------------------------------------------------
  const ADD_STEPS = { resolving: 'Reading the post', downloading: 'Downloading the video', 'reading slides': 'Reading the slides',
    analysing: 'Analysing the content', saving: 'Saving the creative', scoring: 'Sending it for its Pre-test Score' };
  app.get('/api/add-creative/jobs/:id', async (req, res) => {
    try {
      const queue = app.get('mediaQueue');
      if (!queue) return res.status(404).json({ error: 'No queue on this server.' });
      const job = await queue.getJob(String(req.params.id));
      if (!job || !job.data) return res.json({ state: 'gone' });
      assertBrandAllowed(req.session, job.data.brand);
      const state = await job.getState();
      const prog = job.progress && typeof job.progress === 'object' ? job.progress : {};
      const attempts = (job.opts && job.opts.attempts) || 1;
      res.json({
        state,                                    // waiting | active | delayed | completed | failed
        step: state === 'completed' ? 'Added' : state === 'failed' ? 'Could not be added'
          : state === 'delayed' ? 'Trying again shortly' : state === 'waiting' ? 'Waiting its turn'
          : ADD_STEPS[prog.step] || 'Working on it',
        pct: state === 'completed' ? 100 : Number(prog.pct) || (state === 'active' ? 5 : 0),
        attempt: Math.min((job.attemptsMade || 0) + (state === 'active' ? 1 : 0), attempts), attempts,
        // The id is only real once the row is written, so it is given only then.
        creativeId: state === 'completed' ? job.data.creativeId : null,
        brand: job.data.brand,
      });
    } catch (err) {
      return sendError(res, 'add-creative job', err);
    }
  });

  // ---------------------------------------------------------------------
  //  Add or fix a creative's links after it was added
  //
  //  A post often goes up on Instagram first and TikTok or Facebook a day
  //  or two later, or a link was simply missed. The same checks as adding
  //  a creative apply: the link must be one the sync can read, and the post
  //  cannot already belong to another creative.
  //
  //  Guardrails, so this cannot quietly rewrite data:
  //    - A missing link can be added for LINK_ADD_DAYS after the creative was
  //      added. After that, admin only.
  //    - A link that is already set can be changed by an admin only, with a
  //      reason. The old post's readings are cleared so the new post is read
  //      from scratch, but they are kept in creative_link_changes first.
  //    - Every add and change is recorded in creative_link_changes (044).
  //      Without that table, nothing is changed.
  //    - Links cannot be removed here.
  // ---------------------------------------------------------------------
  const LINK_ADD_DAYS = 2;
  let creativeCols = null;
  async function creativeColumns() {
    if (creativeCols) return creativeCols;
    const { rows } = await query(
      `select column_name, is_generated from information_schema.columns
        where table_schema = 'public' and table_name = 'creatives'`);
    creativeCols = new Map(rows.map(r => [r.column_name, r.is_generated]));
    return creativeCols;
  }

  app.post('/api/creative-links', async (req, res) => {
    let brand;
    try { brand = resolveBrand(req); }
    catch (err) { return res.status(403).json({ error: err.message }); }
    const role = (req.session && req.session.role) || '';
    const isAdmin = role === 'admin';
    if (role === 'media_head') return notPermitted(res);

    const id = String(req.body.creative_id || '');
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(id)) return res.status(400).json({ error: 'creative_id is not valid.' });

    const { rows: audit } = await query(`select to_regclass('public.creative_link_changes') as t`);
    if (!audit[0].t) {
      return res.status(503).json({ error: 'Link changes are switched off until migration 044 is run.' });
    }

    const { rows } = await query(
      `select creative_id, type, source, content_type, ig_link, fb_link, tt_link, created_at
         from creatives where creative_id = $1 and brand_id = $2`, [id, brand]);
    if (!rows.length) return res.status(404).json({ error: 'Creative not found for this brand.' });
    const c = rows[0];

    const FIELD_COL = { ig: 'ig_link', fb: 'fb_link', tt: 'tt_link' };
    const wanted = {};
    const fieldErrors = {};
    for (const f of Object.keys(FIELD_COL)) {
      if (!(f in req.body)) continue;
      const v = String(req.body[f] || '').trim();
      const cur = c[FIELD_COL[f]] || '';
      if (v === cur) continue;
      if (!v) { fieldErrors[f] = 'A link cannot be removed here. Ask a Campaign Lens admin if the post was taken down.'; continue; }
      wanted[f] = v;
    }

    const addedAt = c.created_at ? new Date(c.created_at) : null;
    const until = addedAt ? new Date(addedAt.getTime() + LINK_ADD_DAYS * 86400000) : null;
    const inWindow = until ? Date.now() <= until.getTime() : false;
    const reason = String(req.body.reason || '').trim();

    for (const f of Object.keys(wanted)) {
      const replacing = !!c[FIELD_COL[f]];
      if (replacing && !isAdmin) {
        fieldErrors[f] = 'Only a Campaign Lens admin can change a link that is already set.';
      } else if (!replacing && !isAdmin && !inWindow) {
        fieldErrors[f] = `Links can be added for ${LINK_ADD_DAYS} days after the creative was added. Ask a Campaign Lens admin.`;
      }
    }
    const replacingAny = Object.keys(wanted).some(f => c[FIELD_COL[f]]);
    if (replacingAny && isAdmin && reason.length < 10) {
      fieldErrors.reason = 'Say why the link is being changed (at least 10 characters).';
    }
    if (Object.keys(fieldErrors).length) return res.status(400).json({ error: 'Fix the highlighted fields.', fieldErrors });
    if (!Object.keys(wanted).length) return res.json({ success: true, changed: [] });

    const format = { Video: 'video', Photo: 'photo', Carousel: 'carousel' }[c.content_type] || null;
    let lc;
    try {
      lc = await checkLinks(app, query, wanted, { excludeId: id, source: c.source || undefined, format });
    } catch (err) {
      console.error('[creative-links] link check failed:', err.message);
      return res.status(500).json({ error: 'Could not verify the links. Try again.' });
    }
    if (!lc.ok) {
      for (const [k, v] of Object.entries(lc.fields)) if (!v.ok) fieldErrors[k] = v.error;
      return res.status(400).json({ error: 'Fix the highlighted fields.', fieldErrors });
    }

    const cols = await creativeColumns();
    const has = (col) => cols.has(col);
    const settable = (col) => cols.has(col) && cols.get(col) !== 'ALWAYS';
    const sets = [], args = [id, brand];
    const add = (sql, val) => { args.push(val); sets.push(sql.replace('?', '$' + args.length)); };
    const changes = [];

    for (const f of Object.keys(lc.links)) {
      add(`${FIELD_COL[f]} = ?`, lc.links[f]);
      changes.push({ f, kind: c[FIELD_COL[f]] ? 'replaced' : 'added', old: c[FIELD_COL[f]] || null, url: lc.links[f] });
      // Whatever was read from, or worked out about, the old link no longer applies.
      if (f === 'ig') {
        if (settable('ig_shortcode')) sets.push('ig_shortcode = null');
        if (has('ig_last_scraped_at')) sets.push('ig_last_scraped_at = null');
        if (has('tracking_mode') && c.type === 'Others Say') sets.push('tracking_mode = null');
        if (has('collab_probe_attempts')) sets.push('collab_probe_attempts = 0');
        if (has('collab_last_read_at')) sets.push('collab_last_read_at = null');
      } else if (f === 'tt') {
        if (settable('tiktok_item_id')) sets.push('tiktok_item_id = null');
        if (has('tt_last_scraped_at')) sets.push('tt_last_scraped_at = null');
      } else if (f === 'fb') {
        if (has('fb_last_scraped_at')) sets.push('fb_last_scraped_at = null');
      }
    }

    const who = (req.session && (req.session.displayName || req.session.user)) || 'unknown';
    // One connection for the whole change, so the record, the cleared
    // readings and the new link land together or not at all.
    const db = await pool.connect();
    try {
      await db.query('begin');
      for (const ch of changes) {
        let old = null;
        if (ch.kind === 'replaced') {
          const { rows: r } = await db.query(
            `select coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb) as rows
               from organic_perf o where o.creative_id = $1 and o.platform = $2`, [id, ch.f]);
          old = r[0].rows;
        }
        await db.query(
          `insert into creative_link_changes
             (creative_id, brand_id, platform, kind, old_link, new_link, reason, changed_by, role, old_readings)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [id, brand, ch.f, ch.kind, ch.old, ch.url, reason || null, who, role || null, old]);
        if (ch.kind === 'replaced') {
          await db.query(`delete from organic_perf where creative_id = $1 and platform = $2`, [id, ch.f]);
        }
      }
      await db.query(`update creatives set ${sets.join(', ')} where creative_id = $1 and brand_id = $2`, args);
      await db.query('commit');
      console.log(`[creative-links] ${who} ${changes.map(x => x.kind + ' ' + x.f).join(', ')} on ${id}`);
      return res.json({ success: true, changed: changes.map(x => x.f), links: lc.links });
    } catch (err) {
      try { await db.query('rollback'); } catch (e) { /* ignore */ }
      return sendError(res, 'creative-links', err);
    } finally {
      db.release();
    }
  });

  app.post('/api/regenerate-description', async (req, res) => {
    let brand;
    try { brand = resolveBrand(req); }
    catch (err) { return res.status(403).json({ error: err.message }); }

    // Spends a Gemini call and a download: Unilever and Mindshare only.
    if (!canManage(req)) return notPermitted(res);
    const { creative_id } = req.body;
    if (!creative_id) return res.status(400).json({ error: 'creative_id is required' });
    if (!ai || !youtubedl) return res.status(503).json({ error: 'Video analysis is not configured on this server.' });

    let videoPath = null, geminiFile = null;
    try {
      const { rows } = await query(
        `select ig_link, fb_link, tt_link from creatives
          where creative_id = $1 and brand_id = $2`,
        [creative_id, brand]
      );
      if (!rows.length) return res.status(404).json({ error: 'Creative not found for this brand' });

      const videoLink = rows[0].ig_link || rows[0].tt_link || rows[0].fb_link;
      if (!videoLink) return res.status(400).json({ error: 'This creative has no video link to analyse.' });

      videoPath = path.join(os.tmpdir(), `regen_${Date.now()}.mp4`);
        await youtubedl(videoLink, {
        output: videoPath,
        format: 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b',
        mergeOutputFormat: 'mp4',
        noWarnings: true,
        addHeader: [
          'user-agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36',
          'accept-language:en-US,en;q=0.9'
        ]
      });

      geminiFile = await ai.files.upload({ file: videoPath, mimeType: 'video/mp4' });
      let state = await ai.files.get({ name: geminiFile.name });
      const until = Date.now() + 5 * 60 * 1000;
      while (state.state === 'PROCESSING' && Date.now() < until) {
        await new Promise(r => setTimeout(r, 3000));
        state = await ai.files.get({ name: geminiFile.name });
      }
      if (state.state !== 'ACTIVE') throw new Error(`Gemini processing did not finish (${state.state}).`);

      // Same shape as the worker so a regenerate cannot leave a creative with
      // quartile segments but no timeline.
      const prompt = buildPrompt(rows[0].duration_s || null);

      const result = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: 'user', parts: [
          { fileData: { fileUri: geminiFile.uri, mimeType: 'video/mp4' } },
          { text: prompt }
        ]}],
        config: { responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA, maxOutputTokens: 16000 }
      });

      const a = JSON.parse(result.text.replace(/```json|```/g, '').trim());
      const dur = parseFloat(a.duration);
      const safeDur = Number.isFinite(dur) && dur >= 1 && dur <= 600 ? dur : null;

      await query(
        `update creatives
            set content_hook = $2,
                duration_s = coalesce($3, duration_s),
                segments = coalesce($4::jsonb, segments),
                format = coalesce($5, format),
                product_role = coalesce($6, product_role),
                format_note = coalesce($7, format_note)
          where creative_id = $1`,
        [creative_id, a.hook || null, safeDur,
         // coalesce: never wipe an existing timeline if this run returned none.
         (() => { const t = normaliseTimeline(a.timeline); return t.length ? JSON.stringify(t) : null; })(),
         a.format || null, a.product_role || null, a.format_note || null]
      );

      res.json({
        success: true, creativeId: creative_id,
        analysis: { hook: a.hook || null,
                    format: a.format || null,
                    product_role: a.product_role || null,
                    format_note: a.format_note || null,
                    segments: [a.seg1, a.seg2, a.seg3, a.seg4],
                    duration: safeDur },
        usage: a._usage || null
      });
    } catch (err) {
      sendError(res, 'regenerate-description', err);
    } finally {
      if (videoPath && fs.existsSync(videoPath)) fs.unlinkSync(videoPath);
      if (geminiFile) { try { await ai.files.delete({ name: geminiFile.name }); } catch (e) {} }
    }
  });

  // -------------------------------------------------------------------
  //  UPDATE ACTION — writes to `recommendations`
  //  The old endpoint took Sheets A1 ranges. This takes fields.
  // -------------------------------------------------------------------
  app.post('/api/update-action', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      const { creative_id, platform, action_status, actioned_by, action_date, agency } = req.body;

      // Only the admin or a Unilever account may mark a recommendation
      // actioned and assign it to an agency.
      const isAdmin = req.session.role === 'admin';
      const isClient = req.session.org === 'unilever' && req.session.role !== 'media_head';
      if (!isAdmin && !isClient) {
        return res.status(403).json({ error: 'Only the admin or a Unilever account can assign this to an agency.' });
      }

      if (!creative_id) return res.status(400).json({ error: 'creative_id is required' });
      if (!['meta', 'tiktok'].includes(platform)) {
        return res.status(400).json({ error: "platform must be 'meta' or 'tiktok'" });
      }

      // Confirm the creative belongs to a brand this user may touch.
      const { rows } = await query(
        `select 1 from creatives where creative_id = $1 and brand_id = $2`,
        [creative_id, brand]
      );
      if (!rows.length) return res.status(404).json({ error: 'Creative not found for this brand' });

      await query(
        `insert into recommendations
           (creative_id, platform, action_status, actioned_by, action_date, agency, updated_at)
         values ($1,$2,$3,$4,$5,$6, now())
         on conflict (creative_id, platform) do update set
           action_status = excluded.action_status,
           actioned_by   = excluded.actioned_by,
           action_date   = excluded.action_date,
           agency        = excluded.agency,
           updated_at    = now()`,
        [creative_id, platform, action_status || null, actioned_by || null,
         action_date || null, agency || null]
      );

      res.json({ success: true });
    } catch (err) {
      sendError(res, 'update-action', err);
    }
  });

  // -------------------------------------------------------------------
  //  OTHERS SAY STATS — manual entry. No sheet to type into any more,
  //  so this is the only way these numbers get in.
  // -------------------------------------------------------------------
  app.get('/api/others-say-pending', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      // Everything the coordinator page needs to show sync state per platform:
      // the numbers, which of them a person typed, and any open sync error so
      // the coordinator can see their own link is broken.
      const { rows } = await query(
        `select c.creative_id, c.campaign, c.creator_profile, c.creator_handle,
                c.ig_handle, c.tt_handle, c.fb_handle,
                c.duration_s, c.ig_link, c.fb_link, c.tt_link,
                c.date, c.posted_at, c.created_at, c.format, c.content_hook,
                c.tracking_mode,
                round(extract(epoch from (now() - c.created_at)) / 3600, 1) as hours_since_upload,
                coalesce((
                  select json_agg(json_build_object(
                    'platform', o.platform, 'views', o.views, 'likes', o.likes,
                    'comments', o.comments, 'shares', o.shares, 'saves', o.saves,
                    'avg_watch_time', o.avg_watch_time, 'reach', o.reach
                  ) order by o.platform)
                  from organic_perf o where o.creative_id = c.creative_id
                ), '[]') as stats,
                coalesce((
                  select json_agg(json_build_object(
                    'platform', e.platform, 'error', e.error,
                    'occurrences', e.occurrences, 'last_seen', e.last_seen))
                  from sync_errors e
                  where e.creative_id = c.creative_id and e.resolved_at is null
                ), '[]') as errors
           from creatives c
          where c.brand_id = $1 and c.type = 'Others Say'
          order by c.created_at desc`,
        [brand]
      );
      res.json(rows);
    } catch (err) {
      sendError(res, 'api', err);
    }
  });


  // -------------------------------------------------------------------
  //  ORGANIC VALIDATION — everything the CQR badge does not say. Why the
  //  post got its rating, where it stands against the brand's own
  //  organic, what to do per platform, whether it is still climbing, and
  //  what it has in common with past paid winners.
  //
  //  Lazily called when the Organic Validation panel is opened, so the
  //  dashboard payload stays the size it is.
  // -------------------------------------------------------------------
  app.get('/api/organic-validation', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      const creativeId = req.query.creative_id;
      if (!creativeId) return res.status(400).json({ error: 'creative_id is required' });

      // buildValidation scopes every read by brand_id and returns null when
      // the creative is not this brand's, so a guessed id leaks nothing.
      const out = await buildValidation(brand, creativeId);
      if (!out) return res.status(404).json({ error: 'Creative not found for this brand' });
      res.json(out);
    } catch (err) {
      sendError(res, 'organic-validation', err);
    }
  });

  // -------------------------------------------------------------------
  //  CREATIVE FATIGUE — the same rating over windows of time.
  //
  //  The rating everywhere else covers the whole run, weighted by
  //  impressions, so a creative that has decayed can still read Good. This grades each stretch on its own.
  // -------------------------------------------------------------------
  app.get('/api/creative-fatigue', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      const creativeId = req.query.creative_id;
      if (!creativeId) return res.status(400).json({ error: 'creative_id is required' });

      // Ownership: the creative has to be this brand's before anything
      // about it is returned.
      const { rows } = await query(
        `select 1 from creatives where creative_id = $1 and brand_id = $2`,
        [creativeId, brand]);
      if (!rows.length) return res.status(404).json({ error: 'Creative not found for this brand' });

      const out = await fatigueFor(brand, creativeId);
      // Null means no paid history, which is not an error: plenty of
      // creatives have never run.
      res.json(out || { creative_id: creativeId, platforms: [], history: [] });
    } catch (err) {
      sendError(res, 'creative-fatigue', err);
    }
  });

  // -------------------------------------------------------------------
  //  CQR GOOD RATE, HOOK GOOD RATE, HOLD GOOD RATE
  //
  //  Paid video, weighted by impressions, per brand and per campaign, for
  //  any date range (server/cqr-rollup.js). Media Summary only, so the
  //  account needs it (FEATURE_GATES in server.js) and agencies never get it.
  //  Comparing brands side by side is for Mindshare and the admin, and only
  //  across brands the login can already see.
  // -------------------------------------------------------------------
  const CQRR = require('./server/cqr-rollup');
  const canCompareBrands = (s) => s.role === 'admin' || s.org === 'mindshare';
  const noAgency = (req, res) => {
    if ((req.session || {}).org === 'agency') { notPermitted(res); return false; }
    return true;
  };

  app.get('/api/cqr-rates', async (req, res) => {
    try {
      if (!noAgency(req, res)) return;
      const brand = resolveBrand(req);
      const out = await CQRR.forBrand(query, brand, { from: req.query.from, to: req.query.to, period: req.query.period });
      res.json({ ...out, can_compare: canCompareBrands(req.session) && (req.session.brands || []).length > 1 });
    } catch (err) {
      sendError(res, 'cqr-rates', err);
    }
  });

  app.get('/api/cqr-rates/compare', async (req, res) => {
    try {
      if (!noAgency(req, res)) return;
      if (!canCompareBrands(req.session)) return notPermitted(res);
      const allowed = req.session.brands || [];
      const asked = String(req.query.brands || '').split(',').map((b) => b.trim()).filter(Boolean);
      // Only brands this login can see. Anything else asked for is dropped,
      // not reported, so the reply never confirms another brand exists.
      const ids = (asked.length ? asked : allowed).filter((b) => allowed.includes(b));
      const { rows: names } = await query(
        `select brand_id, name from brands where brand_id = any($1) and is_active = true order by name`, [ids]);
      if (!names.length) return res.json({ from: null, to: null, brands: [] });
      const out = await CQRR.forBrands(query, names.map((n) => n.brand_id), { from: req.query.from, to: req.query.to, period: req.query.period });
      const label = new Map(names.map((n) => [n.brand_id, n.name]));
      out.brands = out.brands.map((b) => ({ ...b, name: label.get(b.brand_id) || b.brand_id }));
      res.json(out);
    } catch (err) {
      sendError(res, 'cqr-rates-compare', err);
    }
  });

  // -------------------------------------------------------------------
  //  Which section someone opened, for the admin page's usage view. Only
  //  the section name and the login are kept, counted per day.
  // -------------------------------------------------------------------
  app.post('/api/usage', (req, res) => {
    const ok = require('./server/ops').countUse(req.session.user, String((req.body || {}).section || ''));
    res.status(ok ? 204 : 400).end();
  });

  // -------------------------------------------------------------------
  //  A failure the browser saw that the server never would (an upload
  //  straight to another service). Kept with the server errors for the
  //  admin page. Short, and limited per login.
  // -------------------------------------------------------------------
  const clientErrors = new SEC.Limiter({ max: 20, windowMs: 60 * 60 * 1000 });
  app.post('/api/client-error', (req, res) => {
    const user = req.session.user;
    if (clientErrors.blocked(user)) return res.status(429).end();
    clientErrors.hit(user);
    const where = String((req.body || {}).where || 'browser').replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || 'browser';
    const message = String((req.body || {}).message || '').slice(0, 500);
    if (!message) return res.status(400).end();
    console.warn(`[client:${where}] ${user}: ${message}`);
    require('./server/ops').logError(`browser:${where}`, new Error(message), req);
    res.status(204).end();
  });

  // -------------------------------------------------------------------
  //  How fresh the brand's data is, for the stamp under each page title.
  //  Paid: the latest day of delivery on file. Organic: the last time any
  //  post's numbers were captured. Either can be missing on a new brand.
  // -------------------------------------------------------------------
  app.get('/api/freshness', async (req, res) => {
    try {
      const brand = resolveBrand(req);
      const soft = (p) => p.then(r => r.rows[0] || {}).catch(e => {
        if (e.code === '42P01' || e.code === '42703') return {};
        throw e;
      });
      const [paid, organic] = await Promise.all([
        soft(query(`select max(date)::text as last_day from creative_metrics_unified where brand_id = $1`, [brand])),
        soft(query(`select max(h.captured_at) as last_at
                      from organic_perf_history h
                      join creatives c on c.creative_id = h.creative_id
                     where c.brand_id = $1`, [brand])),
      ]);
      res.json({ brand, paid_through: paid.last_day || null, organic_at: organic.last_at || null });
    } catch (err) { sendError(res, 'freshness', err); }
  });

  // -------------------------------------------------------------------
  //  Health check. Doubles as the free-tier keep-alive target.
  // -------------------------------------------------------------------
  app.get('/api/health', async (req, res) => {
    try {
      await query('select 1');
      res.json({ ok: true, version: res.getHeader('X-App-Version') || null, up_s: Math.round(process.uptime()) });
    } catch (err) {
      console.error('[health]', err.message);
      res.status(503).json({ ok: false });
    }
  });
};
