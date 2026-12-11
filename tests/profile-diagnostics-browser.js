import assert from 'node:assert/strict';
import { originPlane } from './origin-pick.js';
export async function exerciseProfileDiagnostics(page,mode){
 await page.reload();await page.waitForSelector('#status[data-state="ready"]');
 await page.locator('#create-sketch').click();await originPlane(page, 'XY').click();
 for(let i=0;i<2;i++){
  await page.locator('button[data-sketch-tool="circle"]').click();
  await page.locator('#sketch-u').fill('0');await page.locator('#sketch-v').fill('0');await page.locator('#sketch-enter').click();
  await page.locator('#sketch-size').fill('20');await page.locator('#sketch-enter').click();
 }
 assert.match(await page.locator('#sketch-profiles').innerText(),/overlap/);
 await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);
 assert.equal(await page.locator('#sketch-profile-notices [data-profile-error]').count(),1,'invalid finished geometry keeps a visible diagnostic instead of silently losing all selectable regions');
 assert.match(await page.locator('#sketch-profile-notices [data-profile-error]').innerText(),/overlap/);
 for(const width of [1400,598]){
  await page.setViewportSize({width,height:1030});assert.equal(await page.locator('#sketch-profile-notices').isVisible(),true);
  const box=await page.locator('#sketch-profile-notices').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width);
  await page.screenshot({path:`.cache/${mode}-profile-${width}-invalid-diagnostic.png`});
 }
 await page.locator('.timeline-feature').first().dblclick();await page.locator('#sketch-delete').click();await page.locator('#sketch-finish').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.sketchPhase);
 assert.equal(await page.locator('#sketch-profile-notices').isHidden(),true,'repairing geometry removes the warning');
 assert.equal(await page.locator('.sk-profile').count(),1);
 console.log(`PASS ${mode}: finished invalid topology keeps explicit visible diagnostic`);
}
