/* PuzzleX Media — web server.
   Serves the site (Arabic at /, English at /en/), clean URLs, the 404 pages, per-project share previews,
   and the contact form: every message is appended to DATA_DIR/messages.jsonl and, when SMTP is set,
   emailed to CONTACT_TO, and the sender gets a branded "we'll contact you within 48 hours" reply;
   unopened requests remind the team after 24 hours (lib/mail.js). No framework; the only dependency is nodemailer.

   Settings come from the environment (see .env.example). Locally: `node server.js [port]`. */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const PhoneNumber = require('./phone-number');
const { createStore } = require('./lib/store');
const { createAuth } = require('./lib/auth');
const { createContent, projectsScript, feedbackSlice, PAGES } = require('./lib/content');
const { createAdmin } = require('./lib/admin');
const { createIndexNow } = require('./lib/indexnow');
const { createMail } = require('./lib/mail');
const { serviceNames } = require('./lib/services');
const { createAnalytics } = require('./lib/analytics');
const { createGeo } = require('./lib/geo');
const { createInvoices } = require('./lib/invoices');
const { articlePage, shownIn, hasLang, articleHref } = require('./lib/articles');
const { createCompany } = require('./lib/company');
const { migrateProject, FRAME_HOSTS, imagesOf } = require('./lib/blocks');

const ROOT = __dirname;
const PORT = Number(process.argv[2] || process.env.PORT || 8080);
// all interfaces, so a hosting platform's proxy (Hostinger Web App, Docker) can reach it
const HOST = process.env.HOST || '0.0.0.0';
// "~/puzzlex-data" works too: the home folder, without knowing the hosting account's username
const DATA_DIR = path.resolve((process.env.DATA_DIR || path.join(ROOT, 'data')).replace(/^~(?=$|[\\/])/, require('node:os').homedir()));
const SITE_URL = (process.env.SITE_URL || 'https://www.puzzlexmedia.com').replace(/\/+$/, '');
const CANONICAL = 'https://www.puzzlexmedia.com'; // the address written into the pages
const TRUST_PROXY = process.env.TRUST_PROXY === '1';

// editable content (admin panel) lives in DATA_DIR next to the messages; see lib/store.js
const store = createStore({ dataDir: DATA_DIR, root: ROOT });
store.seed();
// projects saved before the Behance-style editor: each gallery becomes blocks, once; the old file is kept beside it
(function migrateProjects() {
  const data = store.read('projects.json', null);
  if (!data || !Array.isArray(data.projects) || data.projects.every((p) => Array.isArray(p.blocks))) return;
  const backup = path.join(store.dataDir, 'projects.before-blocks.json');
  if (!fs.existsSync(backup)) fs.writeFileSync(backup, JSON.stringify(data, null, 1));
  store.update('projects.json', data, (d) => ({ ...d, projects: d.projects.map((p) => migrateProject(p, store.uploadsDir)) }))
    .then(() => console.log('[projects] galleries turned into blocks (the old file: projects.before-blocks.json)'))
    .catch((err) => console.error('[projects] could not turn the galleries into blocks:', err.message));
})();
// the team, the company profile, the newsletter and job applications (lib/company.js); json / clientIp / readBody are below
const company = createCompany({ store, json, clientIp, readBody });
// Shater, the site's assistant: OpenRouter behind /api/assistant (lib/assistant.js); it answers from llms.txt
const { createAssistant } = require('./lib/assistant');
const assistant = createAssistant({
  json, clientIp, readBody, siteUrl: SITE_URL, secureCookies: () => process.env.COOKIE_SECURE !== '0',
  store, country: (ip) => geo.country(ip), // conversations and leads for the admin panel (DATA_DIR/chats.json)
  knowledge: async () => (await llmsEntry()).body.toString('utf8'),
});
company.seed();
store.applyReviewTranslations(path.join(ROOT, 'content', 'reviews-en.json'))
  .then((n) => n && console.log(`[content] English added to ${n} client review(s)`), (err) => console.error('[content] review translations:', err.message));
const auth = createAuth({ store, secureCookies: () => process.env.COOKIE_SECURE !== '0' });
// Microsoft Clarity (recordings and heatmaps), loaded by track.js only for visitors who press «موافق»
const CLARITY_ID = /^[a-z0-9]{6,20}$/i.test(process.env.CLARITY_ID || '') ? process.env.CLARITY_ID : '';
// Google Search Console: the code from its "HTML tag" verification method (only the content="…" value)
const GOOGLE_VERIFICATION = /^[\w-]{10,100}$/.test(process.env.GOOGLE_SITE_VERIFICATION || '') ? process.env.GOOGLE_SITE_VERIFICATION : '';
const content = createContent({ root: ROOT, store, siteUrl: SITE_URL, clarityId: CLARITY_ID, googleVerification: GOOGLE_VERIFICATION, company });
// visitor statistics for the admin panel, kept in DATA_DIR/analytics (lib/analytics.js, sent by track.js)
const analytics = createAnalytics({ dataDir: DATA_DIR, keepDays: Number(process.env.ANALYTICS_DAYS) || 395 });
// the visitor's country from their IP (lib/geo.js, downloads its own data); GEO=0 turns it off
const geo = createGeo({ dataDir: DATA_DIR, enabled: process.env.GEO !== '0' });
// IndexNow (Bing & co.): on with INDEXNOW=1; see lib/indexnow.js. The signature changes when a deploy changes the pages.
const indexNow = createIndexNow({
  store, siteUrl: SITE_URL, urls: () => siteUrls(), enabled: process.env.INDEXNOW === '1',
  signature: () => {
    const h = crypto.createHash('sha1');
    for (const page of PAGES) for (const f of [page, path.join('en', page)]) { try { h.update(fs.readFileSync(path.join(ROOT, f))); } catch { /* no such page */ } }
    for (const name of ['texts.json', 'projects.json', 'partners.json', 'settings.json', 'testimonials.json', 'articles.json']) h.update(JSON.stringify(store.read(name, null)));
    return h.digest('hex');
  },
});

/* ---------- what may be served ---------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.mp3': 'audio/mpeg',
};
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.svg', '.txt', '.xml']);
// the server's own files sit next to the site: never hand them out
const PRIVATE = new Set(['server.js', 'package.json', 'package-lock.json', 'dockerfile', 'docker-compose.yml',
  'readme.md', 'node_modules', 'source-files', 'content', 'data', 'lib', 'tools', 'mobile-ui', 'user-guide', 'portfolio-kit']);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};
// HTTPS only from now on. HSTS_PRELOAD=1 adds every subdomain and asks browsers to build it in (hstspreload.org):
// only once every subdomain (mail., cpanel., …) answers on HTTPS, because leaving the preload list takes months.
const HSTS = process.env.HSTS_PRELOAD === '1' ? 'max-age=63072000; includeSubDomains; preload' : 'max-age=31536000';
// Content-Security-Policy, enforced: anything it doesn't allow is blocked, and reported to /api/csp-report (logged
// as "[csp] …"). CSP_ENFORCE=0 turns it back into Report-Only (report, don't block) if a page ever breaks.
// Inline scripts are allowed by their hash, worked out per page.
const CSP_HEADER = process.env.CSP_ENFORCE === '0' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy';
// the 3D viewer's own stylesheet (assets/vendor/model-viewer.min.js 4.1.0, inside its shadow DOM): allowed by its hash; a new
// version of the viewer has a new hash (the browser's CSP error names it)
const MODEL_VIEWER_STYLE = "'sha256-yhlpZVZMy2vXExwTGihUWVSrOxyhMuvj+Ygg7pyBWek='";
const cspFor = (hashes) => [
  "default-src 'self'",
  // 'wasm-unsafe-eval' lets the 3D viewer compile its WebAssembly decoder; it doesn't allow eval() of JavaScript
  `script-src 'self' 'wasm-unsafe-eval'${hashes.map((h) => ` 'sha256-${h}'`).join('')}${CLARITY_ID ? ' https://*.clarity.ms' : ''}`,
  // stylesheets, <style> and fonts only from our own files (the fonts are self-hosted); style="" attributes stay allowed, since the
  // pages and animations set CSS variables in them (they can't run code; images they name still need img-src)
  "style-src 'self'",
  `style-src-elem 'self' ${MODEL_VIEWER_STYLE}`,
  "style-src-attr 'unsafe-inline'",
  "font-src 'self'",
  `img-src 'self' data: blob:${CLARITY_ID ? ' https://*.clarity.ms https://c.bing.com' : ''}`,
  `connect-src 'self'${CLARITY_ID ? ' https://*.clarity.ms https://c.bing.com' : ''}`,
  // the embeds a project page may show (lib/blocks.js builds every frame address from these services only)
  `frame-src 'self' ${FRAME_HOSTS.join(' ')}`,
  // the 3D viewer turns a model's textures into blob: images and decodes in a worker
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  // some hosts add this as a second CSP header; with it here, that one can be switched off
  'upgrade-insecure-requests',
  'report-uri /api/csp-report',
].join('; ');
const inlineScriptHashes = (html) => [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
  .map((m) => crypto.createHash('sha256').update(m[1], 'utf8').digest('base64'));

/* ---------- static files (read once, kept compressed in memory) ---------- */
const cache = new Map(); // abs path → { mtimeMs, body, gzip, br, etag }

async function load(file) {
  const st = await fsp.stat(file);
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit;
  let body = await fsp.readFile(file);
  const ext = path.extname(file).toLowerCase();
  // pages carry the canonical domain in their share tags; swap it when the site runs elsewhere
  if (SITE_URL !== CANONICAL && (ext === '.html' || ext === '.xml' || ext === '.txt')) {
    body = Buffer.from(body.toString('utf8').split(CANONICAL).join(SITE_URL));
  }
  const entry = { mtimeMs: st.mtimeMs, ...makeEntry(body, ext) };
  cache.set(file, entry);
  return entry;
}

function makeEntry(body, ext) {
  const entry = { body, etag: `"${crypto.createHash('sha1').update(body).digest('base64url').slice(0, 20)}"` };
  if (ext === '.html') entry.csp = cspFor(inlineScriptHashes(body.toString('utf8')));
  if (COMPRESSIBLE.has(ext) && body.length > 1024) {
    // max quality: each file is compressed once and kept in memory, and every byte counts on a slow line
    entry.br = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
    entry.gzip = zlib.gzipSync(body, { level: 9 });
  }
  return entry;
}

// the site's pages, with the admin panel's edits applied; rebuilt when the file or the content changes
const rendered = new Map(); // abs path → { key, entry }
async function pageEntry(file) {
  const base = await load(file);
  const rel = path.relative(ROOT, file).split(path.sep);
  const page = rel[rel.length - 1];
  const isPage = PAGES.includes(page) && (rel.length === 1 || (rel.length === 2 && rel[0] === 'en'));
  if (!isPage) return base;
  const key = `${base.etag}|${store.version}`;
  const hit = rendered.get(file);
  if (hit && hit.key === key) return hit.entry;
  const html = content.renderPage(page, rel[0] === 'en' ? 'en' : 'ar', base.body.toString('utf8'));
  const entry = makeEntry(Buffer.from(html), '.html');
  rendered.set(file, { key, entry });
  return entry;
}

// sitemap.xml: the pages plus every project in the admin panel, each in both languages
let sitemap = null; // { version, entry }
const hasFeedback = () => store.read('testimonials.json', []).some((t) => t.visible !== false); // else the page is an empty shell
const articles = () => store.read('articles.json', []);
const sitePaths = () => ['', 'about.html', 'services.html', 'work.html', ...(hasFeedback() ? ['feedback.html'] : []), 'blog.html', 'contact.html', 'careers.html', ...(company.teamShown() ? ['team.html'] : []), ...(company.profileShown() ? ['profile.html'] : []), 'privacy.html',
  ...store.read('projects.json', { projects: [] }).projects.map((p) => `project.html?id=${encodeURIComponent(p.id)}`)];
// the day each project last changed in the admin panel (lib/admin.js stamps it); nothing is guessed
const projectDates = () => new Map(store.read('projects.json', { projects: [] }).projects
  .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.updated || '')).map((p) => [`project.html?id=${encodeURIComponent(p.id)}`, p.updated]));
// every indexable address, both languages (the sitemap's <loc>s; also what IndexNow submits)
// each article only in the languages it's written in (lib/articles.js)
const articleLangs = () => articles().filter((a) => a.published !== false)
  .map((a) => ({ p: articleHref(a), langs: ['ar', 'en'].filter((l) => hasLang(a, l)), date: a.updated || a.date }))
  .filter((x) => x.langs.length);
const siteUrls = () => [...sitePaths().flatMap((p) => [`${SITE_URL}/${p}`, `${SITE_URL}/en/${p}`]),
  ...articleLangs().flatMap((x) => x.langs.map((l) => `${SITE_URL}/${l === 'en' ? 'en/' : ''}${x.p}`))];

function sitemapEntry() {
  if (!sitemap || sitemap.version !== store.version) {
    const paths = sitePaths();
    const dates = projectDates();
    const url = (lang, p) => esc(`${SITE_URL}/${lang === 'en' ? 'en/' : ''}${p}`);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${paths.flatMap((p) => ['ar', 'en'].map((lang) => `  <url>
    <loc>${url(lang, p)}</loc>
${dates.has(p) ? `    <lastmod>${dates.get(p)}</lastmod>\n` : ''}    <xhtml:link rel="alternate" hreflang="ar" href="${url('ar', p)}"/>
    <xhtml:link rel="alternate" hreflang="en" href="${url('en', p)}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${url('ar', p)}"/>
  </url>`)).join('\n')}
${articleLangs().flatMap((x) => x.langs.map((lang) => `  <url>
    <loc>${url(lang, x.p)}</loc>
    <lastmod>${esc(x.date)}</lastmod>
${x.langs.length === 2 ? `    <xhtml:link rel="alternate" hreflang="ar" href="${url('ar', x.p)}"/>
    <xhtml:link rel="alternate" hreflang="en" href="${url('en', x.p)}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${url('ar', x.p)}"/>
` : ''}  </url>`)).join('\n')}
</urlset>
`;
    sitemap = { version: store.version, entry: makeEntry(Buffer.from(xml), '.xml') };
  }
  return sitemap.entry;
}

// llms.txt: the company in plain text for AI assistants, from the live services pages, projects and contact details
let llms = null; // { key, entry }
async function llmsEntry() {
  const [ar, en] = await Promise.all([pageEntry(path.join(ROOT, 'services.html')), pageEntry(path.join(ROOT, 'en', 'services.html'))]);
  const key = `${ar.etag}|${en.etag}|${store.version}`;
  if (!llms || llms.key !== key) {
    const txt = content.seo.llmsTxt({
      settings: store.read('settings.json', {}),
      projects: store.read('projects.json', { sectors: {}, projects: [] }),
      services: { ar: content.seo.servicesFrom(ar.body.toString('utf8')), en: content.seo.servicesFrom(en.body.toString('utf8')) },
      hasFeedback: hasFeedback(),
    });
    llms = { key, entry: makeEntry(Buffer.from(txt), '.txt') };
  }
  return llms.entry;
}

let projectsJs = null; // { version, entry }
function projectsEntry() {
  if (!projectsJs || projectsJs.version !== store.version) {
    const js = projectsScript(store.read('projects.json', { sectors: {}, projects: [] }));
    projectsJs = { version: store.version, entry: makeEntry(Buffer.from(js), '.js') };
  }
  return projectsJs.entry;
}

// URL path → file on disk, or null
function resolve(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.includes('\0')) return null;
  const parts = p.split('/').filter(Boolean);
  if (parts.some((s) => s.startsWith('.'))) return null; // dotfiles, .git, ..
  if (parts.length && PRIVATE.has(parts[0].toLowerCase())) return null;
  const abs = path.resolve(ROOT, ...parts);
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) return null;
  const tries = p.endsWith('/') ? [path.join(abs, 'index.html')] : [abs, abs + '.html', path.join(abs, 'index.html')];
  for (const f of tries) {
    try { if (fs.statSync(f).isFile() && MIME[path.extname(f).toLowerCase()]) return f; } catch { /* next */ }
  }
  return null;
}

function send(req, res, status, entry, ext, headers = {}) {
  const h = { ...SECURITY_HEADERS, 'Content-Type': MIME[ext], ETag: entry.etag, Vary: 'Accept-Encoding', ...headers };
  if (entry.csp) h[CSP_HEADER] = entry.csp;
  if (status === 200 && req.headers['if-none-match'] === entry.etag) { res.writeHead(304, h); return res.end(); }
  const accept = req.headers['accept-encoding'] || '';
  let body = entry.body;
  if (entry.br && /\bbr\b/.test(accept)) { body = entry.br; h['Content-Encoding'] = 'br'; }
  else if (entry.gzip && /\bgzip\b/.test(accept)) { body = entry.gzip; h['Content-Encoding'] = 'gzip'; }
  h['Content-Length'] = body.length;
  res.writeHead(status, h);
  res.end(req.method === 'HEAD' ? undefined : body);
}

// a video or PDF: streamed from disk (these don't fit the in-memory cache), in the pieces a player asks for
async function sendLarge(req, res, file, type, headers) {
  const { size, mtimeMs } = await fsp.stat(file);
  const h = { ...SECURITY_HEADERS, 'Content-Type': type, 'Accept-Ranges': 'bytes', ETag: `"${size.toString(16)}-${Math.round(mtimeMs).toString(16)}"`, ...headers };
  if (req.headers['if-none-match'] === h.ETag) { res.writeHead(304, h); return res.end(); }
  let start = 0, end = size - 1, status = 200;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && (range[1] || range[2])) {
    if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(Number(range[2]), end); }
    else start = Math.max(0, size - Number(range[2]));
    if (start > end) { res.writeHead(416, { ...h, 'Content-Range': `bytes */${size}` }); return res.end(); }
    status = 206;
    h['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  h['Content-Length'] = end - start + 1;
  res.writeHead(status, h);
  if (req.method === 'HEAD') return res.end();
  // a player that seeks drops the connection: nothing to report
  await pipeline(fs.createReadStream(file, { start, end }), res).catch(() => {});
}

function cacheControl(ext, query) {
  if (ext === '.html') return 'no-cache';                                   // always revalidate pages
  if (/(^|&)v=/.test(query)) return 'public, max-age=31536000, immutable';  // versioned assets (?v=NN)
  return 'public, max-age=86400';
}

/* ---------- per-project share previews (project.html?id=…) ---------- */
// the projects come from the admin panel's projects.json (lib/store.js)
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function projectPage(html, id, en) {
  const data = store.read('projects.json', { sectors: {}, projects: [] });
  const p = data.projects.find((x) => x.id === id);
  if (!p) return null;
  // the project's text in the HTML itself, plus its schema.org data (lib/seo.js)
  html = content.seo.projectPage(html, p, en ? 'en' : 'ar', data, store.read('settings.json', {}));
  const pick = (v) => (en ? v.en || v.ar : v.ar);
  const title = `${pick(p.title)} — ${pick(p.client)} | PuzzleX Media`;
  const summary = pick(p.summary);
  const page = (lang) => `${SITE_URL}/${lang === 'en' ? 'en/' : ''}project.html?id=${encodeURIComponent(p.id)}`;
  const url = page(en ? 'en' : 'ar');
  // the project's own cover as its share image, once one is uploaded
  const shot = p.cover || imagesOf(p)[0] || '';
  const image = /^\/?(uploads|assets)\/[\w./-]+$/.test(shot) ? `${SITE_URL}/${shot.replace(/^\//, '')}` : null;
  html = html
    .replace(/(<link rel="canonical" href=")[^"]*"/, `$1${esc(url)}"`)
    .replace(/(<link rel="alternate" hreflang="ar" href=")[^"]*"/, `$1${esc(page('ar'))}"`)
    .replace(/(<link rel="alternate" hreflang="en" href=")[^"]*"/, `$1${esc(page('en'))}"`);
  if (image) {
    html = html
      .replace(/(<meta property="og:image" content=")[^"]*"/, `$1${esc(image)}"`)
      .replace(/\s*<meta property="og:image:(?:width|height)" content="[^"]*">/g, '');
  }
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*"/, `$1${esc(summary)}"`)
    .replace(/(<meta property="og:title" content=")[^"]*"/, `$1${esc(title)}"`)
    .replace(/(<meta property="og:description" content=")[^"]*"/, `$1${esc(summary)}"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, `$1${esc(url)}"`);
}

/* ---------- contact form ---------- */
const SERVICES = serviceNames('ar'); // id → the Arabic name the admin panel shows (lib/services.js)
const LIMITS = { name: 120, company: 160, email: 200, phone: 40, message: 5000 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validate(b) {
  const str = (k) => (typeof b[k] === 'string' ? b[k].trim().slice(0, LIMITS[k]) : '');
  const m = { name: str('name'), company: str('company'), email: str('email'), phone: PhoneNumber.normalize(str('phone')), message: str('message') };
  m.services = Array.isArray(b.services) ? [...new Set(b.services.filter((s) => typeof s === 'string' && SERVICES[s]))] : [];
  m.lang = b.lang === 'en' ? 'en' : 'ar';
  m.channel = b.channel === 'whatsapp' ? 'whatsapp' : 'email'; // the button they pressed
  // the WhatsApp number is how we reach them; an email is a bonus, checked only if they gave one
  const ok = m.name.length >= 2 && m.phone && (!m.email || EMAIL_RE.test(m.email))
    && m.message.length >= 10 && m.services.length > 0;
  return ok ? m : null;
}

// a few messages per address per window is plenty for a real person
const hits = new Map();
const RATE = { max: 5, windowMs: 10 * 60 * 1000 };
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < RATE.windowMs);
  list.push(now);
  hits.set(ip, list);
  return list.length > RATE.max;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, list] of hits) if (list.every((t) => now - t >= RATE.windowMs)) hits.delete(ip);
}, RATE.windowMs).unref();

// the team's alert, the sender's confirmation and the 24-hour reminders (lib/mail.js); off without SMTP
const mail = createMail({ store, siteUrl: SITE_URL });
mail.startReminders();

// the last X-Forwarded-For entry is the one our proxy added; anything before it is whatever the visitor sent,
// so trusting the first one would let anyone pick a new "IP" per request and walk past every rate limit
function clientIp(req) {
  if (TRUST_PROXY) {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean).pop();
    if (fwd) return fwd;
  }
  return req.socket.remoteAddress || 'unknown';
}

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

async function handleContact(req, res) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { ok: false, error: 'type' });
  // collect bytes and decode once: a chunk boundary can fall inside a multi-byte Arabic character
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16 * 1024) return json(res, 413, { ok: false, error: 'size' });
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return json(res, 400, { ok: false, error: 'json' }); }
  if (!body || typeof body !== 'object') return json(res, 400, { ok: false, error: 'json' });
  // the hidden "website" field is only ever filled in by bots: pretend it worked
  if (typeof body.website === 'string' && body.website.trim()) return json(res, 200, { ok: true });
  const ip = clientIp(req);
  if (limited(ip)) return json(res, 429, { ok: false, error: 'rate' });
  const m = validate(body);
  if (!m) return json(res, 422, { ok: false, error: 'invalid' });
  m.id = crypto.randomUUID();
  m.date = new Date().toISOString();
  m.ip = ip;
  m.read = false;
  try {
    await store.appendMessage(m); // queued with the admin panel's mark-read / delete, so nothing is lost
  } catch (err) {
    console.error('[contact] could not save message', err);
    return json(res, 500, { ok: false, error: 'save' });
  }
  const { emailed, confirmed } = await mail.notify(m);
  console.log(`[contact] ${m.id} from ${m.phone} via ${m.channel}${emailed ? ' (emailed)' : ''}${confirmed ? ' (auto-reply sent)' : ''}`);
  json(res, 200, { ok: true, confirmed });
}

/* ---------- visitor statistics: track.js sends each page view / click / time on page (lib/analytics.js) ---------- */
async function handleTrack(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return json(res, 405, { ok: false }); }
  let raw;
  try { raw = await readBody(req, 4 * 1024); } catch { return json(res, 413, { ok: false }); }
  // the team's own visits (signed in to the admin panel) would only blur the numbers
  if (!auth.sessionFrom(req)) {
    let body = null;
    try { body = JSON.parse(raw.toString('utf8')); } catch { /* not ours */ }
    // a project that doesn't exist gets no row in the statistics, whatever id was typed into the address
    if (body && body.pr && !store.read('projects.json', { projects: [] }).projects.some((x) => x.id === String(body.pr).toLowerCase())) delete body.pr;
    const ip = clientIp(req);
    const country = (TRUST_PROXY && String(req.headers['cf-ipcountry'] || '').toUpperCase()) || geo.country(ip);
    analytics.record(body, { ip, ua: String(req.headers['user-agent'] || '').slice(0, 400), country });
  }
  res.writeHead(204, { ...SECURITY_HEADERS, 'Cache-Control': 'no-store' });
  res.end();
}

/* ---------- the feedback page's next cards, for "show more" and the filters (lib/content.js) ---------- */
function handleFeedback(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return json(res, 405, { ok: false }); }
  const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'ar';
  const offset = Math.max(0, parseInt(url.searchParams.get('offset'), 10) || 0);
  json(res, 200, { ok: true, ...feedbackSlice(store.read('testimonials.json', []), lang, url.searchParams.get('filter'), offset, String(url.searchParams.get('q') || '').slice(0, 80)) });
}

/* ---------- CSP reports: what the policy blocked (or would block, when Report-Only), written to the log ---------- */
let cspReports = 0;
setInterval(() => { cspReports = 0; }, 60 * 60 * 1000).unref();
async function handleCspReport(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return json(res, 405, { ok: false }); }
  let raw;
  try { raw = await readBody(req, 8 * 1024); } catch { return json(res, 413, { ok: false }); }
  // at most 100 lines an hour, whatever anyone sends
  if (++cspReports <= 100) {
    let r = {};
    try { r = JSON.parse(raw.toString('utf8'))['csp-report'] || {}; } catch { /* not a report */ }
    const field = (k) => String(r[k] || '').replace(/[\r\n]/g, ' ').slice(0, 300);
    console.warn(`[csp] ${field('violated-directive')} blocked ${field('blocked-uri')} on ${field('document-uri')}`);
  }
  res.writeHead(204, SECURITY_HEADERS);
  res.end();
}

/* ---------- routing ---------- */
const SITE_HOST = new URL(SITE_URL).host.toLowerCase();

function redirect(res, location) {
  res.writeHead(301, { ...SECURITY_HEADERS, Location: location });
  res.end();
}

// behind a proxy the visitor's protocol arrives in X-Forwarded-Proto
function isHttps(req) {
  if (req.socket.encrypted) return true;
  return TRUST_PROXY && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
}

async function notFound(req, res, urlPath) {
  const en = urlPath === '/en' || urlPath.startsWith('/en/');
  const file = path.join(ROOT, en ? 'en' : '', '404.html');
  send(req, res, 404, await pageEntry(file), '.html', { 'Cache-Control': 'no-cache' });
}

// a request body, up to `limit` bytes
async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('too large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// the blog's daily writer: a draft article every morning at 8:00 (UTC+3), waiting in the admin panel (lib/blogbot.js)
const { createBlogBot } = require('./lib/blogbot');
const blogBot = createBlogBot({ store, assistant });
blogBot.start();
const admin = createAdmin({ store, auth, content, clientIp, json, readBody, serviceLabels: SERVICES, mail, analytics, company, assistant, blogBot });
// the client's copy of an invoice / receipt / quotation: /doc/<token> (doc.html, which fetches /api/doc/<token>)
const invoices = createInvoices({ store, readBody });

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (isHttps(req)) res.setHeader('Strict-Transport-Security', HSTS);

    if (p === '/healthz' || p === '/health') return json(res, 200, { ok: true });
    if (p === '/api/csp-report') return await handleCspReport(req, res);
    if (p === '/api/track') return await handleTrack(req, res);
    if (p === '/api/feedback') return handleFeedback(req, res, url);
    if (p === '/api/contact') {
      if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return json(res, 405, { ok: false }); }
      return await handleContact(req, res);
    }
    if (p === '/api/subscribe') return await company.subscribe(req, res);
    if (p === '/api/apply') return await company.applyJob(req, res);
    if (p === '/api/assistant') return await assistant.handle(req, res);
    if (p.startsWith('/api/admin/')) return await admin(req, res, p);
    // a client's invoice / receipt / quotation, for whoever has the link: never indexed, never cached by a proxy
    if (/^\/(api\/)?doc(\/|\.html$)/.test(p)) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return json(res, 405, { ok: false }); }
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      const shared = p.match(/^\/(api\/)?doc\/([a-f0-9]{24})$/);
      if (shared && shared[1]) {
        const doc = invoices.getShared(shared[2]);
        return doc ? json(res, 200, { ok: true, ...doc }) : json(res, 404, { ok: false });
      }
      if (!shared) return p.startsWith('/api/') ? json(res, 404, { ok: false }) : await notFound(req, res, p);
      return send(req, res, 200, await load(path.join(ROOT, 'doc.html')), '.html', { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    }
    if (p === '/api' || p.startsWith('/api/')) return json(res, 404, { ok: false, error: 'not_found' });
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return json(res, 405, { ok: false }); }

    // one address per page, so search engines don't see the same page several times:
    // puzzlexmedia.com → www.puzzlexmedia.com, /index.html → /, /about → /about.html
    const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    if (host !== SITE_HOST && host.replace(/^www\./, '') === SITE_HOST.replace(/^www\./, '')) return redirect(res, SITE_URL + req.url);
    const index = p.match(/^((?:\/en)?\/)index(?:\.html)?$/);
    if (index) return redirect(res, index[1] + url.search);
    // "/about.html/" (a link pasted with a slash) → "/about.html"
    if (/\.html\/+$/.test(p)) return redirect(res, p.replace(/\/+$/, '') + url.search);
    if (!p.endsWith('/') && !path.extname(p) && p !== '/en' && p !== '/admin' && resolve(p + '.html')) return redirect(res, p + '.html' + url.search);
    // the English pages use relative links: they need the trailing slash; so does the admin panel
    if (p === '/en' || p === '/admin') return redirect(res, p + '/' + url.search);
    if (p.startsWith('/admin/')) res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    // project data, generated from the admin panel's projects.json (shared by /projects.js and /en/../projects.js)
    if (p === '/projects.js') return send(req, res, 200, projectsEntry(), '.js', { 'Cache-Control': 'no-cache' });
    if (p === '/sitemap.xml') return send(req, res, 200, sitemapEntry(), '.xml', { 'Cache-Control': 'no-cache' });
    if (p === '/llms.txt') return send(req, res, 200, await llmsEntry(), '.txt', { 'Cache-Control': 'no-cache' });
    if (indexNow.enabled && p === indexNow.keyPath) return send(req, res, 200, makeEntry(Buffer.from(indexNow.key), '.txt'), '.txt', { 'Cache-Control': 'no-cache' });

    // the company profile as a download, named for people: «الملف التعريفي لشركة بزل إكس ميديا AR.pdf» / «… EN.pdf»
    const prof = p.match(/^\/company-profile\/(ar|en)\.pdf$/);
    if (prof) {
      const src = store.read('profile.json', { ar: '', en: '' })[prof[1]];
      if (!/^\/uploads\/[a-f0-9]{24}\.pdf$/.test(src || '')) return await notFound(req, res, p);
      const tag = prof[1].toUpperCase();
      const name = `الملف التعريفي لشركة بزل إكس ميديا ${tag}.pdf`;
      try {
        return await sendLarge(req, res, path.join(store.uploadsDir, path.basename(src)), 'application/pdf', {
          'Cache-Control': 'no-cache',
          'Content-Disposition': `attachment; filename="PuzzleX-Media-Company-Profile-${tag}.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
        });
      } catch (err) {
        if (err.code === 'ENOENT') return await notFound(req, res, p);
        throw err;
      }
    }

    // watermarked videos and PDFs, and sound, from the admin panel (lib/media.js)
    const large = p.match(/^\/uploads\/([a-f0-9]{24}\.(mp4|pdf|m4a))$/);
    if (large) {
      const cached = { 'Cache-Control': 'public, max-age=31536000, immutable' };
      try {
        // browsers won't open a PDF in their viewer under a sandboxing policy, so a PDF only gets the default headers
        return await (large[2] === 'pdf'
          ? sendLarge(req, res, path.join(store.uploadsDir, large[1]), 'application/pdf', cached)
          : sendLarge(req, res, path.join(store.uploadsDir, large[1]), large[2] === 'm4a' ? 'audio/mp4' : 'video/mp4', { ...cached, 'Content-Security-Policy': "default-src 'none'; media-src 'self'; sandbox" }));
      } catch (err) {
        if (err.code === 'ENOENT') return await notFound(req, res, p);
        throw err;
      }
    }

    // a 3D model and a ZIP attached to a project: served as they are (a ZIP always downloads)
    const kept = p.match(/^\/uploads\/([a-f0-9]{24}\.(glb|zip))$/);
    if (kept) {
      const type = kept[2] === 'glb' ? 'model/gltf-binary' : 'application/zip';
      const extra = kept[2] === 'zip' ? { 'Content-Disposition': 'attachment' } : {};
      try {
        return await sendLarge(req, res, path.join(store.uploadsDir, kept[1]), type, { 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Security-Policy': "default-src 'none'; sandbox", ...extra });
      } catch (err) {
        if (err.code === 'ENOENT') return await notFound(req, res, p);
        throw err;
      }
    }

    // images uploaded from the admin panel
    const up = p.match(/^\/uploads\/([a-f0-9]{24}\.(webp|png|jpg))$/);
    if (up) {
      let entry;
      try { entry = await load(path.join(store.uploadsDir, up[1])); } catch { return await notFound(req, res, p); }
      // an image and nothing else: even a crafted file opened on its own can't run anything here
      return send(req, res, 200, entry, '.' + up[2], {
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
    }

    const file = resolve(p);
    if (!file) return await notFound(req, res, p);
    const ext = path.extname(file).toLowerCase();
    let entry = await pageEntry(file);

    // an article: drawn in full on the server; an unknown one, or one not written in this language, is a 404
    if (path.basename(file) === 'article.html') {
      const lang = file.includes(`${path.sep}en${path.sep}`) ? 'en' : 'ar';
      const list = articles();
      const a = shownIn(list, lang).find((x) => x.id === url.searchParams.get('id'));
      if (!a) return await notFound(req, res, p);
      const html = articlePage(entry.body.toString('utf8'), a, lang, list, { seo: content.seo, siteUrl: SITE_URL, settings: store.read('settings.json', {}) });
      return send(req, res, 200, makeEntry(Buffer.from(html), '.html'), ext, { 'Cache-Control': 'no-cache' });
    }
    // the team page exists only while the team is shown (admin panel → Team); otherwise it's a real 404
    if (path.basename(file) === 'team.html' && !company.teamShown()) return await notFound(req, res, p);
    // and the profile page only once a PDF is uploaded (admin panel → Company profile)
    if (path.basename(file) === 'profile.html' && !company.profileShown()) return await notFound(req, res, p);
    if (path.basename(file) === 'project.html') {
      // no such project: a real 404, so search engines don't keep an empty shell under every mistyped id
      const html = projectPage(entry.body.toString('utf8'), url.searchParams.get('id'), file.includes(`${path.sep}en${path.sep}`));
      if (!html) return await notFound(req, res, p);
      entry = makeEntry(Buffer.from(html), '.html');
    }
    send(req, res, 200, entry, ext, { 'Cache-Control': cacheControl(ext, url.search.slice(1)) });
  } catch (err) {
    console.error('[server]', req.method, req.url, err);
    if (!res.headersSent) json(res, 500, { ok: false });
    else res.end();
  }
});

server.requestTimeout = 30 * 60 * 1000; // Node's default of 5 minutes would cut off a large video on a slow connection
if (!store.read('users.json', []).length) console.warn('[admin] no admin users yet — add one with: node tools/admin-user.js add <username> <display name>');
server.listen(PORT, HOST, () => {
  console.log(`PuzzleX Media on http://${HOST}:${PORT} · messages → ${DATA_DIR} · email ${mail.enabled ? `→ ${mail.to}` : 'off (no SMTP set)'}`);
});
// unsaved statistics are written before the server stops
const stop = () => server.close(() => analytics.flush().then(() => process.exit(0)));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
