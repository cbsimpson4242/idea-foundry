// The main thread owns the transferred buffers. Offer the worker only the number of a preview
// we still hold. It may decline and send a complete result, including after a worker restart.
// A client serves one worker and never reuses a number, even across tabs or cancelled requests.
export function createDisplayExchange() {
  let serial = 0;
  const previews = new WeakMap();
  return (options, shown) => {
    if (options?.preview && !options.inferProfileOperation && !options.export) {
      const id = ++serial;
      return {
        options: { ...options, displayId: id },
        finish(mesh) {
          if (mesh?.vertices?.byteLength) previews.set(mesh, id);
          return mesh;
        },
      };
    }
    const id = previews.get(shown);
    if (!id || !shown.vertices.byteLength || !options?.accepted || options.fromScratch || options.export) return null;
    return {
      options: { ...options, reuseDisplay: id },
      finish(reply) {
        if (reply?.reusedDisplay !== id) return reply;
        // Never promote the preview's timing or transient pattern verdicts to the accepted model.
        const mesh = { ...shown };
        delete mesh.patternBooleans;
        delete mesh.timing;
        if (reply.timing) mesh.timing = reply.timing;
        return mesh;
      },
    };
  };
}
