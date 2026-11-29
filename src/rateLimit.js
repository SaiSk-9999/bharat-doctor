// General request throttle for the whole /api surface, on top of the narrower per-feature limits
// already in otp.js, leads.js and patient.js (login/OTP guesses). This one isn't about cost or abuse
// of a specific action: it's a floor so one visitor (or one script) can't flood the free hosted
// instance and starve everyone else's requests. In-memory, per IP, no new dependency.
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 120; // generous for normal use (polling, SSE reconnects, typing); well short of flooding

const hits = new Map(); // ip -> sorted timestamps within the window

export function requestAllowed(ip, now = Date.now()) {
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= MAX_PER_WINDOW) { hits.set(ip, list); return false; }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 20000) hits.clear(); // bound memory on a long-running free instance
  return true;
}

export const resetRateLimit = () => hits.clear();

export function rateLimit(req, res, next) {
  // GET /api/status and SSE streams (/events) are polled/held open by the app itself; don't count them
  // against the same budget as actions, or a patient's own open tab could rate-limit their own taps.
  if (req.method === 'GET' && (req.path === '/api/status' || req.path.endsWith('/events'))) return next();
  if (!requestAllowed(req.ip || 'unknown')) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Too many requests from this network. Please wait a minute and try again.', code: 'rate_limited', retryInSec: 60 });
  }
  next();
}
