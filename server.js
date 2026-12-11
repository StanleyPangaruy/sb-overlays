import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createAuth, safeNext } from './server/auth.js';
import { aiConfigured, rewriteTicker } from './server/ai-ticker.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
// Local use: settings from .env. On the VPS they come from cPanel's environment variables instead.
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* no .env file */ }
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
// Each style of the lower third keeps its own settings file.
// usual = everyday events (/overlay), sb = Sangguniang Bayan sessions (/overlay?theme=sb).
const STYLES = ['usual', 'sb'];
const STATE_FILES = {
  usual: path.join(DATA_DIR, 'state.json'),
  sb: path.join(DATA_DIR, 'state-sb.json'),
};
const LOGO_FILE = path.join(DATA_DIR, 'logo');
const PORT = Number(process.env.PORT) || 3000;
const auth = createAuth({
  password: process.env.CONTROL_PASSWORD,
  secret: process.env.SESSION_SECRET,
  secureCookies: process.env.NODE_ENV === 'production',
});

const DEFAULT_STATE = {
  liveLabel: 'LIVE',
  title: 'MAGNOLIA DISTRICT ASSEMBLY',
  // Second line, on the white bar under the title. Empty hides the white bar.
  subtitle: '',
  showClock: true,
  timeZone: 'Asia/Manila',
  showSocial: true,
  social: {
    website: 'livelopez.gov.ph',
    youtube: 'Municipality of Lopez, Quezon',
    facebook: 'municipalityoflopez.quezon',
    instagram: 'municipalityoflopezquezon',
  },
  tickerVisible: true,
  tickerItems: [
    '#LIVELopez #MunicipalityofLopez #DistrictAssembly #DistrictMagnolia',
  ],
  tickerSeparator: '•',
  tickerSpeed: 80,
  colors: {
    bar: '#d7141a',
    ticker: '#0c2d6b',
    clock: '#1d5fc4',
  },
  logoVersion: 0,
  // Top-right badge that spins between these logos every `seconds`.
  cornerLogos: {
    visible: true,
    images: ['/assets/corner-live-lopez.png', '/assets/corner-pictu.png'],
    seconds: 8,
  },
};

// Settings both styles share: the logo and corner badge. They live in state.json.
const SHARED_KEYS = ['logoVersion', 'cornerLogos'];
// What the SB style starts from on a fresh install: red and blue swapped.
const SB_DEFAULTS = {
  liveLabel: 'LIVE',
  title: 'SANGGUNIANG BAYAN SESSION',
  subtitle: 'SANGGUNIANG BAYAN NG LOPEZ, QUEZON',
  tickerVisible: false, // SB sessions: no ticker, the white bar shows the second line
  colors: { bar: '#0c2d6b', ticker: '#d7141a', clock: '#ef4146' },
};

const isShared = (k) => SHARED_KEYS.includes(k);
const ownPart = (obj) => Object.fromEntries(Object.entries(obj).filter(([k]) => !isShared(k)));
const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));
const toStyle = (v) => (STYLES.includes(v) ? v : 'usual');

function defaultsFor(style) {
  const d = structuredClone(DEFAULT_STATE);
  return style === 'sb' ? deepMerge(d, structuredClone(SB_DEFAULTS)) : d;
}

const states = { usual: defaultsFor('usual'), sb: defaultsFor('sb') };

// The full settings one style's overlay sees: its own settings plus the shared ones.
function view(style) {
  return style === 'usual' ? states.usual : { ...states.sb, ...pick(states.usual, SHARED_KEYS) };
}

async function readJson(file) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; }
}

// First start on a new server (no data/ yet): begin with what the static (Vercel) version shows now.
const SEED_KEYS = ['liveLabel', 'title', 'subtitle', 'showClock', 'timeZone', 'showSocial', 'social', 'tickerVisible', 'tickerItems', 'tickerSeparator', 'tickerSpeed', 'colors'];
async function staticSeed(name) {
  const cfg = await readJson(path.join(ROOT, 'static', name));
  return cfg ? pick(cfg, SEED_KEYS) : null;
}

// Drop settings from older versions that no longer exist (speaker name plates, committees, themes).
function dropOldKeys(obj) {
  for (const k of Object.keys(obj)) if (!Object.hasOwn(DEFAULT_STATE, k)) delete obj[k];
  return obj;
}

async function loadState() {
  const saved = await readJson(STATE_FILES.usual);
  const seed = saved ? null : await staticSeed('config.json');
  if (seed) console.log('  First start: copied title and ticker from static/config.json');
  const usual = deepMerge(defaultsFor('usual'), saved || seed || {});
  const oldTheme = usual.themes?.sb; // older versions kept the SB look inside state.json
  dropOldKeys(usual);
  states.usual = usual;

  const savedSb = await readJson(STATE_FILES.sb);
  if (savedSb) {
    states.sb = dropOldKeys(deepMerge(defaultsFor('sb'), ownPart(savedSb)));
  } else {
    // First run with separate styles: start SB as a copy of what's set now, with the SB colors.
    states.sb = deepMerge(structuredClone(ownPart(usual)), {
      colors: oldTheme?.colors || SB_DEFAULTS.colors,
    });
    if (seed) deepMerge(states.sb, (await staticSeed('config-sb.json')) || {});
    saveState('sb');
  }
  if (oldTheme || seed) saveState('usual'); // drop the old `themes` entry from state.json
}

const saveTimers = {};
function saveState(style) {
  clearTimeout(saveTimers[style]);
  saveTimers[style] = setTimeout(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const data = style === 'usual' ? states.usual : ownPart(states.sb);
    await fs.writeFile(STATE_FILES[style], JSON.stringify(data, null, 2));
  }, 200);
}

function deepMerge(target, src) {
  for (const [k, v] of Object.entries(src ?? {})) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object') {
      deepMerge(target[k], v);
    } else {
      target[k] = v;
    }
  }
  return target;
}

// Apply a change from the control panel to one style. Shared settings change for both.
function applyPatch(style, patch) {
  style = toStyle(style);
  const allowed = Object.entries(patch ?? {}).filter(([k]) => Object.hasOwn(DEFAULT_STATE, k));
  const shared = Object.fromEntries(allowed.filter(([k]) => isShared(k)));
  const own = Object.fromEntries(allowed.filter(([k]) => !isShared(k)));
  const sharedChanged = Object.keys(shared).length > 0;

  if (sharedChanged) deepMerge(states.usual, shared);
  deepMerge(states[style], own);

  if (sharedChanged) saveState('usual');
  saveState(style);
  for (const st of sharedChanged ? STYLES : [style]) broadcastState(st);
}

function resetStyle(style) {
  // Keep the shared settings (logo, corner badge); reset this style's own ones.
  const keep = pick(states.usual, SHARED_KEYS);
  states[style] = defaultsFor(style);
  if (style === 'usual') Object.assign(states.usual, keep);
  saveState(style);
  broadcastState(style);
}

// ---------- Facebook ----------
async function fetchFacebookPosts(limit = 10) {
  const pageId = process.env.FB_PAGE_ID;
  const token = process.env.FB_PAGE_TOKEN;
  const version = process.env.FB_API_VERSION || 'v23.0';
  if (!pageId || !token) {
    const err = new Error('Facebook is not configured. Set FB_PAGE_ID and FB_PAGE_TOKEN in .env, then restart.');
    err.status = 400;
    throw err;
  }
  const url = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}/posts`);
  url.searchParams.set('fields', 'message,created_time,permalink_url');
  url.searchParams.set('limit', String(Math.min(Math.max(limit, 1), 50)));
  url.searchParams.set('access_token', token);
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body?.error?.message || `Facebook API error ${res.status}`);
    err.status = 502;
    throw err;
  }
  return (body.data || [])
    .filter((p) => p.message)
    .map((p) => ({
      id: p.id,
      created: p.created_time,
      url: p.permalink_url,
      message: p.message,
    }));
}

// ---------- HTTP ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
};

const ROUTES = { '/': '/control.html', '/overlay': '/overlay.html', '/control': '/control.html' };

function sendJson(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function readBody(req, max = 5 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw Object.assign(new Error('Payload too large'), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

const LOGO_TYPES = { 'image/png': true, 'image/jpeg': true, 'image/webp': true, 'image/svg+xml': true };

// OBS loads these without logging in. Everything else (panel, API) needs a login when CONTROL_PASSWORD is set.
const PUBLIC_PATHS = new Set(['/overlay', '/overlay.html', '/overlay.js', '/overlay.css', '/logo', '/login', '/login.html', '/favicon.ico']);
const isPublic = (p) => PUBLIC_PATHS.has(p) || p.startsWith('/assets/');

function redirect(res, location, status = 302, headers = {}) {
  res.writeHead(status, { location, 'cache-control': 'no-store', ...headers });
  res.end();
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    // ---------- Login ----------
    if (p === '/login' && req.method === 'GET') {
      if (auth.isAuthed(req)) return redirect(res, safeNext(url.searchParams.get('next')));
      const page = await fs.readFile(path.join(PUBLIC_DIR, 'login.html'));
      res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
      return res.end(page);
    }
    if (p === '/login' && req.method === 'POST') {
      const form = new URLSearchParams((await readBody(req, 4096)).toString('utf8'));
      const next = safeNext(form.get('next'));
      if (!auth.enabled) return redirect(res, next, 303);
      if (!auth.sameOrigin(req)) return sendJson(res, 403, { error: 'Cross-site request blocked' });
      const back = (error) => redirect(res, `/login?error=${error}&next=${encodeURIComponent(next)}`, 303);
      if (auth.tooManyTries(req)) return back('wait');
      if (!auth.checkPassword(form.get('password') || '')) {
        auth.recordFailure(req);
        return back('wrong');
      }
      return redirect(res, next, 303, { 'set-cookie': auth.loginCookie(req) });
    }
    if (p === '/logout') return redirect(res, '/login', 303, { 'set-cookie': auth.logoutCookie(req) });

    // ---------- Who may do what ----------
    if (!isPublic(p) && !auth.isAuthed(req)) {
      if (p.startsWith('/api/')) return sendJson(res, 401, { error: 'Log in first.', login: true });
      return redirect(res, `/login?next=${encodeURIComponent(p === '/' ? '/control' : p + url.search)}`);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && !auth.sameOrigin(req)) {
      return sendJson(res, 403, { error: 'Cross-site request blocked' });
    }

    const style = toStyle(url.searchParams.get('style'));
    if (p === '/api/state' && req.method === 'GET') return sendJson(res, 200, view(style));
    if (p === '/api/state' && req.method === 'POST') {
      applyPatch(style, JSON.parse((await readBody(req)).toString('utf8') || '{}'));
      return sendJson(res, 200, view(style));
    }
    if (p === '/api/reset' && req.method === 'POST') {
      resetStyle(style);
      return sendJson(res, 200, view(style));
    }
    if (p === '/api/facebook/posts' && req.method === 'GET') {
      const posts = await fetchFacebookPosts(Number(url.searchParams.get('limit')) || 10);
      return sendJson(res, 200, { posts });
    }
    if (p === '/api/facebook/status' && req.method === 'GET') {
      return sendJson(res, 200, { configured: Boolean(process.env.FB_PAGE_ID && process.env.FB_PAGE_TOKEN) });
    }
    if (p === '/api/session' && req.method === 'GET') {
      return sendJson(res, 200, { passwordOn: auth.enabled });
    }
    if (p === '/api/ai/status' && req.method === 'GET') {
      return sendJson(res, 200, { configured: aiConfigured() });
    }
    if (p === '/api/ai/ticker' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req, 512 * 1024)).toString('utf8') || '{}');
      const s = view(style);
      const result = await rewriteTicker({
        posts: body.posts,
        current: Array.isArray(body.current) ? body.current : s.tickerItems,
        liveLabel: s.liveLabel,
        title: s.title,
        timeZone: s.timeZone,
      });
      return sendJson(res, 200, result);
    }
    if (p === '/api/logo' && req.method === 'POST') {
      const type = (req.headers['content-type'] || '').split(';')[0];
      if (!LOGO_TYPES[type]) return sendJson(res, 415, { error: 'Use PNG, JPG, WEBP or SVG' });
      const buf = await readBody(req);
      await fs.mkdir(DATA_DIR, { recursive: true });
      await fs.writeFile(LOGO_FILE, buf);
      await fs.writeFile(LOGO_FILE + '.type', type);
      applyPatch('usual', { logoVersion: Date.now() });
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/logo' && req.method === 'GET') {
      if (existsSync(LOGO_FILE)) {
        const type = await fs.readFile(LOGO_FILE + '.type', 'utf8').catch(() => 'image/png');
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
        return res.end(await fs.readFile(LOGO_FILE));
      }
      // No uploaded logo: use the bundled default, else the placeholder.
      const fallback = existsSync(path.join(PUBLIC_DIR, 'assets', 'logo.png')) ? '/assets/logo.png' : '/assets/logo-placeholder.svg';
      res.writeHead(302, { location: fallback });
      return res.end();
    }

    // static files
    const rel = ROUTES[p] || p;
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'Forbidden' });
    const data = await fs.readFile(file).catch(() => null);
    if (!data) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  } catch (err) {
    sendJson(res, err.status || 500, { error: err.message });
  }
});

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws' });

const stateMsg = (style) => JSON.stringify({ type: 'state', style, state: view(style) });

function broadcastState(style) {
  const data = stateMsg(style);
  for (const c of wss.clients) if (c.readyState === 1) c.send(data);
}

wss.on('connection', (ws, req) => {
  // Clients get every style's settings; each overlay shows only its own (?style=…).
  const connStyle = toStyle(new URL(req.url, 'http://localhost').searchParams.get('style'));
  // OBS overlays connect without a login and only receive. Changes need a logged-in panel on this site.
  const canWrite = auth.canWrite(req);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  for (const st of STYLES) ws.send(stateMsg(st));
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type !== 'patch') return;
      if (!canWrite) return ws.send(JSON.stringify({ type: 'error', error: 'Log in first.', login: true }));
      applyPatch(msg.style || connStyle, msg.patch);
    } catch {
      /* ignore malformed */
    }
  });
});

// Heartbeat: a ping every 25 s keeps idle connections open through proxies (Cloudflare closes
// silent ones after ~100 s) and drops clients that stopped answering.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 25_000);
wss.on('close', () => clearInterval(heartbeat));

await loadState();
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  [!] Port ${PORT} is already in use. LGU Overlays is probably already running in another window.`);
    console.error(`      Close that window first, or set a different PORT in .env.\n`);
    process.exit(1);
  }
  throw err;
});
wss.on('error', () => {}); // listen errors are handled on `server` above
// HOST=127.0.0.1 on the VPS, so only Apache on the same server can reach it. Locally the default
// 0.0.0.0 lets other devices on the network open the control panel.
const HOST = process.env.HOST || '0.0.0.0';
server.listen(PORT, HOST, () => {
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
  console.log(`\n  LGU Overlays server running`);
  console.log(`  Overlay (OBS Browser Source, 1920x1080):  http://localhost:${PORT}/overlay`);
  console.log(`  SB session overlay:                       http://localhost:${PORT}/overlay?theme=sb`);
  console.log(`  Control panel:                            http://localhost:${PORT}/control`);
  if (HOST === '0.0.0.0') for (const ip of lan) console.log(`  Control from another device:              http://${ip}:${PORT}/control`);
  console.log(`  Control panel password:                   ${auth.enabled ? 'on' : 'off (set CONTROL_PASSWORD to turn it on)'}`);
  console.log(`  AI ticker rewrite (Claude Haiku):         ${aiConfigured() ? 'on' : 'off (set ANTHROPIC_API_KEY to turn it on)'}`);
  console.log('');
});
