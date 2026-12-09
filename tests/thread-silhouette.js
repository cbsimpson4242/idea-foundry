// Pixel-level silhouette of the model as the user sees it (orthographic Right view, so a Y-axis
// shaft lies horizontal). This is independent of the thread formula: it measures how far the top
// edge of the drawn solid moves along the shaft, in millimetres.
export async function rightView(page) {
  await page.locator('.viewcube-face[data-face="Right"] [data-key="1,0,0"]').click();
  await page.waitForFunction(() => {
    const c = document.querySelector('canvas'), d = document.querySelector('#view-cube').dataset.direction.split(',').map(Number);
    return c.dataset.projection === 'orthographic' && Math.abs(d[0] - 1) < 0.011 && Math.abs(d[1]) < 0.011;
  });
  await page.waitForTimeout(500);
  await page.mouse.move(8, 8);
}
export async function silhouette(page, name) {
  await page.mouse.move(8, 8);
  const shot = await page.locator('canvas').screenshot({ path: name });
  const viewHeight = Number(await page.locator('canvas').getAttribute('data-view-height'));
  return page.evaluate(async ({ b64, viewHeight }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const { data, width, height } = g.getImageData(0, 0, c.width, c.height);
    const px = (x, y) => { const i = (y * width + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
    const differs = (x, y) => { const a = px(x, y), b = px(2, y); return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 14; };
    // Per column: first pixel that differs from the background, then the unbroken solid run below it.
    const top = [];
    for (let x = 0; x < width; x++) {
      let y = 60; while (y < height && !differs(x, y)) y++; // below the status banner and above the toolbar
      let end = y; while (end < height && differs(x, end)) end++;
      top.push(y < height ? { x, y, h: end - y } : null);
    }
    const runs = top.filter((t) => t && t.h > 30).map((t) => t.h).sort((a, b) => a - b), cap = runs[Math.floor(runs.length / 2)];
    // Model columns: as tall as the shaft's diameter (thin axis lines, the plane square and the toolbar are not).
    // Orange plane highlight and blue axis line are overlays, not the shaft.
    const neutral = (t) => { const [r, , b] = px(t.x, Math.min(height - 1, t.y + 3)); return r - b <= 25 && b - r <= 40; };
    const cols = top.filter((t) => t && t.h > 30 && t.x < width - 120 && neutral(t));
    const x0 = cols[0].x, x1 = cols[cols.length - 1].x, span = x1 - x0;
    const inner = cols.filter((t) => t.x > x0 + span * 0.12 && t.x < x1 - span * 0.12).map((t) => t.y);
    const sorted = [...inner].sort((a, b) => a - b), pick = (q) => sorted[Math.floor(q * (sorted.length - 1))];
    const pxPerMm = height / viewHeight;
    return { all: cols.length, x0, x1, columns: inner.length, shaftPx: cap, pxPerMm, rangePx: pick(0.97) - pick(0.03), rangeMm: (pick(0.97) - pick(0.03)) / pxPerMm, shaftMm: cap / pxPerMm, topEdge: inner.filter((_, i) => i % 6 === 0) };
  }, { b64: shot.toString('base64'), viewHeight });
}
