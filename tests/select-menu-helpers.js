// Configuration is explicit; exercising the viewport always starts with the popup closed.
export async function openSelectOptions(page) {
  if (await page.locator('#select-bar').isHidden()) await page.locator('#select-menu-button').click();
}
export async function configureSelect(page, control, value) {
  await openSelectOptions(page);
  if (value === undefined) await control.click();
  else await control.selectOption(value);
  await page.locator('#select-menu-button').click();
}
