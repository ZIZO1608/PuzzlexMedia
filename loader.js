/* PuzzleX — loading screen: an almost empty dark screen with the wordmark and a thin lime line that fills as the
   page loads, then a short fade. Shown once per browser tab session.
   It stays light on purpose: the page builds its hero while this is on screen, so the only thing that moves is the
   line (a transform, drawn by the compositor) and the wordmark's soft breathing (opacity, CSS). Nothing is laid
   out again per frame, no text changes, no pieces fly.
   Runs right after its own markup, before the page's other scripts, so it depends on nothing else. */

(function initLoader() {
  const root = document.documentElement;
  const el = document.querySelector('.loader');
  if (!el) return;
  if (!root.classList.contains('is-loading')) { el.remove(); return; }

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const line = el.querySelector('.loader-line i');
  const MIN_MS = reduced ? 0 : 500;  // a glimpse, not a wait: the page is what people came for
  const MAX_MS = 2200;               // never hold the page hostage to a slow resource
  const t0 = performance.now();

  // real progress: fonts, the page's own scripts (deferred, so done by DOMContentLoaded) and the images above the
  // fold; not the window's load event, which also waits for audio and everything else
  let total = 2, done = 0, domReady = false;
  // once everything is in, the screen goes on a timer of its own (the line fills on the frames that are drawn, but
  // a page busy building its hero, or a tab in the background, must not keep the screen up)
  const tick = () => {
    done++;
    if (domReady && done >= total) setTimeout(finish, Math.max(0, MIN_MS - (performance.now() - t0)) + 150);
  };
  document.fonts.ready.then(tick, tick);
  document.addEventListener('DOMContentLoaded', () => {
    // a lazy image far down the page doesn't load until it's scrolled to: waiting for it would always run to MAX_MS
    const imgs = [...document.images].filter((img) => !img.closest('.loader') && img.loading !== 'lazy');
    total += imgs.length;
    domReady = true;
    tick();
    imgs.forEach((img) => {
      if (img.complete) tick();
      else { img.addEventListener('load', tick, { once: true }); img.addEventListener('error', tick, { once: true }); }
    });
  }, { once: true });

  let shown = 0, finished = false;
  const frame = (now) => {
    const elapsed = Math.max(0, now - t0);
    const real = elapsed > MAX_MS ? 1 : done / total;
    const pace = MIN_MS ? Math.min(1, elapsed / MIN_MS) : 1;
    const target = Math.min(real, pace);
    shown += (target - shown) * 0.25;
    if (target === 1 && 1 - shown < 0.01) shown = 1;
    if (line) line.style.transform = `scaleX(${shown.toFixed(3)})`;
    if (shown === 1) { finish(); return; }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  // a tab opened in the background draws no frames: the page still appears on time
  setTimeout(finish, MAX_MS + 400);

  function finish() {
    if (finished) return;
    finished = true;
    try { performance.mark('px-loader-done'); } catch (e) { /* timing only */ }
    if (line) line.style.transform = 'scaleX(1)';
    el.classList.add('is-leaving'); // a short fade
    root.classList.remove('is-loading');
    try { sessionStorage.setItem('puzzlex-loaded', '1'); } catch (e) { /* shows again next page, that's all */ }
    document.dispatchEvent(new CustomEvent('loaderdone'));
    setTimeout(() => el.remove(), reduced ? 200 : 600);
  }
})();
