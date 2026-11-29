// Remove ChatGPT referral decoration only from document entry routes, not API calls,
// signed QR paths, or booking parameters. Redirect to a relative same-origin URL.
const page = /^\/(?:|(?:index|kiosk|staff|app|register|experience|explore|founder)(?:\.html)?\/?|clinic\/[a-zA-Z0-9_-]+(?:\/(?:staff|app|kiosk))?\/?)$/;
export function cleanReferral(req, res, next) {
  if (!['GET', 'HEAD'].includes(req.method)) return next();
  const original = req.originalUrl;
  if (!original.startsWith('/') || original.startsWith('//')) return next();
  const url = new URL(original, 'http://localhost');
  if (!page.test(url.pathname)) return next();
  if (!url.searchParams.getAll('utm_source').some(v => v.toLowerCase() === 'chatgpt.com')) return next();
  for (const v of url.searchParams.getAll('utm_source')) {
    if (v.toLowerCase() === 'chatgpt.com') url.searchParams.delete('utm_source', v);
  }
  res.setHeader('Cache-Control','no-store');
  return res.redirect(302, url.pathname + url.search);
}
