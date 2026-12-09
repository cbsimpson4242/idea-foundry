import {createPlasticRuleStore,plasticRule} from './plastic-rules.js';
import {esc} from './manufacturing-ui.js';
export const PLASTIC_RULE_STORAGE='idea-foundry.plastic-rules.v1';
export function parseRuleLibrary(text){
 const data=typeof text==='string'?JSON.parse(text):structuredClone(text);
 if(!data||!Array.isArray(data.rules)||!Array.isArray(data.assignments)||!('defaultId'in data))throw new Error('A library needs rules, defaultId and assignments.');
 if(data.rules.length&&data.defaultId===null)throw new Error('A nonempty library needs an explicit design default.');
 if(data.rules.some(r=>typeof r.material!=='string'||!r.material.trim()))throw new Error('Every rule needs an explicit material name.');
 if(data.rules.some(r=>r.density!==undefined&&r.density!==null&&(typeof r.density!=='number'||!Number.isFinite(r.density)||r.density<=0)))throw new Error('Density must be a positive finite number in g/cm³, or null.');
 if(data.defaultId!==null&&typeof data.defaultId!=='string')throw new Error('Default rule ID must be a string or null.');
 if(data.rules.some(r=>r.densityUnits!==undefined&&r.densityUnits!=='g/cm³'))throw new Error('Rule library density units must be g/cm³.');
 if(data.rules.some(r=>!r||typeof r.id!=='string'||!r.id.trim()))throw new Error('Each rule needs an explicit ID.');
 if(data.assignments.some(a=>!Array.isArray(a)||a.length!==2||a.some(x=>typeof x!=='string'||!x.trim()))||new Set(data.assignments.map(a=>a[0])).size!==data.assignments.length)throw new Error('Component assignments must be unique ID pairs.');
 const probe=createPlasticRuleStore();probe.import(data);return probe.export();
}
export function ruleFromFields(fields){
 if(!fields.material?.trim())throw new Error('Name the material; no material properties are assumed.');
 const input={...fields};for(const key of ['nominalThickness','minThickness','maxThickness','maxVariationPct','minDraft','knifeGap']){if(String(fields[key]).trim()==='')throw new Error('Enter every rule threshold explicitly.');input[key]=Number(fields[key]);}
 return plasticRule(input);
}
export function createPlasticRulesUI({container,changed,getAssembly=()=>null,setComponentRule=()=>false}){
 const store=createPlasticRuleStore(),dialog=document.createElement('dialog');dialog.id='plastic-rules-panel';dialog.setAttribute('aria-label','Plastic Rules');container.append(dialog);
 let editing=null,problem='',storageAvailable=true;
 try{const saved=localStorage.getItem(PLASTIC_RULE_STORAGE);if(saved)store.import(parseRuleLibrary(saved));}catch(error){problem='Stored library was not loaded: '+error.message;if(error.name==='SecurityError')storageAvailable=false;}
 dialog.innerHTML='<header><h2>Plastic Rules</h2><button type="button" id="plastic-close" aria-label="Close Plastic Rules">×</button></header><div class="plastic-scroll"><p class="analysis-note">All current solids belong to root. A root assignment overrides the design default. Enter thresholds for your material and process; no safe values are assumed.</p><div id="plastic-library"></div><button type="button" id="plastic-new">Create rule</button><form id="plastic-form"><h3 id="plastic-form-title">New rule</h3>'+[['name','Rule name','text'],['material','Material name','text'],['nominalThickness','Nominal thickness (mm)','number'],['minThickness','Minimum thickness (mm)','number'],['maxThickness','Maximum thickness (mm)','number'],['maxVariationPct','Maximum variation (%)','number'],['minDraft','Minimum draft (°)','number'],['knifeGap','Knife gap threshold (mm)','number'],['density','Density (g/cm³, optional)','number']].map(([key,label,type])=>'<label>'+label+'<input id="plastic-'+key+'" name="'+key+'" type="'+type+'" '+(type==='number'?'step="any"':'')+' '+(key!=='density'?'required':'')+'></label>').join('')+'<button type="submit" id="plastic-save">Save rule</button></form><p id="plastic-message" role="status"></p><h3>Library JSON</h3><textarea id="plastic-library-json" aria-label="Plastic rule library JSON" rows="5"></textarea><div><button type="button" id="plastic-export">Export library</button><button type="button" id="plastic-import">Import JSON</button><label class="plastic-file">Import file<input id="plastic-import-file" type="file" accept=".json,application/json"></label></div><p class="analysis-note">This library is remembered in this browser separately from model history. Export JSON for a portable backup. Optional density does not change the current uniform-density Center of Mass or create a mass result.</p></div><footer><button type="button" id="plastic-done">Done</button></footer>';
 const $=q=>dialog.querySelector(q);
 // Real components: each non-root component can name its own rule; empty inherits from its parent, then the root rule / design default.
 const componentRules=rows=>{
  const list=(getAssembly()?.components??[]).filter(c=>c.id!=='root');
  if(!list.length)return '';
  return '<fieldset id="plastic-components"><legend>Component rules</legend>'+list.map(c=>'<label>'+esc(c.name)+'<select data-component-rule="'+esc(c.id)+'" aria-label="Plastic rule for '+esc(c.name)+'"><option value="">Inherit from parent</option>'+(c.plasticRule&&!rows.some(r=>r.id===c.plasticRule)?'<option value="'+esc(c.plasticRule)+'" selected>⚠ Missing rule</option>':'')+rows.map(r=>'<option value="'+esc(r.id)+'" '+(r.id===c.plasticRule?'selected':'')+'>'+esc(r.name)+'</option>').join('')+'</select></label>').join('')+'</fieldset>';
 };
 function render(){
  const rows=store.list(),data=store.export(),root=new Map(data.assignments).get('root');
  $('#plastic-library').innerHTML='<label>Design default<select id="plastic-default"><option value="" '+(rows.length?'disabled':'selected')+'>No rule</option>'+rows.map(r=>'<option value="'+esc(r.id)+'" '+(r.id===store.defaultId?'selected':'')+'>'+esc(r.name)+'</option>').join('')+'</select></label><label>Root component rule<select id="plastic-root"><option value="">Use design default</option>'+rows.map(r=>'<option value="'+esc(r.id)+'" '+(r.id===root?'selected':'')+'>'+esc(r.name)+'</option>').join('')+'</select></label>'+componentRules(rows)+'<div>'+rows.map(r=>'<div class="plastic-rule-row" data-rule="'+esc(r.id)+'"><span>'+esc(r.name)+' · '+esc(r.material)+'</span><button type="button" data-edit-rule="'+esc(r.id)+'">Edit</button><button type="button" data-delete-rule="'+esc(r.id)+'">Delete</button></div>').join('')+'</div>';
  $('#plastic-message').textContent=problem+(storageAvailable?'':' Library is session-only: browser storage is unavailable.');$('#plastic-form-title').textContent=editing?'Edit rule':'New rule';
 }
 function blank(){editing=null;$('#plastic-form').reset();problem='';render();}
 function open(){render();if(!dialog.open)dialog.showModal();changed();}
 function close(){dialog.close();changed();}
 function importText(text){try{const restored=parseRuleLibrary(text);store.import(restored);editing=null;$('#plastic-form').reset();problem='Library imported.';}catch(error){problem='Import rejected; library unchanged. '+error.message;}render();}
 store.subscribe(()=>{try{localStorage.setItem(PLASTIC_RULE_STORAGE,JSON.stringify(store.export()));storageAvailable=true;}catch{storageAvailable=false;}render();changed();});
 dialog.addEventListener('click',event=>{
  const edit=event.target.closest('[data-edit-rule]'),remove=event.target.closest('[data-delete-rule]');
  if(edit){editing=edit.dataset.editRule;const rule=store.get(editing);for(const el of $('#plastic-form').elements)if(el.name)el.value=rule[el.name]??'';problem='';render();}
  if(remove){store.remove(remove.dataset.deleteRule);if(editing===remove.dataset.deleteRule)blank();}
 });
 $('#plastic-form').onsubmit=event=>{event.preventDefault();try{const input=ruleFromFields(Object.fromEntries(new FormData($('#plastic-form'))));if(editing)store.edit(editing,input);else store.create(input);blank();problem='Rule saved.';}catch(error){problem=error.message;}render();};
 dialog.addEventListener('change',event=>{
  if(event.target.dataset.componentRule!==undefined){if(!setComponentRule(event.target.dataset.componentRule,event.target.value||null))problem='The component rule could not be changed right now.';else problem='';render();return;}
  if(event.target.id==='plastic-default'&&event.target.value)store.setDefault(event.target.value);
  if(event.target.id==='plastic-root'){if(event.target.value)store.assign('root',event.target.value);else store.import({...store.export(),assignments:store.export().assignments.filter(([id])=>id!=='root')});}
 });
 $('#plastic-new').onclick=blank;$('#plastic-close').onclick=close;$('#plastic-done').onclick=close;
 $('#plastic-import').onclick=()=>importText($('#plastic-library-json').value);
 $('#plastic-import-file').onchange=async event=>{const file=event.target.files[0];if(file)importText(await file.text());};
 $('#plastic-export').onclick=()=>{const text=JSON.stringify(store.export(),null,2);$('#plastic-library-json').value=text;const url=URL.createObjectURL(new Blob([text],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='plastic-rules.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 dialog.addEventListener('keydown',event=>event.stopPropagation());
 dialog.addEventListener('close',()=>changed());dialog.addEventListener('cancel',()=>changed());
 render();return {store,open,close,get active(){return dialog.open;}};
}
