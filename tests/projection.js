// Read-only world → screen projection from the canvas's published camera, so real
// pointer events can be aimed at model features. It mirrors the viewport's camera
// (vertical FOV 40°, Z-up; perspective or, in ViewCube face views, orthographic with the
// published `data-view-height` world units across the canvas) and never mutates the page.
export async function createProjector(page) {
  // Ribbon changes resize the container before ResizeObserver updates the canvas.
  // A ready kernel/finished command does not make the old canvas rectangle current.
  await page.waitForFunction(() => {
    const canvas=document.querySelector('canvas'), viewport=document.querySelector('#viewport');
    return canvas && viewport && canvas.clientWidth===viewport.clientWidth && canvas.clientHeight===viewport.clientHeight;
  }, null, {timeout:5000});
  const { position, target, cameraUp, left, top, width, height, projection, viewHeight } = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const [position, target] = JSON.parse(canvas.dataset.camera);
    const rect = canvas.getBoundingClientRect();
    return { position, target, cameraUp: JSON.parse(canvas.dataset.cameraUp || '[0,0,1]'), left: rect.left, top: rect.top, width: rect.width, height: rect.height,
      projection: canvas.dataset.projection || "perspective", viewHeight: Number(canvas.dataset.viewHeight) };
  });
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const n = Math.hypot(...a); return a.map((v) => v / n); };
  const forward = norm(sub(target, position));
  const right = norm(cross(forward, cameraUp));
  const up = cross(right, forward);
  const tan = Math.tan((40 / 2) * Math.PI / 180);
  return (point) => {
    const d = sub(point, position);
    const z = dot(d, forward);
    if (projection === "orthographic") {
      return { x: left + (dot(d, right) / (viewHeight / 2 * (width / height)) + 1) / 2 * width,
        y: top + (1 - dot(d, up) / (viewHeight / 2)) / 2 * height };
    }
    return { x: left + (dot(d, right) / (z * tan * (width / height)) + 1) / 2 * width,
      y: top + (1 - dot(d, up) / (z * tan)) / 2 * height };
  };
}
