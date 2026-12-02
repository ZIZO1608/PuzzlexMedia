/* PuzzleX — a project's page as a column of content blocks, the way Behance builds one: image, text, photo grid,
   video, audio, embed, Lightroom-style photo set, prototype and 3D, on a canvas whose background, text colour and
   spacing the project sets (its "styles"), with its tools, tags, credits and downloadable files below.
   Everything here runs on the server: the panel's blocks are checked and tidied before they're stored (an embed's
   frame address is always rebuilt here from a known service, never taken from the panel), and the page itself is
   drawn here too, so a visitor, a crawler and the work page's overlay (pages fetch it) all get the same HTML. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TYPES = ['image', 'text', 'grid', 'video', 'audio', 'embed', 'lightroom', 'prototype', 'model', 'pdf'];
const MAX_BLOCKS = 150;
const MAX_ITEMS = 40; // photos in one grid or one photo set
const TEXT_MAX = 20000; // one text block's markup, per language
const IMG = /^\/uploads\/[a-f0-9]{24}\.(webp|png|jpg)$/;
const CLIP = /^\/uploads\/[a-f0-9]{24}\.mp4$/;
const SOUND = /^\/uploads\/[a-f0-9]{24}\.m4a$/;
const PDF = /^\/uploads\/[a-f0-9]{24}\.pdf$/;
const GLB = /^\/uploads\/[a-f0-9]{24}\.glb$/;
const ASSET = /^\/uploads\/[a-f0-9]{24}\.(pdf|zip|glb|webp|png|jpg|mp4|m4a)$/;
const HEX = /^#[0-9a-f]{6}$/i;
const STYLE_DEFAULT = { bg: '#ffffff', fg: '#191919', gap: 0 };

/* ---------- embeds: only these services, and the frame address is always built here ---------- */
// what each one is good for: a video block takes `video`, an audio block `audio`, a prototype block `prototype`,
// a 3D block `model`; the embed block takes any of them
const FRAME_HOSTS = [
  'https://www.youtube-nocookie.com', 'https://player.vimeo.com', 'https://www.loom.com', 'https://www.tiktok.com',
  'https://w.soundcloud.com', 'https://open.spotify.com',
  'https://www.figma.com', 'https://embed.figma.com', 'https://xd.adobe.com', 'https://*.framer.website', 'https://*.framer.app',
  'https://cloud.protopie.io', 'https://marvelapp.com',
  'https://sketchfab.com', 'https://codepen.io', 'https://www.canva.com', 'https://drive.google.com', 'https://docs.google.com',
];

function embedOf(input) {
  let s = String(input || '').trim();
  if (!s) return null;
  const tag = s.match(/<iframe[^>]*\ssrc\s*=\s*["']([^"']+)["']/i); // pasted embed code: its address is all we keep
  if (tag) s = tag[1].replace(/&amp;/g, '&');
  if (/^\/\//.test(s)) s = `https:${s}`;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const parts = u.pathname.split('/').filter(Boolean);
  const out = (src, kind, ratio, height) => ({ src, kind, ratio: ratio || '', height: height || 0, url: u.href });

  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be') {
    let id = host === 'youtu.be' ? parts[0] : u.searchParams.get('v');
    if (!id && ['embed', 'shorts', 'live', 'v'].includes(parts[0])) id = parts[1];
    if (!/^[\w-]{11}$/.test(id || '')) return null;
    return out(`https://www.youtube-nocookie.com/embed/${id}?rel=0`, 'video', parts[0] === 'shorts' ? '9:16' : '16:9');
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const at = host === 'player.vimeo.com' ? parts.indexOf('video') + 1 : parts.findIndex((p) => /^\d+$/.test(p));
    const id = parts[at];
    if (!/^\d{3,12}$/.test(id || '')) return null;
    const hash = u.searchParams.get('h') || (/^[\da-f]{6,20}$/.test(parts[at + 1] || '') ? parts[at + 1] : '');
    return out(`https://player.vimeo.com/video/${id}${hash ? `?h=${hash}` : ''}`, 'video', '16:9');
  }
  if (host === 'loom.com' && ['share', 'embed'].includes(parts[0]) && /^[\da-f]{32}$/.test(parts[1] || '')) {
    return out(`https://www.loom.com/embed/${parts[1]}`, 'video', '16:9');
  }
  if (host === 'tiktok.com') {
    const id = parts[parts.indexOf('video') + 1] || (parts[0] === 'embed' ? parts[parts.length - 1] : '');
    if (!/^\d{8,25}$/.test(id || '')) return null;
    return out(`https://www.tiktok.com/embed/v2/${id}`, 'video', '', 740);
  }
  if (host === 'w.soundcloud.com') return u.searchParams.get('url') && !/w\.soundcloud\.com/.test(u.searchParams.get('url')) ? embedOf(u.searchParams.get('url')) : null;
  if (host === 'soundcloud.com' && parts.length >= 2) {
    const track = `https://soundcloud.com/${parts.map(encodeURIComponent).join('/')}`;
    return out(`https://w.soundcloud.com/player/?url=${encodeURIComponent(track)}&color=%23191919&visual=false&show_comments=false`, 'audio', '', parts[1] === 'sets' ? 450 : 166);
  }
  if (host === 'open.spotify.com') {
    const p = parts.filter((x) => !/^intl-/.test(x) && x !== 'embed');
    if (!['track', 'album', 'playlist', 'episode', 'show', 'artist'].includes(p[0]) || !/^[A-Za-z0-9]{22}$/.test(p[1] || '')) return null;
    return out(`https://open.spotify.com/embed/${p[0]}/${p[1]}`, 'audio', '', ['track', 'episode'].includes(p[0]) ? 152 : 352);
  }
  if (host === 'figma.com' || host === 'embed.figma.com') {
    if (parts[0] === 'embed') return u.searchParams.get('url') && !/figma\.com\/embed/.test(u.searchParams.get('url')) ? embedOf(u.searchParams.get('url')) : null;
    if (!['file', 'design', 'proto', 'board', 'slides', 'deck'].includes(parts[0]) || !/^[\w-]{10,64}$/.test(parts[1] || '')) return null;
    return out(`https://www.figma.com/embed?embed_host=share&url=${encodeURIComponent(`https://www.figma.com/${parts.map(encodeURIComponent).join('/')}${u.search}`)}`, 'prototype', '16:10');
  }
  if (host === 'xd.adobe.com' && ['view', 'embed'].includes(parts[0]) && /^[\w-]{8,80}$/.test(parts[1] || '')) {
    return out(`https://xd.adobe.com/embed/${parts[1]}/`, 'prototype', '16:10');
  }
  if (/^[a-z0-9-]+\.framer\.(website|app)$/.test(host)) return out(`https://${host}${u.pathname}`, 'prototype', '16:10');
  if (host === 'cloud.protopie.io' && ['p', 'embed'].includes(parts[0]) && /^[\w-]{4,64}$/.test(parts[1] || '')) {
    return out(`https://cloud.protopie.io/p/${parts[1]}`, 'prototype', '16:10');
  }
  if (host === 'marvelapp.com' && parts[0] === 'prototype' && /^[\w-]{4,40}$/.test(parts[1] || '')) {
    return out(`https://marvelapp.com/prototype/${parts[1]}`, 'prototype', '16:10');
  }
  if (host === 'sketchfab.com') {
    const slug = parts[0] === 'models' ? parts[1] : parts[0] === '3d-models' ? parts[1] : '';
    const id = (String(slug).match(/([\da-f]{32})$/) || [])[1];
    if (!id) return null;
    return out(`https://sketchfab.com/models/${id}/embed?ui_theme=dark`, 'model', '16:9');
  }
  if (host === 'codepen.io' && ['pen', 'embed', 'full', 'details'].includes(parts[1]) && /^[\w-]{1,40}$/.test(parts[0]) && /^[\w-]{4,20}$/.test(parts[2] || '')) {
    return out(`https://codepen.io/${parts[0]}/embed/${parts[2]}?default-tab=result`, 'other', '16:9');
  }
  if (host === 'canva.com' && parts[0] === 'design' && /^[\w-]{6,20}$/.test(parts[1] || '')) {
    const key = /^[\w-]{6,40}$/.test(parts[2] || '') && !['view', 'watch', 'edit'].includes(parts[2]) ? `${parts[2]}/` : '';
    return out(`https://www.canva.com/design/${parts[1]}/${key}view?embed`, 'other', '16:9');
  }
  if (host === 'drive.google.com' && parts[0] === 'file' && parts[1] === 'd' && /^[\w-]{20,80}$/.test(parts[2] || '')) {
    return out(`https://drive.google.com/file/d/${parts[2]}/preview`, 'other', '16:9');
  }
  if (host === 'docs.google.com' && ['presentation', 'document', 'spreadsheets'].includes(parts[0]) && parts[1] === 'd' && /^[\w-]{20,80}$/.test(parts[2] || '')) {
    return out(`https://docs.google.com/${parts[0]}/d/${parts[2]}/${parts[0] === 'presentation' ? 'embed' : 'preview'}`, 'other', parts[0] === 'presentation' ? '16:9' : '4:5');
  }
  return null;
}
const EMBED_NAMES = {
  video: 'YouTube أو Vimeo أو Loom أو TikTok',
  audio: 'SoundCloud أو Spotify',
  prototype: 'Figma أو Adobe XD أو Framer أو ProtoPie أو Marvel',
  model: 'Sketchfab',
  any: 'YouTube وVimeo وLoom وTikTok وSoundCloud وSpotify وFigma وAdobe XD وFramer وProtoPie وMarvel وSketchfab وCodePen وCanva وGoogle Drive وGoogle Slides',
};

/* ---------- rich text: the panel's editor writes HTML; only these tags and attributes are kept ---------- */
const TAGS = {
  p: 'p', div: 'p', h1: 'h2', h2: 'h2', h3: 'h3', h4: 'h3', h5: 'h3', h6: 'h3', blockquote: 'blockquote', ul: 'ul', ol: 'ol', li: 'li',
  strong: 'strong', b: 'strong', em: 'em', i: 'em', u: 'u', s: 's', strike: 's', del: 's', a: 'a', span: 'span', font: 'span', br: 'br',
};
const FLOW = new Set(['p', 'h2', 'h3']); // a new block closes these first (a <div> inside a <div> would otherwise be <p> in <p>)
const BLOCKISH = new Set(['p', 'h2', 'h3', 'blockquote', 'ul', 'ol']);
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template', 'noscript', 'textarea', 'select', 'title', 'head', 'button', 'form']);
const SIZES = new Set(['fs-s', 'fs-l', 'fs-xl']);
const escText = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const escAttr = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const decode = (s) => s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|#39|nbsp);/gi, (m, e) => {
  const k = e.toLowerCase();
  if (k[0] === '#') { const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' }[k];
});
const attrsOf = (s) => {
  const out = {};
  for (const m of String(s).matchAll(/([a-zA-Z][\w:-]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) out[m[1].toLowerCase()] = decode(m[3] ?? m[4] ?? m[5] ?? '');
  return out;
};
const toHex = (c) => {
  c = String(c || '').trim().toLowerCase();
  if (HEX.test(c)) return c;
  const m = c.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/);
  return m ? `#${[m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}` : '';
};
// what an allowed tag may carry: an alignment on a block, a colour or a size on a span, an address on a link
function tagAttrs(tag, a) {
  const style = String(a.style || '');
  if (BLOCKISH.has(tag) || tag === 'li') {
    const align = (String(a.class || '').match(/\ba-(start|center|end|justify)\b/) || [])[1]
      || ({ left: 'start', right: 'end', center: 'center', justify: 'justify', start: 'start', end: 'end' })[(style.match(/text-align\s*:\s*([a-z]+)/i) || [])[1]] || '';
    return align ? ` class="a-${align}"` : '';
  }
  if (tag === 'span') {
    const size = String(a.class || '').split(/\s+/).find((c) => SIZES.has(c));
    const color = toHex((style.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i) || [])[1] || a.color);
    if (!size && !color) return null; // a bare span adds nothing
    return `${size ? ` class="${size}"` : ''}${color ? ` style="color:${color}"` : ''}`;
  }
  if (tag === 'a') {
    const href = String(a.href || '').trim();
    if (!/^(https?:\/\/|mailto:|tel:)/i.test(href) || href.length > 600) return null;
    return ` href="${escAttr(href)}" target="_blank" rel="noopener nofollow ugc"`;
  }
  return '';
}
function richText(input) {
  if (typeof input !== 'string' || !input.trim()) return '';
  let out = '';
  const stack = []; // { tag, shown }: a skipped span still has to swallow its own closing tag
  let drop = 0;
  const close = (k) => { while (stack.length > k) { const t = stack.pop(); if (t.shown) out += `</${t.tag}>`; } };
  for (const m of input.matchAll(/<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|</g)) {
    if (m[0].startsWith('<!--')) continue;
    if (m[2] === undefined) { if (!drop) out += escText(decode(m[4] ?? '<')); continue; }
    const closing = m[1] === '/', name = m[2].toLowerCase();
    if (DROP.has(name)) { if (!closing && !/\/\s*$/.test(m[3])) drop++; else if (closing && drop) drop--; continue; }
    if (drop) continue;
    const tag = TAGS[name];
    if (!tag) continue;
    if (tag === 'br') { out += '<br>'; continue; }
    if (closing) {
      let at = -1;
      for (let k = stack.length - 1; k >= 0; k--) if (stack[k].tag === tag) { at = k; break; }
      if (at >= 0) close(at);
      continue;
    }
    if (BLOCKISH.has(tag) || tag === 'li') {
      let k = stack.length;
      while (k > 0 && !['li', 'blockquote', 'ul', 'ol'].includes(stack[k - 1].tag)) k--;
      if (tag === 'li') { while (k > 0 && stack[k - 1].tag === 'li') k--; }
      if (stack.slice(k).some((t) => FLOW.has(t.tag) || !BLOCKISH.has(t.tag))) close(k);
    }
    const attrs = tagAttrs(tag, attrsOf(m[3]));
    stack.push({ tag, shown: attrs !== null });
    if (attrs !== null) out += `<${tag}${attrs}>`;
  }
  close(0);
  out = out.replace(/<(p|h2|h3|blockquote|li|strong|em|u|s|span)(?: [^>]*)?>(\s|&nbsp;| )*<\/\1>/g, '').trim();
  return out.replace(/<[^>]+>/g, '').replace(/[\s ]/g, '') ? out : '';
}

/* ---------- an uploaded image's size, read from its header (the grid lays its rows out by it) ---------- */
function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
    if (chunk === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i + 9 < buf.length;) {
      if (buf[i] !== 0xff) { i++; continue; }
      const mk = buf[i + 1];
      if ((mk >= 0xc0 && mk <= 0xcf) && ![0xc4, 0xc8, 0xcc].includes(mk)) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      if (mk === 0xd8 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7)) { i += 2; continue; }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}
function sizeOfUpload(dir, src) {
  if (!dir || !IMG.test(src)) return null;
  let fd;
  try {
    fd = fs.openSync(path.join(dir, path.basename(src)), 'r');
    const buf = Buffer.alloc(256 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const s = imageSize(buf.subarray(0, n));
    return s && s.w > 0 && s.h > 0 ? s : null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

/* ---------- the old gallery (a list of files) as blocks: a wide image, then two side by side, and so on ---------- */
function galleryToBlocks(gallery) {
  const entries = (Array.isArray(gallery) ? gallery : []).map((g) => (typeof g === 'string' ? { src: g } : g || {})).filter((e) => e.src);
  const blocks = [];
  const isFile = (e) => /\.(mp4|pdf|m4a)$/.test((e && e.src) || '');
  const keep = (e, keys) => Object.fromEntries(keys.filter((k) => e[k] !== undefined && e[k] !== '').map((k) => [k, e[k]]));
  let run = 0;
  for (let k = 0; k < entries.length; k++) {
    const e = entries[k];
    if (/\.mp4$/.test(e.src)) { run = 0; blocks.push({ type: 'video', ...keep(e, ['src', 'poster', 'loop', 'caption', 'audio']) }); continue; }
    if (/\.m4a$/.test(e.src)) { run = 0; blocks.push({ type: 'audio', ...keep(e, ['src', 'caption']) }); continue; }
    if (/\.pdf$/.test(e.src)) { run = 0; blocks.push({ type: 'pdf', ...keep(e, ['src', 'caption']) }); continue; }
    const n = run++;
    const next = entries[k + 1];
    // the old page's pairs: the second and third image of every three sat side by side
    if (n % 3 === 1 && next && !isFile(next) && !e.audio && !next.audio) {
      blocks.push({ type: 'grid', items: [keep(e, ['src', 'alt']), keep(next, ['src', 'alt'])], ...(e.caption || next.caption ? { caption: e.caption || next.caption } : {}) });
      run++; k++;
      continue;
    }
    blocks.push({ type: 'image', ...keep(e, ['src', 'alt', 'caption', 'audio']) });
  }
  return blocks;
}

/* ---------- checking what the panel sends ---------- */
function createBlockCleaner({ Bad, str, pair, uploadsDir }) {
  const list = (v, max, len, field) => {
    if (!Array.isArray(v)) return [];
    const out = v.map((s) => str(s, len, field)).filter(Boolean);
    if (out.length > max) throw new Bad(`${field}: الحد الأقصى ${max}`);
    return [...new Set(out)];
  };
  const caption = (b, field) => { const c = pair(b.caption, 600, `${field} — التعليق`); return c.ar || c.en ? { caption: c } : {}; };
  const sized = (src, b) => {
    const w = Number(b.w), h = Number(b.h);
    if (Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 && w <= 20000 && h <= 40000) return { w, h };
    return sizeOfUpload(uploadsDir, src) || {};
  };
  // one photo of an image block, a grid or a photo set; a GIF comes back from the server as a silent looping clip
  const photo = (b, field, gifs = true) => {
    const src = str(b && b.src, 120, field);
    if (CLIP.test(src) && gifs) {
      const out = { src, loop: true, ...(b.poster && IMG.test(b.poster) ? { poster: b.poster } : {}) };
      const w = Number(b.w), h = Number(b.h);
      return Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 ? { ...out, w, h } : out;
    }
    if (!IMG.test(src)) throw new Bad(`${field}: الصورة غير صالحة — ارفعها من اللوحة`);
    const alt = pair(b.alt, 200, `${field} — وصف الصورة`);
    return { src, ...sized(src, b), ...(alt.ar || alt.en ? { alt } : {}) };
  };
  const voice = (b, field) => {
    if (!b.audio) return {};
    if (!SOUND.test(String(b.audio))) throw new Bad(`${field}: التعليق الصوتي غير صالح — ارفعه من اللوحة`);
    return { audio: b.audio };
  };
  const embed = (b, kinds, field) => {
    const url = str(b.url, 3000, `${field} — الرابط`);
    const e = embedOf(url);
    const name = EMBED_NAMES[kinds.length === 1 ? kinds[0] : 'any'];
    if (!e || (kinds[0] !== 'any' && !kinds.includes(e.kind))) throw new Bad(`${field}: الرابط غير مدعوم — الصق رابطاً من ${name}`);
    return { url: e.url, embed: { src: e.src, ratio: e.ratio, height: e.height } };
  };

  function block(b, field) {
    if (!b || typeof b !== 'object' || !TYPES.includes(b.type)) throw new Bad(`${field}: نوع غير معروف`);
    const t = b.type;
    if (t === 'image') return { type: t, ...photo(b, field), ...caption(b, field), ...voice(b, field) };
    if (t === 'text') {
      const html = { ar: richText(b.html && b.html.ar), en: richText(b.html && b.html.en) };
      if (html.ar.length > TEXT_MAX || html.en.length > TEXT_MAX) throw new Bad(`${field}: النص طويل جداً`);
      return html.ar || html.en ? { type: t, html } : null; // an empty text block is left out
    }
    if (t === 'grid' || t === 'lightroom') {
      const items = Array.isArray(b.items) ? b.items : [];
      if (items.length > MAX_ITEMS) throw new Bad(`${field}: الحد الأقصى ${MAX_ITEMS} صورة`);
      if (!items.length) return null;
      const cols = t === 'grid' && [1, 2, 3, 4, 5].includes(Number(b.cols)) ? { cols: Number(b.cols) } : {};
      return { type: t, items: items.map((it, k) => photo(it, `${field} — الصورة ${k + 1}`, t === 'grid')), ...cols, ...caption(b, field) };
    }
    if (t === 'video') {
      if (b.src) {
        const src = str(b.src, 120, field);
        if (!CLIP.test(src)) throw new Bad(`${field}: الفيديو غير صالح — ارفعه من اللوحة`);
        return { type: t, src, ...(b.loop === true ? { loop: true } : {}), ...(b.poster && IMG.test(b.poster) ? { poster: b.poster } : {}), ...voice(b, field), ...caption(b, field) };
      }
      return { type: t, ...embed(b, ['video'], field), ...caption(b, field) };
    }
    if (t === 'audio') {
      const title = pair(b.title, 200, `${field} — العنوان`);
      const named = title.ar || title.en ? { title } : {};
      if (b.src) {
        if (!SOUND.test(String(b.src))) throw new Bad(`${field}: الملف الصوتي غير صالح — ارفعه من اللوحة`);
        return { type: t, src: b.src, ...named, ...caption(b, field) };
      }
      return { type: t, ...embed(b, ['audio'], field), ...named, ...caption(b, field) };
    }
    if (t === 'embed') return { type: t, ...embed(b, ['any'], field), ...caption(b, field) };
    if (t === 'prototype') return { type: t, ...embed(b, ['prototype'], field), ...caption(b, field) };
    if (t === 'model') {
      if (b.src) {
        if (!GLB.test(String(b.src))) throw new Bad(`${field}: ملف المجسم غير صالح — ارفع ملف GLB من اللوحة`);
        const bg = HEX.test(b.bg || '') ? { bg: b.bg.toLowerCase() } : {};
        return { type: t, src: b.src, ...(b.poster && IMG.test(b.poster) ? { poster: b.poster } : {}), ...bg, ...(b.spin === false ? { spin: false } : {}), ...caption(b, field) };
      }
      return { type: t, ...embed(b, ['model'], field), ...caption(b, field) };
    }
    if (t === 'pdf') {
      if (!PDF.test(String(b.src))) throw new Bad(`${field}: ملف PDF غير صالح`);
      return { type: t, src: b.src, ...caption(b, field) };
    }
    return null;
  }

  // the parts of a project the block editor adds: blocks, styles, tags, tools, credits, files to download
  return function cleanExtras(p, at) {
    const raw = Array.isArray(p.blocks) ? p.blocks : galleryToBlocks(p.gallery);
    if (raw.length > MAX_BLOCKS) throw new Bad(`${at}: الحد الأقصى ${MAX_BLOCKS} عنصراً في المشروع`);
    const blocks = raw.map((b, k) => block(b, `${at} — العنصر ${k + 1}`)).filter(Boolean);
    const s = p.style || {};
    const gap = Math.round(Number(s.gap));
    const style = {
      bg: HEX.test(s.bg || '') ? s.bg.toLowerCase() : STYLE_DEFAULT.bg,
      fg: HEX.test(s.fg || '') ? s.fg.toLowerCase() : STYLE_DEFAULT.fg,
      gap: Number.isFinite(gap) ? Math.max(0, Math.min(160, gap)) : STYLE_DEFAULT.gap,
    };
    const tags = { ar: list(p.tags && p.tags.ar, 20, 40, `${at} — الوسوم`), en: list(p.tags && p.tags.en, 20, 40, `${at} — Tags`) };
    const tools = list(p.tools, 20, 40, `${at} — الأدوات المستخدمة`);
    const credits = (Array.isArray(p.credits) ? p.credits : []).map((c, k) => ({
      name: str(c && c.name, 80, `${at} — المشارك ${k + 1}`), role: pair(c && c.role, 80, `${at} — دور المشارك ${k + 1}`),
    })).filter((c) => c.name);
    if (credits.length > 20) throw new Bad(`${at}: الحد الأقصى 20 مشاركاً`);
    const assets = (Array.isArray(p.assets) ? p.assets : []).map((a, k) => {
      const src = str(a && a.src, 120, `${at} — الملف المرفق ${k + 1}`);
      if (!ASSET.test(src)) throw new Bad(`${at}: الملف المرفق ${k + 1} غير صالح — ارفعه من اللوحة`);
      const name = str(a.name, 120, `${at} — اسم الملف المرفق ${k + 1}`).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '') || path.basename(src);
      const size = Number(a.size);
      return { src, name, ...(Number.isInteger(size) && size > 0 ? { size } : {}) };
    });
    if (assets.length > 30) throw new Bad(`${at}: الحد الأقصى 30 ملفاً مرفقاً`);
    const published = /^\d{4}-\d{2}-\d{2}$/.test(p.published || '') ? { published: p.published } : {};
    return { blocks, style, tags, tools, credits, assets, ...published };
  };
}

/* ---------- drawing the project on the server ---------- */
// the photo grid's rows: a number per row the panel chose, or about three, never leaving one photo alone at the end
function gridRows(items, cols) {
  const n = items.length;
  let sizes;
  if (cols) sizes = Array.from({ length: Math.ceil(n / cols) }, (_, i) => Math.min(cols, n - i * cols));
  else if (n <= 3) sizes = [n];
  else if (n === 4) sizes = [2, 2];
  else {
    sizes = Array(Math.floor(n / 3)).fill(3);
    if (n % 3 === 2) sizes.push(2);
    if (n % 3 === 1) sizes.splice(-1, 1, 2, 2);
  }
  const rows = [];
  let at = 0;
  for (const s of sizes) { rows.push(items.slice(at, at + s)); at += s; }
  return rows;
}

function createRenderer({ assetSrc }) {
  const T = (lang, ar, en) => (lang === 'en' ? en : ar);
  const pick = (v, lang) => (v ? (lang === 'en' ? v.en || v.ar : v.ar || v.en) || '' : '');
  const ratioCss = (r) => (/^\d+:\d+$/.test(r || '') ? r.replace(':', ' / ') : '16 / 9');

  const media = (it, lang, label, eager) => {
    const src = escAttr(assetSrc(it.src, lang));
    const size = it.w && it.h ? ` width="${it.w}" height="${it.h}"` : '';
    if (/\.mp4$/.test(it.src)) {
      const poster = it.poster ? ` poster="${escAttr(assetSrc(it.poster, lang))}"` : ` poster="${src.replace(/\.mp4$/, '.jpg')}"`;
      return `<video class="pf-media pf-loop" src="${src}"${poster}${size} autoplay muted loop playsinline preload="metadata" aria-label="${escAttr(label)}"></video>`;
    }
    const alt = pick(it.alt, lang) || label;
    return `<img class="pf-media" src="${src}" alt="${escAttr(alt)}"${size} ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
  };
  const cap = (b, lang) => { const c = pick(b.caption, lang); return c ? `<figcaption class="pf-caption" dir="auto">${escText(c)}</figcaption>` : ''; };
  const voiceOf = (b, lang, title) => (b.audio ? `<div class="pf-voice"><span>${T(lang, 'تعليق صوتي', 'Voice-over')}</span><audio src="${escAttr(assetSrc(b.audio, lang))}" controls preload="none" aria-label="${escAttr(`${T(lang, 'تعليق صوتي', 'Voice-over')} — ${title}`)}"></audio></div>` : '');
  const frame = (b, title, cls = '') => {
    const e = b.embed || {};
    if (!FRAME_HOSTS.some((h) => (h.includes('*') ? new RegExp(`^${h.replace('.', '\\.').replace('*', '[a-z0-9-]+')}/`).test(e.src) : String(e.src).startsWith(`${h}/`)))) return '';
    const shape = e.height ? `height:${Number(e.height)}px` : `aspect-ratio:${ratioCss(e.ratio)}`;
    return `<div class="pf-frame${cls}" style="${shape}"><iframe src="${escAttr(e.src)}" title="${escAttr(title)}" loading="lazy" allow="autoplay; fullscreen; picture-in-picture; encrypted-media; clipboard-write" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
  };

  function block(b, k, lang, title) {
    const label = `${title} (${k + 1})`;
    switch (b.type) {
      case 'image':
        return `<figure class="pf-block pf-image">${media(b, lang, label, k === 0)}${voiceOf(b, lang, title)}${cap(b, lang)}</figure>`;
      case 'text': {
        const html = pick(b.html, lang);
        return html ? `<div class="pf-block pf-text" dir="auto">${html}</div>` : '';
      }
      case 'grid':
        return `<figure class="pf-block pf-grid">${gridRows(b.items, b.cols).map((row) => `<div class="pf-row">${row.map((it, j) => {
          const r = it.w && it.h ? it.w / it.h : 4 / 3;
          return `<div class="pf-cell" style="flex-grow:${r.toFixed(4)};aspect-ratio:${it.w && it.h ? `${it.w} / ${it.h}` : '4 / 3'}">${media(it, lang, `${label} · ${j + 1}`, false)}</div>`;
        }).join('')}</div>`).join('')}${cap(b, lang)}</figure>`;
      case 'lightroom': {
        const n = b.items.length;
        return `<figure class="pf-block pf-lr" data-pf-lr>
          <div class="pf-lr-stage"><ul class="pf-lr-track" tabindex="0" aria-label="${escAttr(T(lang, `مجموعة صور — ${n}`, `Photo set — ${n}`))}">${b.items.map((it, j) => `<li class="pf-lr-slide" data-i="${j}">${media(it, lang, `${label} · ${j + 1}`, false)}</li>`).join('')}</ul>
            <button class="pf-lr-btn prev" type="button" aria-label="${T(lang, 'الصورة السابقة', 'Previous photo')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
            <button class="pf-lr-btn next" type="button" aria-label="${T(lang, 'الصورة التالية', 'Next photo')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
            <button class="pf-lr-full" type="button" aria-label="${T(lang, 'ملء الشاشة', 'Full screen')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
            <span class="pf-lr-count" aria-live="polite"><b>1</b> / ${n}</span></div>
          <div class="pf-lr-thumbs">${b.items.map((it, j) => `<button type="button" class="pf-lr-thumb" data-i="${j}" aria-label="${T(lang, `الصورة ${j + 1}`, `Photo ${j + 1}`)}"${j ? '' : ' aria-current="true"'}><img src="${escAttr(assetSrc(it.poster || it.src, lang))}" alt="" loading="lazy" decoding="async"></button>`).join('')}</div>
          ${cap(b, lang)}</figure>`;
      }
      case 'video':
        if (b.src) {
          const src = escAttr(assetSrc(b.src, lang));
          const poster = b.poster ? escAttr(assetSrc(b.poster, lang)) : src.replace(/\.mp4$/, '.jpg');
          return `<figure class="pf-block pf-video"><video class="pf-media${b.loop ? ' pf-loop' : ''}" src="${src}" poster="${poster}"${b.loop ? ' autoplay muted loop' : ' controls'} playsinline preload="metadata" aria-label="${escAttr(label)}"></video>${voiceOf(b, lang, title)}${cap(b, lang)}</figure>`;
        }
        return `<figure class="pf-block pf-video">${frame(b, label)}${cap(b, lang)}</figure>`;
      case 'audio': {
        const name = pick(b.title, lang);
        if (b.src) return `<figure class="pf-block pf-audio"><div class="pf-audio-box"><span class="pf-audio-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 18V6l11-2v12"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg></span><span class="pf-audio-name" dir="auto">${escText(name || T(lang, 'تسجيل صوتي', 'Audio'))}</span><audio src="${escAttr(assetSrc(b.src, lang))}" controls preload="none" aria-label="${escAttr(name || label)}"></audio></div>${cap(b, lang)}</figure>`;
        return `<figure class="pf-block pf-audio">${frame(b, name || label)}${cap(b, lang)}</figure>`;
      }
      case 'embed':
        return `<figure class="pf-block pf-embed">${frame(b, label)}${cap(b, lang)}</figure>`;
      case 'prototype':
        return `<figure class="pf-block pf-proto">${frame(b, label, ' pf-device')}<a class="pf-proto-open" href="${escAttr(b.url)}" target="_blank" rel="noopener nofollow">${T(lang, 'افتح النموذج التفاعلي بملء الشاشة', 'Open the prototype full screen')} <span aria-hidden="true">↗</span></a>${cap(b, lang)}</figure>`;
      case 'model':
        if (b.src) {
          const poster = b.poster ? `<img class="pf-model-poster" src="${escAttr(assetSrc(b.poster, lang))}" alt="" loading="lazy" decoding="async">` : '';
          return `<figure class="pf-block pf-model"><div class="pf-model-box" data-pf-model="${escAttr(assetSrc(b.src, lang))}"${b.spin === false ? ' data-still' : ''} style="--pf-model-bg:${b.bg || 'transparent'}" aria-label="${escAttr(`${T(lang, 'مجسم ثلاثي الأبعاد', '3D model')} — ${title}`)}">${poster}<span class="pf-model-hint"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>${T(lang, 'مجسم ثلاثي الأبعاد — اسحب لتدويره', '3D model — drag to turn it')}</span></div>${cap(b, lang)}</figure>`;
        }
        return `<figure class="pf-block pf-model">${frame(b, label)}${cap(b, lang)}</figure>`;
      case 'pdf': {
        const src = escAttr(assetSrc(b.src, lang));
        return `<figure class="pf-block pf-pdf" data-pf-pdf="${src}"><div class="pf-pdf-bar"><span class="pf-pdf-mark" aria-hidden="true">PDF</span><a class="btn btn-small" href="${src}" target="_blank" rel="noopener">${T(lang, 'فتح ملف PDF', 'Open the PDF')}</a></div>${cap(b, lang)}</figure>`;
      }
      default: return '';
    }
  }

  const DATE = { ar: new Intl.DateTimeFormat('ar', { year: 'numeric', month: 'long', day: 'numeric', numberingSystem: 'latn' }), en: new Intl.DateTimeFormat('en', { year: 'numeric', month: 'long', day: 'numeric' }) };
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const icon = {
    hire: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16v12H4z"/><path d="M9 7V5h6v2M4 12h16"/></svg>',
    share: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/></svg>',
    info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
    file: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 11v6M9.5 14.5L12 17l2.5-2.5"/></svg>',
    // the star from the client's logo (source-files/client/Assets/LOGO-04.svg), as it is
    piece: '<svg viewBox="148.24 132.22 67.5 67.67" aria-hidden="true"><path d="M215.23,166.14c-2.47,1.37-5.84,3.29-9.41,6.12-1.83,1.37-4.2,3.47-7.58,6.85-.18.18-.27.27-.46.46-5.94,6.03-11.05,12.6-15.43,19.82-2.28-4.02-5.66-9.04-10.23-14.34-1.46-1.74-3.11-3.47-4.93-5.21-.18-.27-.46-.46-.73-.73-6.39-5.94-12.69-10.05-17.72-12.88,2.65-1.28,6.21-3.38,10.05-6.3,1.64-1.28,4.2-3.38,7.67-6.94.27-.27.55-.55.73-.82,1.55-1.64,3.01-3.29,4.38-5.02,4.38-5.21,7.94-10.41,10.5-14.43,3.1,5.11,7.49,11.23,13.42,17.44.73.73,1.37,1.46,2.1,2.1l.55.55c6.12,5.94,12.15,10.32,17.08,13.33Z"/></svg>',
  };

  // a work-page card, Behance's: the cover, the title over it on hover, the client's logo and name under it
  function card(p, lang, data, extra = '') {
    const title = pick(p.title, lang), client = pick(p.client, lang);
    const cover = p.cover ? `<img class="cover" src="${escAttr(assetSrc(p.cover, lang))}" alt="${escAttr(`${title} — ${client}`)}" width="808" height="632" loading="lazy" decoding="async">` : '';
    return `<article class="pf-card">
      <a class="pf-card-cover" href="project.html?id=${encodeURIComponent(p.id)}" data-pf-open="${escAttr(p.id)}"${extra}>${cover}<span class="pf-card-shade" aria-hidden="true"></span><span class="pf-card-title">${escText(title)}</span></a>
      <div class="pf-card-meta"><span class="pf-card-owner"><img class="pf-card-logo" src="${escAttr(assetSrc(p.logo, lang))}" alt="" width="24" height="24" loading="lazy"><span dir="auto">${escText(client)}</span></span><span class="pf-card-sector">${escText(pick(data.sectors[p.sector], lang))}</span></div>
    </article>`;
  }

  // the whole project: its head, the canvas of blocks with the side rail, the information under it, more projects
  function shell(p, lang, data) {
    const title = pick(p.title, lang), client = pick(p.client, lang), summary = pick(p.summary, lang);
    const sector = pick(data.sectors[p.sector], lang);
    const services = lang === 'en' && p.services.en.length ? p.services.en : p.services.ar;
    const blocks = Array.isArray(p.blocks) ? p.blocks : galleryToBlocks(p.gallery);
    const style = { ...STYLE_DEFAULT, ...(p.style || {}) };
    let body = blocks.map((b, k) => block(b, k, lang, title)).join('');
    // nothing added yet: the cover and the description, so the page is never empty
    if (!body) body = (p.cover ? `<figure class="pf-block pf-image">${media({ src: p.cover, w: 1616, h: 1264 }, lang, title, true)}</figure>` : '') + (summary ? `<div class="pf-block pf-text" dir="auto"><p>${escText(summary)}</p></div>` : '');
    const logo = escAttr(assetSrc(p.logo, lang));
    const tags = (lang === 'en' && p.tags && p.tags.en.length ? p.tags.en : (p.tags && p.tags.ar) || []);
    const when = p.published || p.updated;
    const credits = (p.credits || []).map((c) => `<li><span class="pf-credit-name" dir="auto">${escText(c.name)}</span>${pick(c.role, lang) ? `<span class="pf-credit-role" dir="auto">${escText(pick(c.role, lang))}</span>` : ''}</li>`).join('');
    const assets = (p.assets || []).map((a) => `<li><a class="pf-asset" href="${escAttr(assetSrc(a.src, lang))}" download="${escAttr(a.name)}">${icon.file}<span class="pf-asset-name" dir="auto">${escText(a.name)}</span>${a.size ? `<span class="pf-asset-size">${kb(a.size)}</span>` : ''}</a></li>`).join('');
    const i = data.projects.findIndex((x) => x.id === p.id);
    const others = [...data.projects.slice(i + 1), ...data.projects.slice(0, Math.max(0, i))].slice(0, 4);
    const section = (head, inner) => (inner ? `<div class="pf-meta-part"><h3>${head}</h3>${inner}</div>` : '');

    return `<div class="pf" data-pf data-id="${escAttr(p.id)}">
  <header class="pf-head">
    <span class="pf-head-logo"><img src="${logo}" alt="" width="40" height="40"></span>
    <div class="pf-head-text">
      <h1 class="pf-title" dir="auto">${escText(title)}</h1>
      <p class="pf-owner"><span dir="auto">${escText(client)}</span>${sector ? `<span class="pf-dot" aria-hidden="true">·</span><a href="work.html">${escText(sector)}</a>` : ''}</p>
    </div>
  </header>
  <div class="pf-stage">
    <article class="pf-canvas" style="--pf-bg:${style.bg};--pf-fg:${style.fg};--pf-gap:${style.gap}px" aria-label="${escAttr(title)}">${body}</article>
    <aside class="pf-rail" aria-label="${T(lang, 'عن المشروع', 'About the project')}">
      <a class="pf-rail-logo" href="#pf-info" data-pf-info title="${escAttr(client)}"><img src="${logo}" alt="${escAttr(client)}" width="48" height="48"></a>
      <a class="pf-rail-btn pf-rail-hire" href="contact.html">${icon.hire}<span>${T(lang, 'ابدأ مشروعك', 'Hire us')}</span></a>
      <button class="pf-rail-btn" type="button" data-pf-share>${icon.share}<span>${T(lang, 'مشاركة', 'Share')}</span></button>
      <a class="pf-rail-btn" href="#pf-info" data-pf-info>${icon.info}<span>${T(lang, 'التفاصيل', 'Info')}</span></a>
    </aside>
  </div>
  <section class="pf-info" id="pf-info" aria-label="${T(lang, 'تفاصيل المشروع', 'Project details')}">
    <div class="pf-info-top">
      <h2 class="pf-info-title" dir="auto">${escText(title)}</h2>
      <a class="pf-info-cta" href="contact.html" aria-label="${T(lang, 'ابدأ مشروعاً مثله', 'Start a project like this')}">${icon.piece}</a>
      <p class="pf-info-cta-label">${T(lang, 'ابدأ مشروعاً مثله', 'Start a project like this')}</p>
      ${when ? `<p class="pf-published">${T(lang, 'نُشر في', 'Published:')} <time datetime="${escAttr(when)}">${escText(DATE[lang === 'en' ? 'en' : 'ar'].format(new Date(`${when}T12:00:00Z`)))}</time></p>` : ''}
    </div>
    <div class="pf-info-grid">
      <div class="pf-info-owner">
        <div class="pf-info-who"><span class="pf-info-logo"><img src="${logo}" alt="" width="64" height="64" loading="lazy"></span><div><p class="pf-info-client" dir="auto">${escText(client)}</p>${sector ? `<p class="pf-info-sector">${escText(sector)}${p.year ? ` · ${escText(p.year)}` : ''}</p>` : ''}</div></div>
        ${summary ? `<p class="pf-info-summary" dir="auto">${escText(summary)}</p>` : ''}
        ${services.length ? `<ul class="pf-chips">${services.map((s) => `<li><a href="services.html">${escText(s)}</a></li>`).join('')}</ul>` : ''}
      </div>
      <div class="pf-info-meta">
        ${section(T(lang, 'الأدوات المستخدمة', 'Tools used'), (p.tools || []).length ? `<ul class="pf-tools">${p.tools.map((t) => `<li dir="auto">${escText(t)}</li>`).join('')}</ul>` : '')}
        ${section(T(lang, 'الوسوم', 'Tags'), tags.length ? `<ul class="pf-chips">${tags.map((t) => `<li><span dir="auto">${escText(t)}</span></li>`).join('')}</ul>` : '')}
        ${section(T(lang, 'المشاركون', 'Credits'), credits ? `<ul class="pf-credits">${credits}</ul>` : '')}
        ${section(T(lang, 'ملفات للتحميل', 'Attachments'), assets ? `<ul class="pf-assets">${assets}</ul>` : '')}
      </div>
    </div>
  </section>
  ${others.length ? `<section class="pf-more" aria-label="${T(lang, 'مشاريع أخرى', 'More projects')}">
    <div class="pf-more-head"><h2>${T(lang, 'مشاريع أخرى من PuzzleX', 'More by PuzzleX')}</h2><a href="work.html">${T(lang, 'كل الأعمال', 'View all work')}</a></div>
    <ul class="pf-more-grid">${others.map((o) => `<li>${card(o, lang, data)}</li>`).join('')}</ul>
  </section>` : ''}
</div>`;
  }

  return { shell, card };
}

// a project saved before the block editor: its gallery as blocks, each image's size read from its file
function migrateProject(p, uploadsDir) {
  if (Array.isArray(p.blocks)) return p;
  const fill = (it) => (IMG.test(it.src || '') && !(it.w && it.h) ? { ...it, ...(sizeOfUpload(uploadsDir, it.src) || {}) } : it);
  const blocks = galleryToBlocks(p.gallery).map((b) => (b.type === 'image' ? fill(b) : b.items ? { ...b, items: b.items.map(fill) } : b));
  const { gallery, ...rest } = p;
  return { ...rest, blocks, style: { ...STYLE_DEFAULT }, tags: { ar: [], en: [] }, tools: [], credits: [], assets: [] };
}

// every image of a project, for the page's schema.org data and share preview
const imagesOf = (p) => (Array.isArray(p.blocks) ? p.blocks : galleryToBlocks(p.gallery)).flatMap((b) => (b.type === 'image' ? [b] : b.type === 'grid' || b.type === 'lightroom' ? b.items : [])).map((b) => b.src).filter((s) => IMG.test(s));

module.exports = { createBlockCleaner, createRenderer, galleryToBlocks, migrateProject, embedOf, richText, imageSize, imagesOf, FRAME_HOSTS, EMBED_NAMES, STYLE_DEFAULT, TYPES, MAX_BLOCKS, MAX_ITEMS };
