// Viewport materials for appearances (appearance.js): one three.js standard material per distinct look, cloned from the body
// material so it keeps its depth offset and the section/analysis clipping planes. Metals and gloss need something to reflect, so
// appearance materials (and only they) get a small studio environment, made once on first use. Rendering stays on demand.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export function createAppearancePaints(renderer) {
  let environment = null;
  const envMap = () => {
    if (!environment) {
      const generator = new THREE.PMREMGenerator(renderer);
      const room = new RoomEnvironment();
      environment = generator.fromScene(room, 0.04).texture;
      room.traverse?.((object) => { object.geometry?.dispose?.(); object.material?.dispose?.(); });
      generator.dispose();
    }
    return environment;
  };
  // The display opacity: the appearance's own, and at most 0.9 while a command shows a draft (as plain bodies are).
  const opacityFor = (paint, draft) => Math.min(paint.userData.appearanceOpacity, draft ? 0.9 : 1);
  return {
    make(base, appearance, draft = false) {
      const paint = base.clone();
      paint.color.set(appearance.color);
      paint.roughness = appearance.roughness;
      paint.metalness = appearance.metalness;
      paint.envMap = envMap();
      paint.envMapIntensity = appearance.metalness > 0.5 ? 1 : 0.35;
      paint.userData.appearanceOpacity = appearance.opacity;
      paint.clippingPlanes = base.clippingPlanes;
      this.setDraft(paint, draft);
      return paint;
    },
    isAppearance: (paint) => Number.isFinite(paint?.userData?.appearanceOpacity),
    setDraft(paint, draft) {
      paint.opacity = opacityFor(paint, draft);
      paint.transparent = paint.opacity < 1;
      // Glass and other see-through looks do not hide what is behind them from the depth buffer.
      paint.depthWrite = paint.userData.appearanceOpacity >= 1;
      paint.needsUpdate = true;
    },
    dispose() { environment?.dispose(); environment = null; },
  };
}
