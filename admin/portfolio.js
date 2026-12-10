/* PuzzleX admin — the project editor, built the way Behance's is: the project's page in the middle exactly as it will
   look (its own background, text colour and spacing), a panel beside it to add content (image, text, photo grid,
   video, audio, embed, a Lightroom-style photo set, prototype, 3D), the project's styles and settings, and files to
   attach. Each block has its tools on hover (move, edit, duplicate, delete) and a + between blocks inserts there.
   Text is written in place with its own toolbar, in Arabic or English (the switch above the page).
   Images go up at Behance's width, 1400px, with no watermark. The server checks and tidies every block
   (lib/blocks.js) and draws the public page from them. Uses the helpers in admin.js (h, api, toast, ask, upload…). */
'use strict';

const PE_WIDTH = 1400; // Behance's project width: images are sent at most this wide
const PE_MAX_BLOCKS = 150, PE_MAX_ITEMS = 40; // lib/blocks.js MAX_BLOCKS, MAX_ITEMS
const PE_STYLE = { bg: '#ffffff', fg: '#191919', gap: 0 }; // lib/blocks.js STYLE_DEFAULT
const PHOTO_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const SVG_ICONS = {
  image: '<path d="M4 5h16v14H4z"/><circle cx="9" cy="10" r="1.8"/><path d="M4 17l5-5 4 4 2.5-2.5L20 17"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  grid: '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>',
  video: '<path d="M4 6h11v12H4z"/><path d="M15 10l5-3v10l-5-3"/>',
  audio: '<path d="M9 18V6l11-2v12"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  embed: '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
  lightroom: '<path d="M3 7h18v12H3z"/><path d="M7 7V5h10v2"/><path d="M3 15l5-4 4 3 3-2 6 4"/>',
  prototype: '<path d="M7 3h10v18H7z"/><path d="M11 18h2"/><path d="M10 8l4 2.5-4 2.5z"/>',
  model: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
  pdf: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  styles: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2-1.5h2a4 4 0 0 0 4-4c0-4.4-4-8-9-8z"/><circle cx="8" cy="10" r="1"/><circle cx="12" cy="7" r="1"/><circle cx="16" cy="10" r="1"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  attach: '<path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7L14 4.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L15.5 7.6"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>', down: '<path d="M12 5v14M6 13l6 6 6-6"/>', edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  copy: '<path d="M9 9h11v11H9z"/><path d="M5 15H4V4h11v1"/>', trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>', plus: '<path d="M12 5v14M5 12h14"/>',
};
const peIcon = (name) => {
  const s = h('span', { class: 'pe-icon', 'aria-hidden': 'true' });
  s.innerHTML = `<svg viewBox="0 0 24 24">${SVG_ICONS[name] || ''}</svg>`; // fixed strings from above, never data
  return s;
};
const PE_TYPES = [
  ['image', 'صورة', 'Image'], ['text', 'نص', 'Text'], ['grid', 'شبكة صور', 'Photo Grid'], ['video', 'فيديو', 'Video'],
  ['audio', 'صوت', 'Audio'], ['embed', 'تضمين', 'Embed'], ['lightroom', 'مجموعة صور', 'Lightroom'], ['prototype', 'نموذج تفاعلي', 'Prototype'], ['model', 'مجسم', '3D'],
];
const peName = (t) => (PE_TYPES.find((x) => x[0] === t) || [t, t === 'pdf' ? 'ملف PDF' : t])[1];

/* ---------- uploads ---------- */
// a photo at Behance's width: never wider than 1400px (a tall one keeps its full height), turned into WebP; no watermark
async function resizeWide(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error(`«${file.name}»: الصور بصيغة JPG أو PNG أو WebP أو GIF فقط`);
  let blob = null, w = 0, hh = 0;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, PE_WIDTH / bmp.width, 16000 / bmp.height);
    const cv = h('canvas');
    cv.width = w = Math.round(bmp.width * scale);
    cv.height = hh = Math.round(bmp.height * scale);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    blob = await new Promise((r) => cv.toBlob(r, 'image/webp', 0.9));
  } catch { /* reported below */ }
  if (!blob) throw new Error(`تعذّر تجهيز «${file.name}» — جرّب صيغة أخرى`);
  return { blob, w, h: hh };
}
// an image block's or a grid's photo: a GIF goes up as a short silent loop (the server turns it into an MP4)
async function uploadPhoto(file, show = () => {}) {
  if (file.type === 'image/gif') {
    let size = {};
    try { const bmp = await createImageBitmap(file); const s = Math.min(1, PE_WIDTH / bmp.width); size = { w: Math.round(bmp.width * s), h: Math.round(bmp.height * s) }; } catch { /* sized on the page instead */ }
    const r = await uploadMedia(file, show);
    return { src: r.src, loop: true, ...size };
  }
  const { blob, w, h: hh } = await resizeWide(file);
  if (blob.size > 8 * 1024 * 1024) throw new Error(`«${file.name}» أكبر من 8 ميغابايت بعد التحويل`);
  const { src } = await api('POST', '/upload', blob, blob.type);
  return { src, w, h: hh };
}
// a 3D model (GLB), a ZIP or a PDF, as it is: lib/admin.js /asset
function sendAsset(file, show = () => {}) {
  if (file.size > 100 * 1024 * 1024) return Promise.reject(new Error(`«${file.name}» أكبر من 100 ميغابايت`));
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/admin/asset');
    xhr.setRequestHeader('X-PX-Admin', '1');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.addEventListener('progress', (e) => { if (e.lengthComputable) show(`جارٍ الرفع ${Math.round((e.loaded / e.total) * 100)}%`); });
    xhr.addEventListener('error', () => reject(new Error('تعذّر الاتصال بالخادم — تحقق من الإنترنت')));
    xhr.addEventListener('load', () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* handled below */ }
      if (xhr.status === 401) showLogin();
      if (!data || !data.ok) return reject(new Error((data && data.error) || 'استجابة غير متوقعة من الخادم'));
      resolve(data);
    });
    xhr.send(file);
  });
}
const checkLink = (url, kind) => api('POST', '/embed', { url, kind });

// the 3D viewer, fetched once a model is shown
let peViewer = null;
const peLoadViewer = () => (peViewer ||= new Promise((resolve, reject) => {
  if (customElements.get('model-viewer')) return resolve();
  const s = h('script', { src: '/assets/vendor/model-viewer.min.js?v=410' });
  s.onload = () => customElements.whenDefined('model-viewer').then(resolve);
  s.onerror = () => { peViewer = null; reject(new Error('model-viewer')); };
  document.head.append(s);
}));

/* ---------- small pieces ---------- */
function peDialog(title, kids, { wide = false, onClose } = {}) {
  const dlg = h('dialog', { class: `pe-dialog${wide ? ' wide' : ''}` },
    h('div', { class: 'pe-dialog-head' }, h('h2', null, title), h('button', { type: 'button', class: 'btn btn-icon btn-small', 'aria-label': 'إغلاق', onclick: () => dlg.close() }, '✕')),
    h('div', { class: 'pe-dialog-body' }, kids),
    h('div', { class: 'pe-dialog-foot' }, h('button', { type: 'button', class: 'btn btn-primary', onclick: () => dlg.close() }, 'تم')));
  dlg.addEventListener('close', () => { dlg.remove(); if (onClose) onClose(); });
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}
// two inputs for an { ar, en } text kept on `obj[key]`
function pePair(obj, key, label, changed, { multiline = false, max = 200 } = {}) {
  return h('div', { class: 'pair' }, ['ar', 'en'].map((lang) => h('label', { class: 'field' },
    h('span', null, `${label} — ${lang === 'ar' ? 'بالعربية' : 'English'}`),
    h(multiline ? 'textarea' : 'input', {
      value: (obj[key] && obj[key][lang]) || '', dir: lang === 'ar' ? 'rtl' : 'ltr', lang, maxlength: max, rows: multiline ? 3 : null,
      oninput: (e) => { obj[key] = { ar: '', en: '', ...(obj[key] || {}), [lang]: e.target.value }; changed(); },
    }))));
}
// the photo grid's rows, as lib/blocks.js gridRows draws them
function peRows(items, cols) {
  const n = items.length;
  let sizes;
  if (cols) sizes = Array.from({ length: Math.ceil(n / cols) }, (_, i) => Math.min(cols, n - i * cols));
  else if (n <= 3) sizes = [n];
  else if (n === 4) sizes = [2, 2];
  else { sizes = Array(Math.floor(n / 3)).fill(3); if (n % 3 === 2) sizes.push(2); if (n % 3 === 1) sizes.splice(-1, 1, 2, 2); }
  let at = 0;
  return sizes.map((s) => { const row = items.slice(at, at + s); at += s; return row; });
}
const pePhoto = (it, cls = 'pf-media') => (/\.mp4$/.test(it.src)
  ? h('video', { class: cls, src: asset(it.src), autoplay: true, muted: true, loop: true, playsinline: true, width: it.w || null, height: it.h || null })
  : h('img', { class: cls, src: asset(it.src), alt: entryText(it.alt) || '', width: it.w || null, height: it.h || null, loading: 'lazy' }));
const peFrame = (b) => {
  const e = b.embed || {};
  if (!e.src) return h('div', { class: 'pe-missing' }, 'لا يوجد رابط بعد');
  return h('div', { class: 'pf-frame', style: e.height ? `height:${Number(e.height)}px` : `aspect-ratio:${(e.ratio || '16:9').replace(':', ' / ')}` },
    h('iframe', { src: e.src, loading: 'lazy', allow: 'autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin', title: peName(b.type) }));
};

/* ---------- files that may still carry the old watermark (uploaded before it was dropped, Dec 2026) ---------- */
let peStale = new Set();
const loadStale = () => api('GET', '/stamped').then((r) => { peStale = new Set(r.stale); return peStale; }).catch(() => peStale);
const blockFiles = (b) => [b.src, b.poster, ...(b.items || []).flatMap((it) => [it.src, it.poster])].filter(Boolean);
const staleCount = (p) => (p.blocks || []).flatMap(blockFiles).filter((f) => peStale.has(f)).length;

/* ---------- the editor ---------- */
function projectEditor(view, id) {
  const p = proj.data.projects.find((x) => x.id === id);
  if (!p) { view.replaceChildren(h('div', { class: 'empty' }, 'المشروع غير موجود. ', h('a', { href: '#/projects' }, 'العودة إلى المشاريع'))); return; }
  // what a project saved before the block editor may lack (the server adds them on its first start)
  if (!Array.isArray(p.blocks)) p.blocks = [];
  if (!p.style) p.style = { ...PE_STYLE };
  if (!p.tags) p.tags = { ar: [], en: [] };
  if (!p.tools) p.tools = [];
  if (!p.credits) p.credits = [];
  if (!p.assets) p.assets = [];

  const ed = { lang: 'ar' };
  const stale = (src) => Boolean(src) && peStale.has(src);
  const staleIn = (b) => blockFiles(b).some(stale);
  const pending = []; // placeholders of files still going up: [{ at, el }]
  const changed = () => refreshBar();
  const blocks = () => p.blocks;
  const room = (n = 1) => {
    if (blocks().length + n <= PE_MAX_BLOCKS) return true;
    toast(`الحد الأقصى ${PE_MAX_BLOCKS} عنصراً في المشروع`, 'err');
    return false;
  };

  const canvas = h('div', { class: 'pe-canvas pf-canvas' });
  const paint = () => {
    canvas.style.setProperty('--pf-bg', p.style.bg);
    canvas.style.setProperty('--pf-fg', p.style.fg);
    canvas.style.setProperty('--pf-gap', `${p.style.gap}px`);
    canvas.dir = ed.lang === 'ar' ? 'rtl' : 'ltr';
  };

  /* --- inserting --- */
  const insert = (at, ...bs) => { p.blocks.splice(at, 0, ...bs); changed(); draw(); };
  const placeholder = (at, label) => {
    const line = h('span', null, 'جارٍ الرفع…');
    const item = { at, el: h('div', { class: 'pe-pending' }, h('b', null, label), line) };
    pending.push(item);
    draw();
    return { show: (t) => { line.textContent = t; }, done: () => { pending.splice(pending.indexOf(item), 1); draw(); } };
  };
  // the photos for an image block (one block each, as Behance does), a grid or a photo set
  const addPhotos = (at, kind) => pickFiles(true, async (files) => {
    files = files.slice(0, kind === 'image' ? PE_MAX_BLOCKS - blocks().length : PE_MAX_ITEMS);
    if (!files.length || !room(kind === 'image' ? files.length : 1)) return;
    if (kind === 'image') {
      let k = 0;
      for (const f of files) {
        const ph = placeholder(at + k, f.name);
        try { const ph2 = await uploadPhoto(f, ph.show); ph.done(); insert(at + k, { type: 'image', ...ph2 }); k++; } catch (err) { ph.done(); toast(err.message, 'err'); }
      }
      return;
    }
    const ph = placeholder(at, kind === 'grid' ? 'شبكة صور' : 'مجموعة صور');
    const items = [];
    for (const [k, f] of files.entries()) {
      ph.show(`جارٍ رفع الصورة ${k + 1} من ${files.length}…`);
      try { items.push(await uploadPhoto(f, ph.show)); } catch (err) { toast(err.message, 'err'); }
    }
    ph.done();
    if (items.length) insert(at, { type: kind, items });
  }, PHOTO_ACCEPT);
  // a file or a link: video, audio and 3D
  const sourceDialog = (at, kind, current) => {
    const name = { video: 'فيديو', audio: 'صوت', model: 'مجسم ثلاثي الأبعاد' }[kind];
    const accept = { video: 'video/mp4,video/quicktime,video/webm,image/gif', audio: [...MEDIA_TYPES.filter((t) => t.startsWith('audio/')), '.opus', '.m4a', '.oga', '.mp3'].join(','), model: '.glb,model/gltf-binary' }[kind];
    const fileHint = { video: 'MP4 أو MOV أو WebM أو GIF، حتى 500 ميغابايت.', audio: 'MP3 أو M4A أو OGG أو WAV، حتى 50 ميغابايت.', model: 'ملف GLB (glTF ثنائي) حتى 100 ميغابايت. صدّره من Blender أو Cinema 4D أو Substance أو غيرها بصيغة GLB.' }[kind];
    const linkHint = { video: 'رابط من YouTube أو Vimeo أو Loom أو TikTok', audio: 'رابط من SoundCloud أو Spotify', model: 'رابط نموذج من Sketchfab' }[kind];
    const status = h('p', { class: 'hint', role: 'status' });
    const urlIn = h('input', { dir: 'ltr', placeholder: 'https://…', value: (current && current.url) || '' });
    let dlg;
    const done = (patch) => {
      if (current && stale(current.poster)) delete current.poster;
      if (current) Object.assign(current, patch), changed(), draw();
      else insert(at, { type: kind, ...patch });
      dlg.close();
    };
    dlg = peDialog(current ? `تغيير ال${name}` : `إضافة ${name}`, [
      h('div', { class: 'pe-choice' },
        h('div', { class: 'card' }, h('h3', null, 'رفع ملف'), h('p', { class: 'hint' }, fileHint),
          h('button', { type: 'button', class: 'btn', onclick: () => pickFiles(false, async ([f]) => {
            try {
              status.textContent = 'جارٍ الرفع…';
              if (kind === 'model') {
                const r = await sendAsset(f, (t) => { status.textContent = t; });
                if (!/\.glb$/.test(r.src)) throw new Error('ملف المجسم يجب أن يكون GLB');
                done({ src: r.src, url: undefined, embed: undefined });
              } else {
                if (kind === 'audio' && !isAudioFile(f)) throw new Error(`«${f.name}»: اختر ملف صوت`);
                const r = await uploadMedia(f, (t) => { status.textContent = t; });
                done(kind === 'video' ? { src: r.src, ...(r.loop ? { loop: true } : { loop: undefined }), url: undefined, embed: undefined } : { src: r.src, url: undefined, embed: undefined });
              }
            } catch (err) { status.textContent = ''; toast(err.message, 'err'); }
          }, accept) }, 'اختيار ملف…')),
        h('div', { class: 'card' }, h('h3', null, 'رابط'), h('p', { class: 'hint' }, linkHint), urlIn,
          h('button', { type: 'button', class: 'btn', onclick: async (e) => {
            try { const r = await busy(e.currentTarget, () => checkLink(urlIn.value, kind)); done({ url: r.url, embed: r.embed, src: undefined, loop: undefined, poster: undefined }); } catch (err) { toast(err.message, 'err'); }
          } }, 'إضافة الرابط'))),
      status,
    ]);
  };
  // a link (or pasted embed code): embed and prototype
  const linkDialog = (at, kind, current) => {
    const text = kind === 'prototype'
      ? 'الصق رابط النموذج التفاعلي من Figma أو Adobe XD أو Framer أو ProtoPie أو Marvel. تأكد أن الرابط مشارك للعموم (Anyone with the link).'
      : 'الصق رابطاً أو كود تضمين (iframe) من YouTube أو Vimeo أو Loom أو TikTok أو SoundCloud أو Spotify أو Figma أو Adobe XD أو Framer أو ProtoPie أو Sketchfab أو CodePen أو Canva أو Google Drive أو Google Slides.';
    const box = h('textarea', { dir: 'ltr', rows: 4, placeholder: kind === 'prototype' ? 'https://www.figma.com/proto/…' : 'https://… أو <iframe src="…">', value: (current && current.url) || '' });
    let dlg;
    dlg = peDialog(kind === 'prototype' ? 'نموذج تفاعلي' : 'تضمين', [h('p', { class: 'hint' }, text), box,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-primary', onclick: async (e) => {
        try {
          const r = await busy(e.currentTarget, () => checkLink(box.value, kind === 'prototype' ? 'prototype' : 'any'));
          if (current) { current.url = r.url; current.embed = r.embed; changed(); draw(); } else insert(at, { type: kind, url: r.url, embed: r.embed });
          dlg.close();
        } catch (err) { toast(err.message, 'err'); }
      } }, current ? 'حفظ الرابط' : 'إضافة'))]);
  };
  const add = (type, at = blocks().length) => {
    if (!room()) return;
    if (type === 'image' || type === 'grid' || type === 'lightroom') return addPhotos(at, type);
    if (type === 'text') {
      insert(at, { type: 'text', html: { ar: '', en: '' } });
      requestAnimationFrame(() => { const el = canvas.querySelectorAll('.pe-block')[at]; const t = el && el.querySelector('[contenteditable]'); if (t) t.focus(); });
      return;
    }
    if (type === 'video' || type === 'audio' || type === 'model') return sourceDialog(at, type);
    if (type === 'embed' || type === 'prototype') return linkDialog(at, type);
  };
  // the + between blocks: the same list of content, inserted right there
  const addMenu = (at, anchor) => {
    document.querySelectorAll('.pe-menu').forEach((m) => m.remove());
    const menu = h('div', { class: 'pe-menu', role: 'menu' }, PE_TYPES.map(([t, name]) => h('button', { type: 'button', role: 'menuitem', onclick: () => { menu.remove(); add(t, at); } }, peIcon(t), h('span', null, name))));
    anchor.after(menu);
    const off = (e) => { if (!menu.contains(e.target) && e.target !== anchor) { menu.remove(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
    menu.querySelector('button').focus();
  };

  /* --- the text editor's toolbar --- */
  let savedRange = null;
  const keepRange = () => { const s = getSelection(); if (s.rangeCount) savedRange = s.getRangeAt(0).cloneRange(); };
  const backRange = (el) => { el.focus({ preventScroll: true }); if (savedRange) { const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); } };
  const blockOf = (el) => {
    let n = getSelection().anchorNode;
    while (n && n !== el && !(n.nodeType === 1 && /^(P|H2|H3|BLOCKQUOTE|LI|DIV)$/.test(n.tagName) && n.parentNode)) n = n.parentNode;
    return n && n !== el ? n : null;
  };
  function textBar(el, sync) {
    const cmd = (name, value = null) => (e) => { e.preventDefault(); backRange(el); document.execCommand(name, false, value); sync(); };
    const btn = (label, title, fn) => h('button', { type: 'button', title, 'aria-label': title, onmousedown: (e) => e.preventDefault(), onclick: fn }, label);
    const align = (a) => (e) => {
      e.preventDefault(); backRange(el);
      let b = blockOf(el);
      if (!b) { document.execCommand('formatBlock', false, '<p>'); b = blockOf(el); }
      if (b) { b.classList.remove('a-start', 'a-center', 'a-end', 'a-justify'); b.style.textAlign = ''; if (a !== 'start') b.classList.add(`a-${a}`); }
      sync();
    };
    const size = (cls) => {
      backRange(el);
      document.execCommand('fontSize', false, '7');
      el.querySelectorAll('font[size="7"]').forEach((f) => {
        const s = h('span', { class: cls || null });
        s.append(...f.childNodes);
        f.replaceWith(s);
      });
      el.querySelectorAll('span:not([class]):not([style])').forEach((s) => s.replaceWith(...s.childNodes));
      sync();
    };
    const color = h('input', { type: 'color', value: '#d7ff00', title: 'لون النص', 'aria-label': 'لون النص', onmousedown: keepRange, onfocus: keepRange,
      onchange: (e) => { backRange(el); document.execCommand('styleWithCSS', false, true); document.execCommand('foreColor', false, e.target.value); document.execCommand('styleWithCSS', false, false); sync(); } });
    const style = h('select', { title: 'نوع الفقرة', 'aria-label': 'نوع الفقرة', onmousedown: keepRange, onfocus: keepRange,
      onchange: (e) => { backRange(el); document.execCommand('formatBlock', false, `<${e.target.value}>`); e.target.value = ''; sync(); } },
    h('option', { value: '' }, 'النمط…'), h('option', { value: 'p' }, 'فقرة'), h('option', { value: 'h2' }, 'عنوان'), h('option', { value: 'h3' }, 'عنوان فرعي'), h('option', { value: 'blockquote' }, 'اقتباس'));
    const sizes = h('select', { title: 'حجم الخط', 'aria-label': 'حجم الخط', onmousedown: keepRange, onfocus: keepRange,
      onchange: (e) => { size(e.target.value === 'n' ? '' : e.target.value); e.target.value = ''; } },
    h('option', { value: '' }, 'الحجم…'), h('option', { value: 'fs-s' }, 'صغير'), h('option', { value: 'n' }, 'عادي'), h('option', { value: 'fs-l' }, 'كبير'), h('option', { value: 'fs-xl' }, 'كبير جداً'));
    return h('div', { class: 'pe-tbar', role: 'toolbar', 'aria-label': 'تنسيق النص' },
      style, sizes,
      btn(h('b', null, 'B'), 'عريض', cmd('bold')), btn(h('i', null, 'I'), 'مائل', cmd('italic')), btn(h('u', null, 'U'), 'تسطير', cmd('underline')), btn(h('s', null, 'S'), 'شطب', cmd('strikeThrough')),
      h('span', { class: 'sep' }),
      btn('⇤', 'محاذاة إلى البداية', align('start')), btn('≡', 'توسيط', align('center')), btn('⇥', 'محاذاة إلى النهاية', align('end')), btn('☰', 'ضبط', align('justify')),
      h('span', { class: 'sep' }),
      btn('•', 'قائمة نقطية', cmd('insertUnorderedList')), btn('1.', 'قائمة مرقّمة', cmd('insertOrderedList')),
      btn('🔗', 'رابط', (e) => { e.preventDefault(); keepRange(); const url = prompt('الرابط (يبدأ بـ https://)', 'https://'); if (url && /^(https?:\/\/|mailto:|tel:)/i.test(url.trim())) { backRange(el); document.execCommand('createLink', false, url.trim()); sync(); } }),
      btn('⨯🔗', 'إزالة الرابط', cmd('unlink')),
      color,
      btn('⌫', 'مسح التنسيق', (e) => { e.preventDefault(); backRange(el); document.execCommand('removeFormat'); document.execCommand('formatBlock', false, '<p>'); sync(); }));
  }
  function textBlock(b) {
    const lang = ed.lang;
    const el = h('div', { class: 'pf-text pe-text', contenteditable: 'true', dir: lang === 'ar' ? 'rtl' : 'ltr', lang, 'data-placeholder': lang === 'ar' ? 'اكتب النص هنا…' : 'Write here…' });
    el.innerHTML = (b.html && b.html[lang]) || ''; // tidied by the server when saved (lib/blocks.js richText)
    const sync = () => { b.html = { ar: '', en: '', ...(b.html || {}), [lang]: el.innerHTML.replace(/^<br>$/, '') }; el.classList.toggle('is-empty', !el.textContent.trim()); changed(); };
    el.classList.toggle('is-empty', !el.textContent.trim());
    el.addEventListener('focus', () => { document.execCommand('defaultParagraphSeparator', false, 'p'); });
    el.addEventListener('input', sync);
    el.addEventListener('keyup', keepRange);
    el.addEventListener('mouseup', keepRange);
    el.addEventListener('paste', (e) => { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); });
    const other = lang === 'ar' ? 'en' : 'ar';
    const missing = b.html && b.html[other] && !b.html[lang] ? h('p', { class: 'pe-note' }, lang === 'ar' ? 'هذا النص مكتوب بالإنجليزية فقط بعد — اكتب نسخته العربية هنا.' : 'Only written in Arabic so far — write its English version here.') : null;
    return h('div', { class: 'pe-text-wrap' }, textBar(el, sync), el, missing);
  }

  /* --- a block's preview on the canvas --- */
  function preview(b) {
    const lang = ed.lang;
    const cap = () => { const c = b.caption && (b.caption[lang] || b.caption.ar || b.caption.en); return c ? h('figcaption', { class: 'pf-caption', dir: 'auto' }, c) : null; };
    switch (b.type) {
      case 'image': return h('figure', { class: 'pf-block pf-image' }, pePhoto(b), b.audio ? h('div', { class: 'pf-voice' }, h('span', null, 'تعليق صوتي'), h('audio', { src: asset(b.audio), controls: true, preload: 'none' })) : null, cap());
      case 'text': return textBlock(b);
      case 'grid': return h('figure', { class: 'pf-block pf-grid' }, peRows(b.items, b.cols).map((row) => h('div', { class: 'pf-row' }, row.map((it) => {
        const r = it.w && it.h ? it.w / it.h : 4 / 3;
        return h('div', { class: 'pf-cell', style: `flex-grow:${r.toFixed(4)};aspect-ratio:${it.w && it.h ? `${it.w} / ${it.h}` : '4 / 3'}` }, pePhoto(it));
      }))), cap());
      case 'lightroom': return h('figure', { class: 'pf-block pe-lr' },
        h('div', { class: 'pe-lr-main' }, pePhoto(b.items[0]), h('span', { class: 'pe-lr-count' }, `${b.items.length} صورة · تُعرض واحدة تلو الأخرى مع ملء الشاشة`)),
        h('div', { class: 'pf-lr-thumbs' }, b.items.map((it) => h('span', { class: 'pf-lr-thumb' }, h('img', { src: asset(it.poster || it.src), alt: '' })))), cap());
      case 'video': return h('figure', { class: 'pf-block pf-video' }, b.src
        ? h('video', { class: 'pf-media', src: asset(b.src), poster: asset(b.poster || b.src.replace(/\.mp4$/, '.jpg')), controls: !b.loop, autoplay: !!b.loop, muted: !!b.loop, loop: !!b.loop, playsinline: true, preload: 'metadata' })
        : peFrame(b), cap());
      case 'audio': return h('figure', { class: 'pf-block pf-audio' }, b.src
        ? h('div', { class: 'pf-audio-box' }, h('span', { class: 'pf-audio-name', dir: 'auto' }, (b.title && (b.title[lang] || b.title.ar)) || 'تسجيل صوتي'), h('audio', { src: asset(b.src), controls: true, preload: 'none' }))
        : peFrame(b), cap());
      case 'embed': return h('figure', { class: 'pf-block pf-embed' }, peFrame(b), cap());
      case 'prototype': return h('figure', { class: 'pf-block pf-proto' }, h('div', { class: 'pf-device' }, peFrame(b)), cap());
      case 'model': {
        if (!b.src) return h('figure', { class: 'pf-block pf-model' }, peFrame(b), cap());
        const box = h('div', { class: 'pf-model-box is-live', style: `--pf-model-bg:${b.bg || 'transparent'}` });
        peLoadViewer().then(() => box.append(h('model-viewer', { src: asset(b.src), 'camera-controls': true, 'touch-action': 'pan-y', 'shadow-intensity': '1', 'auto-rotate': b.spin === false ? null : true, poster: b.poster ? asset(b.poster) : null, 'interaction-prompt': 'none' })))
          .catch(() => box.append(h('p', { class: 'pe-missing' }, 'تعذّر تحميل عارض المجسمات')));
        return h('figure', { class: 'pf-block pf-model' }, box, cap());
      }
      case 'pdf': return h('figure', { class: 'pf-block pe-pdf' }, h('a', { href: asset(b.src), target: '_blank', rel: 'noopener' }, 'ملف PDF ↗'), cap());
      default: return h('div', { class: 'pe-missing' }, b.type);
    }
  }

  /* --- each block's own settings (✎) --- */
  function editBlock(b) {
    const i = p.blocks.indexOf(b);
    const redraw = () => { changed(); draw(); };
    const status = h('p', { class: 'hint', role: 'status' });
    const caption = pePair(b, 'caption', 'التعليق تحت العنصر (اختياري)', redraw, { max: 600 });
    const replacePhoto = (target) => h('button', { type: 'button', class: 'btn btn-small', onclick: () => pickFiles(false, async ([f]) => {
      try { status.textContent = 'جارٍ الرفع…'; const r = await uploadPhoto(f, (t) => { status.textContent = t; }); delete target.alt; delete target.loop; delete target.poster; Object.assign(target, r); status.textContent = ''; redraw(); dlg.close(); editBlock(b); } catch (err) { status.textContent = ''; toast(err.message, 'err'); }
    }, PHOTO_ACCEPT) }, 'استبدال الصورة');
    const voice = () => {
      const line = h('div', { class: 'row' });
      const paint2 = () => line.replaceChildren(
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => pickFiles(false, async ([f]) => {
          try {
            if (!isAudioFile(f)) throw new Error(`«${f.name}»: التعليق الصوتي ملف صوت فقط`);
            status.textContent = 'جارٍ الرفع…';
            const { src } = await uploadMedia(f, (t) => { status.textContent = t; });
            b.audio = src; status.textContent = ''; redraw(); paint2();
          } catch (err) { status.textContent = ''; toast(err.message, 'err'); }
        }, [...MEDIA_TYPES.filter((t) => t.startsWith('audio/')), '.opus', '.m4a', '.oga'].join(',')) }, b.audio ? 'استبدال التعليق الصوتي' : 'إضافة تعليق صوتي'),
        b.audio ? h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: () => { delete b.audio; redraw(); paint2(); } }, 'إزالته') : null);
      paint2();
      return line;
    };
    // the photos of a grid or a photo set: order, remove, add more
    const photos = () => {
      const wrap = h('div', { class: 'pe-thumbs' });
      const swap = (it) => pickFiles(false, async ([f]) => {
        try {
          status.textContent = 'جارٍ رفع الأصل…';
          const r = await uploadPhoto(f, (t) => { status.textContent = t; });
          ['loop', 'poster', 'w', 'h'].forEach((key) => delete it[key]);
          Object.assign(it, r);
          status.textContent = 'تم الاستبدال — اضغط «حفظ التغييرات» في الأسفل.';
          redraw(); paint3();
        } catch (err) { status.textContent = ''; toast(err.message, 'err'); }
      }, PHOTO_ACCEPT);
      const paint3 = () => wrap.replaceChildren(...b.items.map((it, k) => h('div', { class: `pe-thumb${stale(it.src) || stale(it.poster) ? ' is-stale' : ''}` }, pePhoto(it, ''),
        stale(it.src) || stale(it.poster) ? h('button', { type: 'button', class: 'pe-stale-btn', onclick: () => swap(it) }, 'علامة مائية قديمة — استبدال بالأصلي') : null,
        h('div', { class: 'acts' },
          h('button', { type: 'button', class: 'btn btn-icon btn-small', 'aria-label': 'تقديم', disabled: k === 0, onclick: () => { [b.items[k - 1], b.items[k]] = [b.items[k], b.items[k - 1]]; redraw(); paint3(); } }, '→'),
          h('button', { type: 'button', class: 'btn btn-icon btn-small btn-danger', 'aria-label': 'حذف', onclick: () => { b.items.splice(k, 1); if (!b.items.length) { p.blocks.splice(p.blocks.indexOf(b), 1); dlg.close(); } redraw(); paint3(); } }, '✕'),
          h('button', { type: 'button', class: 'btn btn-icon btn-small', 'aria-label': 'تأخير', disabled: k === b.items.length - 1, onclick: () => { [b.items[k + 1], b.items[k]] = [b.items[k], b.items[k + 1]]; redraw(); paint3(); } }, '←')),
        h('input', { class: 'pe-alt', placeholder: 'وصف الصورة (اختياري)', value: (it.alt && it.alt.ar) || '', oninput: (e) => { it.alt = { ar: e.target.value, en: (it.alt && it.alt.en) || '' }; changed(); } }))),
      dropZone('إضافة صور', true, async (files) => {
        files = files.slice(0, PE_MAX_ITEMS - b.items.length);
        if (!files.length) { toast(`الحد الأقصى ${PE_MAX_ITEMS} صورة`, 'err'); return; }
        for (const [k, f] of files.entries()) {
          try { status.textContent = `جارٍ رفع الصورة ${k + 1} من ${files.length}…`; b.items.push(await uploadPhoto(f)); redraw(); paint3(); } catch (err) { toast(err.message, 'err'); }
        }
        status.textContent = '';
      }));
      paint3();
      return wrap;
    };
    let dlg;
    const kids = [];
    if (b.type === 'image') {
      kids.push(h('div', { class: 'pe-dialog-preview' }, pePhoto(b, '')), h('div', { class: 'row' }, replacePhoto(b)),
        /\.mp4$/.test(b.src) ? null : pePair(b, 'alt', 'وصف الصورة لقارئات الشاشة ومحركات البحث', changed),
        caption, h('h3', null, 'تعليق صوتي يُشغَّل تحت الصورة'), voice());
    } else if (b.type === 'grid' || b.type === 'lightroom') {
      if (b.type === 'grid') {
        kids.push(h('label', { class: 'field' }, h('span', null, 'عدد الصور في كل صف'),
          h('select', { onchange: (e) => { if (e.target.value === '0') delete b.cols; else b.cols = Number(e.target.value); redraw(); } },
            [['0', 'تلقائي (حوالي 3)'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5']].map(([v, t]) => h('option', { value: v, selected: String(b.cols || 0) === v }, t)))));
      } else kids.push(h('p', { class: 'hint' }, 'مجموعة صور تُعرض على الموقع صورةً صورة بأسهم وصور مصغّرة، مع زر ملء الشاشة — مكان Lightroom في بيهانس.'));
      kids.push(photos(), caption);
    } else if (b.type === 'video') {
      kids.push(h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-small', onclick: () => { dlg.close(); sourceDialog(i, 'video', b); } }, b.src ? 'استبدال الفيديو أو وضع رابط' : 'تغيير الرابط أو رفع ملف')));
      if (b.src) {
        kids.push(h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: !!b.loop, onchange: (e) => { if (e.target.checked) b.loop = true; else delete b.loop; redraw(); } }), 'تشغيل تلقائي صامت ومتكرر (مثل GIF)'));
        kids.push(h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-small', onclick: () => pickFiles(false, async ([f]) => {
          try { status.textContent = 'جارٍ الرفع…'; b.poster = await upload(f, 1600); status.textContent = ''; redraw(); } catch (err) { status.textContent = ''; toast(err.message, 'err'); }
        }) }, b.poster ? 'استبدال صورة الغلاف' : 'إضافة صورة غلاف'), b.poster ? h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: () => { delete b.poster; redraw(); } }, 'إزالة الغلاف') : null));
        kids.push(h('h3', null, 'تعليق صوتي'), voice());
      }
      kids.push(caption);
    } else if (b.type === 'audio') {
      kids.push(h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-small', onclick: () => { dlg.close(); sourceDialog(i, 'audio', b); } }, 'استبدال الملف أو الرابط')),
        b.src ? pePair(b, 'title', 'عنوان التسجيل', redraw) : null, caption);
    } else if (b.type === 'model') {
      kids.push(h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-small', onclick: () => { dlg.close(); sourceDialog(i, 'model', b); } }, 'استبدال المجسم أو الرابط')));
      if (b.src) {
        kids.push(h('label', { class: 'row' }, 'لون الخلفية خلف المجسم', h('input', { type: 'color', value: b.bg || '#f2f2f2', oninput: (e) => { b.bg = e.target.value; redraw(); } }),
          h('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => { delete b.bg; redraw(); } }, 'شفافة')),
        h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: b.spin !== false, onchange: (e) => { if (e.target.checked) delete b.spin; else b.spin = false; redraw(); } }), 'يدور ببطء من تلقاء نفسه'),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-small', onclick: () => pickFiles(false, async ([f]) => {
          try { status.textContent = 'جارٍ الرفع…'; b.poster = await upload(f, 1600); status.textContent = ''; redraw(); } catch (err) { status.textContent = ''; toast(err.message, 'err'); }
        }) }, b.poster ? 'استبدال الصورة المؤقتة' : 'صورة تظهر حتى يحمّل المجسم (اختياري)')));
      }
      kids.push(caption);
    } else if (b.type === 'embed' || b.type === 'prototype') {
      kids.push(h('p', { class: 'hint ltr' }, b.url || ''), h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-small', onclick: () => { dlg.close(); linkDialog(i, b.type, b); } }, 'تغيير الرابط')), caption);
    } else kids.push(caption);
    kids.push(status);
    dlg = peDialog(peName(b.type), kids, { wide: b.type === 'grid' || b.type === 'lightroom' });
  }

  // a flagged file: its original goes up in its place (a new file, so the flag goes)
  function fixStale(b, i) {
    if (b.items) return editBlock(b);
    if (b.type === 'video') return stale(b.src) ? sourceDialog(i, 'video', b) : editBlock(b);
    if (b.type === 'model') return editBlock(b);
    const pdf = b.type === 'pdf';
    pickFiles(false, async ([f]) => {
      const ph = placeholder(i, f.name);
      try {
        if (pdf) {
          const r = await uploadMedia(f, ph.show);
          if (!/\.pdf$/.test(r.src)) throw new Error('اختر ملف PDF');
          b.src = r.src;
        } else {
          const r = await uploadPhoto(f, ph.show);
          ['loop', 'poster', 'w', 'h'].forEach((key) => delete b[key]);
          Object.assign(b, r);
        }
        ph.done(); changed(); draw();
        toast('تم الاستبدال — اضغط «حفظ التغييرات» في الأسفل');
      } catch (err) { ph.done(); toast(err.message, 'err'); }
    }, pdf ? 'application/pdf' : PHOTO_ACCEPT);
  }

  /* --- drawing the canvas --- */
  const tool = (icon, label, fn, disabled) => h('button', { type: 'button', title: label, 'aria-label': label, disabled: disabled || null, onclick: fn }, peIcon(icon));
  // the + sits on a block's edge (not between blocks, which would add the canvas's spacing to the preview)
  const insertLine = (at, end) => {
    const plus = h('button', { type: 'button', class: 'pe-plus', title: 'إضافة محتوى هنا', 'aria-label': 'إضافة محتوى هنا' }, peIcon('plus'));
    plus.addEventListener('click', () => addMenu(at, plus));
    return h('div', { class: `pe-insert${end ? ' at-end' : ''}` }, plus);
  };
  function draw() {
    paint();
    const items = [];
    p.blocks.forEach((b, i) => {
      pending.filter((x) => x.at === i).forEach((x) => items.push(x.el));
      const move = (d) => { const a = p.blocks; [a[i], a[i + d]] = [a[i + d], a[i]]; changed(); draw(); };
      items.push(h('div', { class: `pe-block pe-b-${b.type}${staleIn(b) ? ' is-stale' : ''}` },
        insertLine(i),
        staleIn(b) ? h('div', { class: 'pe-stale' }, h('span', null, 'فيه العلامة المائية القديمة'),
          h('button', { type: 'button', class: 'btn btn-small', onclick: () => fixStale(b, i) }, b.items ? 'استبدال الصور المعلَّمة' : 'استبدال بالأصلي')) : null,
        i === p.blocks.length - 1 ? insertLine(i + 1, true) : null,
        h('div', { class: 'pe-tools' },
          h('span', { class: 'pe-tools-name' }, peName(b.type)),
          tool('up', 'تقديم', () => move(-1), i === 0),
          tool('down', 'تأخير', () => move(1), i === p.blocks.length - 1),
          b.type === 'text' ? null : tool('edit', 'تعديل', () => editBlock(b)),
          tool('copy', 'تكرار', () => { if (room()) insert(i + 1, clone(b)); }),
          tool('trash', 'حذف', async () => { if (await ask(`حذف ${peName(b.type)} من المشروع؟ يمكنك التراجع قبل الحفظ.`, { yes: 'حذف', danger: true })) { p.blocks.splice(i, 1); changed(); draw(); } })),
        preview(b)));
    });
    pending.filter((x) => x.at >= p.blocks.length).forEach((x) => items.push(x.el));
    if (!p.blocks.length && !pending.length) {
      items.push(h('div', { class: 'pe-empty' },
        h('h2', null, 'ابدأ ببناء مشروعك'),
        h('p', null, 'أضف صوراً ونصوصاً وفيديو وأكثر، كما في بيهانس. كل عنصر يظهر هنا كما سيظهر على الموقع.'),
        h('div', { class: 'pe-empty-grid' }, PE_TYPES.map(([t, name, en]) => h('button', { type: 'button', onclick: () => add(t) }, peIcon(t), h('b', null, name), h('small', null, en))))));
    }
    canvas.replaceChildren(...items);
    counter.textContent = `${p.blocks.length} عنصراً`;
    const n = p.blocks.flatMap(blockFiles).filter(stale).length;
    staleNote.hidden = !n;
    staleNote.textContent = n ? `⚠ ${n === 1 ? 'ملف واحد فيه' : `${n} ملفات فيها`} العلامة المائية القديمة: ارفع الأصل مكانه من زر «استبدال بالأصلي» على العنصر.` : '';
    assetsCount.textContent = p.assets.length ? String(p.assets.length) : '';
  }

  /* --- the project's styles --- */
  function stylesDialog() {
    const set = (k, v) => { p.style[k] = v; paint(); changed(); };
    const gapOut = h('output', null, `${p.style.gap}px`);
    peDialog('الأنماط', [
      h('p', { class: 'hint' }, 'لون خلفية المشروع ولون نصوصه والمسافة بين عناصره، كما في «Styles» في بيهانس. تتغير المعاينة مباشرة.'),
      h('div', { class: 'pe-style-grid' },
        h('label', { class: 'field' }, h('span', null, 'لون الخلفية'), h('input', { type: 'color', value: p.style.bg, oninput: (e) => set('bg', e.target.value) })),
        h('label', { class: 'field' }, h('span', null, 'لون النص'), h('input', { type: 'color', value: p.style.fg, oninput: (e) => set('fg', e.target.value) })),
        h('label', { class: 'field' }, h('span', null, 'المسافة بين العناصر ', gapOut),
          h('input', { type: 'range', min: 0, max: 160, step: 2, value: p.style.gap, oninput: (e) => { gapOut.textContent = `${e.target.value}px`; set('gap', Number(e.target.value)); } }))),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-small', onclick: (e) => { Object.assign(p.style, { bg: '#ffffff', fg: '#191919' }); paint(); changed(); e.currentTarget.closest('dialog').close(); stylesDialog(); } }, 'فاتح (افتراضي بيهانس)'),
        h('button', { type: 'button', class: 'btn btn-small', onclick: (e) => { Object.assign(p.style, { bg: '#0b0b0c', fg: '#f4f4f1' }); paint(); changed(); e.currentTarget.closest('dialog').close(); stylesDialog(); } }, 'داكن'),
        h('button', { type: 'button', class: 'btn btn-small', onclick: (e) => { Object.assign(p.style, { bg: '#d7ff00', fg: '#0a0a0b' }); paint(); changed(); e.currentTarget.closest('dialog').close(); stylesDialog(); } }, 'ألوان PuzzleX')),
    ]);
  }

  /* --- the cover, cropped to Behance's 808 × 632 --- */
  function cropCover(file) {
    return new Promise((resolve, reject) => {
      createImageBitmap(file).then((bmp) => {
        const W = 808, H = 632;
        const cv = h('canvas', { width: W, height: H, class: 'pe-crop' });
        const g = cv.getContext('2d');
        const base = Math.max(W / bmp.width, H / bmp.height);
        let zoom = 1, x = 0, y = 0; // the image's offset from centre, in canvas pixels
        const clamp = () => {
          const s = base * zoom, iw = bmp.width * s, ih = bmp.height * s;
          x = Math.max(-(iw - W) / 2, Math.min((iw - W) / 2, x));
          y = Math.max(-(ih - H) / 2, Math.min((ih - H) / 2, y));
        };
        const paintTo = (ctx, k) => {
          const s = base * zoom * k, iw = bmp.width * s, ih = bmp.height * s;
          ctx.drawImage(bmp, (W * k - iw) / 2 + x * k, (H * k - ih) / 2 + y * k, iw, ih);
        };
        const redraw = () => { clamp(); g.clearRect(0, 0, W, H); paintTo(g, 1); };
        let drag = null;
        cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ox: x, oy: y }; cv.setPointerCapture(e.pointerId); });
        cv.addEventListener('pointermove', (e) => {
          if (!drag) return;
          const k = W / cv.getBoundingClientRect().width;
          x = drag.ox + (e.clientX - drag.x) * k; y = drag.oy + (e.clientY - drag.y) * k; redraw();
        });
        cv.addEventListener('pointerup', () => { drag = null; });
        redraw();
        let ok = false;
        const dlg = peDialog('قصّ صورة الغلاف', [
          h('p', { class: 'hint' }, 'اسحب الصورة لاختيار الجزء الظاهر، وكبّرها بالشريط. الغلاف بنسبة بيهانس 808 × 632.'),
          cv,
          h('label', { class: 'field' }, h('span', null, 'التكبير'), h('input', { type: 'range', min: 1, max: 3, step: 0.01, value: 1, oninput: (e) => { zoom = Number(e.target.value); redraw(); } })),
          h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-primary', onclick: () => {
            const out = h('canvas', { width: W * 2, height: H * 2 });
            paintTo(out.getContext('2d'), 2);
            out.toBlob((blob) => { ok = true; dlg.close(); blob ? resolve(blob) : reject(new Error('تعذّر تجهيز الغلاف')); }, 'image/webp', 0.88);
          } }, 'اعتماد الغلاف')),
        ], { wide: true, onClose: () => { if (!ok) reject(new Error('')); } });
      }).catch(() => reject(new Error(`تعذّر فتح «${file.name}»`)));
    });
  }

  /* --- the project's settings: what the old editor had, plus tags, tools, credits and the published date --- */
  function settingsDialog() {
    const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 50);
    const idHint = h('span', { class: 'hint ltr' });
    const showId = () => { idHint.textContent = `www.puzzlexmedia.com/project.html?id=${p.id}`; };
    showId();
    const idInput = h('input', { value: p.id, dir: 'ltr', oninput: (e) => { p.id = e.target.value.trim().toLowerCase(); p._idTouched = true; showId(); changed(); }, onchange: () => history.replaceState(null, '', `#/projects/${encodeURIComponent(p.id)}`) });
    const named = (key, label, required, multiline) => h('div', { class: 'pair' }, ['ar', 'en'].map((lang) => h('label', { class: 'field' },
      h('span', null, `${label} — ${lang === 'ar' ? 'بالعربية' : 'English'}`, required && lang === 'ar' ? h('b', null, ' *') : null),
      h(multiline ? 'textarea' : 'input', {
        value: p[key][lang], dir: lang === 'ar' ? 'rtl' : 'ltr', rows: multiline ? 4 : null,
        oninput: (e) => {
          p[key][lang] = e.target.value;
          if (p._new && !p._idTouched && lang === 'en' && (key === 'client' || key === 'title')) { idInput.value = p.id = slugify(`${p.client.en} ${p.title.en}`) || p.id; showId(); }
          if (key === 'title') head.querySelector('h1').textContent = p.title.ar || 'مشروع جديد';
          changed();
        },
      }))));
    const listField = (get, set, label, hint, lang) => h('label', { class: 'field' }, h('span', null, label),
      h('input', { value: get().join(lang === 'ar' ? '، ' : ', '), dir: lang === 'ar' ? 'rtl' : 'ltr', oninput: (e) => { set(e.target.value.split(/[،,]/).map((s) => s.trim()).filter(Boolean)); changed(); } }),
      hint ? h('span', { class: 'hint' }, hint) : null);

    // cover
    const coverWrap = h('div', { class: 'pe-cover' });
    const drawCover = () => coverWrap.replaceChildren(p.cover ? h('img', { src: asset(p.cover), alt: 'صورة الغلاف' }) : h('span', { class: 'hint' }, 'بدون غلاف يظهر غلاف مؤقت بألوان المشروع والشعار.'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-small', onclick: () => pickFiles(false, async ([f]) => {
          try { const blob = await cropCover(f); toast('جارٍ رفع الغلاف…'); p.cover = (await api('POST', '/upload', blob, blob.type)).src; drawCover(); changed(); } catch (err) { if (err.message) toast(err.message, 'err'); }
        }) }, p.cover ? 'تغيير الغلاف' : 'رفع صورة الغلاف'),
        p.cover ? h('button', { type: 'button', class: 'btn btn-small btn-danger', onclick: () => { p.cover = ''; drawCover(); changed(); } }, 'إزالة') : null));
    drawCover();

    // logo
    const logoBox = h('div', { class: 'logo-box' }, h('img', { src: asset(p.logo), alt: 'الشعار' }));
    const setLogo = (src) => { p.logo = src; logoBox.replaceChildren(h('img', { src: asset(src), alt: 'الشعار' })); changed(); };
    const pickLogo = () => {
      const dlg = h('dialog', null, h('h2', null, 'اختر شعار العميل من شعارات الشركاء'),
        h('div', { class: 'pick-grid' }, proj.partners.map((pt) => h('button', { type: 'button', title: pt.name || '', onclick: () => { setLogo(pt.src); dlg.close(); } }, h('img', { src: asset(pt.src), alt: pt.name || '', loading: 'lazy' })))),
        h('button', { type: 'button', class: 'btn', onclick: () => dlg.close() }, 'إغلاق'));
      dlg.addEventListener('close', () => dlg.remove());
      document.body.append(dlg);
      dlg.showModal();
    };

    // credits
    const creditsBox = h('div', { class: 'pe-credits' });
    const drawCredits = () => creditsBox.replaceChildren(...p.credits.map((c, k) => h('div', { class: 'pe-credit' },
      h('input', { value: c.name, placeholder: 'الاسم', 'aria-label': 'الاسم', oninput: (e) => { c.name = e.target.value; changed(); } }),
      h('input', { value: c.role.ar, placeholder: 'الدور بالعربية (مثلاً: مصمم)', 'aria-label': 'الدور بالعربية', oninput: (e) => { c.role.ar = e.target.value; changed(); } }),
      h('input', { value: c.role.en, dir: 'ltr', placeholder: 'Role in English', 'aria-label': 'Role in English', oninput: (e) => { c.role.en = e.target.value; changed(); } }),
      h('button', { type: 'button', class: 'btn btn-icon btn-small btn-danger', 'aria-label': 'حذف', onclick: () => { p.credits.splice(k, 1); drawCredits(); changed(); } }, '✕'))),
    p.credits.length < 20 ? h('button', { type: 'button', class: 'btn btn-small', onclick: () => { p.credits.push({ name: '', role: { ar: '', en: '' } }); drawCredits(); changed(); } }, '+ مشارك') : null);
    drawCredits();

    peDialog('إعدادات المشروع', [
      h('h3', null, 'صورة الغلاف'), h('p', { class: 'hint' }, 'تظهر في بطاقة المشروع في صفحة الأعمال، بنسبة بيهانس 808 × 632.'), coverWrap,
      h('h3', null, 'العنوان والعميل والوصف'), named('title', 'عنوان المشروع', true), named('client', 'اسم العميل', true), named('summary', 'وصف المشروع', false, true),
      h('h3', null, 'الوسوم والأدوات والخدمات'),
      h('div', { class: 'pair' },
        listField(() => p.tags.ar, (v) => { p.tags.ar = v; }, 'الوسوم بالعربية', 'افصل بينها بفاصلة', 'ar'),
        listField(() => p.tags.en, (v) => { p.tags.en = v; }, 'Tags in English', 'Comma separated', 'en')),
      listField(() => p.tools, (v) => { p.tools = v; }, 'الأدوات المستخدمة', 'مثل: Adobe Illustrator، Photoshop، Figma، After Effects', 'en'),
      h('div', { class: 'pair' },
        listField(() => p.services.ar, (v) => { p.services.ar = v; }, 'الخدمات المقدّمة بالعربية', 'تُستخدم أيضاً لتصفية صفحة الأعمال حسب نوع العمل', 'ar'),
        listField(() => p.services.en, (v) => { p.services.en = v; }, 'Services in English', '', 'en')),
      h('h3', null, 'التصنيف والرابط'),
      h('div', { class: 'two' },
        h('label', { class: 'field' }, h('span', null, 'القطاع'),
          h('select', { onchange: (e) => { p.sector = e.target.value; changed(); } }, Object.keys(proj.data.sectors).map((k) => h('option', { value: k, selected: p.sector === k }, sectorName(k))))),
        h('label', { class: 'field' }, h('span', null, 'السنة (اختياري)'),
          h('input', { type: 'number', min: 1990, max: 2100, value: p.year, dir: 'ltr', oninput: (e) => { p.year = e.target.value; changed(); } }))),
      h('div', { class: 'two' },
        h('label', { class: 'field' }, h('span', null, 'تاريخ النشر'),
          h('input', { type: 'date', value: p.published || '', dir: 'ltr', oninput: (e) => { p.published = e.target.value; changed(); } }), h('span', { class: 'hint' }, 'يظهر تحت المشروع («نُشر في»)')),
        h('label', { class: 'field' }, h('span', null, 'اسم الرابط (بالإنجليزية)'), idInput, idHint, p._new ? null : h('span', { class: 'hint' }, 'تغييره يكسر الروابط القديمة التي شاركها أحد.'))),
      h('h3', null, 'الشعار'),
      h('div', { class: 'logo-pick' }, logoBox, h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn btn-small', onclick: pickLogo }, 'اختيار من شعارات الشركاء'),
        h('button', { type: 'button', class: 'btn btn-small btn-ghost', onclick: () => pickFiles(false, async ([f]) => { try { setLogo(await upload(f, 600)); } catch (err) { toast(err.message, 'err'); } }) }, 'رفع شعار جديد'))),
      h('h3', null, 'المشاركون في العمل'), creditsBox,
      h('h3', null, 'ألوان الغلاف المؤقت'),
      h('div', { class: 'row' }, [0, 1].map((k) => h('label', { class: 'row' }, h('input', { type: 'color', value: p.colors[k], oninput: (e) => { p.colors[k] = e.target.value; changed(); } }), k ? 'اللون الثاني' : 'اللون الأول'))),
    ], { wide: true });
  }

  /* --- files to download under the project (Attach Assets) --- */
  function assetsDialog() {
    const list = h('div', { class: 'pe-assets' });
    const status = h('p', { class: 'hint', role: 'status' });
    const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
    const drawList = () => { list.replaceChildren(...p.assets.map((a, k) => h('div', { class: 'pe-asset' },
      peIcon('attach'),
      h('input', { value: a.name, 'aria-label': 'اسم الملف', dir: 'auto', oninput: (e) => { a.name = e.target.value; changed(); } }),
      h('span', { class: 'hint ltr' }, a.size ? size(a.size) : ''),
      h('a', { class: 'btn btn-small btn-ghost', href: asset(a.src), target: '_blank', rel: 'noopener' }, 'فتح'),
      h('button', { type: 'button', class: 'btn btn-icon btn-small btn-danger', 'aria-label': 'حذف', onclick: () => { p.assets.splice(k, 1); drawList(); changed(); } }, '✕')))); draw(); };
    drawList();
    peDialog('إرفاق ملفات', [
      h('p', { class: 'hint' }, 'ملفات يحمّلها الزائر من أسفل المشروع (Attach Assets في بيهانس): ZIP أو PDF أو GLB حتى 100 ميغابايت، أو صور PNG وJPG وWebP حتى 8 ميغابايت. تُرفع كما هي بلا علامة مائية.'),
      list,
      h('button', { type: 'button', class: 'btn', onclick: () => pickFiles(true, async (files) => {
        for (const f of files) {
          if (p.assets.length >= 30) { toast('الحد الأقصى 30 ملفاً', 'err'); break; }
          try {
            status.textContent = `جارٍ رفع «${f.name}»…`;
            let src;
            if (/^image\/(png|jpeg|webp)$/.test(f.type)) {
              if (f.size > 8 * 1024 * 1024) throw new Error(`«${f.name}» أكبر من 8 ميغابايت`);
              src = (await api('POST', '/upload', f, f.type)).src;
            } else src = (await sendAsset(f, (t) => { status.textContent = `«${f.name}»: ${t}`; })).src;
            p.assets.push({ src, name: f.name.slice(0, 120), size: f.size });
            drawList(); changed();
          } catch (err) { toast(err.message, 'err'); }
        }
        status.textContent = '';
      }, '.zip,.pdf,.glb,application/zip,application/pdf,image/png,image/jpeg,image/webp') }, '+ إضافة ملفات'),
      status,
    ]);
  }

  /* --- the page --- */
  const remove = async () => {
    if (!await ask(`حذف مشروع «${p.title.ar || p.id}»؟ يمكنك التراجع قبل الحفظ.`, { yes: 'حذف', danger: true })) return;
    proj.data.projects.splice(proj.data.projects.indexOf(p), 1);
    changed();
    location.hash = '#/projects';
  };
  const counter = h('span', { class: 'hint' });
  const staleNote = h('p', { class: 'pe-stale-note', role: 'status', hidden: true });
  const assetsCount = h('b', { class: 'pe-badge' });
  const langBtn = (lang, label) => h('button', { type: 'button', 'aria-pressed': String(ed.lang === lang), onclick: (e) => {
    ed.lang = lang;
    e.currentTarget.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
    draw();
  } }, label);
  const sideBtn = (icon, label, fn, extra) => h('button', { type: 'button', class: 'pe-side-btn', onclick: fn }, peIcon(icon), h('span', null, label), extra || null);

  const head = h('div', { class: 'page-head' }, h('div', null,
    h('p', { class: 'kicker' }, 'PROJECT'),
    h('h1', null, p.title.ar || 'مشروع جديد'),
    h('p', null, h('a', { href: '#/projects' }, '→ كل المشاريع'))),
  h('div', { class: 'row' },
    p._new ? null : h('a', { class: 'btn btn-ghost', href: `/project.html?id=${encodeURIComponent(p.id)}`, target: '_blank', rel: 'noopener' }, 'عرض على الموقع ↗'),
    h('button', { type: 'button', class: 'btn btn-danger', onclick: remove }, 'حذف المشروع')));

  view.replaceChildren(head, h('div', { class: 'pe' },
    h('div', { class: 'pe-main' },
      h('div', { class: 'pe-bar' },
        h('div', { class: 'pe-lang', role: 'group', 'aria-label': 'لغة النصوص في المعاينة' }, langBtn('ar', 'العربية'), langBtn('en', 'English')),
        counter,
        h('span', { class: 'hint' }, 'عرض المحتوى على الموقع حتى 1400 بكسل، كما في بيهانس')),
      staleNote,
      h('div', { class: 'pe-stage' }, canvas)),
    h('aside', { class: 'pe-side' },
      h('div', { class: 'pe-side-part' }, h('h2', null, 'إضافة محتوى'),
        h('div', { class: 'pe-side-grid' }, PE_TYPES.map(([t, name, en]) => h('button', { type: 'button', class: 'pe-tile', title: en, onclick: () => add(t) }, peIcon(t), h('span', null, name))))),
      h('div', { class: 'pe-side-part' }, h('h2', null, 'تعديل المشروع'),
        sideBtn('styles', 'الأنماط', stylesDialog), sideBtn('settings', 'الإعدادات', settingsDialog)),
      h('div', { class: 'pe-side-part' }, sideBtn('attach', 'إرفاق ملفات', assetsDialog, assetsCount)),
      h('p', { class: 'hint pe-side-note' }, 'كل التعديلات تُحفظ بزر «حفظ التغييرات» في الأسفل، ثم تظهر على الموقع فوراً.'))));
  draw();
  loadStale().then(() => { if (canvas.isConnected) draw(); });
}
