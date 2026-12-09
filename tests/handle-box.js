// Where a canvas handle is now, for a real-pointer drag. Handle layers (create-ui.js, form-ui.js) are redrawn, their elements
// replaced, on every viewport render, and a locator measures in two steps (it finds the element, then runs on it): the element it
// measures may have been replaced in between, and a replaced element has an empty box at the page corner. Measure again until the
// element measured is still on the page; its replacement is drawn in the same place, so a press there takes whichever is there.
export async function handleBox(locator) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const box = await locator.evaluate((element) => {
      const r = element.getBoundingClientRect();
      return element.isConnected && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    });
    if (box) return box;
  }
  throw new Error(`${locator} is not on the page`);
}
