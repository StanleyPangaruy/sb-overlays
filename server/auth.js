// Password login for the control panel, used when CONTROL_PASSWORD is set (e.g. on the VPS).
// The overlay stays public so OBS can load it without logging in; only changing things needs a login.
import crypto from 'node:crypto';

const COOKIE = 'sbo_session';
const MAX_AGE = 30 * 24 * 3600; // seconds
const TRIES_PER_MINUTE = 5;

export function createAuth({ password, secret, secureCookies }) {
  const enabled = Boolean(password);
  // Without SESSION_SECRET, logins still work but end when the server restarts.
  const key = secret || crypto.randomBytes(32).toString('hex');
  const sign = (v) => crypto.createHmac('sha256', key).update(v).digest('base64url');
  const same = (a, b) => {
    const x = Buffer.from(String(a));
    const y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  };

  function cookieValue(req) {
    for (const part of (req.headers.cookie || '').split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === COOKIE) return v.join('=');
    }
    return '';
  }

  function validToken(tok) {
    const [exp, sig] = (tok || '').split('.');
    return Boolean(exp && sig) && same(sig, sign(exp)) && Number(exp) > Date.now() / 1000;
  }

  // Requests that come from another website (Origin header for a different host) may not change anything.
  function sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // not sent by a browser page (curl, same-origin GET)
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
  }

  const isAuthed = (req) => !enabled || validToken(cookieValue(req));
  const canWrite = (req) => sameOrigin(req) && isAuthed(req);

  function cookie(req, value, maxAge) {
    const secure = secureCookies || req.headers['x-forwarded-proto'] === 'https' || req.socket.encrypted;
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
  }

  function loginCookie(req) {
    const exp = String(Math.floor(Date.now() / 1000) + MAX_AGE);
    return cookie(req, `${exp}.${sign(exp)}`, MAX_AGE);
  }
  const logoutCookie = (req) => cookie(req, '', 0);

  // Slow down password guessing: a few tries per minute per address.
  const tries = new Map();
  function clientIp(req) {
    // Behind Apache (reverse proxy) the real address is the last one the proxy appended.
    const fwd = (req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    return fwd.at(-1) || req.socket.remoteAddress || '?';
  }
  function tooManyTries(req) {
    const now = Date.now();
    const ip = clientIp(req);
    const recent = (tries.get(ip) || []).filter((t) => now - t < 60_000);
    tries.set(ip, recent);
    if (tries.size > 5000) tries.clear(); // keep memory bounded
    return recent.length >= TRIES_PER_MINUTE;
  }
  function recordFailure(req) {
    const ip = clientIp(req);
    tries.set(ip, [...(tries.get(ip) || []), Date.now()]);
  }

  const checkPassword = (p) => enabled && same(sign(String(p)), sign(password));

  return { enabled, isAuthed, canWrite, sameOrigin, loginCookie, logoutCookie, tooManyTries, recordFailure, checkPassword };
}

// Only allow redirects back into this site after logging in.
export const safeNext = (n) => (typeof n === 'string' && /^\/(?!\/)/.test(n) && !n.includes('\\') ? n : '/control');
