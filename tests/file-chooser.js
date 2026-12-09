// Playwright turns on file-chooser interception with a message it does not wait for, whenever a page's count of
// 'filechooser' listeners goes from zero to one (waitForEvent adds one and removes it again). An action sent straight
// after can open the chooser before interception is on: the page opens it with user activation, yet no event ever
// arrives (seen as "Timeout waiting for event filechooser" after Ctrl+O). Keeping one listener for the page's whole
// life, and waiting one round trip after adding it, means every later wait finds interception already on.
const armed = new WeakSet();
export async function armFileChooser(page) {
  if (armed.has(page)) return;
  armed.add(page);
  page.on('filechooser', () => {});
  await page.evaluate(() => 0);
}
