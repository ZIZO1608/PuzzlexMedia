/* PuzzleX — what the admin panel can edit, and how edits reach the pages.

   Texts: every visible text in the pages (plus input placeholders, page titles and share descriptions) is
   found in document order. The English pages are built from the Arabic ones with the same markup, so the
   n-th text of en/about.html is the translation of the n-th text of about.html. Each text is keyed by its
   original Arabic + English wording (the same Arabic can have different English in different places);
   texts.json holds { key: { ar, en } } for the ones someone changed, and the server
   swaps them in as it sends a page. Texts that the scripts draw (T('عربي', 'English') in the JS files) use the
   same keys: the page carries the edits in window.SITE.texts and T() looks them up.

   Everything inserted is escaped: editors write plain text, never HTML. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createSeo } = require('./seo');
const { applyArticles } = require('./articles');

const PAGES = ['index.html', 'about.html', 'services.html', 'work.html', 'feedback.html', 'blog.html', 'article.html', 'project.html', 'contact.html', 'careers.html', 'team.html', 'profile.html', 'privacy.html', '404.html'];
const SCRIPTS = ['main.js', 'sections.js', 'pages.js', 'cursor.js', 'extras.js'];
const META_EDITABLE = /<meta\s[^>]*(?:name|property)="(?:description|og:title|og:description|twitter:title|twitter:description)"/i;

/* ---------- HTML text helpers ---------- */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '…', mdash: '—', ndash: '–', rarr: '→', larr: '←', middot: '·' };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENTITIES[e.toLowerCase()] ?? m;
});
const escText = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s) => escText(s).replace(/"/g, '&quot;');
const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
const SEP = '␟'; // between the Arabic and the English default in a key
const keyOf = (ar, en) => `${ar}${SEP}${en}`;

// split a page into tags, text, and blocks that are never edited (scripts, styles, inline SVG, comments)
const TOKEN = /<!--[\s\S]*?-->|<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<svg\b[\s\S]*?<\/svg>|<[^>]+>|[^<]+/gi;
function tokenize(html) {
  return html.match(TOKEN) || [];
}

// the editable spots of a page, in order: { t: token index, kind, attr?, text, ctx }
// (an element marked data-noedit gets its text from elsewhere — e.g. the work filters use the sector names
//  edited with the projects — so its text isn't offered here)
function editables(tokens) {
  const out = [];
  let ctx = '', skip = false;
  tokens.forEach((tok, t) => {
    if (tok[0] === '<') {
      if (/^<(!|script|style|svg)/i.test(tok)) return;
      const name = (tok.match(/^<\/?([a-z0-9-]+)/i) || [])[1]?.toLowerCase();
      if (tok[1] !== '/' && name) ctx = name;
      skip = tok[1] !== '/' && /\sdata-noedit[\s>=]/.test(tok);
      const ph = tok.match(/\splaceholder="([^"]*)"/);
      if (ph && /\p{L}/u.test(ph[1])) out.push({ t, kind: 'attr', attr: 'placeholder', text: norm(decode(ph[1])), ctx: 'placeholder' });
      if (META_EDITABLE.test(tok)) {
        const c = tok.match(/\scontent="([^"]*)"/);
        const which = tok.match(/(?:name|property)="([^"]+)"/)[1];
        if (c && /\p{L}/u.test(c[1])) out.push({ t, kind: 'attr', attr: 'content', text: norm(decode(c[1])), ctx: which });
      }
      return;
    }
    const text = norm(decode(tok));
    if (/\p{L}/u.test(text) && !skip) out.push({ t, kind: 'text', text, ctx });
  });
  return out;
}

/* ---------- strings the scripts draw: T('…', '…') and T([…], […]) ---------- */
function readLiteral(src, i) {
  const q = src[i];
  if (q !== "'" && q !== '"') return null;
  let s = '';
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j];
    if (c === '\\') { s += JSON.parse(`"${src[j + 1] === "'" ? "'" : src.slice(j, j + 2)}"`); j++; continue; }
    if (c === q) return { value: s, end: j + 1 };
    s += c;
  }
  return null;
}
function readArg(src, i) {
  while (/\s/.test(src[i])) i++;
  if (src[i] !== '[') { const lit = readLiteral(src, i); return lit && { values: [lit.value], end: lit.end }; }
  const values = [];
  i++;
  for (;;) {
    while (/[\s,]/.test(src[i])) i++;
    if (src[i] === ']') return { values, end: i + 1 };
    const lit = readLiteral(src, i);
    if (!lit) return null;
    values.push(lit.value);
    i = lit.end;
  }
}
function scriptPairs(src) {
  const pairs = [];
  const re = /\bT\(/g;
  let m;
  while ((m = re.exec(src))) {
    const a = readArg(src, m.index + 2);
    if (!a) continue;
    let i = a.end;
    while (/\s/.test(src[i])) i++;
    if (src[i] !== ',') continue;
    const b = readArg(src, i + 1);
    if (!b || b.values.length !== a.values.length) continue;
    a.values.forEach((ar, k) => pairs.push({ ar: norm(ar), en: norm(b.values[k]) }));
  }
  return pairs;
}

/* ---------- the catalog: every editable text with its defaults and where it appears ---------- */
function createContent({ root, store, siteUrl = 'https://www.puzzlexmedia.com', clarityId = '', googleVerification = '', company = null }) {
  const seo = createSeo({ siteUrl });
  let catalog = null, stamp = '';

  const mtimes = () => [...PAGES.flatMap((p) => [p, `en/${p}`]), ...SCRIPTS]
    .map((f) => { try { return fs.statSync(path.join(root, f)).mtimeMs; } catch { return 0; } }).join(',');

  function build() {
    const entries = new Map(); // key → { key, ar, en, kind, ctx, pages:Set }
    const pages = {};          // page → { ar: [keys by editable index], en: [...] }
    const add = (ar, en, kind, ctx, page) => {
      const key = keyOf(ar, en);
      let e = entries.get(key);
      if (!e) entries.set(key, (e = { key, ar, en, kind, ctx, pages: new Set() }));
      e.pages.add(page);
      return key;
    };
    for (const page of PAGES) {
      const ar = editables(tokenize(fs.readFileSync(path.join(root, page), 'utf8')));
      let en = [];
      try { en = editables(tokenize(fs.readFileSync(path.join(root, 'en', page), 'utf8'))); } catch { /* no English page */ }
      if (en.length && en.length !== ar.length) console.warn(`[content] ${page}: ${ar.length} Arabic texts vs ${en.length} English — pairing by position up to the shorter one`);
      const keys = ar.map((x, i) => {
        const pairedEn = en[i] && en[i].kind === x.kind ? en[i].text : '';
        const kind = x.kind === 'attr' && x.attr === 'content' ? 'seo' : x.ctx === 'title' ? 'seo' : 'text';
        return add(x.text, pairedEn, kind, x.ctx, page);
      });
      pages[page] = { ar: keys, en: en.map((x, i) => (i < keys.length ? keys[i] : keyOf('', x.text))) };
    }
    for (const f of SCRIPTS) {
      let src = '';
      try { src = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
      for (const p of scriptPairs(src)) {
        if (!/\p{L}/u.test(p.ar)) continue;
        const known = entries.get(keyOf(p.ar, p.en));
        add(p.ar, p.en, known?.kind || 'script', known?.ctx || 'script', `script:${f}`);
      }
    }
    return { entries, pages };
  }

  function get() {
    const s = mtimes();
    if (!catalog || s !== stamp) { catalog = build(); stamp = s; }
    return catalog;
  }

  // the list the admin panel shows: grouped, with the current value next to the default
  function listTexts() {
    const { entries } = get();
    const edits = store.read('texts.json', {});
    return [...entries.values()].map((e) => ({
      key: e.key, kind: e.kind, ctx: e.ctx, pages: [...e.pages],
      default: { ar: e.ar, en: e.en }, value: { ar: edits[e.key]?.ar || e.ar, en: edits[e.key]?.en || e.en },
      edited: Boolean(edits[e.key]),
    }));
  }

  const has = (key) => get().entries.has(key);
  const defaults = (key) => { const e = get().entries.get(key); return e && { ar: e.ar, en: e.en }; };

  /* ---------- serving a page: texts, contact details, data for the scripts ---------- */
  function renderPage(page, lang, html) {
    const cat = get().pages[page];
    const edits = store.read('texts.json', {});
    if (cat && Object.keys(edits).length) {
      const tokens = tokenize(html);
      const keys = cat[lang] || [];
      editables(tokens).forEach((x, i) => {
        const o = edits[keys[i]];
        const value = o && o[lang];
        if (!value) return;
        if (x.kind === 'text') {
          const tok = tokens[x.t];
          const lead = tok.match(/^\s*/)[0], trail = tok.match(/\s*$/)[0];
          tokens[x.t] = lead + escText(value) + trail;
        } else {
          tokens[x.t] = tokens[x.t].replace(new RegExp(`(\\s${x.attr}=")[^"]*"`), `$1${escAttr(value)}"`);
        }
      });
      html = tokens.join('');
    }
    const settings = store.read('settings.json', {});
    html = applyContact(html, settings, lang);
    const partners = store.read('partners.json', []);
    // the logo puzzle is hidden from screen readers; they get the partners' names as a plain list instead
    const names = partners.map((p) => String(p.name || '').trim()).filter(Boolean);
    html = html.replace(/\s*<ul class="sr-only" data-partner-names><\/ul>/,
      names.length ? (m) => m.replace('</ul>', names.map((n) => `<li>${escText(n)}</li>`).join('') + '</ul>') : '');
    html = applyFeedback(html, page, store.read('testimonials.json', []), lang);
    html = applyArticles(html, page, store.read('articles.json', []), lang);
    if (company) html = company.applyPage(html, page, lang); // the team, the company profile (lib/company.js)
    const site = { texts: edits, partners: partners.map((p) => ({ src: p.src, name: p.name })) };
    if (clarityId) site.clarity = clarityId; // track.js loads Microsoft Clarity with it, after the visitor accepts
    // Google Search Console's ownership check (GOOGLE_SITE_VERIFICATION), on every public page
    if (googleVerification) html = html.replace('</head>', `<meta name="google-site-verification" content="${escAttr(googleVerification)}">
</head>`);
    // < escaped so no text can close the script tag
    html = html.replace('</head>', `<script>window.SITE=${JSON.stringify(site).replace(/</g, '\\u003c')};</script>\n</head>`);
    // visitor statistics (track.js → /api/track → the admin panel's statistics page)
    html = html.replace('</body>', '<script src="/track.js?v=4" defer></script>\n</body>');
    // head tags, schema.org data and server-drawn project cards for search engines and AI crawlers (lib/seo.js)
    return seo.enhancePage(page, lang, html, { settings, projects: store.read('projects.json', { sectors: {}, projects: [] }) });
  }

  return { listTexts, has, defaults, renderPage, PAGES, seo };
}

/* ---------- contact details and social links (marked with data-contact / data-social in the pages) ---------- */
const SOCIAL_NAMES = { linkedin: 'LinkedIn', instagram: 'Instagram', x: 'X', facebook: 'Facebook' };
const digits = (s) => String(s).replace(/[^\d+]/g, '');
const shortUrl = (u) => u.replace(/^https?:\/\//, '').replace(/\/$/, '');
const WA_ICON = '<svg class="wa-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.6.3-.2.2-.8.8-.8 2s.8 2.3.9 2.5c.1.2 1.6 2.5 4 3.5 1.5.6 2 .7 2.8.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.4-.2z"/></svg>';

// a detail that isn't filled in yet is left out of the page entirely: no "coming soon", no dead links
function applyContact(html, s, lang) {
  for (const key of ['phone', 'email']) {
    if (s[key]) continue;
    html = html
      .replace(new RegExp(`<li><span class="cl-label">[^<]*</span><span class="placeholder" data-contact="${key}">[^<]*</span></li>\\s*`, 'g'), '')
      .replace(new RegExp(`\\s*<span class="placeholder" data-contact="${key}">[^<]*</span>`, 'g'), '')
      .replace(new RegExp(`\\s*<p data-if-contact="${key}">[\\s\\S]*?</p>`, 'g'), '');
  }
  if (!s.whatsapp) {
    html = html
      .replace(/\s*<a class="btn btn-whatsapp"[^>]*>[^<]*<span class="placeholder-tag">[^<]*<\/span><\/a>/g, '')
      .replace(/\s*<button class="btn btn-wa form-submit"[^>]*data-wa=""[^>]*>[\s\S]*?<\/button>/g, '');
  }
  for (const key of Object.keys(SOCIAL_NAMES)) {
    if (!s[key]) html = html.replace(new RegExp(`\\s*<a href="#" data-social="${key}"[^>]*>[^<]*</a>`, 'g'), '');
  }
  html = html
    .replace(/\s*<div class="footer-col" data-follow>\s*<h3>[^<]*<\/h3>\s*<div class="socials">\s*<\/div>\s*<\/div>/g, '')
    .replace(/\s*<div class="socials">\s*<\/div>/g, '');

  if (s.phone) {
    html = html.replace(/<span class="placeholder" data-contact="phone">[^<]*<\/span>/g,
      `<a data-contact="phone" href="tel:${escAttr(digits(s.phone))}" dir="ltr">${escText(s.phone)}</a>`);
  }
  if (s.email) {
    html = html.replace(/<span class="placeholder" data-contact="email">[^<]*<\/span>/g,
      `<a data-contact="email" href="mailto:${escAttr(s.email)}" dir="ltr">${escText(s.email)}</a>`);
  }
  if (s.website) {
    html = html.replace(/<a href="[^"]*" data-contact="website" dir="ltr">[^<]*<\/a>/g,
      `<a href="${escAttr(s.website)}" data-contact="website" dir="ltr">${escText(shortUrl(s.website))}</a>`);
  }
  if (s.whatsapp) {
    html = html.replace(/<a class="btn btn-whatsapp"[^>]*data-contact="whatsapp"[^>]*>([^<]*)<span class="placeholder-tag">[^<]*<\/span><\/a>/g,
      (m, label) => `<a class="btn btn-whatsapp" data-contact="whatsapp" href="https://wa.me/${escAttr(digits(s.whatsapp).replace('+', ''))}" target="_blank" rel="noopener">${label.trim()}</a>`);
    // the form's "send on WhatsApp" button: pages.js opens a chat with this number, the details already typed in
    html = html.replace(/(<button class="btn btn-wa form-submit"[^>]*data-wa=")"/g, `$1${escAttr(digits(s.whatsapp).replace('+', ''))}"`);
    // the round button pinned bottom-left on every page
    const label = lang === 'en' ? 'Chat with us on WhatsApp' : 'تواصل معنا عبر واتساب';
    html = html.replace('</body>', `<a class="wa-fab" data-contact="whatsapp" href="https://wa.me/${escAttr(digits(s.whatsapp).replace('+', ''))}" target="_blank" rel="noopener" aria-label="${label}" title="${label}">${WA_ICON}</a>\n</body>`);
  }
  // Shater, the assistant in the corner (extras.js): whether it can answer yet (lib/assistant.js) and how many questions a visit gets
  const shater = Boolean((process.env.OPENROUTER_API_KEY || '').trim());
  const asks = Math.max(1, Math.min(20, parseInt(process.env.ASSISTANT_QUESTIONS, 10) || 3));
  html = html.replace(/<body([^>]*)>/, `<body$1 data-shater="${shater ? 'on' : 'off'}" data-shater-q="${asks}">`);
  for (const [key, name] of Object.entries(SOCIAL_NAMES)) {
    if (!s[key]) continue;
    html = html.replace(new RegExp(`<a href="#" data-social="${key}" aria-label="[^"]*">`, 'g'),
      `<a href="${escAttr(s[key])}" data-social="${key}" aria-label="${name}" target="_blank" rel="noopener">`);
  }
  return html;
}

/* ---------- client feedback (testimonials.json): the home page's section and the whole feedback page ---------- */
const HOME_FEEDBACK = 24; // cards in the home page's row: the ones marked for it, in order
// the noun after a number in Arabic: 1 and 2 have their own forms, 3–10 plural, 11+ singular accusative
const arCount = (n, [one, two, few, many]) => (n === 1 ? one : n === 2 ? two : `${n} ${n <= 10 ? few : many}`);
const counted = (n, lang, ar, en) => (lang === 'en' ? `${n} ${n === 1 ? en[0] : en[1]}` : arCount(n, ar));
const REVIEWS = { ar: ['رأي واحد', 'رأيان', 'آراء', 'رأياً'], en: ['review', 'reviews'] };
const RATINGS = { ar: ['تقييم واحد', 'تقييمان', 'تقييمات', 'تقييماً'], en: ['rating', 'ratings'] };
// drawn, not typed: the site's font has no ★, and the fallback differs per phone (sometimes an emoji)
const STAR = (on) => `<svg${on ? ' class="on"' : ''} viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.4l2.65 5.37 5.93.86-4.29 4.18 1.01 5.9L10 14.92l-5.3 2.79 1.01-5.9L1.42 7.63l5.93-.86z"/></svg>`;
// the feedback page draws this many at first; "show more" and the filters fetch the rest from /api/feedback (server.js)
const FEEDBACK_PAGE = 12;
const FEEDBACK_FILTERS = new Map([['5', (t) => t.rating === 5], ['4', (t) => t.rating === 4], ['media', (t) => (t.images || []).length > 0]]);
const rootSrc = (src) => `/${String(src).replace(/^\//, '')}`;

function feedbackCard(t, lang) {
  const pick = (v) => (lang === 'en' ? v.en || v.ar : v.ar || v.en);
  const name = pick(t.name), role = pick(t.role), images = t.images || [];
  const stars = t.rating
    ? `<span class="tm-stars" role="img" aria-label="${lang === 'en' ? `Rated ${t.rating} out of 5` : `التقييم ${t.rating} من 5`}">${[1, 2, 3, 4, 5].map((n) => STAR(n <= t.rating)).join('')}</span>`
    : '';
  const face = t.photo
    ? `<img class="tm-face${/^assets\/partners\//.test(t.photo) ? ' logo' : ''}" src="${escAttr(rootSrc(t.photo))}" alt="" width="52" height="52" loading="lazy">`
    : `<span class="tm-face" aria-hidden="true">${escText([...name][0] || '')}</span>`;
  // links to the full images, so they open without scripts too; pages.js turns them into a lightbox.
  // Four thumbnails at most; the fourth says how many more there are.
  const media = images.length
    ? `<div class="tm-media" data-count="${Math.min(images.length, 4)}">${images.map((src, k) => {
      const more = k === 3 && images.length > 4 ? ` data-more="+${images.length - 4}"` : '';
      const alt = lang === 'en' ? `Image ${k + 1} of ${images.length} shared by ${name}` : `الصورة ${k + 1} من ${images.length} — ${name}`;
      return `<a class="tm-shot" href="${escAttr(rootSrc(src))}" target="_blank" rel="noopener"${more}><img src="${escAttr(rootSrc(src))}" alt="${escAttr(alt)}" loading="lazy"></a>`;
    }).join('')}</div>`
    : '';
  const meta = role ? `<small dir="auto">${escText(role)}</small>` : '';
  // a review reads top to bottom: who (photo or logo, name, stars), then what they said, then what they shared.
  // dir="auto": an Arabic-only quote on the English page (or the other way round) still reads the right way
  return `<figure class="tm-card" data-rating="${t.rating || 0}"${images.length ? ' data-media' : ''}>`
    + `<figcaption class="tm-head">${face}<span class="tm-who"><span class="tm-name"><b dir="auto">${escText(name)}</b>${stars}</span>${meta ? `<span class="tm-meta">${meta}</span>` : ''}</span></figcaption>`
    + `<blockquote class="tm-quote" dir="auto">${escText(pick(t.quote))}</blockquote>${media}</figure>`;
}

// search: Arabic is matched loosely (no harakat or tatweel; أ إ آ ا, ى ي, ة ه, ؤ و, ئ ي are one letter), any case
const fold = (v) => String(v || '').toLowerCase().normalize('NFKC')
  .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
  .replace(/\s+/g, ' ').trim();
const haystack = (t) => fold([t.name, t.role, t.quote].flatMap((v) => (v && typeof v === 'object' ? [v.ar, v.en] : [v])).join(' '));

// one page of the reviews that pass a filter or a search: filtered first, so the counts and the pages agree
function feedbackSlice(list, lang, filter, offset, query = '') {
  const shown = list.filter((t) => t.visible !== false);
  let matching = FEEDBACK_FILTERS.has(filter) ? shown.filter(FEEDBACK_FILTERS.get(filter)) : shown;
  const words = fold(query).slice(0, 80).split(' ').filter(Boolean);
  if (words.length) matching = matching.filter((t) => { const h = haystack(t); return words.every((w) => h.includes(w)); });
  return { total: matching.length, cards: matching.slice(offset, offset + FEEDBACK_PAGE).map((t) => feedbackCard(t, lang)).join('') };
}

// the rivers above the wall: rows of puzzle pieces sliding past (extras.js lays them out and sets them moving).
// A showcase only, hidden from screen readers: every review is also in the wall below, with its search.
const RIVER_MAX = 72, RIVER_MIN = 6;
// the home page's reviews: square black cards in a row that slides sideways, with two arrows under it (extras.js)
function squareCard(t, lang) {
  const pick = (v) => (lang === 'en' ? v.en || v.ar : v.ar || v.en);
  const name = pick(t.name), role = pick(t.role || {});
  const stars = t.rating
    ? `<span class="tm-stars" role="img" aria-label="${lang === 'en' ? `Rated ${t.rating} out of 5` : `التقييم ${t.rating} من 5`}">${[1, 2, 3, 4, 5].map((n) => STAR(n <= t.rating)).join('')}</span>`
    : '';
  const face = t.photo
    ? `<img class="tmc-face${/^assets\/partners\//.test(t.photo) ? ' logo' : ''}" src="${escAttr(rootSrc(t.photo))}" alt="" width="44" height="44" loading="lazy">`
    : `<span class="tmc-face" aria-hidden="true">${escText([...name][0] || '')}</span>`;
  return `<li class="tmc">${stars}<blockquote class="tmc-quote" dir="auto">${escText(pick(t.quote))}</blockquote>`
    + `<p class="tmc-who">${face}<span><b dir="auto">${escText(name)}</b>${role ? `<small dir="auto">${escText(role)}</small>` : ''}</span></p></li>`;
}

function riverPiece(t, lang) {
  const pick = (v) => (lang === 'en' ? v.en || v.ar : v.ar || v.en);
  const name = pick(t.name), role = pick(t.role || {});
  const stars = t.rating ? `<span class="tm-stars">${[1, 2, 3, 4, 5].map((n) => STAR(n <= t.rating)).join('')}</span>` : '';
  const face = t.photo
    ? `<img class="tm-face${/^assets\/partners\//.test(t.photo) ? ' logo' : ''}" src="${escAttr(rootSrc(t.photo))}" alt="" width="44" height="44" loading="lazy" draggable="false">`
    : `<span class="tm-face">${escText([...name][0] || '')}</span>`;
  return `<li class="fbr"><span class="fbr-head">${face}<span class="fbr-who"><b dir="auto">${escText(name)}</b>${stars}</span></span>`
    + `${role ? `<small class="fbr-role" dir="auto">${escText(role)}</small>` : ''}<p class="fbr-quote" dir="auto">${escText(pick(t.quote))}</p></li>`;
}

// the average and the count of each star, for the feedback page's opening
function feedbackScore(shown, lang) {
  const rated = shown.filter((t) => t.rating);
  const reviews = counted(shown.length, lang, REVIEWS.ar, REVIEWS.en);
  if (!rated.length) {
    return `<aside class="fb-score fb-score--count"><p class="fb-avg"><b data-count-to="${shown.length}">${shown.length}</b></p>`
      + `<p class="fb-total">${lang === 'en' ? `${shown.length === 1 ? 'review' : 'reviews'} from our clients` : `${['', 'رأي', 'رأيان'][shown.length] || (shown.length <= 10 ? 'آراء' : 'رأياً')} من عملائنا`}</p></aside>`;
  }
  const avg = rated.reduce((s, t) => s + t.rating, 0) / rated.length;
  const shownAvg = (Math.round(avg * 10) / 10).toFixed(1);
  const bars = [5, 4, 3, 2, 1].map((n) => {
    const c = rated.filter((t) => t.rating === n).length;
    return `<li><span>${n}<i aria-hidden="true">★</i></span><span class="fb-bar"><b style="--w:${(c / rated.length).toFixed(3)}"></b></span><span>${c}</span></li>`;
  }).join('');
  const label = lang === 'en' ? `Average rating ${shownAvg} out of 5` : `متوسط التقييم ${shownAvg} من 5`;
  return `<aside class="fb-score" aria-label="${escAttr(label)}">`
    + `<p class="fb-avg"><b data-count-to="${shownAvg}">${shownAvg}</b><span>/5</span></p>`
    + `<p class="fb-stars" aria-hidden="true"><span class="fb-stars-fill" style="--w:${(avg / 5).toFixed(3)}">★★★★★</span>★★★★★</p>`
    + `<p class="fb-total">${lang === 'en' ? `from ${counted(rated.length, lang, RATINGS.ar, RATINGS.en)} · ${reviews}` : `من ${arCount(rated.length, RATINGS.ar)} · ${reviews}`}</p>`
    + `<ul class="fb-bars" aria-hidden="true">${bars}</ul></aside>`;
}

// the home section's badge: the average and how many rated us, linking to every review
function homeScore(shown, lang) {
  const rated = shown.filter((t) => t.rating);
  if (!rated.length) return '';
  const avg = (Math.round((rated.reduce((s, t) => s + t.rating, 0) / rated.length) * 10) / 10).toFixed(1);
  const label = lang === 'en' ? `Rated ${avg} out of 5 by ${counted(rated.length, lang, RATINGS.ar, RATINGS.en)}` : `متوسط التقييم ${avg} من 5 من ${arCount(rated.length, RATINGS.ar)}`;
  return `<a class="tm-score" href="feedback.html" aria-label="${escAttr(label)}"><b>${avg}</b>`
    + `<span class="tm-score-side"><span class="tm-stars" aria-hidden="true">${[1, 2, 3, 4, 5].map((n) => STAR(n <= Math.round(Number(avg)))).join('')}</span>`
    + `<small>${lang === 'en' ? `from ${counted(rated.length, lang, RATINGS.ar, RATINGS.en)}` : `من ${arCount(rated.length, RATINGS.ar)}`}</small></span></a>`;
}

// the feedback page is always in the menu; with nothing shown, the home section and the page's score and filters go
// and the page says there are no reviews yet (it joins the sitemap with the first review, server.js)
function applyFeedback(html, page, list, lang) {
  const shown = list.filter((t) => t.visible !== false);
  if (page === 'index.html') {
    if (!shown.length) return html.replace(/\s*<section class="testimonials"[\s\S]*?<\/section>/, '');
    const marked = shown.filter((t) => t.featured !== false);
    const home = (marked.length ? marked : shown).slice(0, HOME_FEEDBACK);
    return html
      .replace('<div class="tm-score" data-tm-score></div>', homeScore(shown, lang))
      .replace(/<div class="tm-list" data-testimonials><\/div>/, `<div class="tm-cards" data-tm-cards><ul class="tmc-track" tabindex="0" aria-label="${lang === 'en' ? 'Client reviews' : 'آراء العملاء'}">${home.map((t) => squareCard(t, lang)).join('')}</ul>`
        + `<div class="tmc-arrows"><button type="button" class="tmc-arrow" data-dir="-1" aria-label="${lang === 'en' ? 'Previous reviews' : 'الآراء السابقة'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>`
        + `<button type="button" class="tmc-arrow" data-dir="1" aria-label="${lang === 'en' ? 'Next reviews' : 'الآراء التالية'}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button></div></div>`)
      .replace('<span class="tm-all-count"></span>', `<span class="tm-all-count">${shown.length}</span>`);
  }
  if (page !== 'feedback.html') return html;
  html = shown.length < RIVER_MIN
    ? html.replace(/\s*<div class="fb-rivers" data-feedback-rivers><\/div>/, '')
    : html.replace('<div class="fb-rivers" data-feedback-rivers></div>',
      `<div class="fb-rivers" data-feedback-rivers aria-hidden="true"><ul class="fbr-list">${shown.slice(0, RIVER_MAX).map((t) => riverPiece(t, lang)).join('')}</ul></div>`);
  if (!shown.length) {
    return html
      .replace(/\s*<form class="fb-search"[\s\S]*?<\/form>/, '')
      .replace(/\s*<div class="fb-score" data-feedback-score><\/div>/, '')
      .replace(/\s*<div class="work-filters fb-filters"[\s\S]*?<\/div>/, '')
      .replace(/\s*<div class="fb-wall" data-feedback-wall><\/div>/, '');
  }
  const count = { all: shown.length };
  for (const [f, passes] of FEEDBACK_FILTERS) count[f] = shown.filter(passes).length;
  // a filter that would show nothing (or the same as "all") is left out; with none left, so is the row
  html = html.replace(/(\s*)<button class="chip" type="button" data-filter="(\w+)" aria-pressed="(?:true|false)">([\s\S]*?)<span class="chip-count"><\/span><\/button>/g,
    (m, space, f, label) => (f !== 'all' && (!count[f] || count[f] === count.all) ? '' : m.replace('<span class="chip-count"></span>', `<span class="chip-count">${count[f]}</span>`)));
  if (!/data-filter="(?!all")/.test(html)) html = html.replace(/\s*<div class="work-filters fb-filters"[\s\S]*?<\/div>/, '');
  return html
    .replace(/\s*<p class="fb-empty"[^>]*>[\s\S]*?<\/p>/, '')
    .replace('<span class="fb-search-count" role="status"></span>', `<span class="fb-search-count" role="status">${counted(shown.length, lang, REVIEWS.ar, REVIEWS.en)}</span>`)
    .replace('<div class="fb-score" data-feedback-score></div>', feedbackScore(shown, lang))
    .replace('<div class="fb-wall" data-feedback-wall></div>', `<div class="fb-wall" data-feedback-wall data-total="${shown.length}">${feedbackSlice(list, lang, 'all', 0).cards}</div>`);
}

/* ---------- projects.js, generated from projects.json (same globals the pages always used) ---------- */
function projectsScript(data) {
  // only what the cards and filters need: a project's blocks are drawn into its own page on the server (lib/blocks.js)
  const slim = { sectors: data.sectors, projects: data.projects.map(({ id, sector, year, logo, colors, cover, client, title, summary, services }) => ({ id, sector, year, logo, colors, cover, client, title, summary, services })) };
  const json = JSON.stringify(slim).replace(/</g, '\\u003c');
  return `/* PuzzleX — project data, generated by the server from the admin panel's projects.json */
const __DATA = ${json};
const __EN = document.documentElement.lang === 'en';
const __pick = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? (__EN ? v.en || v.ar : v.ar || v.en) : v);
const SECTORS = Object.fromEntries(Object.entries(__DATA.sectors).map(([k, v]) => [k, __pick(v)]));
const PROJECTS = __DATA.projects.map((p) => ({
  id: p.id, sector: p.sector, year: p.year, logo: p.logo, colors: p.colors, cover: p.cover,
  client: __pick(p.client), title: __pick(p.title), summary: __pick(p.summary),
  services: (__EN ? (p.services.en.length ? p.services.en : p.services.ar) : p.services.ar),
}));
`;
}

module.exports = { createContent, projectsScript, feedbackSlice, escText, escAttr, PAGES };
