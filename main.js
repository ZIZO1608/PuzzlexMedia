/* PuzzleX Media — puzzle hero concept
   Scroll story: empty board + scattered pieces → scatter → form an "X" → assemble the hero. */

gsap.registerPlugin(ScrollTrigger);

const LIME = '#D7FF00';
const DPR = Math.min(window.devicePixelRatio || 1, 2);
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
// language: the English pages live in /en/ with <html lang="en">; T() picks the string for the current one,
// or the admin panel's edit of it (window.SITE.texts, keyed by the Arabic + English default — see lib/content.js)
const EN = document.documentElement.lang === 'en';
const SITE = window.SITE || {};
const pickText = (ar, en) => {
  const edit = SITE.texts && SITE.texts[`${ar}␟${en}`];
  return EN ? (edit && edit.en) || en : (edit && edit.ar) || ar;
};
const T = (ar, en) => (Array.isArray(ar) ? ar.map((a, i) => pickText(a, en[i])) : pickText(ar, en));
// asset paths built in JS start here: English pages sit one folder down; the 404 page sets data-root="/"
const ROOT = document.documentElement.dataset.root ?? (EN ? '../' : '');

const $ = (s) => document.querySelector(s);
const stage = $('.stage');
const boardEl = $('.board');
const ghostEl = $('.ghost');
const piecesEl = $('.pieces');
const ctaEl = $('.cta');
const chipLinksEl = $('.chip-links');


let images = {};
let gctx = null;
let heroTl = null; // the current hero timeline (rebuilt on resize)
let heroDone = Infinity; // timeline time at which the hero picture is complete
let heroFx = {}; // last applied on/off state of the hero's costly layers
const sheenEl = document.querySelector('.sheen');

/* ---------- utils ---------- */
const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const loadImage = (src) => new Promise((res, rej) => {
  const img = new Image();
  img.onload = () => res(img);
  img.onerror = rej;
  img.src = src;
});

/* ---------- jigsaw geometry ---------- */
// One tab edge in unit space: t runs along the edge, h is the bump height. Symmetric around t=0.5,
// so a shared edge drawn from either side traces the same curve.
const TAB = [
  [0.42, 0, 0.43, 0.06, 0.39, 0.12],
  [0.34, 0.2, 0.4, 0.27, 0.5, 0.27],
  [0.6, 0.27, 0.66, 0.2, 0.61, 0.12],
  [0.57, 0.06, 0.58, 0, 0.62, 0],
];
const TAB_DEPTH = 0.27;

function edge(ctx, ax, ay, bx, by, nx, ny, sign, size) {
  if (!sign) { ctx.lineTo(bx, by); return; }
  const dx = bx - ax, dy = by - ay;
  const P = (t, h) => [ax + dx * t + nx * h * sign * size, ay + dy * t + ny * h * sign * size];
  ctx.lineTo(...P(0.38, 0));
  for (const s of TAB) ctx.bezierCurveTo(...P(s[0], s[1]), ...P(s[2], s[3]), ...P(s[4], s[5]));
  ctx.lineTo(bx, by);
}

function piecePath(ctx, x, y, w, h, e, size) {
  ctx.moveTo(x, y);
  edge(ctx, x, y, x + w, y, 0, -1, e.t, size);
  edge(ctx, x + w, y, x + w, y + h, 1, 0, e.r, size);
  edge(ctx, x + w, y + h, x, y + h, 0, 1, e.b, size);
  edge(ctx, x, y + h, x, y, -1, 0, e.l, size);
  ctx.closePath();
}

/* ---------- palette for everything drawn on canvas ---------- */
const PAL = {
  bg: '#0c0c0d', glow: 'rgba(215,255,0,.20)', grid: 'rgba(255,255,255,.035)',
  text: '#f4f4f1', muted: 'rgba(244,244,241,.7)', faint: 'rgba(255,255,255,.45)',
  chip: 'rgba(255,255,255,.22)', chipText: 'rgba(244,244,241,.85)',
  ring1: 'rgba(215,255,0,.28)', ring2: 'rgba(255,255,255,.16)', spark: '#fff', sparkAlt: LIME, iconGlow: 'rgba(215,255,0,.45)',
  accentText: LIME,
  ghostFill: 'rgba(255,255,255,.025)', ghostLine: 'rgba(255,255,255,.16)', ghostEdge: 'rgba(215,255,0,.6)', ghostTick: LIME,
  windA: '215,255,0', windB: '255,255,255',
};

// a headline line in the accent colour
function accentLine(ctx, text, x, y) {
  ctx.fillStyle = PAL.accentText;
  ctx.fillText(text, x, y);
}

/* ---------- hero artwork (what the finished puzzle shows) ---------- */
// the four-point star from the client's logo (source-files/client/Assets/LOGO-04.svg: the star inside the X), never redrawn
const BRAND_STAR = new Path2D('M215.23,166.14c-2.47,1.37-5.84,3.29-9.41,6.12-1.83,1.37-4.2,3.47-7.58,6.85-.18.18-.27.27-.46.46-5.94,6.03-11.05,12.6-15.43,19.82-2.28-4.02-5.66-9.04-10.23-14.34-1.46-1.74-3.11-3.47-4.93-5.21-.18-.27-.46-.46-.73-.73-6.39-5.94-12.69-10.05-17.72-12.88,2.65-1.28,6.21-3.38,10.05-6.3,1.64-1.28,4.2-3.38,7.67-6.94.27-.27.55-.55.73-.82,1.55-1.64,3.01-3.29,4.38-5.02,4.38-5.21,7.94-10.41,10.5-14.43,3.1,5.11,7.49,11.23,13.42,17.44.73.73,1.37,1.46,2.1,2.1l.55.55c6.12,5.94,12.15,10.32,17.08,13.33Z');
const STAR_CX = 181.985, STAR_CY = 166.055, STAR_R = 33.3; // its centre and half its height in that file
function sparkle(ctx, cx, cy, r) {
  const k = r / STAR_R;
  ctx.save();
  ctx.setTransform(ctx.getTransform().translate(cx, cy).scale(k, k).translate(-STAR_CX, -STAR_CY));
  ctx.fill(BRAND_STAR);
  ctx.restore();
}

function fitSize(ctx, lines, weight, size, family, maxW) {
  let s = size;
  for (;;) {
    ctx.font = `${weight} ${s}px ${family}`;
    if (s <= 10 || lines.every((l) => ctx.measureText(l).width <= maxW)) return s;
    s -= 1;
  }
}

function wrap(ctx, text, maxW) {
  const out = [];
  let line = '';
  for (const word of text.split(' ')) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxW && line) { out.push(line); line = word; } else line = test;
  }
  if (line) out.push(line);
  return out;
}

function drawVisual(ctx, cx, cy, size, u, vfScale = 1.25, vfAspect = 0.8) {
  ctx.save();
  // rings
  ctx.strokeStyle = PAL.ring1;
  ctx.lineWidth = Math.max(1, u * 0.18);
  ctx.beginPath(); ctx.arc(cx, cy, size * 0.78, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([u * 0.6, u * 1.1]);
  ctx.strokeStyle = PAL.ring2;
  ctx.beginPath(); ctx.arc(cx, cy, size * 0.95, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);

  // icon
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-7 * Math.PI / 180);
  ctx.shadowColor = PAL.iconGlow;
  ctx.shadowBlur = size * 0.35;
  ctx.drawImage(images.icon, -size / 2, -size / 2, size, size);
  ctx.restore();

  // sparkles
  ctx.fillStyle = PAL.spark;
  sparkle(ctx, cx + size * 0.78, cy - size * 0.55, size * 0.07);
  sparkle(ctx, cx - size * 0.82, cy + size * 0.48, size * 0.05);
  ctx.fillStyle = PAL.sparkAlt;
  sparkle(ctx, cx - size * 0.7, cy - size * 0.68, size * 0.045);
  sparkle(ctx, cx + size * 0.62, cy + size * 0.7, size * 0.05);
  ctx.restore();
}

// The client's logo (assets/logo.png: icon + PUZZLEX wordmark, from source-files/client/new-2026-12), `h` tall at the icon,
// ending at `x` (or centred on it)
function drawBrand(ctx, x, y, h, align) {
  const img = images.logo;
  if (!img) return;
  // the file is cropped to the icon tile's height
  const H = h, W = H * (img.naturalWidth / img.naturalHeight);
  const left = align === 'center' ? x - W / 2 : x - W;
  ctx.drawImage(img, left, y - (H - h) / 2, W, H);
}

// where a line drawn at `y` (textBaseline 'top', current font) really ends: Arabic letters hang well below the em box
const inkBottom = (ctx, text, y) => y + ctx.measureText(text).actualBoundingBoxDescent;
// the y for the next line (current font) so its highest mark (the hamza on أ, a lam's top) clears `bottom` by `gap`
const clearOf = (ctx, text, bottom, gap) => bottom + gap + ctx.measureText(text).actualBoundingBoxAscent;

// cell: { pw, ph, ox, oy } — the puzzle's pieces, so the faint grid runs exactly along their edges
function drawArt(ctx, W, H, mobile, cell = null) {
  const u = mobile ? W / 100 : H / 100;

  // background
  ctx.fillStyle = PAL.bg;
  ctx.fillRect(0, 0, W, H);
  const vx = mobile ? W / 2 : W * 0.27;
  const vy = mobile ? H * 0.355 : H * 0.52;
  const glow = ctx.createRadialGradient(vx, vy, 0, vx, vy, mobile ? W * 0.8 : H * 0.75);
  glow.addColorStop(0, PAL.glow);
  glow.addColorStop(1, 'rgba(215,255,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, -H, W, H * 2); // reaches up under the top bar too
  ctx.strokeStyle = PAL.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (cell) {
    // one line per piece edge (the art sits at ox, oy inside the board)
    for (let x = Math.ceil(cell.ox / cell.pw) * cell.pw - cell.ox; x < W; x += cell.pw) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = Math.ceil(cell.oy / cell.ph) * cell.ph - cell.oy; y < H; y += cell.ph) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
  } else {
    const step = mobile ? W / 8 : W / 16;
    for (let x = step; x < W; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = step; y < H; y += step) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
  }
  ctx.stroke();

  const head = T(['نحن', 'القطعة الناقصة', 'في أحجيتك.'], ['We are', 'the missing piece', 'in your puzzle.']);
  const lead = T('قسمك الإبداعي الجاهز.', 'Your ready-made creative department.');
  const sub = T('شريك استراتيجي يفهم السوق الخليجي، ويحوّل أهدافك إلى حلول إبداعية تواكب تطلعاتك.', 'A strategic partner who understands the Gulf market and turns your goals into creative work that keeps up with your ambitions.');
  const chips = T(['هوية بصرية', 'سوشال ميديا', 'مونتاج', 'محتوى تسويقي', 'لينكدإن'], ['Visual identity', 'Social media', 'Video editing', 'Copywriting', 'LinkedIn']);
  const DIR = EN ? 'ltr' : 'rtl';

  ctx.direction = DIR;
  ctx.textBaseline = 'top';

  if (!mobile) {
    const right = W - u * 6;
    const colW = W * 0.44;
    // the text column sits on the right in both languages; English reads from its left edge
    const tx = EN ? right - colW : right, align = EN ? 'left' : 'right';

    drawBrand(ctx, right, u * 5.6, u * 5.4, 'right');
    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.font = `700 ${u * 1.5}px "Agera Gothic"`;
    ctx.fillStyle = PAL.faint;
    ctx.fillText('MARKETING · MEDIA · PRODUCTION', u * 6, u * 8.2);
    ctx.direction = DIR;

    drawVisual(ctx, vx, vy, H * 0.38, u, 1.08, 0.86);

    // headline
    const hs = fitSize(ctx, head, 900, u * 10.5, 'Alexandria', colW);
    ctx.textAlign = align;
    // every line starts below the one above it by what the letters really reach: the ي / ج hanging
    // under one line and the hamza on أ rising over the next would otherwise touch
    let y = u * 21, bottom = 0;
    head.forEach((line, i) => {
      ctx.font = `900 ${hs}px Alexandria`;
      if (i) y = Math.max(y, clearOf(ctx, line, bottom, hs * 0.08));
      if (i === 1) accentLine(ctx, line, tx, y);
      else { ctx.fillStyle = PAL.text; ctx.fillText(line, tx, y); }
      bottom = inkBottom(ctx, line, y);
      y += hs * 1.12;
    });

    // sub
    ctx.font = `600 ${u * 2.8}px Alexandria`;
    y = Math.max(y + u * 2, clearOf(ctx, lead, bottom, u * 2.2));
    ctx.fillStyle = PAL.text;
    ctx.fillText(lead, tx, y);
    bottom = inkBottom(ctx, lead, y);
    ctx.font = `300 ${u * 2.4}px Alexandria`;
    const subLines = wrap(ctx, sub, colW * 0.92);
    y = Math.max(y + u * 4.4, clearOf(ctx, subLines[0], bottom, u * 1.2));
    ctx.fillStyle = PAL.muted;
    for (const l of subLines) { ctx.fillText(l, tx, y); y += u * 3.8; }

    // chips
    y += u * 1.8;
    ctx.font = `400 ${u * 1.9}px Alexandria`;
    let x = tx;
    const ph = u * 4.4, pad = u * 1.8;
    const rects = []; // where each chip lands: the links to the matching work are laid over them (placeChipLinks)
    ctx.lineWidth = 1;
    for (const c of chips) {
      const w = ctx.measureText(c).width + pad * 2;
      // English chips are wider: start a new row instead of running past the margin
      if (EN && x > tx && x + w > right) { x = tx; y += ph + u; }
      rects.push({ x: EN ? x : x - w, y, w, h: ph });
      ctx.strokeStyle = PAL.chip;
      ctx.beginPath(); ctx.roundRect(EN ? x : x - w, y, w, ph, ph / 2); ctx.stroke();
      ctx.fillStyle = PAL.chipText;
      ctx.textBaseline = 'middle';
      ctx.fillText(c, EN ? x + pad : x - pad, y + ph / 2 + u * 0.15);
      ctx.textBaseline = 'top';
      x += (EN ? 1 : -1) * (w + u * 1);
    }

    return { key: { x: vx, y: vy }, icon: H * 0.38, cta: { x: tx, y: y + ph + u * 3.6, align, size: u * 2.1 }, chips: rects };
  }

  // ---- mobile / portrait ----
  // A tall phone keeps the roomy layout (the logo, the X, then the text from 55% down). A short one (an older or
  // smaller phone, or a browser with big bars) would push the text and the buttons below the screen: there the big
  // logo goes (the top bar already shows it), the X moves up, and the X and the text shrink together until the
  // buttons' row fits above the bottom edge.
  const cx = W / 2;
  const CTA_H = 46; // the two buttons under the text: a row of DOM buttons, about this tall at their 13px minimum
  ctx.textAlign = 'center';
  // the text from `y`, with every size scaled by k; draws it only when `paint` is set; gives where the buttons go
  const text = (y, k, paint) => {
    const uk = u * k;
    const hs = fitSize(ctx, head, 900, uk * 12, 'Alexandria', W * 0.84);
    let bottom = 0;
    head.forEach((line, i) => {
      ctx.font = `900 ${hs}px Alexandria`;
      if (i) y = Math.max(y, clearOf(ctx, line, bottom, hs * 0.08));
      if (paint) {
        if (i === 1) accentLine(ctx, line, cx, y);
        else { ctx.fillStyle = PAL.text; ctx.fillText(line, cx, y); }
      }
      bottom = inkBottom(ctx, line, y);
      y += hs * 1.1;
    });
    ctx.font = `600 ${uk * 4.2}px Alexandria`;
    y = Math.max(y + uk * 2.5, clearOf(ctx, lead, bottom, uk * 3));
    if (paint) { ctx.fillStyle = PAL.text; ctx.fillText(lead, cx, y); }
    bottom = inkBottom(ctx, lead, y);
    ctx.font = `300 ${uk * 3.6}px Alexandria`;
    const subLines = wrap(ctx, sub, W * 0.82);
    y = Math.max(y + uk * 6.4, clearOf(ctx, subLines[0], bottom, uk * 1.8));
    if (paint) ctx.fillStyle = PAL.muted;
    for (const l of subLines) { if (paint) ctx.fillText(l, cx, y); y += uk * 5.6; }
    return { y: y + uk * 3, size: uk * 3.6 };
  };
  const room = H - u * 3; // the buttons' row ends above this

  let k = 1, my = vy, headY = H * 0.555, brand = true;
  if (text(headY, 1, false).y + CTA_H > room) {
    brand = false;
    for (k = 1; k > 0.55; k -= 0.03) {
      const r = W * 0.3 * k * 0.95; // the X's outer ring
      my = u * 3 + r;
      headY = my + r + u * 3 * k;
      if (text(headY, k, false).y + CTA_H <= room) break;
    }
  }
  if (brand) drawBrand(ctx, cx, H * 0.05, u * 8, 'center');
  drawVisual(ctx, vx, my, W * 0.3 * k, u, 1.38, 0.6);
  ctx.textAlign = 'center';
  const cta = text(headY, k, true);

  return { key: { x: vx, y: my }, icon: W * 0.3 * k, cta: { x: cx, y: cta.y, align: 'center', size: cta.size }, chips: [] };
}

/* ---------- build ---------- */
function build() {
  if (gctx) gctx.revert(); // also kills the hero's ScrollTrigger, leaving other sections alone
  if (heroPhysics) { heroPhysics.stop(); heroPhysics = null; }
  piecesEl.innerHTML = '';

  const vw = window.innerWidth;
  const vh = stage.clientHeight;
  if (vw < 50 || vh < 50) return false; // no real viewport yet (hidden tab): the resize handler builds once there is one
  const mobile = vw < 760 && vh > vw;
  // a weak device or a visitor saving data gets a column fewer: larger pieces, on the same animation
  const net = navigator.connection;
  const weak = navigator.hardwareConcurrency <= 4 || navigator.deviceMemory <= 4 || (net && net.saveData);
  // few, large jigsaw pieces (each one is a canvas and a moving layer: ~160 of them made the first load heavy):
  // 6 across on a laptop, 4 on a phone; the rows follow the screen's shape so each piece is near square
  const cols = mobile ? (weak ? 3 : 4) : (weak ? 5 : 6);
  const pw = Math.ceil(vw / cols);
  const rows = Math.max(3, Math.min(mobile ? 7 : 5, Math.round(vh / pw)));
  const ph = Math.ceil(vh / rows);
  const W = pw * cols;
  const H = ph * rows;
  boardEl.style.width = W + 'px';
  boardEl.style.height = H + 'px';

  // master artwork: laid out in the visible part of the board, below the top bar
  // measured as it stands at the top of the page: the bar is slimmer while scrolled, and this can run on a reload part way down
  const bar = $('.topbar'), barStyle = getComputedStyle(bar);
  const topH = Math.max(...[...bar.children].map((el) => el.offsetHeight))
    + parseFloat(barStyle.getPropertyValue('--bar-top')) + parseFloat(barStyle.getPropertyValue('--bar-bottom'));
  const ox = (W - vw) / 2, oy = (H - vh) / 2 + topH;
  const master = document.createElement('canvas');
  master.width = Math.round(W * DPR);
  master.height = Math.round(H * DPR);
  const mctx = master.getContext('2d');
  mctx.scale(DPR, DPR);
  mctx.fillStyle = PAL.bg;
  mctx.fillRect(0, 0, W, H);
  // carry the artwork's grid on under the top bar so the two areas meet without a seam: one line per piece edge
  mctx.strokeStyle = PAL.grid;
  mctx.lineWidth = 1;
  mctx.beginPath();
  for (let x = pw; x < W; x += pw) { mctx.moveTo(x, 0); mctx.lineTo(x, oy); }
  for (let y = ph; y < oy; y += ph) { mctx.moveTo(0, y); mctx.lineTo(W, y); }
  mctx.stroke();
  mctx.translate(ox, oy);
  const layout = drawArt(mctx, vw, vh - topH, mobile, { pw, ph, ox, oy });
  for (const pt of [layout.key, layout.cta, ...layout.chips]) { pt.x += ox; pt.y += oy; }
  // the same artwork without seams, laid over the pieces and wiped in behind the final light sweep
  boardEl.querySelector('.seamless')?.remove();
  master.className = 'seamless';
  master.style.width = W + 'px';
  master.style.height = H + 'px';
  boardEl.insertBefore(master, boardEl.querySelector('.sheen'));

  // the missing piece: the one carrying the heart of the X mark
  const keyR = Math.min(rows - 1, Math.floor(layout.key.y / ph));
  const keyC = Math.min(cols - 1, Math.floor(layout.key.x / pw));
  // which cells carry part of the picture (words, the mark, a shape): a cell that's only the dark background and its
  // faint grid would fly about as a blank tile, so it isn't a piece; it's drawn straight onto the board (drawGhost)
  const hasArt = (() => {
    const S = 0.5, probe = document.createElement('canvas');
    probe.width = Math.ceil(W * S); probe.height = Math.ceil(H * S);
    const pc = probe.getContext('2d', { willReadFrequently: true });
    pc.drawImage(master, 0, 0, probe.width, probe.height);
    const px = pc.getImageData(0, 0, probe.width, probe.height).data;
    const bg = [12, 12, 13]; // PAL.bg
    return (r, c) => {
      const x0 = Math.floor(c * pw * S), x1 = Math.min(probe.width, Math.floor((c + 1) * pw * S));
      const y0 = Math.floor(r * ph * S), y1 = Math.min(probe.height, Math.floor((r + 1) * ph * S));
      let ink = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = (y * probe.width + x) * 4;
          // clearly more than the background, its grid lines and the soft lime glow
          if (Math.max(Math.abs(px[i] - bg[0]), Math.abs(px[i + 1] - bg[1]), Math.abs(px[i + 2] - bg[2])) > 70) ink++;
        }
      }
      return ink / (((x1 - x0) * (y1 - y0)) / 4 || 1) > 0.006;
    };
  })();
  // every piece is a real jigsaw piece: each inner edge gets a tab on one side and the matching cut on the other
  const R = rng(11);
  const hE = Array.from({ length: rows - 1 }, () => Array.from({ length: cols }, () => (R() > 0.5 ? 1 : -1))); // bottom edge of (r, c)
  const vE = Array.from({ length: rows }, () => Array.from({ length: cols - 1 }, () => (R() > 0.5 ? 1 : -1))); // right edge of (r, c)
  const size = Math.min(pw, ph);
  const pad = Math.ceil(size * TAB_DEPTH + 4); // room for a tab

  // a cell with nothing of the picture on it gets a faint mark of the brand (a lime four-point star and a small one
  // beside it), drawn into the picture itself, so no piece is a plain dark tile and the finished picture keeps them
  mctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  mctx.fillStyle = 'rgba(215,255,0,.16)';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if ((r === keyR && c === keyC) || hasArt(r, c)) continue;
      const cx = (c + 0.5 + (R() - 0.5) * 0.3) * pw, cy = (r + 0.5 + (R() - 0.5) * 0.3) * ph;
      sparkle(mctx, cx, cy, size * 0.13);
      sparkle(mctx, cx + size * (R() > 0.5 ? 0.2 : -0.2), cy - size * 0.17, size * 0.05);
    }
  }
  const blanks = []; // (every cell is a piece now)

  const pieces = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const e = {
        t: r === 0 ? 0 : -hE[r - 1][c],
        b: r === rows - 1 ? 0 : hE[r][c],
        l: c === 0 ? 0 : -vE[r][c - 1],
        r: c === cols - 1 ? 0 : vE[r][c],
      };
      const ppad = pad; // room for its tabs and its shadow
      const cw = pw + ppad * 2, ch = ph + ppad * 2;
      const cv = document.createElement('canvas');
      cv.width = Math.round(cw * DPR);
      cv.height = Math.round(ch * DPR);
      cv.style.width = cw + 'px';
      cv.style.height = ch + 'px';
      const g = cv.getContext('2d');
      g.scale(DPR, DPR);
      g.translate(ppad, ppad);

      g.beginPath();
      piecePath(g, 0, 0, pw, ph, e, size);
      // the drop shadow is baked in once here; a CSS drop-shadow on 96 moving, bobbing pieces
      // made the browser re-filter every piece on every frame
      g.save();
      g.shadowColor = 'rgba(0,0,0,.5)';
      g.shadowBlur = Math.min(14, ppad * 0.6);
      g.shadowOffsetY = Math.min(7, ppad * 0.28);
      g.fillStyle = PAL.bg;
      g.fill();
      g.restore();
      g.save();
      g.clip();
      g.drawImage(master, 0, 0, master.width, master.height, -c * pw, -r * ph, W, H);
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(255,255,255,.13)';
      g.stroke();
      g.restore();
      g.lineWidth = 1.1;
      g.strokeStyle = 'rgba(0,0,0,.9)';
      g.stroke();

      const el = document.createElement('div');
      el.className = 'piece';
      el.style.left = c * pw - ppad + 'px';
      el.style.top = r * ph - ppad + 'px';
      const inner = document.createElement('div');
      inner.className = 'inner';
      inner.style.setProperty('--d', (-R() * 3.2).toFixed(2) + 's');
      inner.append(cv);
      el.appendChild(inner);
      piecesEl.appendChild(el);
      pieces.push({ el, r, c, e, hx: (c + 0.5) * pw - W / 2, hy: (r + 0.5) * ph - H / 2 });
    }
  }

  const key = pieces.find((p) => p.r === keyR && p.c === keyC);
  key.el.classList.add('key');
  const hole = drawHole(key, pw, ph, pad, size);

  drawGhost(W, H, pw, ph, pad, size, pieces, blanks, master);
  placeCta(layout.cta, W);
  placeChipLinks(layout.chips);
  placeIconShine(layout.key, layout.icon);

  if (REDUCED) {
    gsap.set([ctaEl, chipLinksEl, '.icon-shine'].filter(Boolean), { autoAlpha: 1 });
    gsap.set(master, { '--wipe': '165%', visibility: 'visible' });
    master.classList.add('clean');
    gsap.set('.intro', { autoAlpha: 0 });
    stage.classList.add('calm');
    return;
  }

  gctx = gsap.context(() => buildTimeline(pieces, key, hole, { vw, vh, W, H, pw, ph, mobile }));
}

function drawHole(key, pw, ph, pad, size) {
  const wrap = document.createElement('div');
  wrap.className = 'hole';
  wrap.style.left = key.c * pw - pad + 'px';
  wrap.style.top = key.r * ph - pad + 'px';
  const cw = pw + pad * 2, ch = ph + pad * 2;
  const cv = document.createElement('canvas');
  cv.width = Math.round(cw * DPR);
  cv.height = Math.round(ch * DPR);
  cv.style.width = cw + 'px';
  cv.style.height = ch + 'px';
  const g = cv.getContext('2d');
  g.scale(DPR, DPR);
  g.translate(pad, pad);
  g.beginPath();
  piecePath(g, 0, 0, pw, ph, key.e, size);
  g.fillStyle = 'rgba(215,255,0,.10)';
  g.fill();
  g.shadowColor = LIME;
  g.shadowBlur = 12;
  g.lineWidth = 2;
  g.strokeStyle = LIME;
  g.stroke();
  wrap.appendChild(cv);
  piecesEl.prepend(wrap);
  return wrap;
}

function drawGhost(W, H, pw, ph, pad, size, pieces, blanks = [], master = null) {
  ghostEl.width = Math.round((W + pad * 2) * DPR);
  ghostEl.height = Math.round((H + pad * 2) * DPR);
  ghostEl.style.width = W + pad * 2 + 'px';
  ghostEl.style.height = H + pad * 2 + 'px';
  ghostEl.style.left = -pad + 'px';
  ghostEl.style.top = -pad + 'px';
  const g = ghostEl.getContext('2d');
  g.scale(DPR, DPR);
  g.translate(pad, pad);

  g.fillStyle = PAL.ghostFill;
  g.fillRect(0, 0, W, H);
  // the cells with nothing on them (no piece): already in place, straight from the picture
  if (master) for (const b of blanks) g.drawImage(master, b.c * pw * DPR, b.r * ph * DPR, pw * DPR, ph * DPR, b.c * pw, b.r * ph, pw, ph);
  g.setLineDash([3, 6]);
  g.strokeStyle = PAL.ghostLine;
  g.lineWidth = 1;
  for (const p of pieces) {
    g.beginPath();
    piecePath(g, p.c * pw, p.r * ph, pw, ph, p.e, size);
    g.stroke();
  }
  g.setLineDash([]);
  g.strokeStyle = PAL.ghostEdge;
  g.lineWidth = 1.5;
  g.strokeRect(0, 0, W, H);
  // corner ticks
  g.lineWidth = 3;
  g.strokeStyle = PAL.ghostTick;
  const k = Math.min(W, H) * 0.05;
  g.beginPath();
  for (const [x, y, sx, sy] of [[0, 0, 1, 1], [W, 0, -1, 1], [0, H, 1, -1], [W, H, -1, -1]]) {
    g.moveTo(x + sx * k, y); g.lineTo(x, y); g.lineTo(x, y + sy * k);
  }
  g.stroke();
}

// a light that keeps gliding over the big icon tile once the picture is whole, clipped to the tile's rounded square
function placeIconShine(at, size) {
  let el = boardEl.querySelector('.icon-shine');
  if (!el) {
    el = document.createElement('div');
    el.className = 'icon-shine';
    el.setAttribute('aria-hidden', 'true');
    boardEl.insertBefore(el, sheenEl);
  }
  el.style.left = at.x + 'px';
  el.style.top = at.y + 'px';
  el.style.width = el.style.height = size + 'px';
}

function placeCta(cta, W) {
  ctaEl.style.fontSize = Math.max(13, cta.size) + 'px';
  ctaEl.style.top = cta.y + 'px';
  if (cta.align === 'right') {
    ctaEl.style.right = W - cta.x + 'px';
    ctaEl.style.left = '';
    gsap.set(ctaEl, { xPercent: 0 });
  } else if (cta.align === 'left') {
    ctaEl.style.left = cta.x + 'px';
    ctaEl.style.right = '';
    gsap.set(ctaEl, { xPercent: 0 });
  } else {
    ctaEl.style.left = cta.x + 'px';
    ctaEl.style.right = '';
    gsap.set(ctaEl, { xPercent: -50 });
  }
}

// the service chips are part of the artwork: an invisible link sits on each one, opening the work of that kind.
// Phones draw no chips, so the links stay hidden there.
function placeChipLinks(rects) {
  if (!chipLinksEl) return;
  const links = [...chipLinksEl.querySelectorAll('a')];
  chipLinksEl.hidden = !rects.length;
  links.forEach((a, i) => {
    const r = rects[i];
    a.hidden = !r;
    if (!r) return;
    Object.assign(a.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
  });
}

/* ---------- scroll timeline ---------- */
function buildTimeline(pieces, key, hole, { vw, vh, W, H, pw, ph, mobile }) {
  const R = rng(42);
  const halfW = vw / 2, halfH = vh / 2;

  // S0: dumped around the empty board, clear of the intro's words and buttons (relative to the stage's centre)
  const ir = $('.intro').getBoundingClientRect(), sr = stage.getBoundingClientRect();
  const gap = pw * 0.3;
  const clear = {
    l: ir.left - (sr.left + halfW) - gap, r: ir.right - (sr.left + halfW) + gap,
    t: ir.top - (sr.top + halfH) - gap, b: ir.bottom - (sr.top + halfH) + gap,
  };
  for (const p of pieces) {
    let x, y, tries = 0;
    do {
      x = (R() * 2 - 1) * halfW * 0.9;
      y = (R() * 2 - 1) * halfH * 0.78;
    } while (x > clear.l && x < clear.r && y > clear.t && y < clear.b && ++tries < 60);
    const rot = (R() * 2 - 1) * 55;
    p.s0 = { x: x - p.hx, y: y - p.hy, rotation: rot, scale: (mobile ? 0.5 : 0.42) + R() * 0.16 };
    p.ax = x; // absolute start position, relative to the screen centre
    p.ay = y;
    // its place in the tornado
    p.th = R() * Math.PI * 2; // starting angle around the funnel
    p.hh = R() * 2 - 1; // -1 top (wide) … 1 bottom (narrow)
    p.spin = (R() * 2 - 1) * 260; // own tumbling
  }

  // timing: the tornado picks everything up, then drops the pieces into place from the edges inwards;
  // the key piece is the last one out of the storm
  const STORM_START = 0.6;
  const ASM_START = 2.1, ASM_SPAN = 2.5, ASM_DUR = 1.1; // .hero's height in styles.css is sized to this timeline
  const KEY_OUT = ASM_START + ASM_SPAN, KEY_HOVER = 1.4;
  const STORM_END = KEY_OUT;
  const CAPTION = KEY_OUT + KEY_HOVER + 0.2;
  const KEY_SNAP = CAPTION + 1.2, KEY_DUR = 0.55;
  const done = KEY_SNAP + KEY_DUR;
  heroDone = done;
  heroFx = {}; // forget the last applied states so the first frame sets them

  const others = pieces.filter((p) => p !== key);
  others
    .sort((p, q) => Math.hypot(q.hx, q.hy * 1.3) - Math.hypot(p.hx, p.hy * 1.3))
    .forEach((p, k) => {
      p.t3 = ASM_START + (k / others.length) * ASM_SPAN;
    });
  key.t3 = KEY_OUT;
  snapAt = done - 0.05; // the moment the key piece lands
  lastT = Infinity; // the first frame only records the time, so a rebuild mid-page never fires the snap sound

  // S1: a tornado. Pieces orbit a funnel (wide on top, narrow at the bottom) that sways as it turns;
  // pieces on the near side of the orbit are bigger and drawn on top.
  const SPAN = STORM_END - STORM_START;
  const SPIN = SPAN / 2.3; // keeps the turning speed independent of how long the storm lasts
  const funnelTop = Math.min(vw * (mobile ? 0.42 : 0.3), vh * 0.5);
  const funnelBottom = funnelTop * 0.1;
  const funnelH = vh * (mobile ? 0.34 : 0.36);
  const vortex = (p, t) => {
    const low = (p.hh + 1) / 2; // 0 top … 1 bottom
    const r = funnelBottom + (funnelTop - funnelBottom) * (1 - low) ** 1.25;
    const th = p.th + t * SPIN * Math.PI * 2 * (1.6 + low * 1.4); // the narrow end spins faster
    const sway = Math.sin(t * SPIN * Math.PI * 2.4 + low * 2.6) * funnelTop * 0.16;
    const depth = (Math.sin(th) + 1) / 2; // 0 back … 1 front
    return {
      x: sway + r * Math.cos(th),
      y: p.hh * funnelH + r * Math.sin(th) * 0.24,
      rotation: (th * 180) / Math.PI * 0.35 + p.spin * t * SPIN,
      scale: (0.3 + 0.36 * depth) * (0.8 + 0.35 * (1 - low)) * (mobile ? 1.15 : 1),
      depth,
    };
  };
  // the state of a piece t of the way through the storm, eased in from where it lay
  const stormState = (p, t) => {
    const v = vortex(p, t);
    const e = Math.min(1, (t * SPAN) / 0.65);
    const k = e * e * (3 - 2 * e);
    return {
      x: p.ax + (v.x - p.ax) * k - p.hx,
      y: p.ay + (v.y - p.ay) * k - p.hy,
      rotation: p.s0.rotation + (v.rotation - p.s0.rotation) * k,
      scale: p.s0.scale + (v.scale - p.s0.scale) * k,
      zIndex: 10 + Math.round(v.depth * 6 * k) * 10, // a few depth bands, so the stacking order isn't re-sorted every frame
    };
  };
  const stormT = (time) => (time - STORM_START) / SPAN;
  for (const p of pieces) p.s1 = stormState(p, stormT(p.t3)); // where each piece is when it leaves the storm

  pieces.forEach((p) => gsap.set(p.el, p.s0));
  heroPhysics = createHeroPhysics(pieces, { vw, vh, pw, ph });
  heroPhysics.setEnabled(true);
  gsap.set(boardEl, { '--glow': 0 });
  gsap.set(hole, { autoAlpha: 0 });

  const tl = gsap.timeline({
    defaults: { ease: 'power2.inOut' },
    // runs on every rendered frame of the smoothed (scrubbed) timeline, so it reads the time actually on screen
    onUpdate: () => onHeroFrame(tl),
    scrollTrigger: {
      trigger: '.hero',
      start: 'top top',
      end: 'bottom bottom',
      scrub: 0.7,
    },
  });

  heroTl = tl;

  // 1 · the tornado
  tl.to('.intro', { autoAlpha: 0, y: -40, scale: 0.96, duration: 0.6, ease: 'power1.in' }, STORM_START);
  tl.to(ghostEl, { opacity: 0.35, duration: 1 }, STORM_START + 0.2);

  // wind streaks: broken elliptical arcs spinning around the same funnel, thinning out as it empties
  const windEl = $('.wind');
  windEl.width = Math.round(vw * DPR);
  windEl.height = Math.round(vh * DPR);
  const wctx = windEl.getContext('2d');
  const drawWind = (t, alpha) => {
    wctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    wctx.clearRect(0, 0, vw, vh);
    if (alpha <= 0.01) return;
    for (let i = 0; i < 18; i++) {
      const low = i / 17;
      const r = funnelBottom + (funnelTop - funnelBottom) * (1 - low) ** 1.25;
      const sway = Math.sin(t * SPIN * Math.PI * 2.4 + low * 2.6) * funnelTop * 0.16;
      const a0 = i * 1.7 + t * SPIN * Math.PI * 2 * (1.6 + low * 1.4);
      const cx = vw / 2 + sway, cy = vh / 2 + (low * 2 - 1) * funnelH;
      wctx.beginPath();
      wctx.ellipse(cx, cy, r * 1.08, r * 0.26, 0, a0, a0 + 2.2);
      wctx.strokeStyle = `rgba(${PAL.windA},${(0.24 * alpha).toFixed(3)})`;
      wctx.lineWidth = 1.4;
      wctx.stroke();
      wctx.beginPath();
      wctx.ellipse(cx, cy, r * 0.9, r * 0.2, 0, a0 + 3.3, a0 + 4.7);
      wctx.strokeStyle = `rgba(${PAL.windB},${(0.12 * alpha).toFixed(3)})`;
      wctx.lineWidth = 1;
      wctx.stroke();
    }
  };

  const storm = { t: 0 };
  tl.to(storm, {
    t: 1,
    duration: SPAN,
    ease: 'none',
    onUpdate: () => {
      const now = tl.time();
      let inStorm = 0;
      for (const p of pieces) {
        if (now >= p.t3) continue; // already on its way into the picture
        gsap.set(p.el, stormState(p, storm.t));
        inStorm++;
      }
      drawWind(storm.t, Math.min(1, (storm.t * SPAN) / 0.6) * Math.min(1, (inStorm / pieces.length) * 1.6));
    },
  }, STORM_START);

  // 2 · assemble — every piece drops out of the storm into its place, edges first; one stays out
  tl.to(ghostEl, { opacity: 1, duration: 0.6 }, ASM_START);
  others.forEach((p) => tl.fromTo(p.el, p.s1, { x: 0, y: 0, rotation: 0, scale: 1, zIndex: 1, duration: ASM_DUR, ease: 'power3.inOut', immediateRender: false }, p.t3));

  // 3 · the missing piece leaves the storm last and hovers beside its hole …
  // (the pieces are large now: a gentle lift, so the hovering piece stays on screen)
  const hover = mobile ? { x: 0, y: -ph * 0.85, scale: 1.2 } : { x: pw * 0.75, y: -ph * 0.45, scale: 1.25 };
  tl.fromTo(key.el, key.s1, { ...hover, rotation: -10, zIndex: 5, duration: KEY_HOVER, ease: 'power3.inOut', immediateRender: false }, KEY_OUT);
  tl.to(hole, { autoAlpha: 1, duration: 0.4 }, KEY_OUT + 0.6);
  tl.fromTo('.key-caption', { autoAlpha: 0, y: 16 }, { autoAlpha: 1, y: 0, duration: 0.4 }, CAPTION);
  tl.to(key.el, { y: hover.y - ph * 0.12, rotation: -5, duration: 1.2, ease: 'sine.inOut' }, CAPTION);

  // … and snaps in
  tl.to('.key-caption', { autoAlpha: 0, y: -10, duration: 0.3 }, KEY_SNAP);
  tl.to(key.el, { x: 0, y: 0, rotation: 0, scale: 1, duration: KEY_DUR, ease: 'power3.in' }, KEY_SNAP);
  tl.to(hole, { autoAlpha: 0, duration: 0.15 }, done - 0.1);

  // 4 · complete
  tl.to(boardEl, { '--glow': 1, duration: 0.25, ease: 'power1.out' }, done);
  tl.fromTo('.sheen span', { xPercent: -150 }, { xPercent: 420, duration: 0.9, ease: 'none' }, done);
  // the seams vanish right behind the light: the wipe edge follows the sheen's centre across the board
  tl.fromTo('.seamless', { '--wipe': '-35%' }, { '--wipe': '165%', duration: 0.9, ease: 'none' }, done);
  tl.to(boardEl, { '--glow': 0.35, duration: 0.6 }, done + 0.3);
  tl.fromTo(ctaEl, { autoAlpha: 0, y: 18 }, { autoAlpha: 1, y: 0, duration: 0.4, ease: 'power2.out' }, done + 0.25);
  if (chipLinksEl) tl.fromTo(chipLinksEl, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, done + 0.25);
  tl.fromTo('.icon-shine', { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.3 }, done + 0.6); // starts once the sweep has passed
  tl.to({}, { duration: 0.5 }, done + 0.6); // a short hold so the finished picture and its buttons settle before the next section
}

// per rendered frame of the hero timeline: the snap sound and the pieces' idle bobbing
function onHeroFrame(tl) {
  const t = tl.time();
  if (lastT < snapAt && t >= snapAt) playClick(); // only when scrolling forward past the snap
  lastT = t;
  if (heroPhysics) heroPhysics.setEnabled(t < 0.3); // the pieces are toys only until the storm comes

  // Expensive layers are only switched on while they're needed; each is touched only when its state changes.
  const fx = (key, value, applyFx) => { if (heroFx[key] !== value) { heroFx[key] = value; applyFx(value); } };
  fx('calm', t >= 0.6, (on) => stage.classList.toggle('calm', on)); // the bobbing stops once the storm takes the pieces
  fx('sheen', t >= heroDone - 0.02 && t <= heroDone + 0.95, (on) => { sheenEl.style.visibility = on ? 'visible' : 'hidden'; });
  fx('seam', t < heroDone - 0.02 ? 'off' : t > heroDone + 0.92 ? 'clean' : 'wipe', (state) => {
    const el = boardEl.querySelector('.seamless');
    if (!el) return;
    el.style.visibility = state === 'off' ? 'hidden' : 'visible';
    el.classList.toggle('clean', state === 'clean'); // fully revealed: drop the mask
  });
}

/* ---------- playing with the scattered pieces (before the first scroll) ---------- */
// While the hero is at rest the dumped pieces can be dragged and thrown, and they shove each other on contact.
// The tornado later picks every piece up from wherever it ended: stormState() reads p.ax / p.ay / p.s0.rotation.
let heroPhysics = null;

function createHeroPhysics(pieces, { vw, vh, pw, ph = pw }) {
  const halfW = vw / 2, halfH = vh / 2;
  // each piece's outline as drawn (a rectangle, or the jigsaw shape of the missing piece and its neighbours)
  const outline = (e) => { const path = new Path2D(); piecePath(path, 0, 0, pw, ph, e, Math.min(pw, ph)); return path; };
  const bodies = pieces.map((p) => ({ p, vx: 0, vy: 0, w: 0, r: ((pw + ph) / 2) * p.s0.scale * 0.52, awake: false, path: outline(p.e) }));
  const hitCtx = document.createElement('canvas').getContext('2d');
  // is a point (stage-centre coords) on this piece's actual shape? undo its move, turn and scale, then test the outline
  const hits = (b, m) => {
    const a = (-b.p.s0.rotation * Math.PI) / 180;
    const dx = m.x - b.p.ax, dy = m.y - b.p.ay, s = b.p.s0.scale;
    return hitCtx.isPointInPath(b.path, (dx * Math.cos(a) - dy * Math.sin(a)) / s + pw / 2, (dx * Math.sin(a) + dy * Math.cos(a)) / s + ph / 2);
  };
  const byEl = new Map(bodies.map((b) => [b.p.el, b]));
  let drag = null;
  let enabled = false;

  const keepInside = (b, bounce) => {
    const xr = halfW - b.r, yr = halfH - b.r;
    if (b.p.ax < -xr) { b.p.ax = -xr; b.vx = Math.abs(b.vx) * bounce; }
    if (b.p.ax > xr) { b.p.ax = xr; b.vx = -Math.abs(b.vx) * bounce; }
    if (b.p.ay < -yr) { b.p.ay = -yr; b.vy = Math.abs(b.vy) * bounce; }
    if (b.p.ay > yr) { b.p.ay = yr; b.vy = -Math.abs(b.vy) * bounce; }
  };

  // push overlapping pairs apart; the piece being dragged never yields
  const solveContacts = (impulse) => {
    const held = drag && drag.b;
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i];
      for (let j = i + 1; j < bodies.length; j++) {
        const c = bodies[j];
        if (impulse && !a.awake && !c.awake && held !== a && held !== c) continue;
        const dx = c.p.ax - a.p.ax, dy = c.p.ay - a.p.ay;
        const min = a.r + c.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 0.01;
        const nx = dx / d, ny = dy / d, overlap = min - d;
        const sa = held === a ? 0 : held === c ? 1 : 0.5;
        const sc = held === c ? 0 : held === a ? 1 : 0.5;
        a.p.ax -= nx * overlap * sa; a.p.ay -= ny * overlap * sa;
        c.p.ax += nx * overlap * sc; c.p.ay += ny * overlap * sc;
        if (!impulse) continue;
        // the shove carries some momentum and a little spin
        const push = overlap * 0.6;
        const spin = (nx * (c.vy - a.vy) - ny * (c.vx - a.vx)) * 0.15 + (Math.random() - 0.5) * push * 0.6;
        if (sa) { a.vx -= nx * push * sa; a.vy -= ny * push * sa; a.w -= spin * sa; a.awake = true; }
        if (sc) { c.vx += nx * push * sc; c.vy += ny * push * sc; c.w += spin * sc; c.awake = true; }
      }
    }
  };

  const render = (b) => gsap.set(b.p.el, { x: b.p.ax - b.p.hx, y: b.p.ay - b.p.hy, rotation: b.p.s0.rotation });

  // settle the random dump first so nothing starts out overlapping (otherwise the first touch would explode)
  for (let it = 0; it < 60; it++) {
    solveContacts(false);
    bodies.forEach((b) => keepInside(b, 0));
  }
  bodies.forEach(render);

  const toLocal = (ev) => {
    const r = stage.getBoundingClientRect();
    return { x: ev.clientX - (r.left + r.width / 2), y: ev.clientY - (r.top + r.height / 2) };
  };
  const onDown = (ev) => {
    if (!enabled) return;
    const m = toLocal(ev);
    // the squares overlap their neighbours' tabs: take the topmost piece whose real shape is under the pointer
    let b = null;
    for (const hit of document.elementsFromPoint(ev.clientX, ev.clientY)) {
      const cand = hit.closest && hit.closest('.piece') && byEl.get(hit.closest('.piece'));
      if (cand && hits(cand, m)) { b = cand; break; }
    }
    if (!b) return;
    ev.preventDefault();
    drag = { b, id: ev.pointerId, ox: b.p.ax - m.x, oy: b.p.ay - m.y, mx: m.x, my: m.y, vx: 0, vy: 0 };
    b.awake = true;
    b.p.el.style.zIndex = 300;
    b.p.el.classList.add('held');
    try { ev.target.setPointerCapture(ev.pointerId); } catch (e) { /* no live pointer (e.g. synthetic events): window listeners still track it */ }
  };
  const onMove = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const m = toLocal(ev);
    drag.vx = m.x - drag.mx;
    drag.vy = m.y - drag.my;
    drag.mx = m.x;
    drag.my = m.y;
  };
  const release = () => {
    if (!drag) return;
    const b = drag.b;
    // throw it with the pointer's last motion
    b.vx = drag.vx * 0.8;
    b.vy = drag.vy * 0.8;
    b.w += drag.vx * 0.2;
    b.p.el.classList.remove('held');
    drag = null;
    setTimeout(() => { if (!drag || drag.b !== b) b.p.el.style.zIndex = ''; }, 700);
  };
  const onUp = (ev) => { if (drag && ev.pointerId === drag.id) release(); };

  const tick = () => {
    if (!enabled) return;
    if (drag) {
      const b = drag.b;
      const nx = drag.mx + drag.ox, ny = drag.my + drag.oy;
      b.vx = nx - b.p.ax;
      b.vy = ny - b.p.ay;
      b.p.ax = nx;
      b.p.ay = ny;
      b.p.s0.rotation += Math.max(-6, Math.min(6, drag.vx * 0.25)); // it swings as you pull it
      drag.vx *= 0.6; drag.vy *= 0.6; // the pointer stopped → the throw dies down
      keepInside(b, 0);
    }
    for (const b of bodies) {
      if (!b.awake || (drag && drag.b === b)) continue;
      b.p.ax += b.vx;
      b.p.ay += b.vy;
      b.p.s0.rotation += b.w;
      b.vx *= 0.9; b.vy *= 0.9; b.w *= 0.88;
      keepInside(b, 0.55);
    }
    solveContacts(true);
    for (const b of bodies) {
      if (!b.awake && !(drag && drag.b === b)) continue;
      render(b);
      if (!(drag && drag.b === b) && Math.abs(b.vx) + Math.abs(b.vy) + Math.abs(b.w) < 0.03) b.awake = false;
    }
  };

  piecesEl.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  gsap.ticker.add(tick);

  return {
    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      if (!on) release();
      boardEl.classList.toggle('playable', on);
    },
    stop() {
      this.setEnabled(false);
      piecesEl.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      gsap.ticker.remove(tick);
    },
  };
}

/* ---------- sound ---------- */
// Browsers only allow audio after a click/tap/key, so the context is unlocked on the first one.
let audio = null;
let snapAt = Infinity;
let lastT = 0;

function unlockAudio() {
  if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
  if (audio.state === 'suspended') audio.resume();
}
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, unlockAudio, { passive: true }));

function snapNoise(at, gain, freq, len) {
  const n = Math.floor(audio.sampleRate * len);
  const buf = audio.createBuffer(1, n, audio.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 4;
  const src = audio.createBufferSource();
  src.buffer = buf;
  const bp = audio.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = freq;
  bp.Q.value = 1.4;
  const g = audio.createGain();
  g.gain.value = gain;
  src.connect(bp).connect(g).connect(audio.destination);
  src.start(at);
}

// a puzzle piece pressed home: a bright double snap over a short low knock
function playClick() {
  if (!audio || audio.state !== 'running') return; // silent until the first click/tap unlocks audio
  const t = audio.currentTime + 0.005;
  snapNoise(t, 1.1, 2600, 0.045);
  snapNoise(t + 0.028, 0.55, 3400, 0.03);
  const osc = audio.createOscillator();
  const g = audio.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(200, t);
  osc.frequency.exponentialRampToValueAtTime(70, t + 0.1);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(0.6, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
  osc.connect(g).connect(audio.destination);
  osc.start(t);
  osc.stop(t + 0.15);
}


/* ---------- boot ---------- */async function init() {
  await Promise.all([
    document.fonts.load('900 40px Alexandria', 'نركّب قصّة'),
    document.fonts.load('300 20px Alexandria', 'وكالة تسويق'),
    document.fonts.load('400 20px Alexandria', 'تصوير'),
    document.fonts.load('600 20px Alexandria', 'قسمك'),
    document.fonts.load('900 40px Alexandria', 'We are the missing piece'),
    document.fonts.load('300 20px Alexandria', 'A strategic partner'),
    document.fonts.load('900 20px "Agera Gothic"', 'PUZZLEX'),
    document.fonts.load('400 20px "Agera Gothic"', 'MEDIA'),
    document.fonts.load('700 20px "Agera Gothic"', 'WWW'),
  ]).catch(() => {});
  images = { icon: await loadImage(ROOT + 'assets/icon.svg'), logo: await loadImage(ROOT + 'assets/logo.png?v=3').catch(() => null) };
  build();
  ScrollTrigger.refresh();

  let lastW = window.innerWidth, lastH = window.innerHeight, timer;
  window.addEventListener('resize', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const w = window.innerWidth, h = window.innerHeight;
      if (w === lastW && Math.abs(h - lastH) < 140) return; // ignore mobile URL-bar jumps
      lastW = w; lastH = h;
      build();
      ScrollTrigger.refresh();
    }, 200);
  });
}

if (stage) init(); // the hero exists on the home page only; other pages use the shared helpers above