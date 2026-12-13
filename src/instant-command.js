// The instant preview of a command whose candidate is one feature, and the helpers its providers share (instant-preview.js has
// the providers and the proxy memo).
import { featureEqual } from './document.js';
import { DRAG_SETTLE_MS, renderInDrag, scheduleDragRender } from './drag-frames.js';
import { createExactPacer, createProxyMemo } from './instant-preview.js';
import { timelinePositionOf } from './timeline-view.js';
import { status } from './app-elements.js';
import { editor } from './app-state.js';

// The instant preview of a command whose candidate is one feature (Press Pull, face Extrude, sketch profile Extrude, a new Box or
// Cylinder): `instant(state)` is its instantPreview (or null), `candidate()` the feature OK would commit (null while invalid),
// `ready()` whether an exact build may be asked for now, `preview(feature)` asks for it. Returns the command's proxy memo, its
// exact-build pacer and:
//   live()  a drag event changed the candidate: when it can be drawn instantly, the proxy is drawn at the next frame and the exact
//           build waits for the pointer to rest or let go (true); otherwise false, and the caller previews exactly at once.
//   end()   the command ended: forget the proxy and any pending ask.
// `onScreen(state, feature)`: the picture on screen is already the exact one of `feature` without any preview (a face edit that
// pushes nothing, before any preview was asked for).
export function instantCommand({ instant, candidate, ready, preview = (feature) => editor.preview(feature), equal = featureEqual, onScreen = () => false }) {
  const memo = createProxyMemo();
  const pacer = createExactPacer({
    settleMs: DRAG_SETTLE_MS,
    request: () => {
      if (!ready()) return;
      const state = editor.state;
      const feature = candidate();
      if (!feature) return;
      // Already the exact picture of this candidate, and nothing else is being built: nothing to ask for.
      if (!state.previewPending && !state.error && state.previewFeature && equal(state.previewFeature, feature)) { renderInDrag(state); return; }
      void preview(feature);
    },
  });
  return {
    memo, pacer, onScreen,
    live() {
      const now = editor.state;
      const shown = instant(now);
      const feature = shown ? null : candidate();
      // A drag event that leaves the candidate whose exact preview is on screen (the press itself) asks for nothing either.
      const exact = !shown && Boolean(feature) && !now.error && Boolean(now.previewFeature) && equal(now.previewFeature, feature);
      const still = !shown && Boolean(feature) && !now.error && onScreen(now, feature);
      if (shown || still || (exact && instant({ ...now, previewFeature: null, error: '' }))) {
        pacer.change({ live: true });
        // What is on screen is not the exact result of this candidate from this event on, even before the next frame draws it.
        if (shown) status.dataset.state = 'working';
        scheduleDragRender();
        return true;
      }
      pacer.cancel();
      return false;
    },
    end() { pacer.cancel(); memo.clear(); },
  };
}
// The proxy of a step is drawn over the model before it: a new step, or the last step shown (a later one would be missing).
export const lastStep = (state) => state.draftIndex === null || state.draftIndex === timelinePositionOf(state) - 1;
export const committedStep = (state) => (state.draftIndex !== null ? state.features[state.draftIndex] : null);
export const proxyOf = (build) => (mesh, feature) => { const proxy = build(mesh, feature); return proxy && !proxy.reason ? proxy : null; };
