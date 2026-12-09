import assert from 'node:assert/strict';
import { startToEdit, field, pointerTo, pickPlane, expectTool } from './box-tool-browser.js';
import { createProjector } from './projection.js';
const read = async (page,key) => JSON.parse(await page.locator('#status').getAttribute(`data-${key}`) ?? 'null');
const ready = page => page.waitForSelector('#status[data-state="ready"]');
const preview = (page, expected) => page.waitForFunction(want => {
 const s=document.querySelector('#status');return s.dataset.state==='ready' && s.dataset.shellPreviewShown==='true' && Math.abs(Number(s.dataset.previewVolume)-want)<.05;
},expected,{timeout:20000});
const accepted = (page,count) => page.waitForFunction(n => {
 const s=document.querySelector('#status');return s.dataset.state==='ready' && !s.dataset.shelling && JSON.parse(s.dataset.features??'[]').length===n;
},count,{timeout:20000});
const volume = (page,want) => page.waitForFunction(want => Math.abs(Number(document.querySelector('#status').dataset.volume)-want)<.05,want);
const clickWorld = async (page,p) => {const at=(await createProjector(page))(p);await page.mouse.click(at.x,at.y);};
const blur = page => page.getByRole('heading',{name:'Idea Foundry 3.0',exact:true}).click();
const direction = (page,value) => page.locator(`[data-shell-direction="${value}"]`).click();
export async function exerciseShell(page) {
 assert.equal(await page.locator('#tool-shell').isDisabled(),true);
 await startToEdit(page,{a:[0,0],b:[40,30]});
 await field(page,'Height').fill('20');await page.keyboard.press('Enter');await accepted(page,1);await volume(page,24000);
 await page.getByRole('button',{name:'Fit view',exact:true}).click();await page.mouse.move(8,8);
 // Command-first exact canvas selection and a preview that removes the face.
 await page.locator('#tool-shell').click();assert.equal(await page.locator('#shell-ok').isDisabled(),true);
 await clickWorld(page,[20,15,20]);await preview(page,24000-36*26*18);
 assert.equal((await read(page,'shell-draft')).faces.length,1);
 assert.equal(await page.locator('.body-row').count(),1);
 // The frozen input model keeps the removed face selectable after preview.
 await clickWorld(page,[20,15,20]);await preview(page,24000-36*26*16);
 assert.equal((await read(page,'shell-draft')).faces.length,0);
 await clickWorld(page,[20,15,20]);await preview(page,24000-36*26*18);
 // Thickness handle previews and release does not commit.
 const handle=page.locator('[data-handle="shell-inside"]');await handle.waitFor({state:'visible'});
 const rect=await handle.boundingBox();const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
 await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+30,y+20,{steps:5});await page.mouse.up();await ready(page);
 assert.equal((await read(page,'features')).length,1);assert.notEqual((await read(page,'shell-draft')).insideThickness,2);
 await page.locator('#shell-inside').fill('3');await preview(page,24000-34*24*17);
 // Bad exact geometry is refused and stays editable; the accepted stock remains unchanged.
 await page.locator('#shell-inside').fill('30');await page.waitForSelector('#status[data-state="error"]');
 assert.equal((await read(page,'features')).length,1);assert.equal(await page.locator('#shell-panel').isVisible(),true);
 await page.locator('#shell-inside').fill('2');await preview(page,24000-36*26*18);
 // Adjacent face openings preserve constant side and bottom thickness.
 await clickWorld(page,[20,0,8]);await preview(page,24000-36*28*18);
 assert.equal((await read(page,'shell-draft')).faces.length,2);
 await clickWorld(page,[20,0,8]);await preview(page,24000-36*26*18);
 // Both stores independently measured thickness values.
 await direction(page,'both');await page.locator('#shell-inside').fill('1');await page.locator('#shell-outside').fill('3');await preview(page,46*36*23-38*28*19);
 await page.locator('[data-shell-kind="rounded"]').click();await ready(page);assert.equal((await read(page,'shell-draft')).kind,'rounded');
 await page.locator('[data-shell-kind="sharp"]').click();await preview(page,46*36*23-38*28*19);
 await page.keyboard.press('Escape');await accepted(page,1);await volume(page,24000);
 // Face preselection + menu entry + commit via Enter.
 await clickWorld(page,[20,15,20]);await page.getByRole('button',{name:/^MODIFY/}).click();await page.locator('#modify-menu-shell').click();
 await preview(page,24000-36*26*18);await page.locator('#shell-inside').fill('1.25');await preview(page,24000-37.5*27.5*18.75);
 await blur(page);await page.keyboard.press('Enter');await accepted(page,2);await volume(page,24000-37.5*27.5*18.75);
 assert.equal((await read(page,'features'))[1].type,'shell');
 await page.locator('#undo').click();await accepted(page,1);await volume(page,24000);
 await page.locator('#redo').click();await accepted(page,2);await volume(page,24000-37.5*27.5*18.75);
 // Timeline re-edit reconstructs the original input model.
 await page.locator('.timeline-feature').nth(1).dblclick();await page.locator('#shell-panel').waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('#status').dataset.shellInput!==undefined);
 assert.equal((await read(page,'shell-input')).volume,24000);
 await page.locator('#shell-inside').fill('3');await preview(page,24000-34*24*17);await page.locator('#shell-ok').click();await accepted(page,2);await volume(page,24000-34*24*17);
 await page.locator('#undo').click();await volume(page,24000-37.5*27.5*18.75);
 // Rollback/return and suppression participate in the existing timeline.
 await page.locator('#timeline-back').click();await volume(page,24000);
 await page.locator('#timeline-end').click();await volume(page,24000-37.5*27.5*18.75);
 await page.locator('.timeline-feature').nth(1).click({button:'right'});await page.getByRole('menuitem',{name:'Suppress',exact:true}).click();await volume(page,24000);
 await page.locator('.timeline-feature').nth(1).click({button:'right'});await page.getByRole('menuitem',{name:'Unsuppress',exact:true}).click();await volume(page,24000-37.5*27.5*18.75);
 // Editing the upstream primitive carries the opening to the new top face.
 await page.locator('.timeline-feature').nth(0).dblclick();await field(page,'Height').fill('24');await page.keyboard.press('Enter');await accepted(page,2);await volume(page,40*30*24-37.5*27.5*22.75);
 await page.locator('#undo').click();await volume(page,24000-37.5*27.5*18.75);
 // Delete Shell returns solid stock; body preselection then creates a closed hollow body.
 await page.locator('.timeline-feature').nth(1).click({button:'right'});await page.getByRole('menuitem',{name:/^Delete/}).click();await page.locator('#timeline-delete-choices button').click();await accepted(page,1);await volume(page,24000);
 // A new Shell opens at the thickness last committed (3 mm above; remembered values), no longer the built-in 2 mm.
 await page.locator('.body-row').click();await page.locator('#tool-shell').click();assert.equal(await page.locator('#shell-inside').inputValue(),'3');await preview(page,24000-34*24*14);
 assert.equal((await read(page,'shell-draft')).faces.length,0);
 await direction(page,'outside');await page.locator('#shell-outside').fill('2');await preview(page,44*34*24-24000);
 await page.locator('[data-shell-kind="rounded"]').click();await ready(page);await page.locator('#shell-ok').click();await accepted(page,2);
 assert.equal((await read(page,'features'))[1].kind,'rounded');
}

export async function exerciseShellCylinder(page) {
 await page.getByRole('button',{name:'Create Cylinder',exact:true}).click();await pickPlane(page,'XY');
 const first=await pointerTo(page,'XY',[10,10]);await page.mouse.click(first.x,first.y);await expectTool(page,'size');
 const rim=await pointerTo(page,'XY',[25,10]);await page.mouse.move(rim.x,rim.y,{steps:3});await page.mouse.click(rim.x,rim.y);await expectTool(page,'edit');
 await field(page,'Diameter').fill('30');await field(page,'Height').fill('20');await page.keyboard.press('Enter');await accepted(page,1);
 await page.getByRole('button',{name:'Fit view',exact:true}).click();await page.mouse.move(8,8);
 await page.locator('#tool-shell').click();await clickWorld(page,[10,10,20]);await preview(page,Math.PI*(225*20-169*18));
 await page.locator('#shell-ok').click();await accepted(page,2);await volume(page,Math.PI*(225*20-169*18));
 await page.locator('#undo').click();await accepted(page,1);await page.locator('#tool-shell').click();
 await clickWorld(page,[10+15/Math.sqrt(2),10-15/Math.sqrt(2),10]);
 await page.waitForFunction(()=>JSON.parse(document.querySelector('#status').dataset.shellDraft??'{}').faces?.length===1);
 const face=(await read(page,'shell-draft')).faces[0];assert.equal(face.plane,undefined,'curved side is selected as an exact face');
 await page.waitForSelector('#status[data-state="error"]');assert.equal((await read(page,'features')).length,1);
 await page.locator('#shell-cancel').click();await accepted(page,1);await volume(page,Math.PI*225*20);
}
