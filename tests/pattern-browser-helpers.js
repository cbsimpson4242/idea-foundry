import assert from 'node:assert/strict';
export async function capturePattern(page,path){
 await page.screenshot({path});const active=page.locator('#pattern-panel:not([hidden]),#sketch-pattern-panel:not([hidden])');if(!await active.count())return;
 const size=page.viewportSize();await page.setViewportSize({width:420,height:700});await page.waitForFunction(()=>document.querySelector('canvas').clientWidth===innerWidth);
 await active.locator('footer button:visible').last().scrollIntoViewIfNeeded();
 const layout=await active.evaluate(panel=>{const b=panel.getBoundingClientRect(),cube=document.querySelector('.viewcube').getBoundingClientRect();return {inside:b.left>=0&&b.right<=innerWidth&&b.bottom<=innerHeight,noHorizontalScroll:panel.scrollWidth<=panel.clientWidth,cubeClear:b.top>=cube.bottom};});
 assert.equal(layout.inside,true,'compact command dock stays inside viewport');assert.equal(layout.noHorizontalScroll,true,'compact pattern controls require no horizontal scrolling');assert.equal(layout.cubeClear,true,'pattern dock leaves all ViewCube controls unobscured');
 await page.screenshot({path:path.replace(/\.png$/,'-compact.png')});await page.setViewportSize(size);await page.waitForFunction(()=>document.querySelector('canvas').clientWidth>900);
}
