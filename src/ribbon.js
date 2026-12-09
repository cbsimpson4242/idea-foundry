// Ribbon behaviour that CSS alone cannot give: floating menu popups and wheel-driven horizontal scrolling.
//
// Popups: the ribbon body scrolls horizontally, which makes it a clip/scroll container for anything inside it. The Create /
// Modify / Construct / Inspect / Insert menus therefore use `position: fixed` (see style.css) and are placed here, under their
// button, in viewport coordinates. They stay children of their ribbon group, so focus order, ARIA and the existing open/close
// code in main.js are untouched; this module only reacts to the `hidden` attribute those handlers toggle.
//
// Wheel: a plain mouse wheel over the ribbon scrolls it sideways (the native scrollbar is hidden in CSS). Native horizontal
// deltas, Ctrl+wheel zoom and wheels over a popup are left to the browser or to the popup.

import { sidewaysWheelPlan, wheelPixels } from './wheel-scroll.js';

const EDGE = 4; // minimum gap between a popup and the viewport edge
const GAP = 2; // gap between a button and its popup

/**
 * Where a popup goes: just under its button, left edges aligned, kept inside the viewport. Past the right edge it slides left;
 * if it cannot fit below it keeps its place and takes the remaining height (the popup then scrolls inside itself).
 */
export function placePopup(anchor, size, viewport) {
  const left = Math.max(EDGE, Math.min(anchor.left, viewport.width - size.width - EDGE));
  const top = Math.min(anchor.bottom + GAP, Math.max(EDGE, viewport.height - EDGE - 80));
  return { left, top, maxHeight: Math.max(80, viewport.height - top - EDGE) };
}

/**
 * Install the ribbon popup placement and wheel handling.
 * @param {{ribbon: HTMLElement, popups: Array<{button: HTMLElement, menu: HTMLElement}>, close: () => void}} options
 * @returns {() => void} dispose
 */
export function installRibbon({ ribbon, popups, close }) {
  const body = ribbon.querySelector('.ribbon-body');
  const sketchScroll = ribbon.querySelector('.sk-ribbon-scroll');
  const open = () => popups.find(({ menu }) => !menu.hidden);

  const place = ({ button, menu }, opening = false) => {
    let anchor = button.getBoundingClientRect();
    const view = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
    const visible = body.getBoundingClientRect();
    const outside = () => anchor.right <= visible.left || anchor.left >= visible.right;
    // A menu opened from a button the ribbon has scrolled out of view (the button kept focus while the window narrowed, and a
    // keyboard user opens it): bring the button back into the ribbon rather than closing the menu it just opened.
    if (outside() && opening) { button.scrollIntoView({ block: 'nearest', inline: 'nearest' }); anchor = button.getBoundingClientRect(); }
    // The anchor has scrolled out of the ribbon while its menu was open: there is nothing left to hang the popup from.
    if (outside()) { close(); return; }
    // Re-placing an open menu (the ribbon scrolled under it) must not lose its own scroll position or hide the focused item.
    const scrolled = menu.scrollTop;
    menu.style.maxHeight = 'none'; // measure the natural size first
    const spot = placePopup(anchor, { width: menu.offsetWidth, height: menu.offsetHeight }, view);
    menu.style.left = `${spot.left}px`;
    menu.style.top = `${spot.top}px`;
    menu.style.maxHeight = `${spot.maxHeight}px`;
    menu.scrollTop = scrolled;
    if (menu.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' });
  };
  const replace = () => { const popup = open(); if (popup) place(popup); };

  // Position whenever a menu becomes visible, whichever handler in main.js did it.
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      const popup = popups.find(({ menu }) => menu === record.target);
      if (popup && !popup.menu.hidden) place(popup, true);
    }
  });
  for (const { menu } of popups) observer.observe(menu, { attributes: true, attributeFilter: ['hidden'] });

  const scrollers = () => [sketchScroll, body].filter((node) => node && node.offsetParent !== null);
  const pickScroller = (target) => {
    const list = scrollers();
    const overflowing = list.filter((node) => node.scrollWidth > node.clientWidth);
    return overflowing.find((node) => node.contains(target)) ?? overflowing[0] ?? null;
  };

  const onWheel = (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    const popup = popups.find(({ menu }) => !menu.hidden && menu.contains(event.target));
    if (popup) { // a wheel over a popup scrolls that popup only; at its ends the ribbon must not move
      const { menu } = popup;
      const dy = wheelPixels(event.deltaY, event.deltaMode, menu.clientHeight);
      const room = menu.scrollHeight - menu.clientHeight;
      const canScroll = room > 0 && (dy < 0 ? menu.scrollTop > 0 : dy > 0 ? menu.scrollTop < room - 1 : false);
      if (!canScroll) event.preventDefault();
      return;
    }
    const scroller = pickScroller(event.target);
    const plan = scroller && sidewaysWheelPlan(event, scroller);
    if (!plan) return;
    if (plan.native) return; // trackpad / shift-wheel deltaX: the browser scrolls the ribbon itself
    event.preventDefault();
    scroller.scrollLeft += plan.by;
  };

  ribbon.addEventListener('wheel', onWheel, { passive: false });
  body.addEventListener('scroll', replace, { passive: true });
  sketchScroll?.addEventListener('scroll', replace, { passive: true });
  window.addEventListener('resize', replace);
  return () => {
    observer.disconnect();
    ribbon.removeEventListener('wheel', onWheel);
    body.removeEventListener('scroll', replace);
    sketchScroll?.removeEventListener('scroll', replace);
    window.removeEventListener('resize', replace);
  };
}
