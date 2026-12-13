import { threadDimensions } from './thread-profile.js';
import { plainFailure } from './kernel-failure.js';
import { fieldNumber } from './expression-field.js';
import { pruneExpressions, withExpression } from './parameters.js';
import { provisionalThreadMesh } from './thread-preview.js';
import { mapRecords } from './instance-edit.js';
import { placementEdits } from './instance-edit-ui.js';
import { THREAD_CATALOG, THREAD_TYPES, threadEntry, threadDefinition, threadClasses, validateThread, compatibleThread, defaultThread, threadEqual, threadSupportFaces, threadFaceReference } from './thread.js';

const mm=v=>String(Number(v.toFixed(3)));
// Plain-language readout of the profile actually modeled for the current definition.
function dimensionReadout(d,f) {
 const gender=d.internal?'internal':'external';
 const sizes='major Ø'+mm(d.major)+' · pitch Ø'+mm(d.pitchDiameter)+' · minor Ø'+mm(d.minor)+' mm · pitch '+mm(d.pitch)+' mm · '+d.angle+'°';
 const basis=d.basis==='reference-dimensions'
  ?'Reference dimensions: published Fusion thread-library record for this size and class (a stored copy, not the current library).'
  :'Basic profile with standard clearance: '+f.class+' is a label only, not a certified fit. Class tolerance tables are not applied.';
 return {sizes:f.designation+' '+f.class+' ('+gender+'): '+sizes,basis};
}
export function createThreadUI({editor,viewport,changed}) {
 const $=id=>document.getElementById(id),panel=$('thread-panel');
 let session=null,timer=null,remember=false;
 const key='idea-foundry.thread-settings.v1';
 // Modeled vs cosmetic is remembered on its own, only after a successful OK. The legacy
 // Remember Size record may still carry modeled:false; it is deliberately ignored.
 const modeKey='idea-foundry.thread-mode.v1';
 function savedMode(){
  try{const m=JSON.parse(localStorage.getItem(modeKey));return m&&m.version===1&&typeof m.modeled==='boolean'?m.modeled:null;}catch{return null;}
 }
 const options=(node,values,value)=>{node.replaceChildren(...values.map(v=>{const o=document.createElement('option');o.value=v;o.textContent=v;return o;}));node.value=value;};
 // Persist only recognized definition fields; stale browser data must not replace
 // a newly picked large shaft with an unrelated remembered small thread.
 function savedSettings(){
  try {
   const saved=JSON.parse(localStorage.getItem(key));
   if(!saved?.remember||!saved.settings)return null;
   const f=saved.settings,entry=threadEntry(f);
   if(!entry?.designations.some(d=>d.label===f.designation))return null;
   return {threadType:entry.type,size:entry.size,designation:f.designation,
    direction:['right','left'].includes(f.direction)?f.direction:'right'};
  }catch{return null;}
 }
 function selectDefinition(cylinder,previous,explicitSize=false,saved=null){
  const preferred=explicitSize?previous:saved;
  const defaults=defaultThread(cylinder,previous?.threadType);
  const next={...defaults,...previous,...defaults,
   modeled:previous?.modeled??defaults.modeled,direction:previous?.direction??defaults.direction,
   fullLength:previous?.fullLength??true,reversed:previous?.reversed??false,offset:previous?.offset??0,
   length:previous?.fullLength===false?previous.length:defaults.length};
  if(preferred&&threadEntry(preferred)){
   const trial={...next,threadType:preferred.threadType,size:preferred.size,designation:preferred.designation,
    class:threadClasses(preferred.threadType,cylinder.internal)[0]};
   const entry=threadEntry(trial),pitch=entry.designations.find(d=>d.label===trial.designation)?.pitch;
   const actual=cylinder.radius*2,expected=cylinder.internal?entry.diameter-1.082532*pitch:entry.diameter;
   if(explicitSize||Math.abs(expected-actual)<=Math.max(.1,.01*actual))Object.assign(next,trial);
  }
  next.class=threadClasses(next.threadType,cylinder.internal)[0];
  return next;
 }
 // Offset and Length take numbers or expressions (kept in feature.expressions; dropped with Full Length, which stores neither).
 const candidate=()=>pruneExpressions({...session.feature,faces:session.selected.map(threadFaceReference),id:editor.state.draft?.id});
 function error(){
  if(!session)return '';
  try{const f=candidate();validateThread(f);session.selected.forEach(face=>compatibleThread(face.cylinder,f));return '';}catch(e){return e.message;}
 }
 // Physical preview is display-only and updates before the exact build is even queued.
 function refreshProvisional(){
  if(!session)return;
  session.provisional=session.inputMesh&&!error()?provisionalThreadMesh(session.inputMesh,candidate()):null;
 }
 function fill() {
  const f=session.feature;
  options($('thread-type'),THREAD_TYPES,f.threadType);
  options($('thread-size'),THREAD_CATALOG.filter(e=>e.type===f.threadType).map(e=>e.size),f.size);
  options($('thread-designation'),threadEntry(f).designations.map(d=>d.label),f.designation);
  options($('thread-class'),threadClasses(f.threadType,session.selected[0]?.cylinder.internal??(f.class.endsWith('H')||f.class.endsWith('B'))),f.class);
  for(const [id,field] of [['modeled','modeled'],['full-length','fullLength'],['reverse','reversed']])$('thread-'+id).checked=f[field];
  $('thread-direction').value=f.direction;
  $('thread-offset').value=f.expressions?.offset??f.offset;$('thread-length').value=f.expressions?.length??f.length;
  $('thread-remember').checked=remember;
 }
 function update(immediate=false){
  if(!session)return;
  session.notice='';
  refreshProvisional();
  clearTimeout(timer);editor.discardPreview();
  const owned=session;
  if(!error())timer=setTimeout(()=>{if(session===owned)void editor.preview(candidate());},immediate?0:220);
  changed();
 }
 // A face of a placement of a component is threaded on its definition, so every placement is (instance-edit.js): its record becomes
 // the definition's record of the same face; one that cannot be matched is refused, never moved onto another face.
 const definitionFaces=(faces,mesh)=>{const edits=placementEdits(mesh);return mapRecords(faces,edits.face,f=>f.body+'|'+f.index);};
 function start(selected=[]){
  if(session||editor.state.draft||editor.state.pending)return false;
  const mapped=definitionFaces(selected.filter(f=>f.cylinder),editor.state.mesh);
  const faces=mapped.problem?[]:mapped.records;
  const saved=savedSettings();remember=Boolean(saved);
  let feature={...defaultThread(faces[0]?.cylinder),...(saved??{}),modeled:savedMode()??true};
  if(faces[0])feature=selectDefinition(faces[0].cylinder,feature,false,saved);
  session={feature,selected:faces.slice(0,8),inputMesh:editor.state.mesh,notice:'',explicitSize:false,provisional:null};
  if(!editor.begin({...feature,faces:[]})){session=null;return false;}
  fill();update(true);
  if(mapped.problem){session.notice=mapped.problem;changed();}$('thread-faces').focus();return true;
 }
 function pick(picked){
  if(!session||editor.state.pending)return false;
  if(!picked?.cylinder){session.notice='Select a complete internal or external cylindrical face.';changed();return true;}
  const mapped=definitionFaces([picked],session.inputMesh??editor.state.mesh);
  if(mapped.problem){session.notice=mapped.problem;changed();return true;}
  const face=mapped.records[0];
  const index=session.selected.findIndex(f=>f.body===face.body&&f.index===face.index);
  if(index>=0)session.selected.splice(index,1);
  else if(session.selected.length>=8){session.notice='Select at most 8 faces.';changed();return true;}
  else {
   if(!session.selected.length)session.feature=selectDefinition(face.cylinder,session.feature,session.explicitSize,remember?savedSettings():null);
   session.selected.push(face);
  }
  fill();update();return true;
 }
 function edit(index){
  const f=editor.state.features[index];if(f?.type!=='thread')return false;
  session={feature:structuredClone(f),selected:[],inputMesh:editor.state.mesh,notice:'Loading input faces…',loading:true,originalMode:f.modeled,provisional:null};
  if(!editor.begin(null,index)){session=null;return false;}
  fill();const owned=session;
  void editor.inputMesh().then(mesh=>{
   if(session!==owned)return;session.inputMesh=mesh;
   session.selected=threadSupportFaces(f,mesh);
   session.loading=false;
   session.notice=session.selected.length===f.faces.length?'':'A support face is missing. Reselect the cylindrical faces.';
   fill();refreshProvisional();if(session.selected.length===f.faces.length)void editor.preview(candidate());changed();
  }).catch(e=>{if(session===owned){session.loading=false;session.notice=e.message;changed();}});
  return true;
 }
 function cancel(){if(!session)return false;clearTimeout(timer);session=null;editor.cancel();changed();return true;}
 async function confirm(){
  if(!session||session.loading||editor.state.pending||editor.state.previewPending||editor.state.error||error()||!editor.state.previewFeature||!threadEqual(editor.state.previewFeature,candidate()))return false;
  clearTimeout(timer);const f=candidate(),originalMode=session.originalMode;
  // The editor's change notification may clear the session before this resumes, so keep what is needed.
  if(!await editor.apply(f))return false;
  try{if(remember){const {threadType,size,designation,class:cls,direction}=f;localStorage.setItem(key,JSON.stringify({remember:true,settings:{threadType,size,designation,class:cls,direction}}));}else localStorage.removeItem(key);}catch{/* preferences are optional */}
  // New threads always record the applied mode; an edit records it only when that edit changed the mode.
  try{if(originalMode===undefined||originalMode!==f.modeled)localStorage.setItem(modeKey,JSON.stringify({version:1,modeled:f.modeled}));}catch{/* preferences are optional */}
  session=null;changed();return true;
 }
 function render(state,{unavailable=false}={}){
  panel.hidden=!session;
  const canStart=!unavailable&&!state.draft&&!state.pending&&Boolean(state.mesh?.faces.some(f=>f.cylinder));
  $('tool-thread').disabled=!canStart;$('create-menu-thread').disabled=!canStart;
  $('tool-thread').setAttribute('aria-pressed',String(Boolean(session)));
  if(!session)return;
  if(state.draft?.type!=='thread'){clearTimeout(timer);session=null;panel.hidden=true;return;}
  $('thread-faces').textContent=session.selected.length+' selected — click to add/remove';
  const problem=error()||state.error;
  const matching=Boolean(state.previewFeature)&&threadEqual(state.previewFeature,candidate())&&!state.previewPending&&!problem;
  const provisional=Boolean(session.provisional)&&!problem&&!matching;
  panel.dataset.previewState=problem?'blocked':matching?'ready':'updating';
  panel.dataset.interactivePreview=provisional?'true':'false';
  let adjustment='',dims=null;
  const c=session.selected[0]?.cylinder,f=candidate();
  try{
   if(c)dims=compatibleThread(c,f).dimensions;
   else{const entry=threadEntry(f),pitch=threadDefinition(f)?.pitch,internal=f.class.endsWith('H')||f.class.endsWith('B');
    if(entry&&pitch)dims=threadDimensions({diameter:entry.diameter,pitch,standard:f.threadType},internal);}
  }catch{dims=null;}
  if(dims){
   const text=dimensionReadout(dims,f);
   $('thread-dimensions').textContent=text.sizes;$('thread-basis').textContent=text.basis;panel.dataset.basis=dims.basis;
  }else{
   $('thread-dimensions').textContent='Actual thread dimensions are not available for this selection.';$('thread-basis').textContent='';delete panel.dataset.basis;
  }
  if(!problem&&session.feature.modeled&&c&&dims){
   const target=dims.internal?dims.minor:dims.major,actual=c.radius*2;
   if(Math.abs(target-actual)>.00001){
    const designation=f.designation.split(' ')[0];
    adjustment='Resizing threaded region: Ø'+mm(actual)+' → Ø'+mm(target)+' mm (actual '+(dims.internal?'minor':'major')+' diameter for nominal '+designation+')'+(session.selected.length>1?'; first of '+session.selected.length+' faces shown':'')+'. ';
   }
  }
  // The chosen mode is always stated plainly; success is only claimed once a matching worker result exists.
  panel.dataset.mode=f.modeled?'modeled':'cosmetic';
  $('thread-mode').textContent=f.modeled
   ?'Modeled — physical geometry: real thread grooves are cut into the solid.'
   :'Cosmetic — appearance only: no physical grooves; the solid and its silhouette stay smooth.';
  $('thread-note').textContent=session.notice||(problem?'Preview unavailable: '+plainFailure(problem,{command:'thread'}):provisional?'Interactive preview · calculating exact geometry':adjustment+(!matching?'Updating thread preview…':f.modeled?'Modeled preview ready: physical thread geometry will be cut.':'Cosmetic preview ready: no physical grooves, solid unchanged.'));
  $('thread-ok').disabled=state.pending||session.loading||Boolean(error())||Boolean(state.error)||state.previewPending||!state.previewFeature||!threadEqual(state.previewFeature,candidate());
  for(const input of panel.querySelectorAll('input,select,button'))if(!['thread-ok','thread-cancel'].includes(input.id))input.disabled=state.pending||session.loading;
  $('thread-cancel').disabled=state.pending;
  $('thread-offset').disabled=state.pending||session.feature.fullLength;
  $('thread-length').disabled=state.pending||session.feature.fullLength;
  $('thread-reverse').disabled=state.pending||session.feature.fullLength;
  $('thread-offset-row').hidden=session.feature.fullLength;
  $('thread-length-row').hidden=session.feature.fullLength;
  $('thread-reverse-row').hidden=session.feature.fullLength;
  panel.setAttribute('aria-busy',String(state.previewPending||state.pending));
 }
 panel.addEventListener('change',e=>{
  if(!session||editor.state.pending)return;
  const f=session.feature,id=e.target.id;
  if(id==='thread-remember'){remember=e.target.checked;return;}
  if(id==='thread-type'){session.explicitSize=false;f.threadType=e.target.value;const entry=THREAD_CATALOG.find(e=>e.type===f.threadType);f.size=entry.size;f.designation=entry.designations[0].label;f.class=threadClasses(f.threadType,session.selected[0]?.cylinder.internal??false)[0];fill();}
  else if(id==='thread-size'){session.explicitSize=true;f.size=e.target.value;f.designation=threadEntry(f).designations[0].label;fill();}
  else if(id==='thread-designation'){session.explicitSize=true;f.designation=e.target.value;}
  else if(id==='thread-class')f.class=e.target.value;
  else if(id==='thread-direction')f.direction=e.target.value;
  else if(id==='thread-modeled')f.modeled=e.target.checked;
  else if(id==='thread-full-length'){f.fullLength=e.target.checked;fill();}
  else if(id==='thread-reverse')f.reversed=e.target.checked;
  else return;
  update();
 });
 for(const field of ['offset','length'])$('thread-'+field).addEventListener('input',e=>{if(session){session.feature=withExpression(session.feature,field,e.target.value);session.feature[field]=fieldNumber(e.target.value,'mm');update();}});
 $('thread-clear').addEventListener('click',()=>{if(session){session.selected=[];update();}});
 $('thread-faces').addEventListener('click',()=>{session.notice='Click cylindrical faces in the viewport to add or remove them.';changed();});
 $('thread-ok').addEventListener('click',()=>void confirm());
 $('thread-cancel').addEventListener('click',cancel);
 // The message part of the panel's note for `state` (messages.js routes the editor's error by it, from the state, not the page).
 function panelMessage(state){
  if(!session)return '';
  const problem=error()||state.error;
  return session.notice||(problem?'Preview unavailable: '+plainFailure(problem,{command:'thread'}):'');
 }
 return {panelMessage,get active(){return Boolean(session);},get inputMesh(){return session?.inputMesh;},start,edit,cancel,confirm,render,pick,
  visibleMesh(){
   if(!session)return null;
   const state=editor.state,problem=error()||state.error;
   const matching=Boolean(state.previewFeature)&&threadEqual(state.previewFeature,candidate())&&!state.previewPending&&!problem;
   if(matching)return state.previewMesh;
   if(!problem&&session.provisional)return session.provisional;
   return session.inputMesh;
  },
  // The bodies the thread changes (its faces' bodies: definitions where they were picked on placements), for the instance warning.
  targetBodies(){return session?session.selected.map(f=>f.body):[];},
  selectedFaces(mesh){return session?.selected.map(f=>mesh?.faces.find(face=>face.body===f.body&&face.index===f.index&&face.cylinder)).filter(Boolean)??[];},
  pickAt(e){return pick(viewport.pickInputFace(e.clientX,e.clientY));},
 };
}
