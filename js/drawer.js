// Bottom drawer for small screens: three snap points (peek, half, full), drag on the header or
// pull down from the top of the content, velocity-aware snapping. On wide screens it does nothing.
const SNAPS = ['peek', 'half', 'full'];

export function createDrawer({ drawer, header, scroller, media = '(max-width: 899px)', onChange }) {
  const mq = matchMedia(media);
  let snap = 'peek';
  let drag = null;
  let heights = { peek: 0, half: 0, full: 0 };

  const tabsH = () => document.querySelector('.tabs')?.getBoundingClientRect().height || 0;

  function measure() {
    const vh = window.innerHeight;
    const top = document.querySelector('.topbar')?.getBoundingClientRect().bottom || 56;
    const full = Math.max(200, vh - tabsH() - top - 8);
    const peek = Math.min(full, header.offsetHeight + 2);
    heights = { peek, half: Math.min(full, Math.max(peek + 120, Math.round(vh * 0.5) - tabsH())), full };
    drawer.style.setProperty('--drawer-h', `${full}px`);
  }

  function visible(s = snap) { return heights[s]; }

  function apply(animate = true) {
    if (!mq.matches) { drawer.style.transform = ''; drawer.dataset.snap = ''; scroller.removeAttribute('inert'); return; }
    drawer.classList.toggle('animating', animate);
    drawer.style.transform = `translateY(${heights.full - visible()}px)`;
    drawer.dataset.snap = snap;
    scroller.toggleAttribute('inert', snap === 'peek');
    onChange?.(snap, visible() + tabsH());
  }

  function set(s, animate = true) {
    if (!SNAPS.includes(s)) return;
    snap = s;
    apply(animate);
  }

  // ---------- dragging ----------
  const now = () => performance.now();
  function start(y) {
    drag = { y0: y, t0: now(), base: heights.full - visible(), last: y, lastT: now(), v: 0, moved: false };
    drawer.classList.remove('animating');
  }
  function move(y) {
    if (!drag) return;
    const dy = y - drag.y0;
    if (Math.abs(dy) > 4) drag.moved = true;
    const t = now();
    drag.v = 0.8 * ((y - drag.last) / Math.max(1, t - drag.lastT)) + 0.2 * drag.v;
    drag.last = y; drag.lastT = t;
    let ty = drag.base + dy;
    const min = 0, max = heights.full - heights.peek;
    if (ty < min) ty = min - Math.sqrt(min - ty) * 2; // rubber band
    if (ty > max) ty = max + Math.sqrt(ty - max) * 2;
    drawer.style.transform = `translateY(${ty}px)`;
  }
  function end() {
    if (!drag) return false;
    const moved = drag.moved;
    if (moved) {
      const m = drawer.style.transform.match(/translateY\((-?[\d.]+)px\)/);
      const shown = heights.full - (m ? +m[1] : 0);
      const v = drag.v; // px/ms, positive = downward
      let target;
      if (Math.abs(v) > 0.45) {
        const order = SNAPS.map((s) => [s, heights[s]]).sort((a, b) => a[1] - b[1]);
        target = v < 0 ? (order.find(([, h]) => h > shown + 8) || order[order.length - 1])[0]
          : ([...order].reverse().find(([, h]) => h < shown - 8) || order[0])[0];
      } else {
        target = SNAPS.reduce((best, s) => (Math.abs(heights[s] - shown) < Math.abs(heights[best] - shown) ? s : best), 'peek');
      }
      set(target);
    }
    drag = null;
    return moved;
  }

  // Header: pointer events, works for mouse and touch.
  // Window-level move/up listeners (not pointer capture) so taps on buttons in the header still
  // reach the button; a drag that actually moved swallows the click that follows it.
  header.addEventListener('pointerdown', (e) => {
    if (!mq.matches || e.button > 0) return;
    start(e.clientY);
    const onMove = (ev) => move(ev.clientY);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (end()) {
        const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        window.addEventListener('click', stop, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 60);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });

  // Content: when scrolled to the top, pulling down drags the drawer instead of overscrolling.
  let touch = null;
  scroller.addEventListener('touchstart', (e) => {
    if (!mq.matches || e.touches.length !== 1) return;
    touch = { y: e.touches[0].clientY, atTop: scroller.scrollTop <= 0, active: false };
  }, { passive: true });
  scroller.addEventListener('touchmove', (e) => {
    if (!touch) return;
    const y = e.touches[0].clientY;
    if (!touch.active) {
      const dy = y - touch.y;
      if (touch.atTop && dy > 6 && scroller.scrollTop <= 0) { touch.active = true; start(touch.y); }
      else if (Math.abs(dy) > 6) { touch = null; return; }
    }
    if (touch?.active) { e.preventDefault(); move(y); }
  }, { passive: false });
  const touchEnd = () => { if (touch?.active) end(); touch = null; };
  scroller.addEventListener('touchend', touchEnd);
  scroller.addEventListener('touchcancel', touchEnd);

  // Tap the handle to cycle peek -> half -> full -> peek.
  header.querySelector('.drawer-handle')?.addEventListener('click', () => {
    set(snap === 'peek' ? 'half' : snap === 'half' ? 'full' : 'peek');
  });

  function relayout() { measure(); apply(false); }
  window.addEventListener('resize', relayout);
  mq.addEventListener('change', relayout);
  new ResizeObserver(() => { const before = heights.peek; measure(); if (heights.peek !== before) apply(false); }).observe(header);
  measure(); apply(false);

  return {
    get snap() { return mq.matches ? snap : null; },
    get mobile() { return mq.matches; },
    // Height of screen the drawer (plus tab bar) will cover once it settles on its snap point.
    get covered() { return mq.matches ? visible() + tabsH() : 0; },
    set,
    open(s = 'half') { if (mq.matches && (snap === 'peek' || s === 'full')) set(s); },
    collapse() { if (mq.matches && snap !== 'peek') set('peek'); },
    relayout,
  };
}
