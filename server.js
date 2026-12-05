'use strict';
/*
 * server.js — Home Team: a shared weekly board for two people.
 * Render Web Service. Start: node server.js. Health: /healthz.
 *
 * Env:
 *   HOME_TEAM_KEY         shared passphrase both phones enter once (unset = open to anyone with the URL)
 *   DATABASE_URL          Neon/Postgres; when unset the board is a JSON file at HOME_TEAM_DATA_FILE
 *   HOME_TEAM_DATA_FILE   default ./data/home-team.json (mount a Render disk at /data and point here)
 *   APP_URL               public URL, used in calendar event descriptions (optional)
 *   TZ                    default America/New_York
 *   GOOGLE_SERVICE_ACCOUNT_JSON + GOOGLE_CALENDAR_ID   see calendar.js
 *   HT_VAPID_PUBLIC + HT_VAPID_PRIVATE + HT_PUSH_SUBJECT   see push.js (node server.js --vapid to generate)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const calendar = require('./calendar');
const push = require('./push');

if (process.argv.includes('--vapid')) { push.generateVapid(); process.exit(0); }

const PORT = Number(process.env.PORT) || 3000;
const KEY = (process.env.HOME_TEAM_KEY || '').trim();
// The trip site: where the other couples' spaces live, under an easier name than Home Team's.
//   TRIP_ONLY=1        this whole service is the trip site (a second Render service on the same repo; no Home Team here)
//   TRIP_HOSTS=a,b     hostnames that show the trip site when this one service answers to several (a custom domain)
//   TRIP_SITE_URL      on the Home Team service: the trip site's address, used for the link we hand out
//   TRIP_GROUP_CODE    the sign-up code, when it isn't set from our Prep tab (needed on a TRIP_ONLY service)
const TRIP_ONLY = /^(1|true|yes)$/i.test(process.env.TRIP_ONLY || '');
const TRIP_HOSTS = (process.env.TRIP_HOSTS || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
// forgiving about how it was typed: "HTTPS://Tripjuntos.app/", "tripjuntos.app" and "https://tripjuntos.app" are all the same address
const TRIP_SITE_URL = (() => { let v = (process.env.TRIP_SITE_URL || '').trim(); if (!v) return ''; if (!/^https?:\/\//i.test(v)) v = 'https://' + v; try { const u = new URL(v); return u.protocol + '//' + u.host + u.pathname.replace(/\/+$/, ''); } catch (e) { return ''; } })();
const TRIP_REMOTE = !TRIP_ONLY && !!TRIP_SITE_URL && !TRIP_HOSTS.includes(TRIP_SITE_URL.replace(/^https?:\/\//, '').replace(/[:/].*$/, '')); // spaces live on another service
const SECRET = KEY ? crypto.createHash('sha256').update('home-team-cookie:' + KEY).digest()
  : process.env.DATABASE_URL ? crypto.createHash('sha256').update('trip-cookie:' + process.env.DATABASE_URL).digest() : crypto.randomBytes(32);
const DATA_FILE = process.env.HOME_TEAM_DATA_FILE || path.join(__dirname, 'data', 'home-team.json');
const APP_URL = (process.env.APP_URL || '').replace(/\/$/, '');
const TZ = process.env.TZ || 'America/New_York';
const PUBLIC = path.join(__dirname, 'public');
const COLLS = ['items', 'projects', 'grocery', 'weeks', 'settings', 'feed', 'push', 'chores', 'cards', 'bounties', 'quests', 'seasons', 'trip', 'spaces', 'tsp'];
const PRIVATE_COLLS = ['push', 'spaces', 'tsp'];
// Other trips on the trip site. A space made for one carries trip:<id>, opens that trip's page instead of the tour's, and takes no part in the
// tour album. Sign-up is /join?trip=<id>, with the code in TRIP_CODE_<ID> (falls back to the tour code when that is not set).
const TRIPS = { bv: { page: '/bcn.html', name: 'Barcelona + València' } };
const tripCode = id => String(process.env['TRIP_CODE_' + id.toUpperCase()] || '').trim().toLowerCase() || groupCode();
const spacePage = sp => (sp && sp.trip && TRIPS[sp.trip] ? TRIPS[sp.trip].page : '/spain.html');
const groupCode = () => String(process.env.TRIP_GROUP_CODE || (DB.settings && DB.settings.trip && DB.settings.trip.code) || '').trim().toLowerCase(); // never sent to the Home Team app: device keys, and the other couples' trip spaces
const ID_RE = /^[A-Za-z0-9_.:@+~-]{1,80}$/;
const VERSION = '2.2.0';
/* BUILD changes whenever index.html or sw.js changes; clients compare it to reload stale copies. */
const BUILD = (() => { try { return crypto.createHash('sha1').update(fs.readFileSync(path.join(PUBLIC, 'index.html'))).update(fs.readFileSync(path.join(PUBLIC, 'sw.js'))).digest('hex').slice(0, 8); } catch (e) { return 'dev'; } })();
const FEED_CAP = 400;

/* ---------- storage: memory mirror + Postgres or JSON file ---------- */
const DB = {}; COLLS.forEach(c => { DB[c] = {}; });
let pool = null, fileTimer = null;

async function storeInit() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false }, max: 4, connectionTimeoutMillis: 8000, idleTimeoutMillis: 30000, keepAlive: true, keepAliveInitialDelayMillis: 10000 });
    await pool.query('CREATE TABLE IF NOT EXISTS ht_docs (coll text NOT NULL, id text NOT NULL, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (coll, id))');
    // a trip-only service shares the database but reads and writes nothing except the spaces
    const r = await pool.query('SELECT coll, id, data FROM ht_docs' + (TRIP_ONLY ? " WHERE coll IN ('spaces', 'tsp')" : ''));
    r.rows.forEach(row => { if (DB[row.coll]) DB[row.coll][row.id] = row.data; });
    console.log('[store] postgres, ' + r.rowCount + ' docs');
  } else {
    try { const j = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); COLLS.forEach(c => { if (j[c] && (!TRIP_ONLY || c === 'spaces' || c === 'tsp')) DB[c] = j[c]; }); console.log('[store] file ' + DATA_FILE); }
    catch (e) { console.log('[store] file ' + DATA_FILE + ' (new)'); }
    if (!process.env.HOME_TEAM_DATA_FILE) console.warn('[store] no DATABASE_URL and no HOME_TEAM_DATA_FILE: on Render without a disk the board is wiped on every deploy');
  }
}
async function storePut(coll, id, data) {
  DB[coll][id] = data;
  if (TRIP_ONLY && coll !== 'spaces' && coll !== 'tsp') return;
  if (pool) await pool.query('INSERT INTO ht_docs (coll, id, data, updated_at) VALUES ($1, $2, $3, now()) ON CONFLICT (coll, id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()', [coll, id, JSON.stringify(data)]);
  else fileSave();
}
async function storeDel(coll, id) {
  delete DB[coll][id];
  if (TRIP_ONLY && coll !== 'spaces' && coll !== 'tsp') return;
  if (pool) await pool.query('DELETE FROM ht_docs WHERE coll = $1 AND id = $2', [coll, id]);
  else fileSave();
}
function fileSave() {
  clearTimeout(fileTimer);
  fileTimer = setTimeout(() => {
    try { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true }); const tmp = DATA_FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(DB)); fs.renameSync(tmp, DATA_FILE); }
    catch (e) { console.error('[store] write failed', e.message); }
  }, 400);
}

/* ---------- photos: stored apart from the synced docs so the board stays small ---------- */
const PHOTO_DIR = path.join(path.dirname(DATA_FILE), 'photos');
const PHOTO_ID = /^[a-z0-9]{6,32}$/;
const photoCache = new Map();
async function photoInit() { if (pool) await pool.query('CREATE TABLE IF NOT EXISTS ht_photos (id text PRIMARY KEY, thumb bytea NOT NULL, full_img bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now())'); }
async function photoPut(id, thumb, full) {
  if (pool) await pool.query('INSERT INTO ht_photos (id, thumb, full_img) VALUES ($1, $2, $3) ON CONFLICT (id) DO UPDATE SET thumb = EXCLUDED.thumb, full_img = EXCLUDED.full_img', [id, thumb, full]);
  else { fs.mkdirSync(PHOTO_DIR, { recursive: true }); fs.writeFileSync(path.join(PHOTO_DIR, id + '-t.jpg'), thumb); fs.writeFileSync(path.join(PHOTO_DIR, id + '-f.jpg'), full); }
}
async function photoGet(id, size) {
  const key = id + size; if (photoCache.has(key)) return photoCache.get(key);
  let buf = null;
  if (pool) { const r = await pool.query('SELECT ' + (size === 't' ? 'thumb' : 'full_img') + ' AS b FROM ht_photos WHERE id = $1', [id]); buf = r.rows[0] ? r.rows[0].b : null; }
  else { try { buf = fs.readFileSync(path.join(PHOTO_DIR, id + '-' + size + '.jpg')); } catch (e) { buf = null; } }
  if (buf && size === 't') { photoCache.set(key, buf); if (photoCache.size > 400) photoCache.delete(photoCache.keys().next().value); }
  return buf;
}
async function photoDel(id) {
  photoCache.delete(id + 't'); photoCache.delete(id + 'f'); await vidDel(id).catch(() => {});
  if (pool) await pool.query('DELETE FROM ht_photos WHERE id = $1', [id]);
  else ['t', 'f'].forEach(s => { try { fs.unlinkSync(path.join(PHOTO_DIR, id + '-' + s + '.jpg')); } catch (e) {} });
}
/* ---------- videos: a clip rides on a photo record, whose picture is the clip's first frame. The bytes are kept apart, in 1 MB pieces, so phones can ask for any part. ---------- */
const VID_CH = 1 << 20, VID_MAX_MB = Math.max(1, Number(process.env.TRIP_VIDEO_MAX_MB) || 60), VID_PER_SPACE = Math.max(0, process.env.TRIP_VIDEO_PER_SPACE === undefined ? 12 : Number(process.env.TRIP_VIDEO_PER_SPACE) || 0);
const VID_MIME = ['video/mp4', 'video/quicktime', 'video/webm'];
async function vidInit() { if (pool) await pool.query('CREATE TABLE IF NOT EXISTS ht_videos (id text NOT NULL, n int NOT NULL, data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (id, n))'); }
async function vidPut(id, n, buf) {
  if (pool) await pool.query('INSERT INTO ht_videos (id, n, data) VALUES ($1, $2, $3) ON CONFLICT (id, n) DO UPDATE SET data = EXCLUDED.data', [id, n, buf]);
  else { fs.mkdirSync(PHOTO_DIR, { recursive: true }); fs.writeFileSync(path.join(PHOTO_DIR, id + '-v' + n + '.bin'), buf); }
}
async function vidGet(id, n) {
  if (pool) { const r = await pool.query('SELECT data FROM ht_videos WHERE id = $1 AND n = $2', [id, n]); return r.rows[0] ? r.rows[0].data : null; }
  try { return fs.readFileSync(path.join(PHOTO_DIR, id + '-v' + n + '.bin')); } catch (e) { return null; }
}
async function vidCount(id) {
  if (pool) { const r = await pool.query('SELECT count(*)::int AS c FROM ht_videos WHERE id = $1', [id]); return r.rows[0].c; }
  try { return fs.readdirSync(PHOTO_DIR).filter(f => f.startsWith(id + '-v')).length; } catch (e) { return 0; }
}
async function vidDel(id) {
  if (pool) await pool.query('DELETE FROM ht_videos WHERE id = $1', [id]);
  else { try { fs.readdirSync(PHOTO_DIR).filter(f => f.startsWith(id + '-v')).forEach(f => { try { fs.unlinkSync(path.join(PHOTO_DIR, f)); } catch (e) {} }); } catch (e) {} }
}
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const parts = []; let len = 0;
    req.on('data', c => { len += c.length; if (len > limit) { reject(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts))); req.on('error', reject);
  });
}
// Sends a finished clip, whole or the part a phone asked for (iPhones will not play a video without this).
async function vidServe(req, res, m, pk, v) {
  if (!v || v.ok !== true) return send(res, 404, { error: 'not found' });
  const size = v.size, type = v.mime === 'video/webm' ? 'video/webm' : 'video/mp4';
  const head = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=86400' };
  const rg = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let a = 0, b = size - 1, part = false;
  if (rg && (rg[1] || rg[2])) {
    part = true;
    if (rg[1]) { a = Number(rg[1]); b = rg[2] ? Math.min(Number(rg[2]), size - 1) : size - 1; } else { a = Math.max(0, size - Number(rg[2])); }
    if (!(a <= b) || a >= size) { res.writeHead(416, { 'content-range': 'bytes */' + size }); return res.end(); }
    b = Math.min(b, a + 4 * VID_CH - 1); // a few MB at a time; the player asks for the next part itself
  }
  head['content-length'] = b - a + 1; if (part) head['content-range'] = 'bytes ' + a + '-' + b + '/' + size;
  res.writeHead(part ? 206 : 200, head); if (m === 'HEAD') return res.end();
  for (let n = Math.floor(a / VID_CH); n <= Math.floor(b / VID_CH); n++) {
    const buf = await vidGet(pk, n); if (!buf) break;
    const from = n * VID_CH, s0 = Math.max(a, from) - from, s1 = Math.min(b, from + buf.length - 1) - from + 1;
    if (res.destroyed || !res.write(buf.subarray(s0, s1))) { if (res.destroyed) return; await new Promise(r => res.once('drain', r)); }
  }
  res.end();
}
/* ---------- visitors' likes and comments: public, rate-limited, only on things already shared ---------- */
const visitHits = new Map();
function visitOk(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), now = Date.now();
  const a = (visitHits.get(ip) || []).filter(t => now - t < 3600e3); if (a.length >= 60) return false;
  a.push(now); visitHits.set(ip, a); if (visitHits.size > 5000) visitHits.clear(); return true;
}
function visitTarget(tid, sc) {
  const mm = /^(pub|ph)\.([A-Za-z0-9]{4,40})$/.exec(String(tid || '')); if (!mm) return null;
  const d = sc.get('sp.' + mm[1] + '.' + mm[2]); if (!d || (mm[1] === 'ph' && d.pub !== true)) return null; return mm[0];
}
const isJpeg = b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/* ---------- auth: passphrase -> signed cookie ---------- */
function sign(s) { return crypto.createHmac('sha256', SECRET).update(s).digest('base64url'); }
function makeCookie() { const exp = String(Date.now() + 30 * 86400e3); return exp + '.' + sign(exp); }
function cookieOk(req) {
  if (!KEY) return true;
  const m = /(?:^|;\s*)ht=([^;]+)/.exec(req.headers.cookie || ''); if (!m) return false;
  const [exp, sig] = m[1].split('.'); if (!exp || !sig) return false;
  const good = sign(exp); if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return false;
  return Number(exp) > Date.now();
}
function keyOk(k) { if (!KEY) return true; const a = Buffer.from(String(k || '')), b = Buffer.from(KEY); return a.length === b.length && crypto.timingSafeEqual(a, b); }

/* ---------- live updates (SSE) ---------- */
const clients = new Set();
function broadcast(obj) { const line = 'data: ' + JSON.stringify(obj) + '\n\n'; clients.forEach(res => { try { res.write(line); } catch (e) {} }); }
setInterval(() => clients.forEach(res => { try { res.write(': ping\n\n'); } catch (e) {} }), 25000).unref();

/* ---------- helpers ---------- */
function send(res, code, body, headers) {
  const h = Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, headers || {});
  res.writeHead(code, h); res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    let buf = ''; req.on('data', c => { buf += c; if (buf.length > (limit || 65536)) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(buf ? JSON.parse(buf) : {}); } catch (e) { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.css': 'text/css; charset=utf-8' };
function serveStatic(req, res, p) {
  if (p !== '/' && !path.extname(p)) p += '.html'; // /spain serves spain.html
  const file = path.join(PUBLIC, p === '/' ? 'index.html' : p);
  if (!file.startsWith(PUBLIC)) return send(res, 404, { error: 'not found' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'not found' });
    const ext = path.extname(file);
    const fresh = ext === '.html' || file.endsWith('sw.js') || file.endsWith('manifest.json');
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': fresh ? 'no-cache, must-revalidate' : 'public, max-age=86400' });
    if (ext !== '.html') return res.end(data);
    // link previews must point at the site the page was opened on, not always at Home Team
    const host = String(req.headers.host || ''), origin = ((req.headers['x-forwarded-proto'] || '').includes('https') || !/^(localhost|127\.)/.test(host) ? 'https://' : 'http://') + host;
    res.end(Buffer.from(data.toString('utf8').split('__HT_BUILD__').join(BUILD).split('https://hometeam-osws.onrender.com').join(host ? origin : 'https://hometeam-osws.onrender.com')));
  });
}
const pad = n => String(n).padStart(2, '0');
function currentWeekKey() {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: process.env.TZ || 'America/New_York' }));
  now.setHours(0, 0, 0, 0); now.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}
function calCtx() {
  const settings = DB.settings.main || {};
  return { settings, appUrl: APP_URL, save: async (id, patch) => { const cur = DB.items[id]; if (!cur) return; const next = Object.assign({}, cur, patch); await storePut('items', id, next); broadcast({ t: 'doc', coll: 'items', id, data: next }); } };
}
function withProject(item) { const p = item.projectId && DB.projects[item.projectId]; return p ? Object.assign({ projectName: p.name }, item) : item; }


/* ---------- places: resolve Google Maps share links (host-allowlisted on every hop) ---------- */
const MAPS_HOST = /^(maps\.app\.goo\.gl|goo\.gl|(www\.)?google\.[a-z.]{2,8}|maps\.google\.[a-z.]{2,8}|consent\.google\.[a-z.]{2,8})$/i;
const placeCache = new Map();
function placeFromUrl(u) {
  let name = null, lat = null, lng = null;
  try {
    const x = new URL(u), m = x.pathname.match(/\/maps\/(?:place|search)\/([^/@]+)/);
    if (m) name = decodeURIComponent(m[1].replace(/\+/g, ' ')).trim();
    if (!name) { const q = x.searchParams.get('q') || x.searchParams.get('query'); if (q && !/^https?:/i.test(q)) name = q.trim(); }
    const c = u.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/); if (c) { lat = +c[1]; lng = +c[2]; }
    if (name && /^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(name)) { const [a, b] = name.split(',').map(Number); lat = lat == null ? a : lat; lng = lng == null ? b : lng; name = null; }
  } catch (e) {}
  return { name, lat, lng };
}
async function resolvePlace(raw) {
  let u; try { u = new URL(raw); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol) || !MAPS_HOST.test(u.hostname)) return null;
  if (placeCache.has(u.href)) return placeCache.get(u.href);
  let cur = u.href;
  for (let hop = 0; hop < 5; hop++) {
    const here = new URL(cur); if (!MAPS_HOST.test(here.hostname)) break;
    if (here.hostname.startsWith('consent.')) { const cont = here.searchParams.get('continue'); if (cont) { cur = cont; continue; } break; }
    if (placeFromUrl(cur).name && !/goo\.gl$/i.test(here.hostname)) break;
    let r; try { r = await fetch(cur, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', 'accept-language': 'en-US' }, signal: AbortSignal.timeout(6000) }); } catch (e) { break; }
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) { cur = new URL(loc, cur).href; continue; }
    break;
  }
  let fin = u.href; try { if (MAPS_HOST.test(new URL(cur).hostname)) fin = cur; } catch (e) {}
  const out = Object.assign({ url: fin }, placeFromUrl(fin));
  placeCache.set(u.href, out); if (placeCache.size > 300) placeCache.delete(placeCache.keys().next().value);
  return out;
}

/* ---------- notifications ---------- */
const names = () => Object.assign({ a: 'Alan', b: 'Her' }, (DB.settings.main && DB.settings.main.names) || {});
function notifyPref(person, key) { const n = DB.settings.main && DB.settings.main.notify && DB.settings.main.notify[person]; return !n || n[key] !== false; }
function pushSubs() { return DB.push; }
const dropSub = id => storeDel('push', id).then(() => broadcast({ t: 'doc', coll: 'push', id, data: null }));
function pushTo(person, key, payload) { if (!push.enabled || !notifyPref(person, key)) return Promise.resolve(0); return push.sendTo(person, Object.assign({ tag: key }, payload), pushSubs(), dropSub); }
function onFeed(entry) {
  if (!entry || !entry.type) return;
  const N = names(), other = entry.who === 'a' ? 'b' : 'a';
  if (entry.type === 'done') {
    // tapping this notification sends the high five (sw.js posts it), then opens the feed
    const hf = entry.itemId && ID_RE.test(entry.itemId) ? { itemId: entry.itemId, who: other, to: entry.who, title: entry.title || '' } : null;
    pushTo(other, 'partner', { title: N[entry.who] + ' just finished ' + (entry.title || 'something'), body: (entry.pts ? '+' + entry.pts + ' points. ' : '') + (hf ? 'Tap to send a high five.' : (entry.line || 'Nice.')), url: '/#team', hf, tag: 'partner-' + (entry.itemId || Date.now()) });
  }
  else if (entry.type === 'nudge' && entry.to) pushTo(entry.to, 'nudge', { title: N[entry.who] + ' nudged you', body: (entry.text || '') + (entry.title ? ' (' + entry.title + ')' : ''), url: '/#week' });
  else if (entry.type === 'highfive' && entry.to) pushTo(entry.to, 'highfive', { title: 'High five from ' + N[entry.who], body: entry.title ? 'For ' + entry.title : 'Nice one.', url: '/#team' });
  else if (entry.type === 'wager' && entry.text) ['a', 'b'].forEach(p => pushTo(p, 'sunday', { title: 'The wager is set', body: entry.text, url: '/#team' }));
  else if (entry.type === 'card' && entry.text) pushTo(other, 'partner', { title: N[entry.who] + ' played a card', body: entry.text, url: '/#team' });
  else if (entry.type === 'bounty' && entry.text) pushTo(other, 'partner', { title: 'New bounty from ' + N[entry.who], body: entry.text, url: '/#team' });
  else if ((entry.type === 'quest' || entry.type === 'season') && entry.text) ['a', 'b'].forEach(p => pushTo(p, 'partner', { title: entry.type === 'quest' ? 'Quest complete' : 'Season over', body: entry.text, url: '/#team' }));
}
function pruneFeed() {
  const ids = Object.keys(DB.feed); if (ids.length <= FEED_CAP) return;
  ids.sort((x, y) => (DB.feed[x].at || 0) - (DB.feed[y].at || 0)).slice(0, ids.length - FEED_CAP + 50).forEach(id => storeDel('feed', id).then(() => broadcast({ t: 'doc', coll: 'feed', id, data: null })));
}
function openToday(person) {
  const now = push.localNow(TZ), wk = currentWeekKey();
  const mineDone = it => (it.area === 'workout' && it.who === 'both' && it.parts) ? !!it.parts[person] : !!it.done; // shared workouts are checked off per person
  const items = Object.values(DB.items).filter(it => !it.dropped && it.week === wk && it.day === now.dow && (it.who === person || it.who === 'both') && !mineDone(it)).map(it => it.title);
  const owner = ch => (ch.cover && ch.cover.due <= now.date) ? ch.cover.who : ch.who === 'rotate' ? (ch.nextWho || 'a') : ch.who;
  const chores = Object.values(DB.chores).filter(ch => !ch.paused && choreDueBy(ch, now.date) && owner(ch) === person).map(ch => ch.name);
  return items.concat(chores);
}
/* chores: is this chore due on or before the given local date (YYYY-MM-DD) and not done that day? Mirrors nextDue() in the app. */
function dkey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function localDateOf(ts) { return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts)); }
function choreDueBy(ch, todayKey) {
  const p = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const lastKey = ch.last && ch.last.at ? localDateOf(ch.last.at) : null;
  if (lastKey === todayKey) return false;
  const created = p(localDateOf(ch.createdAt || Date.now()));
  let due;
  if (ch.mode === 'days' && ch.days && ch.days.length) {
    let d = lastKey ? p(lastKey) : created; if (lastKey) d.setDate(d.getDate() + 1);
    for (let i = 0; i < 15; i++) { if (ch.days.includes((d.getDay() + 6) % 7)) break; d.setDate(d.getDate() + 1); }
    due = d;
  } else {
    if (!lastKey) due = ch.start ? p(ch.start) : created; else { due = p(lastKey); const n = Math.max(1, Number(ch.n) || 1), u = ch.mode === 'daily' ? 'day' : (ch.unit || 'week'); if (u === 'day') due.setDate(due.getDate() + n); else if (u === 'week') due.setDate(due.getDate() + 7 * n); else due.setMonth(due.getMonth() + n); }
  }
  return dkey(due) <= todayKey;
}
async function scheduler() {
  if (!push.enabled) return;
  const now = push.localNow(TZ), log = DB.settings.pushlog || {};
  if (now.hour === 19 && log.evening !== now.date) {
    await storePut('settings', 'pushlog', Object.assign({}, log, { evening: now.date }));
    for (const p of ['a', 'b']) { const open = openToday(p); if (open.length) pushTo(p, 'evening', { title: open.length + ' still open today', body: open.slice(0, 3).join(' · ') + (open.length > 3 ? ' +' + (open.length - 3) : ''), url: '/#week' }); }
  }
  if (now.dow === 6 && now.hour === 18 && log.sunday !== now.date) {
    await storePut('settings', 'pushlog', Object.assign({}, log, { sunday: now.date }));
    ['a', 'b'].forEach(p => pushTo(p, 'sunday', { title: 'Plan the week together', body: 'Five minutes: workouts, dinners, a date, one house task. Then set the wager.', url: '/#week' }));
  }
}
setInterval(() => scheduler().catch(e => console.warn('[push] scheduler', e.message)), 60000).unref();
function afterItemWrite(id, data) { calendar.syncItem(id, withProject(data), calCtx()).then(() => broadcast({ t: 'calendar', week: data.week || null })); }
function resyncFuture() {
  const cur = currentWeekKey(); let n = 0;
  Object.entries(DB.items).forEach(([id, it]) => { if (it.week && it.week >= cur && !it.dropped) { n++; calendar.syncItem(id, withProject(it), calCtx()).then(() => broadcast({ t: 'calendar', week: it.week })); } });
  if (n) console.log('[calendar] resyncing ' + n + ' scheduled items');
}

/* ---------- router ---------- */
/* ---------- trip spaces ----------
   Our own Spain trip lives in DB.trip. Every other couple on the tour gets a "space": a record in DB.spaces
   ({names, salt, hash, at}) and its docs in DB.tsp under "<sid>~<doc id>". A scope hides that difference, so the
   same handlers serve both and nothing can cross from one space to another. Photos are stored under sid + id. */
const SID_RE = /^[a-z0-9]{8}$/;
const tclients = new Map();
function tbroadcast(sid, obj) { const set = tclients.get(sid); if (!set) return; const line = 'data: ' + JSON.stringify(obj) + '\n\n'; set.forEach(res => { try { res.write(line); } catch (e) {} }); }
setInterval(() => tclients.forEach(set => set.forEach(res => { try { res.write(': ping\n\n'); } catch (e) {} })), 25000).unref();
function scope(sid) {
  if (!sid) return { sid: '', get: id => DB.trip[id], keys: () => Object.keys(DB.trip), names, pk: id => id, maxPh: 800,
    put: async (id, d) => { await storePut('trip', id, d); broadcast({ t: 'doc', coll: 'trip', id, data: d }); },
    del: async id => { await storeDel('trip', id); broadcast({ t: 'doc', coll: 'trip', id, data: null }); } };
  const pre = sid + '~';
  return { sid, get: id => DB.tsp[pre + id], keys: () => Object.keys(DB.tsp).filter(k => k.startsWith(pre)).map(k => k.slice(pre.length)), names: () => DB.spaces[sid].names, people: () => spacePeople(DB.spaces[sid]), pk: id => sid + id, maxPh: 400,
    put: async (id, d) => { await storePut('tsp', pre + id, d); tbroadcast(sid, { t: 'doc', coll: 'trip', id, data: d }); },
    del: async id => { await storeDel('tsp', pre + id); tbroadcast(sid, { t: 'doc', coll: 'trip', id, data: null }); } };
}
const PLACES = ['Madrid', 'Córdoba', 'Seville', 'Granada', 'Purullena', 'Alicante', 'Valencia', 'Barcelona', 'On the way', 'Heading home'];
// Open to anyone with the link: the read-only family feed, shared photos, likes and comments. Returns true when it answered.
async function tripPublic(req, res, m, sub, sc, authed) {
  if (sub === '/trip-public' && m === 'GET') {
    // Only what is safe to share: posted updates, stamps, places ticked off, game results. Never bookings, notes, postcards or packing.
    const pub = {}, keep = sc.sid ? /^sp\.(pub|st|dn|gm|bk|fb|sj|sjg|sjd|cv|fl)\./ : /^sp\.(pub|st|dn|gm|bk|fb|sj|sjg|sjd|cv)\./;   // a couple's own flights feed their family's "right now" line; ours are already in the page
    sc.keys().forEach(id => {
      const d = sc.get(id); if (!d) return;
      if (id === 'sp.cfg.t') pub[id] = { start: d.start, first: d.first, nb: d.nb, nv: d.nv };   // the dates, so the family page lays out the same days; never where they are staying
      else if (keep.test(id) || (id.startsWith('sp.ph.') && d.pub === true)) pub[id] = d;
      else if (id.startsWith('sp.vk.') || id.startsWith('sp.vc.')) { const q = id.split('.'); if (visitTarget(q[2] + '.' + q[3], sc)) pub[id] = id.startsWith('sp.vk.') ? { n: d.n || 0 } : { name: d.name, text: d.text, at: d.at, by: d.by }; }
    });
    send(res, 200, { names: sc.names(), people: sc.people ? sc.people() : undefined, trip: pub }, { 'cache-control': 'no-store' }); return true;
  }
  // Photo images: the couple themselves always; anyone else only for photos they marked as shared.
  const pm = /^\/photo\/([a-z0-9]+)\/(t|f)$/.exec(sub);
  if (pm && (m === 'GET' || m === 'HEAD')) {
    const meta = sc.get('sp.ph.' + pm[1]);
    if (!PHOTO_ID.test(sc.pk(pm[1])) || !meta || !(authed || meta.pub === true)) { send(res, 404, { error: 'not found' }); return true; }
    const buf = await photoGet(sc.pk(pm[1]), pm[2]); if (!buf) { send(res, 404, { error: 'not found' }); return true; }
    res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': buf.length, 'cache-control': 'private, max-age=86400' }); res.end(m === 'HEAD' ? undefined : buf); return true;
  }
  const vm = /^\/video\/([a-z0-9]+)$/.exec(sub);
  if (vm && (m === 'GET' || m === 'HEAD')) {
    const meta = sc.get('sp.ph.' + vm[1]);
    if (!PHOTO_ID.test(sc.pk(vm[1])) || !meta || !(authed || meta.pub === true)) { send(res, 404, { error: 'not found' }); return true; }
    await vidServe(req, res, m, sc.pk(vm[1]), meta.vid); return true;
  }
  if ((sub === '/visit/like' || sub === '/visit/comment') && m === 'POST') {
    let b; try { b = await readJson(req, 4096); } catch (e) { send(res, 400, { error: e.message }); return true; }
    const tid = visitTarget(b.tid, sc); if (!tid) { send(res, 404, { error: 'not found' }); return true; }
    if (!visitOk(req)) { send(res, 429, { error: 'slow down' }); return true; }
    if (sub === '/visit/like') {
      const h = crypto.createHash('sha256').update('v:' + String(b.vid || '').slice(0, 64)).digest('hex').slice(0, 12);
      const key = 'sp.vk.' + tid, v = ((sc.get(key) || {}).v || []).slice(), i = v.indexOf(h);
      if (i >= 0) v.splice(i, 1); else v.push(h);
      const doc = { n: v.length, v: v.slice(-3000) }; await sc.put(key, doc);
      send(res, 200, { n: doc.n, liked: i < 0 }); return true;
    }
    const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 40), text = String(b.text || '').trim().slice(0, 300);
    if (!name || !text) { send(res, 400, { error: 'need a name and a comment' }); return true; }
    if (sc.keys().filter(k => k.startsWith('sp.vc.' + tid + '.')).length >= 300) { send(res, 400, { error: 'too many comments' }); return true; }
    const id = 'sp.vc.' + tid + '.' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), doc = { name, text, at: Date.now() };
    await sc.put(id, doc);
    send(res, 200, { id, doc }); return true;
  }
  return false;
}
// For the signed-in couple: add and delete photos. Returns true when it answered.
/* The tour album: photos any party chose to share with everyone on the tour. Anyone signed in to a space on this tour (or to ours) can see
   them; family pages cannot. A photo is in the album only while its own meta says tour:true, so unticking or deleting it removes it at once. */
function tourList(me) {
  const out = [];
  [''].concat(Object.keys(DB.spaces)).forEach(sid => {
    if (sid && DB.spaces[sid].trip) return;   // a space on another trip is not part of the tour
    const sc = scope(sid), nm = sc.names() || {}, pp = sc.people ? sc.people() : null, group = pp ? groupLabel(pp) : [nm.a, nm.b].filter(Boolean).join(' & ');
    sc.keys().forEach(k => {
      if (!k.startsWith('sp.ph.')) return; const mt = sc.get(k); if (!mt || mt.tour !== true) return;
      const pm = /^p(\d)$/.exec(mt.by || ''), who = pm && pp && pp[+pm[1]] ? pp[+pm[1]] : (nm[mt.by] || '');
      out.push({ src: sid || 'home', id: k.slice(6), day: mt.day, city: mt.city, cap: mt.cap || '', w: mt.w, h: mt.h, at: mt.at || 0, who, group, mine: sid === me, vid: mt.vid && mt.vid.ok === true ? { dur: mt.vid.dur || 0 } : undefined });
    });
  });
  return out.sort((a, b) => b.at - a.at).slice(0, 1500);
}
async function tripAuthed(req, res, m, sub, sc) {
  if (sc.sid && DB.spaces[sc.sid].trip && /^\/tour(\/|$)/.test(sub)) { send(res, 200, { photos: [] }, { 'cache-control': 'no-store' }); return true; }
  if (sub === '/tour' && m === 'GET') { send(res, 200, { photos: tourList(sc.sid) }, { 'cache-control': 'no-store' }); return true; }
  const tp = /^\/tour\/(home|[a-z0-9]{8})\/([a-z0-9]+)\/(t|f|v)$/.exec(sub);
  if (tp && (m === 'GET' || m === 'HEAD')) {
    const src = tp[1] === 'home' ? '' : tp[1]; if (src && !DB.spaces[src]) { send(res, 404, { error: 'not found' }); return true; }
    const o = scope(src), meta = o.get('sp.ph.' + tp[2]);
    if (!PHOTO_ID.test(o.pk(tp[2])) || !meta || meta.tour !== true) { send(res, 404, { error: 'not found' }); return true; }
    if (tp[3] === 'v') { await vidServe(req, res, m, o.pk(tp[2]), meta.vid); return true; }
    const buf = await photoGet(o.pk(tp[2]), tp[3]); if (!buf) { send(res, 404, { error: 'not found' }); return true; }
    res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': buf.length, 'cache-control': 'private, max-age=3600' }); res.end(m === 'HEAD' ? undefined : buf); return true;
  }
  if (sub === '/photo' && m === 'POST') {
    let body; try { body = await readJson(req, 4 * 1024 * 1024); } catch (e) { send(res, 413, { error: 'photo too large' }); return true; }
    const id = String(body.id || ''), mt = body.meta || {};
    if (!PHOTO_ID.test(id) || !PHOTO_ID.test(sc.pk(id)) || sc.get('sp.ph.' + id)) { send(res, 400, { error: 'bad id' }); return true; }
    if (sc.keys().filter(k => k.startsWith('sp.ph.')).length >= sc.maxPh) { send(res, 400, { error: 'photo limit reached' }); return true; }
    const thumb = Buffer.from(String(body.thumb || ''), 'base64'), full = Buffer.from(String(body.full || ''), 'base64');
    if (!isJpeg(thumb) || !isJpeg(full)) { send(res, 400, { error: 'not a jpeg' }); return true; }
    const day = Number(mt.day);
    const meta = { day: day >= 1 && day <= 11 ? Math.round(day) : 1, cap: String(mt.cap || '').slice(0, 140), pub: mt.pub === true, tour: mt.tour === true, by: /^([ab]|p[0-3])$/.test(mt.by) ? mt.by : 'a', w: Number(mt.w) || 0, h: Number(mt.h) || 0, at: Date.now() };
    if (PLACES.includes(mt.city)) meta.city = mt.city;
    if (mt.vid) {
      const size = Math.round(Number(mt.vid.size)), mime = String(mt.vid.mime || '');
      if (!VID_MIME.includes(mime) || !(size > 0)) { send(res, 400, { error: 'not a video this site can play' }); return true; }
      if (size > VID_MAX_MB * VID_CH) { send(res, 413, { error: 'video too large', maxMb: VID_MAX_MB }); return true; }
      if (sc.keys().filter(k => k.startsWith('sp.ph.') && (sc.get(k) || {}).vid).length >= VID_PER_SPACE) { send(res, 400, { error: 'video limit reached', max: VID_PER_SPACE }); return true; }
      meta.vid = { mime, size, dur: Math.max(0, Math.min(3600, Math.round(Number(mt.vid.dur) || 0))), n: Math.ceil(size / VID_CH), ok: false };
    }
    await photoPut(sc.pk(id), thumb, full); await sc.put('sp.ph.' + id, meta);
    send(res, 200, { ok: true, meta }); return true;
  }
  // the clip itself, one 1 MB piece per request, then a last call to check that it is all there
  const vu = /^\/video\/([a-z0-9]+)\/(\d{1,3}|done)$/.exec(sub);
  if (vu && (m === 'PUT' || m === 'POST')) {
    const meta = sc.get('sp.ph.' + vu[1]), v = meta && meta.vid;
    if (!PHOTO_ID.test(sc.pk(vu[1])) || !v || v.ok === true) { send(res, 404, { error: 'not found' }); return true; }
    if (vu[2] === 'done') {
      if (await vidCount(sc.pk(vu[1])) !== v.n) { send(res, 400, { error: 'video incomplete' }); return true; }
      const done = Object.assign({}, meta, { vid: Object.assign({}, v, { ok: true }) }); await sc.put('sp.ph.' + vu[1], done); send(res, 200, { ok: true, meta: done }); return true;
    }
    const n = Number(vu[2]); if (!(n < v.n)) { send(res, 400, { error: 'bad piece' }); return true; }
    let buf; try { buf = await readRaw(req, VID_CH); } catch (e) { send(res, 413, { error: 'piece too large' }); return true; }
    if (buf.length !== (n === v.n - 1 ? v.size - n * VID_CH : VID_CH)) { send(res, 400, { error: 'bad piece size' }); return true; }
    await vidPut(sc.pk(vu[1]), n, buf); send(res, 200, { ok: true }); return true;
  }
  const pd = /^\/photo\/([a-z0-9]+)$/.exec(sub);
  if (pd && m === 'DELETE') {
    if (!PHOTO_ID.test(pd[1]) || !PHOTO_ID.test(sc.pk(pd[1]))) { send(res, 400, { error: 'bad id' }); return true; }
    await photoDel(sc.pk(pd[1])); if (sc.get('sp.ph.' + pd[1])) await sc.del('sp.ph.' + pd[1]);
    send(res, 200, { ok: true }); return true;
  }
  return false;
}
/* a couple's own password, never stored in the clear */
function pwHash(pw, salt) { return crypto.scryptSync(String(pw), salt, 32).toString('base64url'); }
function spaceCookie(sid) { const exp = String(Date.now() + 60 * 86400e3); return exp + '.' + sign('space:' + sid + ':' + exp + ':' + DB.spaces[sid].hash); }
// Invite key: lets another phone in the same party sign in from a QR code or link without typing the password. It is tied to the password, so changing or resetting the password cancels every invite link.
function inviteKey(sid) { return sign('invite:' + sid + ':' + DB.spaces[sid].hash).slice(0, 24); }
function spaceCookieOk(req, sid) {
  const sp = DB.spaces[sid]; if (!sp) return false;
  const m = new RegExp('(?:^|;\\s*)hts_' + sid + '=([^;]+)').exec(req.headers.cookie || ''); if (!m) return false;
  const [exp, sig] = m[1].split('.'); if (!exp || !sig) return false;
  const good = sign('space:' + sid + ':' + exp + ':' + sp.hash); if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return false;
  return Number(exp) > Date.now();
}
const tryHits = new Map();
// the album cookie is tied to the tour code, so changing the code signs every album viewer out
function albumCookie() { const c = groupCode(); return c ? sign('album:' + c).slice(0, 32) : ''; }
function albumOk(req) { const good = albumCookie(), v = /(?:^|;\s*)hta=([^;]+)/.exec(req.headers.cookie || ''); return !!good && !!v && v[1] === good; }
function tryOk(req, what, max) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), k = what + '|' + ip, now = Date.now();
  const a = (tryHits.get(k) || []).filter(t => now - t < 3600e3); if (a.length >= max) return false;
  a.push(now); tryHits.set(k, a); if (tryHits.size > 5000) tryHits.clear(); return true;
}
// A space is one travelling party of 1 to 4 people. The app has two sides (a and b); a party of two fills them, any other size shares one.
function groupLabel(pp) { return pp.length < 2 ? pp[0] : pp.slice(0, -1).join(', ') + ' & ' + pp[pp.length - 1]; }
function spacePeople(sp) { return Array.isArray(sp.people) && sp.people.length ? sp.people : [sp.names.a, sp.names.b]; }
function cleanName(v) { return String(v || '').replace(/\s+/g, ' ').trim().slice(0, 20); }
function spacesList() { return Object.keys(DB.spaces).map(sid => { const ks = scope(sid).keys(); return { sid, names: DB.spaces[sid].names, people: spacePeople(DB.spaces[sid]), trip: DB.spaces[sid].trip || '', at: DB.spaces[sid].at, photos: ks.filter(k => k.startsWith('sp.ph.')).length }; }).sort((x, y) => x.at - y.at); }
// forgotten password: a short temporary one we can read out to them. Signed-in phones are signed out, since the cookie is tied to the password.
async function spaceReset(sid) {
  const words = ['sol', 'mar', 'luna', 'playa', 'olivo', 'tapas', 'plaza', 'arroz'];
  const pw = words[crypto.randomInt(words.length)] + String(crypto.randomInt(100000)).padStart(5, '0');
  await spaceSetPw(sid, pw); return pw;
}
async function spaceSetPw(sid, pw) { const salt = crypto.randomBytes(12).toString('base64url'); await storePut('spaces', sid, Object.assign({}, DB.spaces[sid], { salt, hash: pwHash(pw, salt) })); }
// When the spaces live on a separate trip site, Home Team manages them over HTTP. Both services hold the same DATABASE_URL, which is the shared secret.
const ADMIN_TOK = process.env.DATABASE_URL ? crypto.createHmac('sha256', 'trip-admin').update(process.env.DATABASE_URL).digest('hex') : '';
function adminOk(req) { const g = Buffer.from(String(req.headers['x-trip-admin'] || '')), w = Buffer.from(ADMIN_TOK); return !!ADMIN_TOK && g.length === w.length && crypto.timingSafeEqual(g, w); }
async function spacesAdmin(m, sub) {   // sub: '' | '/<sid>' | '/<sid>/reset'  ->  [status, body]
  if (sub === '' && m === 'GET') return [200, { spaces: spacesList() }];
  const mm = /^\/([a-z0-9]{8})(\/reset)?$/.exec(sub); if (!mm) return [404, { error: 'not found' }];
  if (!DB.spaces[mm[1]]) return [404, { error: 'not found' }];
  if (!mm[2] && m === 'DELETE') { await spaceDelete(mm[1]); return [200, { ok: true }]; }
  if (mm[2] && m === 'POST') return [200, { ok: true, pw: await spaceReset(mm[1]) }];
  return [404, { error: 'not found' }];
}
async function spacesRemote(m, sub) {
  if (!ADMIN_TOK) return [200, { spaces: [], remote: true }];
  try { const r = await fetch(TRIP_SITE_URL + '/api/admin/spaces' + sub, { method: m, headers: { 'x-trip-admin': ADMIN_TOK }, signal: AbortSignal.timeout(20000) }); return [r.status, await r.json()]; }
  catch (e) { return [502, { error: 'The trip site did not answer. Try again in a minute.' }]; }
}
async function spaceDelete(sid) {
  const sc = scope(sid);
  for (const id of sc.keys()) { if (id.startsWith('sp.ph.')) await photoDel(sc.pk(id.slice(6))).catch(() => {}); await storeDel('tsp', sid + '~' + id); }
  await storeDel('spaces', sid); const set = tclients.get(sid); if (set) { set.forEach(r => { try { r.end(); } catch (e) {} }); tclients.delete(sid); }
}

// the owners' own trip page and the routes it calls, so their trip opens on the trip domain too
const OWN_TRIP_RE = /^\/(spain|follow)\/?$|^\/api\/(login|logout|state|events|trip-public|tour(\/.*)?|photo(\/.*)?|visit\/(like|comment)|doc\/trip\/.+|doc\/settings\/trip|push\/(subscribe|unsubscribe|test)|spaces(\/.*)?)$/;
// ----- the sample trip: a made-up couple's family page, for people who want to look before signing up. Read-only, nothing is stored. -----
const DEMO_SID = 'demodemo';
function demoFeed() {
  const at = (d, h) => Date.UTC(2026, 10, d, h - 1), t = {};
  for (let ci = 0; ci < 6; ci++) { t['sp.st.' + ci + '.a'] = { at: at(23 + ci, 18) }; t['sp.st.' + ci + '.b'] = { at: at(23 + ci, 18) }; }
  for (let day = 2; day <= 10; day++) for (let i = 0; i < 3; i++) t['sp.dn.' + day + '.' + i] = { by: i % 2 ? 'b' : 'a', at: at(21 + day, 17) };
  [0, 1, 2, 3, 5, 6, 9, 10, 12, 15].forEach((k, n) => { t['sp.fb.' + k + '.' + (n % 3 ? 'a' : 'b')] = { at: at(23 + (n % 8), 21) }; });
  [['Landed in Madrid! First stop: churros with chocolate.', 23, 11, 'a'], ['The Mosque-Cathedral in Córdoba is even bigger than it looks in photos.', 25, 16, 'b'],
   ['Sunset over the Alhambra from the Mirador de San Nicolás. Worth the climb.', 27, 19, 'a'], ['Paella by the beach in Valencia. We may never leave.', 29, 15, 'b'],
   ['Barcelona! Sagrada Família tomorrow.', 30, 20, 'a']].forEach((u, i) => { t['sp.pub.demo' + i + u[3]] = { text: u[0], by: u[3], at: at(u[1], u[2]) }; });
  const full = '1'.repeat(400);
  t['sp.cv.0.a'] = { f: full, done: true, at: at(24, 22) }; t['sp.cv.6.b'] = { f: full, done: true, at: at(29, 22) };
  return { names: { a: 'Ana', b: 'Luis' }, people: ['Ana', 'Luis'], trip: t, demo: true };
}
// The sample for the Barcelona + València trip: a made-up family of four, always six days into an eight-day trip, so the map, the
// "right now" line, the stamps and the ticked places all have something to show whenever someone looks.
const DEMO_BV = 'demonada';
function demoFeedBv() {
  const day = 864e5, now = Date.now(), start = new Date(now + 36e5 - 5 * day).toISOString().slice(0, 10), t0 = Date.parse(start + 'T00:00:00Z'), at = (d, h) => t0 + (d - 1) * day + (h - 1) * 36e5, t = {};
  t['sp.cfg.t'] = { start, first: 'b', nb: 4, nv: 3 };
  t['sp.st.0.a'] = { at: at(1, 18) }; t['sp.st.1.a'] = { at: at(5, 17) };
  for (let d = 1; d <= 6; d++) for (let i = 0; i < (d === 6 ? 2 : 3); i++) t['sp.dn.' + d + '.' + i] = { by: 'p' + (i % 4), at: at(d, 17) };
  [0, 1, 2, 3, 5, 6, 9, 10, 12].forEach((k, n) => { t['sp.fb.' + k + '.a'] = { at: at(1 + (n % 6), 21) }; });
  [['Landed in Barcelona! First stop: hot chocolate and churros.', 1, 17, 'p0'], ['Sagrada Família. Nobody said a word for the first five minutes inside.', 2, 12, 'p1'],
   ['Mateo found the mosaic lizard at Park Güell and will not stop talking about it.', 4, 13, 'p0'], ['Three hours on the train and we are in Valencia. The lights in the main square are something.', 5, 20, 'p2'],
   ['Climbed all 207 steps of the Miguelete. Paella tomorrow.', 6, 13, 'p1']].forEach((u, i) => { t['sp.pub.demo' + i + 'a'] = { text: u[0], by: u[3], day: u[1], at: at(u[1], u[2]) }; });
  const people = ['Ana', 'Luis', 'Sofía', 'Mateo'];
  return { names: { a: 'Ana, Luis, Sofía & Mateo', b: 'Ana, Luis, Sofía & Mateo' }, people, trip: t, demo: true };
}
const DEMOS = { [DEMO_SID]: { feed: demoFeed, page: '/spain.html' }, [DEMO_BV]: { feed: demoFeedBv, page: '/bcn.html' } };
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname, m = req.method;
  const tripSite = TRIP_ONLY || TRIP_HOSTS.includes(String(req.headers.host || '').toLowerCase().replace(/:\d+$/, ''));
  if (tripSite) {
    // only the sign-up page, the spaces, the owners' own trip (behind the Home Team passphrase, like anywhere else) and the files they need;
    // the rest of Home Team (the planner, calendar, places) is not reachable here
    if (p === '/' || p === '/index.html') { res.writeHead(302, { location: '/join' }); return res.end(); }
    const okPage = p === '/join' || p === '/demo' || p === '/album' || p.startsWith('/api/album') || p === '/healthz' || p === '/api/find' || OWN_TRIP_RE.test(p) || /^\/t\/[a-z0-9]{8}(\/follow)?\/?$/.test(p) || p === '/api/join' || p.startsWith('/api/t/') || p.startsWith('/api/admin/spaces') || (/^\/[A-Za-z0-9._-]+\.(png|jpg|svg|ico|webmanifest|woff2?)$/.test(p) || p === '/qr.js');
    if (!okPage) return send(res, 404, { error: 'not found' });
  } else if (TRIP_REMOTE && (p === '/join' || /^\/t\//.test(p))) { res.writeHead(302, { location: TRIP_SITE_URL + p }); return res.end(); }
  else if (TRIP_REMOTE && (p === '/api/join' || p === '/api/find' || p.startsWith('/api/t/'))) return send(res, 404, { error: 'not found' });
  if (p === '/healthz') return send(res, 200, { ok: true, version: VERSION, build: BUILD, store: pool ? 'postgres' : 'file', calendar: calendar.enabled, push: push.enabled, clients: clients.size });
  if (p === '/api/login' && m === 'POST') {
    const body = await readJson(req).catch(() => ({}));
    if (!keyOk(body.key)) { await new Promise(r => setTimeout(r, 600)); return send(res, 401, { error: 'wrong passphrase' }); }
    const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
    return send(res, 200, { ok: true }, { 'set-cookie': 'ht=' + makeCookie() + '; Path=/; Max-Age=' + 30 * 86400 + '; HttpOnly; SameSite=Lax' + secure });
  }
  if (p.startsWith('/api/') && !p.startsWith('/api/t/') && await tripPublic(req, res, m, p.slice(4), scope(''), cookieOk(req))) return;
  // ----- the other couples: sign up with the group code, then their own space under /api/t/<sid>/ -----
  // ----- the tour album by code: anyone holding the tour code can look at the photos people chose to share with the whole tour. Look only: no names to type, nothing to add. -----
  if (p === '/api/album/login' && m === 'POST') {
    const b = await readJson(req, 1024).catch(() => ({}));
    if (!tryOk(req, 'album', 20)) return send(res, 429, { error: 'Too many tries. Wait an hour and try again.' });
    const code = groupCode(), got = String(b.code || '').trim().toLowerCase();
    if (!code || got !== code) { await new Promise(r => setTimeout(r, 600)); return send(res, 401, { error: 'That tour code is not right.' }); }
    const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
    return send(res, 200, { ok: true }, { 'set-cookie': 'hta=' + albumCookie() + '; Path=/; Max-Age=' + 30 * 86400 + '; HttpOnly; SameSite=Lax' + secure });
  }
  if (p === '/api/album' && m === 'GET') {
    if (!albumOk(req)) return send(res, 401, { error: 'locked' });
    return send(res, 200, { photos: tourList(null).map(x => ({ src: x.src, id: x.id, city: x.city, day: x.day, cap: x.cap, w: x.w, h: x.h, at: x.at, who: x.who, group: x.group, vid: x.vid })) }, { 'cache-control': 'no-store' });
  }
  const am = /^\/api\/album\/(home|[a-z0-9]{8})\/([a-z0-9]+)\/(t|f|v)$/.exec(p);
  if (am && (m === 'GET' || m === 'HEAD')) {
    if (!albumOk(req)) return send(res, 401, { error: 'locked' });
    const src = am[1] === 'home' ? '' : am[1]; if (src && !DB.spaces[src]) return send(res, 404, { error: 'not found' });
    const o = scope(src), meta = o.get('sp.ph.' + am[2]);
    if (!PHOTO_ID.test(o.pk(am[2])) || !meta || meta.tour !== true) return send(res, 404, { error: 'not found' });
    if (am[3] === 'v') return vidServe(req, res, m, o.pk(am[2]), meta.vid);
    const buf = await photoGet(o.pk(am[2]), am[3]); if (!buf) return send(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': buf.length, 'cache-control': 'private, max-age=3600' }); return res.end(m === 'HEAD' ? undefined : buf);
  }
  if (p === '/api/join' && m === 'POST') {
    let b; try { b = await readJson(req, 2048); } catch (e) { return send(res, 400, { error: e.message }); }
    if (!tryOk(req, 'join', 10)) return send(res, 429, { error: 'Too many tries. Wait an hour and try again.' });
    const trip = Object.prototype.hasOwnProperty.call(TRIPS, b.trip) ? String(b.trip) : '', code = trip ? tripCode(trip) : groupCode(), got = String(b.code || '').trim().toLowerCase();
    const ca = Buffer.from(got), cb = Buffer.from(code);
    if (code.length < 4 || ca.length !== cb.length || !crypto.timingSafeEqual(ca, cb)) { await new Promise(r => setTimeout(r, 600)); return send(res, 401, { error: 'That group code is not right.' }); }
    const people = (Array.isArray(b.people) ? b.people : [b.a, b.b]).slice(0, 4).map(cleanName).filter(Boolean), pw = String(b.pw || '');
    if (!people.length) return send(res, 400, { error: 'Type at least one first name.' });
    const a = people.length === 2 ? people[0] : groupLabel(people), bn = people.length === 2 ? people[1] : a;
    if (pw.length < 4 || pw.length > 60) return send(res, 400, { error: 'Pick a password of at least 4 characters.' });
    if (Object.keys(DB.spaces).length >= 40) return send(res, 400, { error: 'No more spaces can be created.' });
    let sid; do { sid = crypto.randomBytes(8).toString('hex').replace(/[^a-z0-9]/g, '').slice(0, 8); } while (!SID_RE.test(sid) || DB.spaces[sid]);
    const salt = crypto.randomBytes(12).toString('base64url');
    await storePut('spaces', sid, Object.assign({ names: { a, b: bn }, people, salt, hash: pwHash(pw, salt), at: Date.now() }, trip ? { trip } : {}));
    const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
    return send(res, 200, { ok: true, sid, k: inviteKey(sid) }, { 'set-cookie': 'hts_' + sid + '=' + spaceCookie(sid) + '; Path=/; Max-Age=' + 60 * 86400 + '; HttpOnly; SameSite=Lax' + secure });
  }
  // lost the link: find a space again from one first name and the password
  if (p === '/api/find' && m === 'POST') {
    let b; try { b = await readJson(req, 1024); } catch (e) { return send(res, 400, { error: e.message }); }
    if (!tryOk(req, 'find', 12)) return send(res, 429, { error: 'Too many tries. Wait an hour and try again.' });
    const nm = cleanName(b.name).toLowerCase(), pw = String(b.pw || '');
    const hit = nm && pw ? Object.keys(DB.spaces).find(sid => { const sp = DB.spaces[sid]; if (!spacePeople(sp).some(n => n.toLowerCase() === nm)) return false; const x = Buffer.from(sp.hash), y = Buffer.from(pwHash(pw, sp.salt)); return x.length === y.length && crypto.timingSafeEqual(x, y); }) : null;
    if (!hit) { await new Promise(r => setTimeout(r, 600)); return send(res, 404, { error: 'No space matches that name and password.' }); }
    const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
    return send(res, 200, { ok: true, sid: hit }, { 'set-cookie': 'hts_' + hit + '=' + spaceCookie(hit) + '; Path=/; Max-Age=' + 60 * 86400 + '; HttpOnly; SameSite=Lax' + secure });
  }
  if (p.startsWith('/api/admin/spaces')) { if (TRIP_REMOTE || !adminOk(req)) return send(res, 404, { error: 'not found' }); const r = await spacesAdmin(m, p.slice(17)); return send(res, r[0], r[1], { 'cache-control': 'no-store' }); }
  const tm = /^\/api\/t\/([a-z0-9]{8})(\/.*)$/.exec(p);
  if (tm) {
    const sid = tm[1], sub = tm[2], sp = DB.spaces[sid];
    if (DEMOS[sid] && !sp) return sub === '/trip-public' && m === 'GET' ? send(res, 200, DEMOS[sid].feed(), { 'cache-control': 'no-store' }) : send(res, 404, { error: 'not found' });
    if (!sp) return send(res, 404, { error: 'no such trip space' });
    const sc = scope(sid), authed = spaceCookieOk(req, sid);
    if (sub === '/login' && m === 'POST') {
      const b = await readJson(req).catch(() => ({}));
      if (!tryOk(req, 'login:' + sid, 20)) return send(res, 429, { error: 'Too many tries. Wait an hour and try again.' });
      const good = Buffer.from(b.k ? inviteKey(sid) : sp.hash), got = Buffer.from(b.k ? String(b.k) : pwHash(b.key || '', sp.salt));
      if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) { await new Promise(r => setTimeout(r, 600)); return send(res, 401, { error: 'wrong passphrase' }); }
      const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
      return send(res, 200, { ok: true }, { 'set-cookie': 'hts_' + sid + '=' + spaceCookie(sid) + '; Path=/; Max-Age=' + 60 * 86400 + '; HttpOnly; SameSite=Lax' + secure });
    }
    if (await tripPublic(req, res, m, sub, sc, authed)) return;
    if (!authed) return send(res, 401, { error: 'locked', needsKey: true });
    if (sub === '/state' && m === 'GET') { const trip = {}; sc.keys().forEach(id => { trip[id] = sc.get(id); }); return send(res, 200, { tenant: true, items: {}, trip, settings: { main: { names: sp.names } }, people: spacePeople(sp), invite: inviteKey(sid), push: { enabled: false } }, { 'cache-control': 'no-store' }); }
    if (sub === '/names' && m === 'PUT') {
      let b; try { b = await readJson(req, 1024); } catch (e) { return send(res, 400, { error: e.message }); }
      const a = cleanName(b.a), bn = cleanName(b.b); if (!a || !bn) return send(res, 400, { error: 'need both names' });
      await storePut('spaces', sid, Object.assign({}, sp, { names: { a, b: bn } })); tbroadcast(sid, { t: 'names', names: { a, b: bn } });
      return send(res, 200, { ok: true });
    }
    if (sub === '/password' && m === 'PUT') {   // already signed in, so no old password is asked: this is also how a temporary one gets replaced
      let b; try { b = await readJson(req, 1024); } catch (e) { return send(res, 400, { error: e.message }); }
      const pw = String(b.pw || ''); if (pw.length < 4 || pw.length > 60) return send(res, 400, { error: 'Pick a password of at least 4 characters.' });
      await spaceSetPw(sid, pw);
      const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
      return send(res, 200, { ok: true }, { 'set-cookie': 'hts_' + sid + '=' + spaceCookie(sid) + '; Path=/; Max-Age=' + 60 * 86400 + '; HttpOnly; SameSite=Lax' + secure });
    }
    if (sub === '/events' && m === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(': hello\n\n'); if (!tclients.has(sid)) tclients.set(sid, new Set()); tclients.get(sid).add(res); req.on('close', () => { const set = tclients.get(sid); if (set) set.delete(res); }); return;
    }
    if (await tripAuthed(req, res, m, sub, sc)) return;
    const dm = /^\/doc\/trip\/([^/]+)$/.exec(sub);
    if (dm) {
      const id = decodeURIComponent(dm[1]);
      if (!ID_RE.test(id) || id.length > 64 || id.includes('~') || !id.startsWith('sp.')) return send(res, 400, { error: 'bad path' });
      if (m === 'PUT') {
        let data; try { data = await readJson(req, 65536); } catch (e) { return send(res, 400, { error: e.message }); }
        if (!data || typeof data !== 'object' || Array.isArray(data)) return send(res, 400, { error: 'body must be an object' });
        if (id.startsWith('sp.ph.') && !sc.get(id)) return send(res, 400, { error: 'no such photo' });
        if (id.startsWith('sp.ph.')) { const was = sc.get(id).vid; if (was) data.vid = was; else delete data.vid; }
        if (!sc.get(id) && sc.keys().length >= 6000) return send(res, 400, { error: 'this space is full' });
        await sc.put(id, data); return send(res, 200, { ok: true });
      }
      if (m === 'DELETE') { if (id.startsWith('sp.ph.')) await photoDel(sc.pk(id.slice(6))).catch(() => {}); await sc.del(id); return send(res, 200, { ok: true }); }
    }
    return send(res, 404, { error: 'not found' });
  }
  if (p === '/follow' || p === '/follow/') return serveStatic(req, res, '/spain.html');
  const tp = /^\/t\/([a-z0-9]{8})(\/follow)?\/?$/.exec(p);
  if (p === '/demo' || p === '/demo/') { res.writeHead(302, { location: url.searchParams.get('trip') === 'bv' ? '/t/' + DEMO_BV + '/follow' : '/t/' + DEMO_SID + '/follow#tour' }); return res.end(); }
  if (tp && (m === 'GET' || m === 'HEAD')) { if (DB.spaces[tp[1]]) return serveStatic(req, res, spacePage(DB.spaces[tp[1]])); if (DEMOS[tp[1]] && tp[2]) return serveStatic(req, res, DEMOS[tp[1]].page); res.writeHead(302, { location: '/join' }); return res.end(); }
  if (p === '/api/logout' && m === 'POST') return send(res, 200, { ok: true }, { 'set-cookie': 'ht=; Path=/; Max-Age=0' });
  if (p.startsWith('/api/')) {
    if (!cookieOk(req)) return send(res, 401, { error: 'locked', needsKey: !!KEY });
    if (p === '/api/state' && m === 'GET') { const out = {}; COLLS.filter(c => !PRIVATE_COLLS.includes(c)).forEach(c => { out[c] = DB[c]; }); out.pushDevices = Object.values(DB.push).map(r => ({ person: r.person, ua: r.ua || '', createdAt: r.createdAt })); out.push = { enabled: push.enabled, publicKey: push.status.publicKey }; out.calendar = calendar.status; out.onTripHost = tripSite; out.tripSite = { url: TRIP_SITE_URL, remote: TRIP_REMOTE, envCode: !!process.env.TRIP_GROUP_CODE, code: groupCode() }; out.locked = !!KEY; out.version = VERSION; out.build = BUILD; return send(res, 200, out); }
    if (p === '/api/push/subscribe' && m === 'POST') {
      let body; try { body = await readJson(req, 16384); } catch (e) { return send(res, 400, { error: e.message }); }
      if (!push.enabled) return send(res, 200, { ok: false, reason: 'push not configured' });
      if (!body || !body.sub || !body.sub.endpoint || !['a', 'b'].includes(body.person)) return send(res, 400, { error: 'need person and sub' });
      const id = crypto.createHash('sha256').update(body.sub.endpoint).digest('hex').slice(0, 24);
      await storePut('push', id, { person: body.person, sub: body.sub, createdAt: Date.now(), ua: String(req.headers['user-agent'] || '').slice(0, 80) });
      return send(res, 200, { ok: true, id });
    }
    if (p === '/api/push/unsubscribe' && m === 'POST') {
      let body; try { body = await readJson(req, 16384); } catch (e) { return send(res, 400, { error: e.message }); }
      if (body && body.endpoint) { const id = crypto.createHash('sha256').update(body.endpoint).digest('hex').slice(0, 24); await storeDel('push', id); }
      return send(res, 200, { ok: true });
    }
    if (p === '/api/push/test' && m === 'POST') {
      let body; try { body = await readJson(req, 1024); } catch (e) { body = {}; }
      const person = ['a', 'b'].includes(body.person) ? body.person : 'a';
      const n = await push.sendTo(person, { title: 'Home Team is talking to this phone', body: 'Notifications are on.', tag: 'test', url: '/' }, pushSubs(), dropSub);
      return send(res, 200, { ok: true, sent: n });
    }
    if (await tripAuthed(req, res, m, p.slice(4), scope(''))) return;
    // who has joined: names and counts only, never their photos or notes
    if (p === '/api/spaces' || p.startsWith('/api/spaces/')) { const r = await (TRIP_REMOTE ? spacesRemote : spacesAdmin)(m, p.slice(11)); return send(res, r[0], r[1], { 'cache-control': 'no-store' }); }
    if (p === '/api/place' && m === 'GET') {
      // follows a Google Maps share link (maps.app.goo.gl/…) to the full URL and reads the place name from it
      const out = await resolvePlace(url.searchParams.get('url') || '');
      return out ? send(res, 200, out) : send(res, 400, { error: 'not a Google Maps link' });
    }
    if (p === '/api/calendar' && m === 'GET') {
      const wk = url.searchParams.get('week') || currentWeekKey();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(wk)) return send(res, 400, { error: 'bad week' });
      try { return send(res, 200, await calendar.listWeek(wk, url.searchParams.get('force') === '1')); }
      catch (e) { calendar.status.lastError = e.message; return send(res, 200, { connected: true, events: [], error: e.message }); }
    }
    if (p === '/api/events' && m === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(': hello\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
    }
    const dm = /^\/api\/doc\/([a-z]+)\/([^/]+)$/.exec(p);
    if (dm) {
      const coll = dm[1], id = decodeURIComponent(dm[2]);
      if (!COLLS.includes(coll) || PRIVATE_COLLS.includes(coll) || !ID_RE.test(id)) return send(res, 400, { error: 'bad path' });
      if (m === 'PUT') {
        let data; try { data = await readJson(req, 65536); } catch (e) { return send(res, 400, { error: e.message }); }
        if (!data || typeof data !== 'object' || Array.isArray(data)) return send(res, 400, { error: 'body must be an object' });
        const prev = DB[coll][id];
        if (coll === 'items' && prev && prev.gcalEventId && !data.gcalEventId) data.gcalEventId = prev.gcalEventId; // clients never carry the event id
        await storePut(coll, id, data); broadcast({ t: 'doc', coll, id, data });
        if (coll === 'items') afterItemWrite(id, data);
        if (coll === 'feed' && !prev) { onFeed(data); pruneFeed(); }
        if (coll === 'settings' && id === 'main') { const a = JSON.stringify([(prev || {}).names, (prev || {}).calendarAreas]), b = JSON.stringify([data.names, data.calendarAreas]); if (a !== b) resyncFuture(); }
        if (coll === 'projects' && prev && prev.name !== data.name) Object.entries(DB.items).forEach(([iid, it]) => { if (it.projectId === id && it.week) afterItemWrite(iid, it); });
        return send(res, 200, { ok: true });
      }
      if (m === 'DELETE') {
        const prev = DB[coll][id];
        await storeDel(coll, id); broadcast({ t: 'doc', coll, id, data: null });
        if (coll === 'items' && prev) calendar.removeItem(id, prev).then(() => broadcast({ t: 'calendar', week: prev.week || null }));
        return send(res, 200, { ok: true });
      }
    }
    return send(res, 404, { error: 'not found' });
  }
  if (m !== 'GET' && m !== 'HEAD') return send(res, 405, { error: 'method' });
  if (/^\/(ex\/)?[A-Za-z0-9._-]*$/.test(p) && !p.includes('..')) return serveStatic(req, res, p);
  return send(res, 404, { error: 'not found' });
}

/* ---------- Spain trip reminders: the planner publishes its schedule as sp.rem.list; each item is sent once ---------- */
async function tripReminders() {
  const list = (DB.trip['sp.rem.list'] || {}).items; if (!push.enabled || !Array.isArray(list)) return;
  const sent = Object.assign({}, (DB.trip['sp.rem.sent'] || {}).ids || {}), now = Date.now(); let changed = false;
  for (const it of list) {
    if (!it || typeof it.id !== 'string' || typeof it.at !== 'number' || sent[it.id]) continue;
    if (it.at <= now && now - it.at < 15 * 60e3) {
      for (const person of ['a', 'b']) {
        const opt = DB.trip['sp.remopt.' + person]; if (opt && opt.on === false) continue;
        await push.sendTo(person, { title: String(it.title || '').slice(0, 90), body: String(it.body || '').slice(0, 240), tag: 'trip-' + it.id.slice(0, 40), url: '/spain#days' }, pushSubs(), dropSub);
      }
      sent[it.id] = now; changed = true;
    }
  }
  if (changed) { Object.keys(sent).forEach(k => { if (now - sent[k] > 14 * 86400e3) delete sent[k]; }); await storePut('trip', 'sp.rem.sent', { ids: sent }); }
}
if (!TRIP_ONLY) setInterval(() => tripReminders().catch(e => console.warn('[trip reminders]', e.message)), 60e3).unref();

storeInit().then(photoInit).then(vidInit).then(() => {
  http.createServer((req, res) => handle(req, res).catch(e => { console.error('[http]', e); try { send(res, 500, { error: 'server error' }); } catch (x) {} })).listen(PORT, () => {
    console.log('Home Team v' + VERSION + ' (' + BUILD + ') on :' + PORT + (KEY ? ' (passphrase set)' : ' (NO HOME_TEAM_KEY: open to anyone with the URL)'));
    if (!TRIP_ONLY) calendar.probe(); else console.log('[trip] trip-only site: sign-up at /join' + (groupCode() ? '' : ' (set TRIP_GROUP_CODE)'));
  });
}).catch(e => { console.error('[boot] store failed', e); process.exit(1); });
