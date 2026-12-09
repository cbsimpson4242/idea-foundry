// Wheel-driven sideways scrolling for strips that only scroll horizontally (the ribbon and the timeline):
// a plain vertical mouse wheel moves the strip left and right. Native horizontal deltas (trackpads, Shift+wheel)
// are left to the browser, and Ctrl/Meta+wheel stays browser zoom.

const LINE_PX = 16; // deltaMode LINE -> pixels

/** Wheel delta in CSS pixels for one axis, honouring deltaMode (0 pixel, 1 line, 2 page). */
export function wheelPixels(delta, deltaMode, pageSize = 0) {
  if (deltaMode === 1) return delta * LINE_PX;
  if (deltaMode === 2) return delta * pageSize;
  return delta;
}

/**
 * Wheel scroll plan for a horizontal scroller, or null to leave the event alone.
 * `native: true` is a horizontal gesture the browser scrolls itself; otherwise `by` is the sideways scroll in pixels.
 */
export function sidewaysWheelPlan(event, scroller) {
  if (event.ctrlKey || event.metaKey) return null; // browser zoom
  const room = scroller.scrollWidth - scroller.clientWidth;
  if (room <= 0) return null; // nothing to scroll sideways: not ours
  const dx = wheelPixels(event.deltaX, event.deltaMode, scroller.clientWidth);
  const dy = wheelPixels(event.deltaY, event.deltaMode, scroller.clientWidth);
  if (Math.abs(dx) >= Math.abs(dy)) return dx === 0 ? null : { native: true };
  return { native: false, by: dy };
}

/**
 * Scrolls `scroller` sideways for a plain vertical wheel, clamped to its ends. True only when it moved, so the caller
 * cancels the event only then (a native horizontal gesture, a zoom gesture, a strip that fits or one already at that end
 * keeps the browser default).
 */
export function scrollSideways(event, scroller) {
  const plan = sidewaysWheelPlan(event, scroller);
  if (!plan || plan.native) return false;
  const room = scroller.scrollWidth - scroller.clientWidth;
  const next = Math.max(0, Math.min(room, scroller.scrollLeft + plan.by));
  if (Math.abs(next - scroller.scrollLeft) < 0.5) return false;
  scroller.scrollLeft = next;
  return true;
}
