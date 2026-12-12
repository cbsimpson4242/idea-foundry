// The result bars at the bottom of the canvas (the project store's `#store-notice`, the linked parts' `#parts-notice`) keep clear
// of an open panel drawn over the same container (the Drawing workspace's `#drawing-panel`, docs/MESSAGES.md): they never cover its
// fields or its OK and Cancel. Beside a panel at the side (a wide window) a bar moves left of it and narrows to the room there; over
// a panel along the bottom (a narrow window) it rises above the panel, and the bars above it rise with it. With no such panel open
// the bars are where their style sheets put them. `after()` runs once they are placed (the canvas notice stacks above them).
export function createBarLayout(container, { bars = [], avoid = [], after = () => {} } = {}) {
  if (!container) return { place() {} };
  const shown = (node) => node && !node.hidden && !node.closest('[hidden]') && container.contains(node);
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  function place() {
    const elements = bars.map((id) => document.getElementById(id)).filter(Boolean);
    for (const bar of elements) { bar.style.bottom = ''; bar.style.left = ''; bar.style.transform = ''; bar.style.maxWidth = ''; }
    const frame = container.getBoundingClientRect();
    const panels = avoid.map((id) => document.getElementById(id)).filter(shown).map((panel) => panel.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0);
    if (panels.length) {
      const lifted = []; // the rectangles of the bars already moved up: a later bar keeps clear of them as well
      for (const bar of elements) {
        if (!shown(bar)) continue;
        let box = bar.getBoundingClientRect();
        if (!box.height) continue;
        for (const panel of panels) {
          if (!overlap(box, panel)) continue;
          const side = panel.width < frame.width / 2 && panel.left - frame.left >= 240;
          if (side) {
            bar.style.left = '12px';
            bar.style.transform = 'none';
            bar.style.maxWidth = `${Math.max(120, Math.round(panel.left - frame.left - 20))}px`;
          } else {
            const floor = Math.max(frame.bottom - panel.top + 6, ...lifted.filter((other) => overlap({ ...box, top: frame.top, bottom: frame.bottom }, other)).map((other) => frame.bottom - other.top + 6));
            // Never pushed out of the container: with a panel that fills it, a bar sits at its top, over the panel's heading.
            bar.style.bottom = `${Math.round(Math.min(floor, Math.max(0, frame.height - box.height - 8)))}px`;
          }
          box = bar.getBoundingClientRect();
        }
        if (bar.style.bottom) lifted.push(box);
      }
    }
    after();
  }
  if (typeof ResizeObserver === 'function' && typeof MutationObserver === 'function') {
    const sizes = new ResizeObserver(() => place()); // a bar or panel shown, hidden, resized, wrapped; the container resized
    sizes.observe(container);
    const watched = new Set();
    const watch = () => {
      for (const id of [...bars, ...avoid]) {
        const node = document.getElementById(id);
        if (node && !watched.has(node)) { watched.add(node); sizes.observe(node); }
      }
      place();
    };
    new MutationObserver(watch).observe(container, { childList: true }); // the bars and the workspace that holds the panel are its children
    watch();
  }
  return { place };
}
