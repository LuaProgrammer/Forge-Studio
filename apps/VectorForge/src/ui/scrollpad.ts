// Panels get 30 px of room under their last item only when they scroll (so the last row isn't stuck to the edge);
// a panel whose content fits keeps no extra room and doesn't scroll. Every scrolling panel area in the app is watched,
// including ones made later, and re-checked when it or its content changes size.
const SEL = '.dock-body, .layer-list, .prefs-pane, .nd-presets';
const PAD = 30;

function check(el: HTMLElement) {
  const has = el.classList.contains('pad-end');
  const content = el.scrollHeight - (has ? PAD : 0);
  const want = content > el.clientHeight + 1;
  if (want !== has) el.classList.toggle('pad-end', want);
}

export function installScrollPad() {
  if (typeof ResizeObserver === 'undefined') return;
  const queued = new Set<HTMLElement>();
  let frame = 0;
  const later = (el: HTMLElement) => { queued.add(el); if (!frame) frame = requestAnimationFrame(() => { frame = 0; for (const e of queued) if (e.isConnected) check(e); queued.clear(); }); };
  const watched = new WeakSet<Element>();
  const ro = new ResizeObserver((entries) => {
    for (const en of entries) {
      const t = en.target as HTMLElement;
      later(t.matches(SEL) ? t : (t.parentElement?.closest<HTMLElement>(SEL) ?? t));
    }
  });
  const watch = (el: HTMLElement) => {
    if (!watched.has(el)) { watched.add(el); ro.observe(el); }
    // Content growing inside a fixed-size area doesn't resize the area: watch what it holds too.
    for (const c of el.children) if (!watched.has(c)) { watched.add(c); ro.observe(c); }
    later(el);
  };
  const scan = (root: ParentNode) => { if (root instanceof HTMLElement && root.matches(SEL)) watch(root); root.querySelectorAll<HTMLElement>(SEL).forEach(watch); };
  new MutationObserver((ms) => {
    for (const m of ms) {
      for (const n of m.addedNodes) if (n instanceof HTMLElement) scan(n);
      const t = m.target instanceof HTMLElement ? m.target.closest<HTMLElement>(SEL) : null;
      if (t) watch(t);
    }
  }).observe(document.body, { childList: true, subtree: true });
  scan(document);
}
