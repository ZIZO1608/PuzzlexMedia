/* PuzzleX — the portfolio, the way Behance shows one. On the work page a card opens its project over the grid:
   the project's own page is fetched and its content dropped into the overlay (one renderer for both: lib/blocks.js
   on the server), the address changes so it can be shared, and Back or Esc closes it where the visitor was. On a
   project's own page the same content is simply there. Either way this file makes its parts work: the photo set's
   slides and full screen, the 3D models (the viewer is only fetched when a model comes near), PDFs on a desktop,
   one sound at a time, sharing, and the jump to the details.
   Uses REDUCED, EN, T, ROOT from main.js and scrollToEl from scroll.js. */

(function initPortfolio() {
  const root = document.documentElement;
  const desktop = () => matchMedia('(hover: hover) and (min-width: 721px)').matches;

  /* ---------- the 3D viewer: about 1 MB, so only once a model is near ---------- */
  let viewer = null;
  const loadViewer = () => (viewer ||= new Promise((resolve, reject) => {
    if (window.customElements && customElements.get('model-viewer')) return resolve();
    const s = document.createElement('script');
    s.src = `${ROOT}assets/vendor/model-viewer.min.js?v=410`;
    s.onload = () => customElements.whenDefined('model-viewer').then(resolve);
    s.onerror = () => { viewer = null; reject(new Error('model-viewer')); };
    document.head.append(s);
  }));
  function showModel(box) {
    if (box.dataset.ready) return;
    box.dataset.ready = '1';
    loadViewer().then(() => {
      const mv = document.createElement('model-viewer');
      mv.setAttribute('src', box.dataset.pfModel);
      mv.setAttribute('camera-controls', '');
      mv.setAttribute('touch-action', 'pan-y');
      mv.setAttribute('shadow-intensity', '1');
      mv.setAttribute('interaction-prompt', 'none');
      mv.setAttribute('alt', box.getAttribute('aria-label') || '3D');
      if (!REDUCED && !('still' in box.dataset)) mv.setAttribute('auto-rotate', '');
      const poster = box.querySelector('.pf-model-poster');
      if (poster) mv.setAttribute('poster', poster.getAttribute('src'));
      mv.addEventListener('load', () => box.classList.add('is-live'), { once: true });
      mv.addEventListener('error', () => { box.classList.add('is-broken'); box.querySelector('.pf-model-hint').textContent = T('تعذّر عرض المجسم الآن.', 'This model can’t be shown right now.'); }, { once: true });
      box.append(mv);
    }).catch(() => { box.classList.add('is-broken'); });
  }

  /* ---------- a photo set: slides that snap, arrows, thumbnails, a counter and full screen ---------- */
  function photoSet(set) {
    const track = set.querySelector('.pf-lr-track');
    const slides = [...set.querySelectorAll('.pf-lr-slide')];
    const thumbs = [...set.querySelectorAll('.pf-lr-thumb')];
    const count = set.querySelector('.pf-lr-count b');
    const [prev, next] = [set.querySelector('.pf-lr-btn.prev'), set.querySelector('.pf-lr-btn.next')];
    let at = 0;
    const mark = (i) => {
      at = i;
      count.textContent = String(i + 1);
      thumbs.forEach((t, k) => t.toggleAttribute('aria-current', k === i));
      prev.disabled = i === 0;
      next.disabled = i === slides.length - 1;
      const t = thumbs[i];
      if (t) centre(t.parentElement, t);
    };
    // by where things are on screen, which reads the same in Arabic and English (scrollLeft doesn't)
    const centre = (box, el) => {
      const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
      box.scrollBy({ left: r.left + r.width / 2 - (b.left + b.width / 2), behavior: REDUCED ? 'auto' : 'smooth' });
    };
    const go = (i) => {
      i = Math.max(0, Math.min(slides.length - 1, i));
      centre(track, slides[i]);
      mark(i);
    };
    // which slide is in view, whichever way it got there (a swipe, the arrows, the keys)
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting && e.intersectionRatio > 0.6) mark(slides.indexOf(e.target)); });
    }, { root: track, threshold: [0.6] });
    slides.forEach((s) => io.observe(s));
    // slides sit in reading order: in Arabic the next one is to the left
    prev.addEventListener('click', () => go(at - 1));
    next.addEventListener('click', () => go(at + 1));
    thumbs.forEach((t, k) => t.addEventListener('click', () => go(k)));
    track.addEventListener('keydown', (e) => {
      const back = EN ? 'ArrowLeft' : 'ArrowRight', on = EN ? 'ArrowRight' : 'ArrowLeft';
      if (e.key === back || e.key === on) { e.preventDefault(); e.stopPropagation(); go(at + (e.key === on ? 1 : -1)); }
    });
    const stage = set.querySelector('.pf-lr-stage');
    set.querySelector('.pf-lr-full').addEventListener('click', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (stage.requestFullscreen) stage.requestFullscreen().then(() => go(at)).catch(() => {});
    });
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) requestAnimationFrame(() => go(at)); });
    mark(0);
  }

  /* ---------- everything a project's content needs, wherever it is shown ---------- */
  function hydrate(pf, scroller) {
    // the photo sets, the 3D models and the PDFs
    pf.querySelectorAll('[data-pf-lr]').forEach(photoSet);
    const near = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (!e.isIntersecting) return;
      near.unobserve(e.target);
      showModel(e.target);
    }), { root: scroller || null, rootMargin: '400px 0px' });
    pf.querySelectorAll('[data-pf-model]').forEach((box) => near.observe(box));
    if (desktop()) {
      pf.querySelectorAll('[data-pf-pdf]').forEach((fig) => {
        const frame = document.createElement('iframe');
        frame.src = `${fig.dataset.pfPdf}#view=FitH&navpanes=0`;
        frame.title = 'PDF';
        frame.loading = 'lazy';
        fig.prepend(frame);
      });
    }
    // clips that stand in for GIFs stay still for visitors who asked for less motion
    if (REDUCED) pf.querySelectorAll('video.pf-loop').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); v.setAttribute('controls', ''); });
    // one thing with sound at a time; a file that won't load says so instead of sitting broken
    pf.addEventListener('play', (ev) => {
      if (ev.target.muted) return;
      pf.querySelectorAll('video, audio').forEach((m) => { if (m !== ev.target && !m.muted) m.pause(); });
    }, true);
    pf.addEventListener('error', (ev) => {
      if (!ev.target.matches || !ev.target.matches('video, audio')) return;
      const note = document.createElement('p');
      note.className = 'pf-error';
      note.textContent = T('تعذّر تشغيل هذا الملف الآن.', 'This file can’t be played right now.');
      ev.target.replaceWith(note);
    }, true);

    // the rail: to the details below, and sharing the page
    pf.querySelectorAll('[data-pf-info]').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      const info = pf.querySelector('.pf-info');
      if (scroller) info.scrollIntoView({ behavior: REDUCED ? 'auto' : 'smooth', block: 'start' });
      else scrollToEl(info);
    }));
    pf.querySelectorAll('[data-pf-share]').forEach((btn) => btn.addEventListener('click', async () => {
      const url = new URL(`project.html?id=${encodeURIComponent(pf.dataset.id)}`, location.href).href;
      const title = (pf.querySelector('.pf-title') || {}).textContent || document.title;
      const label = btn.querySelector('span');
      if (navigator.share && matchMedia('(pointer: coarse)').matches) { navigator.share({ title, url }).catch(() => {}); return; }
      try {
        await navigator.clipboard.writeText(url);
        const was = label.textContent;
        label.textContent = T('تم نسخ الرابط', 'Link copied');
        btn.classList.add('is-done');
        setTimeout(() => { label.textContent = was; btn.classList.remove('is-done'); }, 2200);
      } catch (err) { window.prompt(T('انسخ الرابط:', 'Copy the link:'), url); }
    }));
  }

  // a project's own page: already drawn by the server
  document.querySelectorAll('.pf-page [data-pf]').forEach((pf) => hydrate(pf, null));

  /* ---------- the work page: a project opens over the grid ---------- */
  const grid = document.querySelector('.work-grid');
  if (!grid) return;

  const modal = document.createElement('div');
  modal.className = 'pf-modal';
  modal.hidden = true;
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  const chevron = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  modal.innerHTML = `<div class="pf-modal-scroll" data-lenis-prevent>
      <div class="pf-modal-body"></div>
    </div>
    <button class="pf-modal-close" type="button" aria-label="${T('إغلاق', 'Close')}">${chevron('M6 6l12 12M18 6L6 18')}</button>
    <button class="pf-modal-nav prev" type="button" aria-label="${T('المشروع السابق', 'Previous project')}">${chevron(EN ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7')}</button>
    <button class="pf-modal-nav next" type="button" aria-label="${T('المشروع التالي', 'Next project')}">${chevron(EN ? 'M9 5l7 7-7 7' : 'M15 5l-7 7 7 7')}</button>`;
  document.body.append(modal);
  const scroller = modal.querySelector('.pf-modal-scroll');
  const body = modal.querySelector('.pf-modal-body');
  const closeBtn = modal.querySelector('.pf-modal-close');

  const pages = new Map(); // address → the page's HTML (a card the pointer rests on is fetched ahead)
  const fetchPage = (href) => {
    const url = new URL(href, location.href).href;
    if (!pages.has(url)) {
      pages.set(url, fetch(url, { credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); })
        .catch((err) => { pages.delete(url); throw err; }));
    }
    return pages.get(url);
  };
  const baseTitle = document.title;
  let openId = null, depth = 0, returnFocus = null, ticket = 0;

  const list = () => [...grid.querySelectorAll('.work-item:not(.is-hidden) a[data-pf-open]')].map((a) => ({ id: a.dataset.pfOpen, href: a.getAttribute('href') }));
  const step = (d) => {
    const all = list();
    if (all.length < 2) return;
    const i = all.findIndex((x) => x.id === openId);
    const to = all[(i + d + all.length) % all.length];
    open(to.id, to.href);
  };

  async function open(id, href, push = true) {
    if (!modal.hidden && openId === id && !push) return;
    const mine = ++ticket;
    if (modal.hidden) {
      returnFocus = document.activeElement;
      modal.hidden = false;
      root.classList.add('view-lock');
      requestAnimationFrame(() => modal.classList.add('is-open'));
    }
    openId = id;
    if (push) { depth += 1; history.pushState({ pf: id, n: depth }, '', href); }
    const navs = list().length > 1;
    modal.querySelectorAll('.pf-modal-nav').forEach((b) => { b.hidden = !navs; });
    body.innerHTML = '<div class="pf-modal-wait" role="status"><span></span></div>';
    body.querySelector('.pf-modal-wait').setAttribute('aria-label', T('جارٍ فتح المشروع…', 'Opening the project…'));
    let html;
    try { html = await fetchPage(href); } catch (err) { if (mine === ticket) location.href = href; return; }
    if (mine !== ticket) return; // the visitor moved on to another project meanwhile
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const pf = doc.querySelector('[data-pf]');
    if (!pf) { location.href = href; return; }
    document.title = doc.title;
    const node = document.importNode(pf, true);
    body.replaceChildren(node);
    modal.setAttribute('aria-label', (node.querySelector('.pf-title') || {}).textContent || '');
    scroller.scrollTop = 0;
    hydrate(node, scroller);
    closeBtn.focus({ preventScroll: true });
  }

  // the overlay goes; the grid is as it was, with focus back on the card that opened it
  function hide() {
    if (modal.hidden) return;
    ticket++;
    modal.classList.remove('is-open');
    body.querySelectorAll('video, audio').forEach((m) => m.pause());
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setTimeout(() => { if (!modal.classList.contains('is-open')) { modal.hidden = true; body.replaceChildren(); } }, REDUCED ? 0 : 220);
    root.classList.remove('view-lock');
    document.title = baseTitle;
    openId = null;
    depth = 0;
    if (returnFocus && returnFocus.focus) returnFocus.focus({ preventScroll: true });
  }
  const close = () => (depth > 0 ? history.go(-depth) : hide());

  window.addEventListener('popstate', (e) => {
    const st = e.state;
    if (st && st.pf) { depth = st.n || 1; open(st.pf, location.href, false); }
    else hide();
  });

  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[data-pf-open]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (!grid.contains(a) && !modal.contains(a)) return;
    e.preventDefault();
    open(a.dataset.pfOpen, a.getAttribute('href'));
  });
  // a card the pointer rests on is fetched ahead: it opens at once
  grid.addEventListener('pointerover', (e) => {
    const a = e.target.closest && e.target.closest('a[data-pf-open]');
    if (a && e.pointerType === 'mouse') fetchPage(a.getAttribute('href')).catch(() => {});
  });
  closeBtn.addEventListener('click', close);
  modal.querySelector('.pf-modal-nav.prev').addEventListener('click', () => step(-1));
  modal.querySelector('.pf-modal-nav.next').addEventListener('click', () => step(1));
  // a click on the dark space beside the project closes it, as on Behance
  scroller.addEventListener('click', (e) => { if (e.target === scroller || e.target === body) close(); });

  document.addEventListener('keydown', (e) => {
    if (modal.hidden) return;
    if (e.key === 'Escape') { if (!document.fullscreenElement) { e.preventDefault(); close(); } return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || e.target.closest('.pf-lr-track, model-viewer, audio, video');
    if (!typing && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const forward = EN ? e.key === 'ArrowRight' : e.key === 'ArrowLeft';
      step(forward ? 1 : -1);
      return;
    }
    // focus stays inside the overlay while it is open
    if (e.key === 'Tab') {
      const items = [...modal.querySelectorAll('a[href], button:not([disabled]):not([hidden]), [tabindex="0"], audio, video, iframe')].filter((el) => el.offsetParent || el === closeBtn);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
})();
