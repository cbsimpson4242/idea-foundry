import assert from 'node:assert/strict';
import {createProjector} from './projection.js';
import {expectTool} from './box-tool-browser.js';
import { originPlane } from './origin-pick.js';
const ready=p=>p.waitForSelector('#status[data-state=ready]',{timeout:60000});
const data=p=>p.locator('#viewport').evaluate(e=>JSON.parse(e.dataset.solidAnalysis||'null'));
const done=p=>p.waitForFunction(()=>{const s=JSON.parse(document.querySelector('#viewport').dataset.solidAnalysis||'null');return s&&!s.busy&&!s.error&&!document.querySelector('#solid-analysis-ok').disabled;},null,{timeout:120000});
const open=async(p,id)=>{await p.locator('#inspect-menu-button').click();await p.locator('#inspect-menu-'+id).click();};
const set=async(p,id,v)=>{await p.locator('#manufacturing-'+id).fill(String(v));await p.locator('#manufacturing-'+id).blur();await done(p);};
const featureCount=(p,n)=>p.waitForFunction(n=>{const s=document.querySelector('#status');return s.dataset.state==='ready'&&s.dataset.editing==='false'&&JSON.parse(s.dataset.features||'[]').length===n;},n,{timeout:60000});
async function box(p,{x=0,y=0,z=0,l=20,w=20,h=10,op='new',count}){
 await p.getByRole('button',{name:'Create Box',exact:true}).click();await expectTool(p,'plane');await originPlane(p, 'XY').click();await expectTool(p,'corner');
 const rect=await p.locator('canvas').boundingBox();let seed=null;
 for(const fx of [.48,.55,.62,.4])for(const fy of [.7,.6,.5,.8]){
  const a={x:rect.x+rect.width*fx,y:rect.y+rect.height*fy},b={x:a.x+55,y:a.y-35};
  if(await p.evaluate(([a,b])=>[a,b].every(at=>{const el=document.elementFromPoint(at.x,at.y);return el?.closest('#viewport')&&!el.closest('section,button,input,select,textarea,dialog,#box-panel,#viewcube');}),[a,b])){seed=[a,b];break;}
 }
 assert.ok(seed,'a visible canvas region remains available for modeling alongside Advice');const [a,b]=seed;
 await p.mouse.click(a.x,a.y);await expectTool(p,'size');await p.getByLabel('Length dimension',{exact:true}).fill('20');await p.getByLabel('Width dimension',{exact:true}).fill('20');await p.keyboard.press('Enter');await expectTool(p,'edit');
 for(const[id,v]of[['panel-x',x],['panel-y',y],['panel-z',z],['panel-length',l],['panel-width',w],['panel-height',h]]){await p.locator('#'+id).fill(String(v));await p.locator('#'+id).blur();await ready(p);}
 await p.locator('#panel-operation').selectOption(op);await ready(p);await p.locator('#box-ok').click();await featureCount(p,count);await p.mouse.move(8,8);
}
async function hole(p,count){
 await p.getByRole('button',{name:'Create Cylinder',exact:true}).click();await expectTool(p,'plane');await originPlane(p, 'XY').click();await expectTool(p,'corner');
 const project=await createProjector(p),a=project([-15,0,0]),b=project([-10,0,0]);await p.mouse.click(a.x,a.y);await expectTool(p,'size');await p.mouse.move(b.x,b.y,{steps:3});await p.mouse.click(b.x,b.y);await expectTool(p,'edit');
 for(const[id,v]of[['panel-x',5],['panel-y',5],['panel-z',0],['panel-length',4],['panel-height',15]]){await p.locator('#'+id).fill(String(v));await p.locator('#'+id).blur();await ready(p);}
 await p.locator('#panel-operation').selectOption('cut');await ready(p);await p.locator('#box-ok').click();await featureCount(p,count);await p.mouse.move(8,8);
}
async function makeRule(p,name){
 await p.locator('#plastic-new').click();
 for(const [key,value]of Object.entries({name,material:'Explicit test plastic',nominalThickness:13,minThickness:12,maxThickness:15,maxVariationPct:10,minDraft:2,knifeGap:5,density:1.1}))await p.locator('#plastic-'+key).fill(String(value));
 await p.locator('#plastic-save').click();
}
export async function exerciseManufacturingAnalysis(page,mode='development'){
 await page.evaluate(()=>localStorage.removeItem('idea-foundry.plastic-rules.v1'));await page.reload();await ready(page);
 await box(page,{count:1});
 await page.setViewportSize({width:420,height:520});await page.locator('#inspect-menu-button').focus();await page.keyboard.press('ArrowDown');await page.keyboard.press('End');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'inspect-menu-findSimilar');const last=await page.locator('#inspect-menu-findSimilar').boundingBox();assert.ok(last.y>=0&&last.y+last.height<=520,'all thirteen menu items are reachable in a compact viewport');await page.keyboard.press('Escape');await page.setViewportSize({width:1200,height:800});
 await box(page,{x:-5,y:-5,z:15,l:30,w:30,h:5,count:2});
 const original=await page.locator('#status').getAttribute('data-features'),triangles=await page.locator('canvas').getAttribute('data-triangles');
 console.log('manufacturing',mode,'draft');
 await open(page,'draft');await page.locator('#analysis-select-all').click();await done(page);
 let s=await data(page);assert.ok(s.result.range[0]<=-89&&s.result.range[1]>=89);
 await page.locator('#manufacturing-direction').selectOption('axis:x');await done(page);await page.locator('#manufacturing-flip').check();await done(page);
 await page.locator('#manufacturing-tolerance').check();await done(page);await set(page,'toleranceStart',-2);await set(page,'toleranceStop',2);
 await page.locator('#manufacturing-start').fill('-8');await page.keyboard.press('Enter');assert.equal(await page.locator('#solid-analysis-panel').isVisible(),true);await done(page);assert.equal((await data(page)).params.start,-8);
 await set(page,'stop',20);await set(page,'start',10);assert.match(await page.locator('#solid-analysis-results').innerText(),/10\.00°[\s\S]*15\.00°[\s\S]*20\.00°/);await set(page,'start',-8);await set(page,'stop',5);
 await page.locator('#manufacturing-opacity').fill('');await page.locator('#manufacturing-opacity').blur();assert.equal(await page.locator('#solid-analysis-ok').isDisabled(),true);await set(page,'opacity',100);
 await page.waitForFunction(()=>document.querySelector('#manufacturing-direction').options.length>10);
 const edge=await page.locator('#manufacturing-direction option').evaluateAll(options=>options.find(o=>o.value.startsWith('edge:'))?.value);assert.ok(edge);await page.locator('#manufacturing-direction').selectOption(edge);await done(page);
 assert.equal((await data(page)).refs.find(r=>r.role==='direction').kind,'edge');
 await page.screenshot({path:'.cache/manufacturing-analysis/ui-evidence/'+mode+'-draft.png'});await page.locator('#solid-analysis-ok').click();
 console.log('manufacturing',mode,'accessibility');
 await open(page,'accessibility');await page.locator('input[data-body=f1]').check();await done(page);
 s=await data(page);assert.equal(s.result.accessibleSamples,0,'unselected upper body blocks lower target');
 await page.locator('#manufacturing-mode').selectOption('both');await done(page);assert.ok((await data(page)).result.accessibleSamples>0);
 await page.locator('#manufacturing-flip').check();await done(page);await set(page,'opacity',60);
 await page.locator('#manufacturing-highQuality').check();await done(page);
 await page.screenshot({path:'.cache/manufacturing-analysis/ui-evidence/'+mode+'-accessibility.png'});await page.locator('#solid-analysis-ok').click();
 assert.equal(await page.locator('canvas').getAttribute('data-triangles'),triangles);
 await page.locator('#undo').click();await ready(page);await page.waitForSelector('.analysis-row[data-status=stale]');
 await page.locator('#redo').click();await ready(page);await page.waitForFunction(()=>!document.querySelectorAll('.analysis-row[data-status=stale]').length);
 assert.equal(await page.locator('#status').getAttribute('data-features'),original);
 while(await page.locator('.analysis-row').count())await page.locator('.analysis-row [aria-label^=Delete]').first().click();
 // A real pocket supplies sharp concavity; a real cylindrical cut supplies a known 2 mm radius.
 await page.reload();await ready(page);await box(page,{count:1});await box(page,{x:8,y:8,z:5,l:4,w:4,h:10,op:'cut',count:2});await hole(page,3);
 const before=await page.locator('#status').getAttribute('data-features');
 console.log('manufacturing',mode,'radius');
 await open(page,'minimumRadius');await page.locator('#analysis-select-all').click();await done(page);
 await set(page,'minimumRadius',3);s=await data(page);assert.ok(Math.abs(s.result.sampledMinimum-2)<1e-5);
 await page.locator('#manufacturing-sharpCurves').check();await done(page);s=await data(page);assert.equal(s.result.sampledMinimum,0);assert.ok(s.result.sharpEdges>=4);
 await page.screenshot({path:'.cache/manufacturing-analysis/ui-evidence/'+mode+'-radius.png'});await page.locator('#solid-analysis-ok').click();
 await page.locator('.analysis-row .eye-button').first().click();await page.waitForFunction(()=>!JSON.parse(document.querySelector('canvas').dataset.analysis).manufacturing.length);
 await page.locator('.analysis-row .eye-button').first().click();await page.locator('.analysis-row .analysis-name').first().click();await done(page);await set(page,'maximumToolRadius',8);await page.keyboard.press('Escape');
 assert.equal(await page.locator('.analysis-row').count(),1);
 console.log('manufacturing',mode,'rules');
 await open(page,'designAdvice');await page.locator('input[data-body=f1]').check();assert.equal(await page.locator('#solid-analysis-compute').isDisabled(),true);
 await page.locator('#advice-manage-rules').click();await makeRule(page,'Process A');await makeRule(page,'Process B');
 const ids=await page.locator('.plastic-rule-row').evaluateAll(rows=>rows.map(r=>r.dataset.rule));assert.equal(ids.length,2);
 await page.locator('#plastic-default').selectOption(ids[1]);await page.locator('#plastic-root').selectOption(ids[0]);await page.locator('#plastic-export').click();
 const exported=JSON.parse(await page.locator('#plastic-library-json').inputValue());assert.deepEqual(exported.assignments,[['root',ids[0]]]);
 const stored=await page.evaluate(()=>localStorage.getItem('idea-foundry.plastic-rules.v1'));
 await page.locator('#plastic-library-json').fill(JSON.stringify({...exported,defaultId:'missing'}));await page.locator('#plastic-import').click();assert.match(await page.locator('#plastic-message').innerText(),/unchanged/);
 assert.equal(await page.evaluate(()=>localStorage.getItem('idea-foundry.plastic-rules.v1')),stored,'invalid import is atomic');
 const wrongDensity={...exported,rules:exported.rules.map((r,i)=>i===0?{...r,density:true}:r)};await page.locator('#plastic-library-json').fill(JSON.stringify(wrongDensity));await page.locator('#plastic-import').click();assert.match(await page.locator('#plastic-message').innerText(),/unchanged/);assert.equal(await page.evaluate(()=>localStorage.getItem('idea-foundry.plastic-rules.v1')),stored,'boolean density cannot mutate the library');
 await page.locator('[data-edit-rule="'+ids[1]+'"]').click();await page.locator('#plastic-name').fill('Process B revised');await page.locator('#plastic-minDraft').fill('3');await page.locator('#plastic-save').click();
 await page.locator('[data-delete-rule="'+ids[0]+'"]').click();assert.equal(await page.locator('.plastic-rule-row').count(),1);
 assert.equal(await page.locator('#plastic-root').inputValue(),'','deleting assigned rule restores actual design-default fallback');
 await page.locator('#plastic-root').selectOption(ids[1]);await page.locator('#plastic-export').click();const valid=await page.locator('#plastic-library-json').inputValue();await page.locator('#plastic-import').click();assert.match(await page.locator('#plastic-message').innerText(),/imported/);
 await page.locator('#plastic-done').click();assert.match(await page.locator('#advice-assigned-rule').innerText(),/Process B revised/);
 console.log('manufacturing',mode,'advice');
 await page.locator('#solid-analysis-compute').click();await page.waitForSelector('#design-advice-review:not([hidden])',{timeout:120000});
 await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.solidAnalysis);
 let review=JSON.parse(await page.locator('#design-advice-review').getAttribute('data-review'));assert.equal(review.rule.name,'Process B revised');assert.ok(review.summary.thickness>0);assert.ok(review.sampling.classifiedThicknessSamples>0);assert.ok(review.sampling.minimumThickness>0);
 assert.equal(await page.locator('#status').getAttribute('data-features'),before,'Advice never edits model/history');
 assert.equal(await page.getByRole('button',{name:'Create Box',exact:true}).isEnabled(),true,'passive review releases modeling command ownership');
 await page.locator('#advice-thickness-display').selectOption('alerts');await page.locator('[data-advice-filter=variation]').uncheck();
 const alert=page.locator('[data-select-alert]').first();await alert.click();await page.locator('[data-isolate-alert]').first().click();
 review=JSON.parse(await page.locator('#design-advice-review').getAttribute('data-review'));assert.equal(review.isolate,true);
 await page.locator('[data-ignore-alert]').first().click();assert.equal(JSON.parse(await page.locator('#design-advice-review').getAttribute('data-review')).ignored.length,1);await page.locator('[data-ignore-alert]').first().click();
 await page.locator('#advice-show-all').click();
 for(const tab of ['undercuts','draft','knifeEdges','thickness'])await page.locator('[role=tab][data-advice-tab='+tab+']').click();
 await page.screenshot({path:'.cache/manufacturing-analysis/ui-evidence/'+mode+'-advice.png'});
 for(const size of [{width:1200,height:420},{width:420,height:520}]){
  await page.setViewportSize(size);const panel=await page.locator('#design-advice-review').boundingBox(),footer=await page.locator('#design-advice-review footer').boundingBox();assert.ok(panel.x>=0&&panel.y>=0&&panel.x+panel.width<=size.width+1&&footer.y+footer.height<=size.height);
 }
 await page.setViewportSize({width:1200,height:800});
 await box(page,{x:40,count:4});await page.waitForFunction(()=>JSON.parse(document.querySelector('#design-advice-review').dataset.review).stale);
 assert.equal((await page.locator('canvas').evaluate(e=>JSON.parse(e.dataset.analysis))).manufacturing.some(i=>i.command==='designAdvice'),false,'edited model clears obsolete advice geometry');
 await page.locator('#advice-reanalyze').click();await page.locator('#solid-analysis-compute').click();await page.waitForFunction(()=>{const p=document.querySelector('#design-advice-review');return !p.hidden&&!JSON.parse(p.dataset.review).stale;},null,{timeout:120000});
 assert.equal(JSON.parse(await page.locator('#status').getAttribute('data-features')).length,4);
 await page.locator('[data-select-alert]').first().click();await page.locator('[data-isolate-alert]').first().click();let display=await page.locator('canvas').evaluate(e=>JSON.parse(e.dataset.analysis));assert.equal(display.isolated,true);assert.ok(display.surface.covered.includes('f4|0'),'Isolate masks the unrelated original solid');
 await page.screenshot({path:'.cache/manufacturing-analysis/ui-evidence/'+mode+'-isolate.png'});await page.locator('#advice-show-all').click();display=await page.locator('canvas').evaluate(e=>JSON.parse(e.dataset.analysis));assert.equal(display.isolated,false);assert.equal(display.surface.covered.some(key=>key.startsWith('f4|')),false,'Show all restores the unrelated solid');

 await page.locator('#advice-reanalyze').click();await page.locator('#manufacturing-highQuality').check();await page.locator('#solid-analysis-compute').click();await page.locator('#solid-analysis-cancel').click();await page.waitForFunction(()=>!document.querySelector('#viewport').dataset.solidAnalysis);
 assert.equal(JSON.parse(await page.locator('#status').getAttribute('data-features')).length,4,'Cancel never loses modeling edits');
 await page.locator('#advice-review-close').click();while(await page.locator('.analysis-row').count())await page.locator('.analysis-row [aria-label^=Delete]').first().click();
 await page.locator('#plastic-rules-button').click();await page.locator('#plastic-export').click();assert.equal(await page.locator('#plastic-library-json').inputValue(),valid);await page.locator('#plastic-done').click();
 console.log('PASS '+mode+': Draft, Accessibility, Minimum Radius, Design Advice and Plastic Rules');
}
