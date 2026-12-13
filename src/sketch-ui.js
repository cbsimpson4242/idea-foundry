import { createProfileExtrudeGizmo } from './profile-extrude-gizmo.js';
import { showPanelMessage } from './messages.js';
import { handleSnapStep, snapLength } from './drag-snap.js';
import { distanceForDirection, extrusionArrows, heightOnPlane, withOptions } from './extrude-options.js';
import { TARGET_OPERATIONS, toggleTarget, withTargets } from './extrude-targets.js';
import { expressionRecorder, fieldNumber, fieldText, readField, refreshField } from './expression-field.js';
import { pruneExpressions } from './parameters.js';
import { sketchControls, rectangleOf, placeSketchHandle, dragMoved } from './sketch-handles.js';
import { placeLabel, leaderEnd } from './overlay-layout.js';
import { createSketchDraft } from './sketch-draft.js';
import { emptySketch, curveOf, coordinates, entityOf, entityPointIds, isDimension, ORIGIN, X_AXIS, Y_AXIS } from './sketch-model.js';
import { curveSamples, distance, circumcircle, distanceToCurve } from './sketch-geometry.js';
import { curveSnap, pickSnap, SNAP_LABELS, snapTargets } from './sketch-snap.js';
import { typedConstraints, typedPlacement, typedStep, typedValues } from './sketch-typed.js';
import { EXACT_DEGREES, exactInference, exactTangents, inferArcThrough, inferDirection, inferLineTouch, inferredSpecs, inferRoundTouch, snapSpecs, tangentSources } from './sketch-infer.js';
import { createGizmoField, formatFieldValue } from './gizmo-field.js';
import { CLICKS, OPEN_ENDED, polygonSides } from './sketch-create.js';
import { constraintStatus, fixedPoints, NAMES } from './sketch-solver.js';
import { CONSTRAINT_PICKS, constraintFor, dimensionFor, dimensionGeometry, dimensionText, GLYPHS, glyphAnchors, labelPoint } from './sketch-dimension.js';
import { breakSketch, chamferGeometry, chamferSketch, extendSketch, filletGeometry, filletSketch, mirrorSketch, moveSketch, offsetGeometry, offsetSide, offsetSketch, selectionCentre, trimPreview, trimSketch } from './sketch-modify.js';
import { analyzeSketchCached, pickProfiles, profilePicked, sketchAnalysisKey } from './sketch-profiles.js';
import { profileTargets, textGeometry, textOfLine } from './sketch-text.js';
import { fontSerial, onFontsChanged } from './sketch-text-fonts.js';
import { createSketchTextUI } from './sketch-text-ui.js';
import { screenPath } from './sketch-screen-path.js';
import { drawingStyle, mergeChunks, profileTriangles, sketchChunk } from './sketch-drawing.js';
import { ShapeUtils, Vector2 } from 'three';
import { planePoint, frameOf, toPlaneCoordinates } from './frames.js';
import { createPatternHandles } from './pattern-handles.js';
import { createSketchPattern, updateSketchPattern, normalizeSketchPattern, patternSlots } from './sketch-patterns.js';
import { resolveFeatures } from './document.js';
import { displayName, featuresBefore, geometryFeatures, previewDocument } from './timeline-view.js';
import { pickMark } from './construction-picks.js';
import { folderClickShows, folderVisibility } from './browser-panel.js';

const NS='http://www.w3.org/2000/svg';

const el=(name,attrs={})=>{const e=document.createElementNS(NS,name);for(const [k,v]of Object.entries(attrs))e.setAttribute(k,v);return e;};
const clone=structuredClone;
export function createSketchUI({instant:instantHooks=null,editor,viewport,container,canStart,commitMetadata=()=>({}),supportFromPick,selectedSupport,changed,closeMenu,patternPicking=()=>false,patternPick=()=>{},visibilityChanged=()=>{},selectSketch=()=>{},extrudePickingChanged=()=>{},statusNote=()=>'',extrudeKey=()=>false,extrudeFromSketch=()=>{},extrudeOptions,extrudeWaiting=()=>false,extrudePick=()=>{},hiddenBodies=()=>[],extrudeMix=null}){
 // `extrudeMix` (main.js): a face Extrude open with sketch profiles picked beside its faces, or ready to take some (Fusion's mixed
 // Extrude): state() -> { sketch (null: any of `sketches`), profiles, sketches (the ids of the sketches before the step: no other
 // takes hover or clicks, so a later sketch's profile lets them through to the face under it) } or null, and toggle(sketchId, key)
 // when a profile is clicked; faceFirst(event): whether a click (or hover) there takes the face under the profile instead (a face
 // Extrude with faces and no profiles; Shift puts the profile first).
 // A click on a flat face inside this profile Extrude hands it over to the face Extrude (handOffExtrusion).
 const $=s=>document.querySelector(s);
 const panel=$('#sketch-panel'), layer=$('#sketch-layer'), tree=$('#browser-sketches');
 // The one Extrude panel (extrude-ui.js owns it and its option rows, `extrudeOptions`); a profile Extrude fills its Distance, Operation,
 // note and OK while it runs.
 const distanceInput=$('#extrude-distance'),operationInput=$('#extrude-operation'),extrudeError=$('#extrude-error'),extrudeOk=$('#extrude-ok');
 const skPatPanel=$('#sketch-pattern-panel');
 let skPatState=null,skPatPreview=null;
 const patternHandleHost=el('svg',{id:'sketch-repeat-handles'});container.append(patternHandleHost);
 const patternHandles=createPatternHandles({host:patternHandleHost,viewport,container,change(key,value){if(!skPatState)return;skPatState[key]=value;if(skPatState.texts)delete skPatState.texts[key];previewSketchPattern();}});
 const ribbon=$('#sketch-ribbon'), controls=$('#sketch-controls'), discardDialog=$('#sketch-discard');
 const profileNotices=document.createElement('div');profileNotices.id='sketch-profile-notices';profileNotices.setAttribute('role','status');profileNotices.hidden=true;container.append(profileNotices);
 const buttons=[$('#create-sketch'),$('#create-menu-sketch')];
 const inputs={u:$('#sketch-u'),v:$('#sketch-v'),size:$('#sketch-size'),second:$('#sketch-second')};
 let savedView=null;
 // `autoTargets`: a new Extrude's participating bodies (extrude-targets.js) are still the default, the shown bodies its profiles
 // reach, which the kernel works out with every preview; picking a body in Objects makes the list the user's own.
 let autoTargets=false,explicitOperation=false,extrudePreview=Promise.resolve(false),extrudeAnchor=null,extrudeFrame=null,lastShown=null,extrudeInput=null,extrudeSource=null;
 // A note in the panel's line that waits for the model before the step (extrusionNotice `untilInput`), and whether this profile
 // Extrude has needed that model as a pick target for faces (wantFacePick, extrude-ui.js).
 let inputNote='',facePick=false;
 // Each canvas arrow edits the value its current arrow names ('distance' or 'distance2'); see extrusionArrows.
 const arrowKeys=['distance','distance2'];
 const setArrowValue=(key,raw)=>{if(key==='distance')distanceInput.value=raw;else extrudeOptions.setText('distance2',raw);};
 // The taper each arrow's grip edits: side 2 of Two Sides has its own; Symmetric shares side 1's.
 const taperKey=slot=>slot===1&&extrudeOptions.texts.direction==='two'?'taper2':'taper';
 // A distance arrow drag draws its instant preview (instant-previews.js, extrude-proxy.js) when it can and asks for the exact build when the
 // pointer rests or lets go (`instantHooks`: begin / live / end); otherwise each drag event previews exactly, as before.
 const gizmoHandlers=(slot)=>({start:()=>{viewport.setNavigationEnabled(false);instantHooks?.begin();},end:()=>{viewport.setNavigationEnabled(true);instantHooks?.end();},change:raw=>{if(phase!=='extrude')return;setArrowValue(arrowKeys[slot],raw);if(instantHooks?.live())liveExtrusion();else previewExtrusion();},
  taperChange:raw=>{if(phase!=='extrude')return;extrudeOptions.setText(taperKey(slot),raw);previewExtrusion();}});
 const extrudeGizmo=createProfileExtrudeGizmo(container,viewport,gizmoHandlers(0));
 const extrudeGizmo2=createProfileExtrudeGizmo(container,viewport,{...gizmoHandlers(1),id:'profile-extrude-gizmo-2',labelId:'profile-extrude-label-2',text:'Side 2 ',aria:'Canvas side 2 extrusion distance',avoid:()=>extrudeGizmo.placed});
 // A change of the shared option rows while this Extrude runs (extrude-ui.js routes it here).
 function extrudeOptionChanged(name){
  if(phase!=='extrude')return;
  const value=Number(distanceInput.value);
  // Two Sides and Symmetric measure positive lengths; All picks up the side the arrow pointed to.
  if(name==='direction'&&distanceInput.value.trim()!==''&&Number.isFinite(value))distanceInput.value=String(distanceForDirection(extrudeOptions.texts.direction,value));
  if(name==='extent'&&extrudeOptions.texts.extent==='all'&&Number.isFinite(value))extrudeOptions.setText('flip',value<0);
  if(name==='notice'||name==='picking'){refresh();return;}
  void previewExtrusion();
 }
 let phase=null,draft=null,plane=null,tool='line',positions=[],cursor=null,selected=[],drag=null,error='',construction=false;
 // Create/Modify tool state (see sketch-create.js and sketch-modify.js).
 const MODIFY=['trim','extend','break','fillet','chamfer','offset','mirror','move'];
 // Tools that never act on a text's baseline (sketch-modify.js): it places the text, so the pointer passes over it to other curves.
 const NOT_BASELINE=['trim','extend','break','fillet','chamfer'];
 // Picking tools: Sketch Dimension, the constraint tools (one per constraint kind) and Project.
 const CONSTRAINT_TOOLS=Object.keys(CONSTRAINT_PICKS);
 const PICKING=['dimension','project',...CONSTRAINT_TOOLS];
 let picks=[],offer=null,labelDrag=null,dimEdit=null,status=null,projectToken=0,lastLabelPress=null;
 const LEGACY_PREVIEW=['line','rectangle','circle','arc'];
 let polygonMode='inscribed',tangentStart=null,sweep=null,note='',mod=null;
 // Typed sizes while drawing (sketch-typed.js): the text typed per field of the next click, what earlier clicks of the entity had
 // typed, what each click snapped to or inferred (sketch-infer.js), the line the chain continues from, the last pointer event over
 // the canvas since the last click (null: the pointer has not moved since), and the last hover's placement.
 let typedTexts={},typedFrom={},stepTyped={},clickInfo=[],lastLine=null,lastPointer=null,hoverPick=null,typedFor=null,typedTool=null,typedSerial=0;
 // The sketch just finished (its id and the document it went into): Extrude with nothing selected takes its only profile.
 let justFinished=null;
 const resetTyping=()=>{typedTexts={};typedFrom={};stepTyped={};clickInfo=[];lastLine=null;hoverPick=null;};
 // The sketch as the session began (to tell whether Cancel Sketch discards anything), and a short status hint (Esc with nothing left to end).
 let startSignature='',hint='';
 const resetMod=()=>{mod={objects:[],line:null,field:'objects',picks:[],chain:[],side:{left:1,outward:1},base:null,hover:null,typed:false};};resetMod();
 // Mirror and Move/Copy start from an explicit Select-tool selection (not from what was just drawn).
 const setTool=next=>{if(textUI.open)textUI.dismiss();if(next==='text')textUI.prepare();const explicit=tool==='select';tool=next;hint='';positions=[];tangentStart=null;sweep=null;resetMod();resetTyping();picks=[];closeDimEdit();if((next==='mirror'||next==='move')&&explicit){mod.objects=selectedEntities();if(next==='mirror'&&mod.objects.length)mod.field='line';}if(next!=='select')selected=[];};
 // Selected entity ids; a selected stand-alone point counts as its point entity.
 const selectedEntities=()=>{const s=sketch();if(!s)return [];return [...new Set(selected.flatMap(id=>entityOf(s,id)?[id]:s.entities.filter(e=>e.kind==='point'&&e.p===id).map(e=>e.id)))];};
 let profileSelection=null,extrusion=null,extrusionIndex=null,hidden=new Set(),treeSignature='',lastState=null,serial=0;
 // The Sketches folder folded away in the Browser (this session only, like the component folders).
 let foldedSketches=false;
 // Idle selection of sketch curves (keys `sketchId|entityId`) is owned by the editor's selection model; this layer only draws it.
 let idleSel=new Set(),idlePre=null,idleEnabled=true,idleCache=null,idleSignature='';
 const active=()=>Boolean(phase);
 // While the Text panel is open the sketch shown is its preview (sketch-text-ui.js).
 const sketch=()=>phase==='spat'&&skPatPreview?.ok?skPatPreview.sketch:textUI.open?structuredClone(textUI.shown):draft?.sketch;
 const say=message=>{error=message;refresh();};
 const update=()=>{error='';hint='';serial++;refresh();};
 const doc=()=>editor.state.features;
 const textUI=createSketchTextUI({container,anchor:panel,host:{sketch:()=>draft.sketch,draft:()=>draft,plane:()=>plane,construction:()=>construction,project:p=>viewport.project(p),pending:()=>Boolean(editor.state.pending),redraw:()=>refresh(),
  committed(id){selected=[id];tool='select';note='';update();},remove(id){const r=draft.remove([id]);if(r?.ok===false){say(r.error);return;}selected=[];update();}}});
 // Text drawn while its font was loading is drawn again once the font is here (sketch-text-fonts.js; fontSerial keys the groups).
 onFontsChanged(()=>refresh());
 // Geometry (sketches to draw, extrude, pick) comes only from what is in the shown model: nothing after the marker, suppressed or broken.
 const geo=()=>geometryFeatures(editor.state).map(f=>live(f));
 const supportPlane=s=>typeof s==='string'?{placement:{origin:s},plane:s}:s;
 // A finished sketch as the model shows it: projected geometry the kernel found again replaces the stored copy.
 const live=(f,state=lastState||editor.state)=>{const p=f?.type==='sketch'?state.mesh?.sketchProjections?.[f.id]:null;return p?{...f,...structuredClone(p)}:f;};
 function begin(s,index=null){
  const initial=index===null?emptySketch(s.placement):live(doc()[index]);
  savedView=viewport.viewPose();
  plane=s.plane;construction=false;draft=createSketchDraft(initial);positions=[];selected=[];tool='line';phase='draw';error='';note='';resetMod();resetTyping();tangentStart=null;sweep=null;profileSelection=null;justFinished=null;
  if(!editor.begin(index===null?initial:null,index)){phase=null;draft=null;return;}
  draft=createSketchDraft({...initial,id:editor.state.draft.id});startSignature=JSON.stringify(draft.sketch);hint='';
  // Keep local +u to screen right and +v up, including non-world-aligned faces.
  const bounds=initial.points.length?initial.points:null;
  const faceCentre=s.face?.bounds ? toPlaneCoordinates(plane,s.face.bounds.min.map((value,axis)=>(value+s.face.bounds.max[axis])/2)) : [0,0];
  const centre=bounds?[bounds.reduce((n,p)=>n+p.u,0)/bounds.length,bounds.reduce((n,p)=>n+p.v,0)/bounds.length]:faceCentre;
  if(index!==null){tool='select';selected=initial.entities.length?[initial.entities.at(-1).id]:[];}
  viewport.squareOn(plane,centre);refresh();
 }
 function start(){
  closeMenu();if(!canStart())return;
  phase='plane';error='';positions=[];profileSelection=null;
  const support=selectedSupport();if(support)choose(support);else {changed();refresh();}
 }
 function choose(s){if(phase!=='plane')return false;const support=supportPlane(s);if(!support)return false;begin(support);return true;}
 function edit(index){
  if(!canStart())return;
  const f=doc()[index];if(f.type==='profile-extrude'){beginExtrusion(clone(f),index);return;}
  let resolved;try{resolved=resolveFeatures([...featuresBefore(editor.state,index),f]).at(-1);}catch{say('The plane or face this sketch sits on is no longer in the model. Repair or delete the earlier step first.');return;}
  begin({plane:resolved.plane},index);
 }
 function cancel(){
  if(!active())return false;
  serial++;extrudeGizmo.release();extrudeGizmo2.release();extrudeOptions.stopPicking();
  if(drag){viewport.setNavigationEnabled(true);drag=null;}
  if(discardDialog?.open)discardDialog.close('cancelled');
  textUI.dismiss();patternHandles.end();skPatState=null;skPatPreview=null;phase=null;draft=null;extrusion=null;positions=[];error='';hint='';editor.cancel();if(savedView){viewport.restoreView(savedView);savedView=null;}changed();refresh();return true;
 }
 // A cancel the user asked for (a button, or Esc in a phase that is an ordinary command): the next key goes to the viewport
 // and the global shortcuts, not to a hidden control or a timeline step.
 function leave(){cancel();container.focus({preventScroll:true});}
 // The sketch differs from what it was when the session began: a new sketch with anything drawn, or an existing one edited.
 const sketchChanged=()=>Boolean(draft)&&JSON.stringify(draft.sketch)!==startSignature;
 // Cancel Sketch (ribbon or sketch panel): an unchanged sketch closes at once; changes are discarded only once the user says so.
 function requestCancel(){
  if(!active())return;
  if((phase==='draw'||phase==='spat')&&discardDialog&&sketchChanged()){
   // Keep Sketching has the focus: Enter keeps the sketch, as Esc does. Discard has to be chosen.
   if(!discardDialog.open){discardDialog.returnValue='';discardDialog.showModal();$('#sketch-discard-keep').focus();}
   return;
  }
  leave();
 }
 // `extrudeAfter`: E in a sketch (Fusion's way): the finished sketch goes straight into Extrude (main.js extrudeFromSketch).
 async function finish(extrudeAfter=false){
  if(drag)return;
  extrudeGizmo.release();extrudeGizmo2.release();
  if(phase==='plane')return;
  if(editor.state.pending)return;
  // An open Text panel is OK'd first (it keeps the sketch open when its text cannot be placed).
  if(textUI.open&&!textUI.commit())return;
  if(phase==='extrude'){
   const token=serial;
   const okay=await extrudePreview;if(!okay || token!==serial || phase!=='extrude')return;
  }
  const value=phase==='extrude'?candidate():sketch();
  if(phase==='draw'&&!value.entities.length){say('Draw at least one entity before finishing the sketch.');return;}
  const token=serial,sketched=phase==='draw',sketchId=sketched?editor.state.draft?.id:null;
  if(await editor.apply(value,phase==='extrude'?commitMetadata(value):{})){
   if(token!==serial)return;
   extrudeOptions.stopPicking();phase=null;draft=null;extrusion=null;positions=[];selected=[];error='';hint='';resetTyping();if(savedView){viewport.restoreView(savedView);savedView=null;}
   justFinished=sketchId?{id:sketchId,features:editor.state.features}:null;
   changed();refresh();
   container.focus({preventScroll:true});
   if(extrudeAfter&&sketched)extrudeFromSketch();
  }else refresh();
 }
 // The distance and option fields take numbers or expressions (expression-field.js); the extrude stores the expressions.
 function candidate(){const r=expressionRecorder();const raw=distanceInput.value;return r.attach(withOptions(withTargets({...extrusion,distance:r.num('distance',raw),operation:operationInput.value},extrusion.targets??null),extrudeOptions.fields(r.num)));}
 // `paced`: asked for by the instant preview's pacer (a drag rested or ended), which keeps its record of the drag; anything else
 // (a typed value, an option) asks at once and forgets any ask the pacer still had pending.
 function previewExtrusion(paced=false){
  if(!paced)instantHooks?.cancel();
  const token=++serial,value=candidate();error='';
  if(Number.isFinite(value.distance)&&(value.side2===undefined||Number.isFinite(value.side2.distance)))lastShown=value;
  // While an object field waits for its pick there is nothing to build yet: keep the last preview, no error.
  const waiting=extrudeOptions.picking&&!extrudeOptions.texts[extrudeOptions.picking];
  if(waiting){extrudePreview=Promise.resolve(false);refresh();return extrudePreview;}
  // The kernel infers what is still the default: the operation, and the participating bodies among the shown ones.
  const inferTargets=autoTargets&&(!explicitOperation||TARGET_OPERATIONS.includes(value.operation));
  const options=!explicitOperation||inferTargets?{inferProfileOperation:extrusion.id,...(inferTargets?{inferTargets:{hidden:hiddenBodies()}}:{}),...(explicitOperation?{keepOperation:true}:{})}:undefined;
  extrudePreview=editor.preview(value,options).then(ok=>{
   if(!ok||token!==serial||phase!=='extrude')return false;
   if(!explicitOperation)operationInput.value=editor.state.previewFeature.operation;
   if(inferTargets){const shown=editor.state.previewFeature.targets;if(shown)extrusion.targets=[...shown];else delete extrusion.targets;}
   refresh();return true;
  });
  refresh();return extrudePreview;
 }
 // A drag event drawn instantly: the arrows follow the values on screen; the exact build waits (instant-previews.js asks for it).
 function liveExtrusion(){
  const value=candidate();error='';
  if(Number.isFinite(value.distance)&&(value.side2===undefined||Number.isFinite(value.side2.distance)))lastShown=value;
  refresh();
 }
 // The arrows of the Distance sides, from the start (profile plane, offset or a From Object plane) at the profile centre.
 function drawExtrusion(){
  if(phase!=='extrude'||!extrudeAnchor||!lastShown||extrudeOptions.picking){extrudeGizmo.update(null);extrudeGizmo2.update(null);return;}
  const n=extrudeFrame.normal,start=startAt(lastShown);
  const arrows=extrusionArrows(lastShown,start);
  const raw=key=>key==='distance'?distanceInput.value:extrudeOptions.texts.distance2;
  const state=arrow=>arrow&&{anchor:extrudeAnchor.map((v,i)=>v+n[i]*start),normal:arrow.sign>0?n:n.map(c=>-c),distance:arrow.sign>0?arrow.height-start:start-arrow.height,value:arrow.value,scale:arrow.scale,raw:raw(arrow.key),taper:extrudeOptions.texts[taperKey(arrow.side-1)],disabled:editor.state.pending};
  const first=arrows.find(a=>a.side===1),second=arrows.find(a=>a.side===2);
  arrowKeys[0]=first?.key??'distance';arrowKeys[1]=second?.key??'distance2';
  extrudeGizmo.update(state(first)??null);extrudeGizmo2.update(state(second)??null);
 }
 // Height of the start above the profile plane at the profile centre.
 function startAt(feature){
  if(feature.start?.type==='offset')return Number.isFinite(feature.start.offset)?feature.start.offset:0;
  if(feature.start?.type!=='object')return 0;
  const object=feature.start.object,resolved=editor.state.draftResolved?.start?.object;
  const plane=object?.kind==='plane'?resolved?.plane:object?.kind==='face'?extrudeInput?.faces.find(f=>f.body===object.body&&f.index===object.index)?.plane:null;
  return plane?heightOnPlane(extrudeAnchor,extrudeFrame.normal,plane)??0:0;
 }
 // Where the arrows and the instant preview of `feature` stand: the sketch plane's frame, the chosen profiles' loops and their
 // centre (an open chain's sample points for a Thin Extrude of curves). False when the sketch is no longer in the model.
 function placeExtrusion(feature,index){
  let source;try{source=resolveFeatures(featuresBefore(editor.state,index??Infinity)).find(f=>f.id===feature.sketch);}catch{source=null;}
  if(!source)return false;
  extrudeFrame=frameOf(source.plane);
  // A text's key (`text:<id>`) stands for all its letters (sketch-text.js).
  const profiles=pickProfiles(analyzeSketchCached(source).profiles,feature.profiles).profiles;
  // What the instant preview sweeps: the sketch plane and the chosen profiles' loops (open curves alone have none).
  extrudeSource=feature.curves?.length?null:{plane:source.plane,profiles};
  let centre=profiles.reduce((sum,p)=>sum.map((v,i)=>v+p.centroid[i]/profiles.length),[0,0]);
  // An open chain (Thin Extrude of curves) has no centroid: the arrow sits at the middle of its sample points.
  if(!profiles.length&&feature.curves?.length){const pts=feature.curves.flatMap(id=>{const e=entityOf(source,id);const c=e&&curveOf(source,e);return c?curveSamples(c,8):[];});if(pts.length)centre=[0,1].map(i=>pts.reduce((n,p)=>n+p[i],0)/pts.length);}
  extrudeAnchor=planePoint(source.plane,...centre);
  return true;
 }
 function beginExtrusion(feature,index=null,carried=null){
  phase='extrude';extrusion=feature;error='';serial++;explicitOperation=carried?carried.explicitOperation:index!==null;autoTargets=carried?carried.autoTargets:index===null;lastShown=feature;extrudeInput=null;extrudeOptions.load(feature);extrusionIndex=index;
  if(!placeExtrusion(feature,index)){phase=null;extrusion=null;say('The sketch this extrude uses is no longer in the model. Repair or delete the earlier step first.');return;}
  distanceInput.value=fieldText(feature,'distance',String);operationInput.value=feature.operation;
  if(!editor.begin(index===null?feature:null,index)){phase=null;extrusion=null;return;}
  extrusion.id=editor.state.draft.id;
  // Objects are picked on the model before this extrude (its own result is not a valid object).
  // A note that waits for this model (extrusionNotice `untilInput`) goes when it comes, unless another message has replaced it.
  const session=extrusion;inputNote='';facePick=false;void editor.inputMesh().then(mesh=>{if(extrusion===session){extrudeInput=mesh;if(inputNote&&error===inputNote)error='';inputNote='';refresh();}});
  void previewExtrusion();refresh();
  distanceInput.focus();distanceInput.select();
 }
 // Inside a profile Extrude a click on another closed profile of the same sketch adds it, a click on a chosen one removes it (the
 // last one stays: × in the panel clears the pick), as a click on a face does in a face Extrude.
 function toggleExtrusionProfile(key){
  if(phase!=='extrude'||!extrusion||extrusion.curves?.length||editor.state.pending)return;
  const keys=extrusion.profiles.includes(key)?extrusion.profiles.filter(k=>k!==key):[...extrusion.profiles,key];
  if(!keys.length){say('An extrude needs at least one profile: × in the panel clears the pick.');return;}
  // In place: the pending input-mesh request recognises its session by this object.
  extrusion.profiles=keys;
  if(!placeExtrusion(extrusion,extrusionIndex)){say('The sketch is no longer in the model.');return;}
  void previewExtrusion();
 }
 function startExtrude(faceSelected=false){
  if(faceSelected)return false;
  // A selection emptied by Ctrl/Shift-clicks is no selection: Extrude opens empty rather than refusing.
  if(profileSelection&&!profileSelection.keys.length)profileSelection=null;
  // Sketch curves picked on the idle canvas (one sketch, no profile): a Thin Extrude of that open chain.
  if(!profileSelection&&idleSel.size){
   const picks=[...idleSel].map(key=>key.split('|')),sketchId=picks[0][0];
   const source=geo().find(f=>f.id===sketchId);
   if(source&&picks.every(([id])=>id===sketchId)){
    if(!canStart())return true;
    const curves=[...new Set(picks.map(([,entity])=>entity.split('#')[0]))];
    beginExtrusion({type:'profile-extrude',sketch:sketchId,profiles:[],curves,thin:{thickness:1,location:'center'},distance:10,operation:'new'});return true;
   }
  }
  // Nothing selected straight after Finish Sketch: the sketch just finished, when it has exactly one closed profile, is the profile.
  if(!profileSelection&&!idleSel.size&&justFinished&&editor.state.features===justFinished.features){
   const source=geo().find(f=>f.id===justFinished.id),report=source?analyzeSketchCached(source):null;
   if(report&&!report.error&&report.profiles.length===1){profileSelection={sketch:source.id,keys:[report.profiles[0].key]};}
  }
  // Nothing suitable selected: extrude-ui.js opens Extrude empty, waiting for a profile or a face to be picked.
  if(!profileSelection)return false;
  if(!canStart())return true;
  const source=geo().find(f=>f.id===profileSelection.sketch);if(!source){profileSelection=null;say('The sketch is no longer in the model.');return true;}const analysis=analyzeSketchCached(source);
  if(analysis.error||!profileSelection.keys.length){say(analysis.error||'Select a closed profile.');return true;}
  beginExtrusion({type:'profile-extrude',sketch:source.id,profiles:[...profileSelection.keys],distance:10,operation:'new'});return true;
 }
 // A profile picked in the open, empty Extrude (extrude-ui.js): the Extrude continues as a profile Extrude of it. { ok, error }.
 function extrudeProfiles(sketchId,keys){
  profileSelection={sketch:sketchId,keys:[...keys]};
  startExtrude(false);
  // The pick belongs to the command, not to the idle selection it came from.
  profileSelection=null;
  return phase==='extrude'?{ok:true,error:''}:{ok:false,error};
 }
 // Why the last shown sketch gives nothing to extrude, for the empty Extrude's note ('' when it has closed profiles).
 function extrudeHint(){
  const sketches=geo().filter(f=>f.type==='sketch'&&!hidden.has(f.id));
  if(!sketches.length)return '';
  const report=analyzeSketchCached(sketches.at(-1));
  return report.error||(!report.profiles.length?'This sketch has no closed profile: open or construction-only geometry cannot be extruded.':'');
 }
 // Object snaps (sketch-snap.js): an existing point, an intersection, a midpoint, a centre or a circle's quadrant within
 // 9 px takes the new point; otherwise the grid does. Alt bypasses both. A dragged point never snaps to itself or its curves.
 function snapAt(event){
  const p=viewport.pointOnPlane(event.clientX,event.clientY,plane);if(!p||event.altKey||!sketch())return null;
  const reach=viewport.unitsPerPixel(planePoint(plane,...p))*9;
  return pickSnap(p,snapTargets(sketch(),{excludePoints:drag?.id?[drag.id]:[]}),reach);
 }
 function coordinate(event){
  const p=viewport.pointOnPlane(event.clientX,event.clientY,plane);if(!p)return null;
  if(event.altKey)return p;
  const snap=snapAt(event);if(snap)return snap.p;
  const step=viewport.gridStep();return p.map(v=>Math.round(v/step)*step);
 }
 // Tools whose next click ends a straight edge from positions[0]: that edge snaps to horizontal / vertical (and a line in a
 // chain to perpendicular to the segment before it, a line started on an arc's end or on a circle or arc tangent to it) within
 // INFER_DEGREES, and gets that constraint when it is placed.
 const DIRECTED=['line','rectangle3','polygonEdge','slot','slotOverall','slotCenter'];
 const creating=()=>phase==='draw'&&tool!=='select'&&!MODIFY.includes(tool)&&!PICKING.includes(tool);
 const typedText=key=>String(typedTexts[key]??'').trim();
 const anyTyped=()=>Object.keys(typedTexts).some(typedText);
 // The fields for the next click (sketch-typed.js), or null.
 const currentStep=()=>creating()&&positions.length&&!drag?typedStep(tool,positions,{polygonMode,tangent:tangentStart?.direction,sweep:sweep?.total}):null;
 // Where a drawing click lands, from the pointer event: an object snap (Alt bypasses it; a curve under the pointer when nothing
 // else is near), else the grid; then the inferred direction, then the typed values. { p, pointer, snap, infer }: `pointer` is
 // the position before the typed values (what the untyped fields measure), `snap` and `infer` what the click keeps.
 function drawPoint(event){
  const at=raw(event);if(!at||!sketch())return null;
  let snap=null;
  if(!event.altKey){snap=snapAt(event);if(!snap)snap=curveSnap(sketch(),at,viewport.unitsPerPixel(planePoint(plane,...at))*9);}
  const grid=event.altKey?at:at.map(v=>Math.round(v/viewport.gridStep())*viewport.gridStep());
  let out=placeFrom(snap?snap.p:grid,snap,event.altKey);
  // A typed value moved the click off the snap (a tangent snap may have moved the snap itself along its curve): it keeps no
  // snap, and the pointer's own position is inferred from instead.
  if(snap&&distance(out.p,(out.snap??snap).p)>1e-9)out=placeFrom(grid,null,event.altKey);
  return out;
 }
 function placeFrom(p,snap,alt){
  let infer=null;
  const inferred=alt?null:inferAt(p,snap);
  if(inferred)({p,snap,infer}=inferred);
  const pointer=p,step=anyTyped()?currentStep():null;
  if(step){const r=typedPlacement(step,p,typedTexts);if(r.point)p=r.point;}
  return {p,pointer,snap,infer};
 }
 // A snap moved along its curve to the exact touch point.
 const onCurve=(snap,p)=>snap.kind==='quadrant'&&distance(p,snap.p)<1e-9?{...snap,p}:{...snap,kind:'curve',p,label:SNAP_LABELS.curve};
 // What the click about to land at `p` (with its snap) infers (sketch-infer.js): { p, snap, infer } with the click moved exactly
 // onto it, or null. A directed tool's edge: Horizontal / Vertical / Perpendicular, and for a line Tangent to the arc, circle
 // or curve it starts on or (snapped On curve) ends on. A Center / 2-Point Circle's rim or a Center Point Arc's start snapped
 // On curve, and a 3-Point Arc's end, Tangent. A click held by a snap it cannot leave (a point) keeps only what holds there
 // exactly. Typed values win: no angle inference with a typed angle, none for a circle or arc with a typed size.
 function inferAt(p,snap){
  const s=sketch(),n=positions.length,a=positions[0],first=clickInfo[0]?.snap??null;
  if(!s||!n)return null;
  const entity=snap&&(snap.kind==='curve'||snap.kind==='quadrant')&&snap.entity?entityOf(s,snap.entity):null;
  const target=entity?{curve:entity.id,geometry:curveOf(s,entity)}:null;
  if(n===1&&DIRECTED.includes(tool)){
   if(typedText('angle'))return null;
   const chained=tool==='line'&&lastLine&&distance(lastLine.end,a)<1e-9,previous=chained?lastLine.dir:null;
   const tag=r=>r&&chained?{...r,previousLine:lastLine.id}:r;
   const starts=tool==='line'?tangentSources(s,a,{snap:first,round:true}):[];
   if(!snap){const r=tag(inferDirection(a,p,{previous,tangents:starts}));return r?{p:r.p,snap,infer:r}:null;}
   if(tool!=='line')return null;
   // A snapped end keeps its snap: Tangent to the circle or arc it lands on (moved to the touch point), else only what holds exactly.
   const touch=target?inferLineTouch(a,snap.p,target):null,q=touch?touch.p:snap.p,d=[q[0]-a[0],q[1]-a[1]];
   const ends=tangentSources(s,q,{snap:touch?null:snap,round:true}).filter(t=>t.curve!==touch?.curve);
   const list=[...(touch?[touch]:[]),...exactTangents(d,starts,{into:true}),...exactTangents([-d[0],-d[1]],ends,{into:true})];
   if(!list.length)return null;
   const axis=inferDirection(a,q,{previous,tolerance:EXACT_DEGREES});
   return {p:q,snap:touch?onCurve(snap,q):snap,infer:tag(exactInference(q,[...list,...(axis?[{type:axis.type}]:[])]))};
  }
  if(anyTyped())return null;
  if(n===1&&['circle','circle2','arcCenter'].includes(tool)&&snap){
   // The rim (a 2-Point Circle's second point, a Center Point Arc's start) about positions[0].
   const touch=target?inferRoundTouch(a,snap.p,target):null,q=touch?touch.p:snap.p,radial=[q[0]-a[0],q[1]-a[1]];
   const others=tangentSources(s,q,{snap:touch?null:snap}).filter(t=>t.curve!==touch?.curve);
   const r=exactInference(q,[...(touch?[touch]:[]),...exactTangents([-radial[1],radial[0]],others)]);
   return r?{p:q,snap:touch?onCurve(snap,q):snap,infer:r}:null;
  }
  if(n===2&&tool==='arc'){
   const starts=tangentSources(s,a,{snap:first});
   if(!snap){const r=inferArcThrough(a,positions[1],p,starts);return r?{p:r.p,snap,infer:r}:null;}
   const c=circumcircle(a,positions[1],snap.p);if(!c)return null;
   // The arc's direction at an end into itself: towards its middle click (never a cusp with the end it starts or ends on).
   const m=positions[1],along=q=>{const t=[-(q[1]-c.center[1]),q[0]-c.center[0]];return t[0]*(m[0]-q[0])+t[1]*(m[1]-q[1])>=0?t:[-t[0],-t[1]];};
   const r=exactInference(snap.p,[...exactTangents(along(a),starts,{into:true}),...exactTangents(along(snap.p),tangentSources(s,snap.p,{snap}),{into:true})]);
   return r?{p:snap.p,snap,infer:r}:null;
  }
  return null;
 }
 // The snap marker: names the snap under the pointer before the click. Its own element, so showing it never redraws the sketch.
 const snapMark=document.createElement('div');snapMark.id='sketch-snap';snapMark.hidden=true;snapMark.setAttribute('aria-hidden','true');
 snapMark.append(document.createElement('i'),document.createElement('span'));container.append(snapMark);
 const hideSnapMark=()=>{if(!snapMark.hidden){snapMark.hidden=true;delete container.dataset.sketchSnap;}};
 function showSnapMark(event){
  // Only where a click would place or move a point: a drawing tool, or a point being dragged.
  const placing=phase==='draw'&&draft&&!editor.state.pending&&(drag?Boolean(drag.id):tool!=='select'&&!MODIFY.includes(tool)&&!PICKING.includes(tool));
  if(!placing||event.target.closest?.('section,button,input,select,label,nav')){hideSnapMark();return;}
  // A drawing tool shows what its click keeps (the same placement as the click: drawPoint); a dragged point its own snaps.
  const snap=drag?snapAt(event):(hoverPick?.event===event?hoverPick:drawPoint(event))?.snap;if(!snap){hideSnapMark();return;}
  const q=viewport.project(planePoint(plane,...snap.p));if(!Number.isFinite(q.x+q.y)){hideSnapMark();return;}
  snapMark.dataset.kind=snap.kind;snapMark.lastChild.textContent=snap.label;
  snapMark.style.left=`${q.x}px`;snapMark.style.top=`${q.y}px`;snapMark.hidden=false;
  container.dataset.sketchSnap=JSON.stringify({kind:snap.kind,p:snap.p.map(v=>Math.round(v*1e6)/1e6)});
 }
 // The inferred-constraint glyph: H, V, ⊥ or T beside the pointer before the click, two when both hold (Alt bypasses inference).
 const inferMark=document.createElement('div');inferMark.id='sketch-infer';inferMark.hidden=true;inferMark.setAttribute('aria-hidden','true');container.append(inferMark);
 function hideInfer(){if(!inferMark.hidden){inferMark.hidden=true;delete container.dataset.sketchInfer;}}
 function showInfer(pick,event){
  if(!pick?.infer||phase!=='draw'){hideInfer();return;}
  const box=container.getBoundingClientRect();
  const kinds=[pick.infer.type,...(pick.infer.also??[]).map(a=>a.type)].filter((k,i,all)=>all.indexOf(k)===i);
  inferMark.textContent=kinds.map(k=>GLYPHS[k]??'').join(' ');inferMark.dataset.kind=kinds.join(' ');inferMark.title=kinds.map(k=>NAMES[k]??k).join(' + ');
  inferMark.style.left=`${Math.round(event.clientX-box.left+14)}px`;inferMark.style.top=`${Math.round(event.clientY-box.top-30)}px`;inferMark.hidden=false;
  container.dataset.sketchInfer=kinds.join(' ');
 }
 container.addEventListener('pointerleave',hideInfer);
 container.addEventListener('pointerdown',hideInfer,true);
 container.addEventListener('pointermove',showSnapMark);
 container.addEventListener('pointerleave',hideSnapMark);
 container.addEventListener('pointerdown',hideSnapMark,true);
 function drawOptions(){return {sides:fieldNumber($('#sketch-sides').value,''),polygonMode,ccw:sweep?sweep.total>=0:undefined,tangent:tangentStart?.direction,tangentTo:tangentStart?.entity};}
 const notesText=(label,notes)=>notes?.length?`${label}: ${notes.join('; ')}.`:'';
 // `info`: what the click snapped to and inferred (drawPoint), kept as constraints when the entity is placed.
 function take(p,merge=true,info=null){
  if(tool==='select'||editor.state.pending)return;
  if(tool==='text'){textUI.place(p,info?.snap??null);return;}
  if(MODIFY.includes(tool)){modifyAt(p);return;}
  if(PICKING.includes(tool)){pickTarget(referenceAt(p),p);return;}
  if(OPEN_ENDED.has(tool)){
   // A spline takes fit points until Enter, a double-click, or a click on its first point (closed).
   if(positions.length>=2&&distance(p,positions[0])<=reachAt(p)*0.9&&positions.length>=3){finishOpenEnded(true);return;}
   if(positions.length&&distance(p,positions.at(-1))<1e-9)return;
   positions=[...positions,p];cursor=p;update();return;
  }
  if(tool==='arcTangent'&&!positions.length){tangentStart=tangentAt(p);if(!tangentStart){say('Tangent arc: start on the end of a line or arc.');return;}p=tangentStart.point;}
  if(!positions.length){stepTyped={};clickInfo=[];}
  // The values typed at the pointer for this click become dimensions of the entity it completes (sketch-typed.js).
  const read=typedNow();
  if(read.error){say(read.error);return;}
  if(tool==='arcCenter'&&positions.length===2&&read.typed.sweep)sweep={total:read.typed.sweep.value,last:0};
  const clicks=[...clickInfo,{snap:info?.snap??null,infer:info?.infer??null}],typedAll={...stepTyped,...read.typed};
  const next=[...positions,p];const count=CLICKS[tool];
  if(next.length<count){positions=next;clickInfo=clicks;stepTyped=typedAll;cursor=p;if(tool==='arcCenter'&&next.length===2)sweep={last:angleAt(next[0],p),total:0};update();return;}
  try{
   if(tool==='polygon'||tool==='polygonEdge')polygonSides($('#sketch-sides').value);
   const r=placeShape(next,merge,clicks,typedAll);
   selected=r.entities;note=notesText(toolLabel(),r.notes);
   positions=tool==='line'?[p]:[];cursor=p;tangentStart=null;sweep=null;update();
  }catch(e){say(e.message);}
 }
 // What was typed for the next click, as dimensions to add: only what was typed at the pointer. The panel's size fields place the
 // click exactly, as Local X/Y does, without dimensioning it (typedFrom: 'panel' | 'canvas' per field).
 function typedNow(){
  if(!anyTyped())return {typed:{}};
  const read=typedValues(currentStep(),typedTexts);if(read.error)return read;
  return {typed:Object.fromEntries(Object.entries(read.typed).filter(([key])=>typedFrom[key]!=='panel'))};
 }
 // Draws the entity with the constraints its clicks meant, in one draft Undo step: the dimensions of the typed values, what its
 // clicks inferred (the direction of its first edge unless an angle was typed, Tangent), and each snapped point held to what it
 // snapped to.
 function placeShape(points,merge,clicks,typed){
  const t=tool;
  const extras=(s,made)=>{
   const list=typedConstraints(t,s,made,typed);
   for(const c of clicks){
    if(!c?.infer||(DIRECTED.includes(t)&&typed.angle))continue;
    const target=DIRECTED.includes(t)?directedLine(t,s,made):made.find(id=>['circle','arc'].includes(entityOf(s,id)?.kind));
    for(const spec of inferredSpecs(c.infer,target))list.push({spec,quiet:true});
   }
   clicks.forEach((c,i)=>{if(!c?.snap)return;const id=newPointAt(s,made,points[i]);for(const spec of snapSpecs(c.snap,id))list.push({spec,quiet:true});});
   return list;
  };
  const r=draft.draw(t,points,construction,merge,drawOptions(),extras);
  stepTyped={};clickInfo=t==='line'?[null]:[];
  if(t==='line'){const a=points[0],b=points.at(-1);lastLine={id:r.entities[0],end:b,dir:[b[0]-a[0],b[1]-a[1]]};}
  return r;
 }
 // The straight edge a directed tool's second click ends (DIRECTED): the line itself, the first edge, or a slot's centre line.
 function directedLine(t,s,made){
  const lines=made.filter(id=>entityOf(s,id)?.kind==='line');
  if(['slot','slotOverall','slotCenter'].includes(t))return lines.find(id=>entityOf(s,id).construction)??null;
  return lines[0]??null;
 }
 // The point of the new entities at a clicked position (null for a click that made no point, such as a circle's rim).
 function newPointAt(s,made,p){
  const ids=new Set(made.flatMap(id=>{const e=entityOf(s,id);return e?entityPointIds(e):[];}));
  return s.points.find(q=>ids.has(q.id)&&distance([q.u,q.v],p)<1e-7)?.id??null;
 }
 function finishOpenEnded(closed=false){
  if(!OPEN_ENDED.has(tool))return false;
  if(positions.length<2){positions=[];refresh();return false;}
  try{const r=draft.draw(tool,positions,construction,true,{closed});selected=r.entities;note=notesText(toolLabel(),r.notes);positions=[];update();return true;}
  catch(e){say(e.message);return false;}
 }
 // The origin or an origin axis under the pointer (screen distance), for constraints and dimensions.
 function referenceAt(p){
  const reach=reachAt(p);
  if(distance(p,[0,0])<=reach)return ORIGIN;
  if(Math.abs(p[1])<=reach*0.6)return X_AXIS;
  if(Math.abs(p[0])<=reach*0.6)return Y_AXIS;
  return null;
 }
 // What a click at `at` picks for a constraint or dimension: a sketch point, else a curve, else the
 // origin or an axis (all within the usual screen-size reach), else nothing.
 function pickAt(at){
  const s=sketch(),reach=reachAt(at);
  const point=s.points.map(q=>({id:q.id,d:distance([q.u,q.v],at)})).sort((a,b)=>a.d-b.d)[0];
  if(point&&point.d<=reach*0.8)return point.id;
  return nearestEntity(at,['line','arc','circle','ellipse','ellipseArc','spline','point'])??referenceAt(at);
 }
 const pickLabel=id=>id===ORIGIN?'origin':id===X_AXIS?'X axis':id===Y_AXIS?'Y axis':id;
 // A text is constrained and dimensioned through its baseline (sketch-text.js): picking the text picks that line.
 const baselineOf=id=>{const e=id&&sketch()?entityOf(sketch(),id):null;return e?.kind==='text'?e.line:id;};
 // One pick for the active Dimension or constraint tool. `id` null is a click on empty space.
 function pickTarget(id,at){
  id=baselineOf(id);
  const s=sketch();
  if(tool==='dimension'){
   if(id&&picks.length<2&&!picks.some(q=>q.id===id)){picks=[...picks,{id,at}];offer=null;error='';
    // A second pick that cannot pair with the first starts again from it.
    if(picks.length===2&&dimensionFor(s,picks,null).error)picks=[picks[1]];refresh();return;}
   if(!picks.length){if(!id)say('Sketch Dimension: pick a line, circle, arc, ellipse, point or two of them.');return;}
   placeDimension(at);return;
  }
  if(!id){say(`${NAMES[tool]}: pick ${tool==='symmetric'&&picks.length===2?'the line of symmetry':'a point or curve'}.`);return;}
  picks=[...picks,{id,at}];
  const r=constraintFor(s,tool,picks);
  if(r.need){error='';refresh();return;}
  picks=[];
  if(r.error){say(r.error);return;}
  applyConstraint(r.spec);
 }
 function applyConstraint(spec){
  if(spec.type==='fix'){const ids=[spec.entity,...(spec.points??[])].filter(Boolean);const s=sketch();const fixed=fixedPoints(s);const already=ids.every(id=>entityOf(s,id)?entityPointIds(entityOf(s,id)).every(p=>fixed.has(p)):fixed.has(id));if(already){const r=draft.unfix(ids);if(!r.ok)say(r.error);else update();return;}}
  const r=draft.constrain(spec);if(!r.ok){say(r.error);return false;}update();return true;
 }
 function placeDimension(at){
  const s=sketch(),r=dimensionFor(s,picks,at);
  if(r.error){say(r.error);picks=[];return;}
  const geometry=dimensionGeometry(s,{...r.spec,value:r.value,id:'preview'});
  const spec={...r.spec,value:Number(r.value.toFixed(6)),...(geometry?{label:[at[0]-geometry.anchor[0],at[1]-geometry.anchor[1]].map(v=>Math.round(v*1e6)/1e6)}:{})};
  picks=[];
  const result=draft.constrain(spec);
  if(!result.ok){offer=result.canDrive?{...spec,driven:true}:null;say(result.error+(offer?' Add it as a driven (reference) dimension instead?':''));return;}
  offer=null;selected=[result.constraint];update();openDimEdit(result.constraint);
 }
 // The inline value editor Fusion shows on a dimension label.
 function openDimEdit(id){
  closeDimEdit();
  const c=sketch()?.constraints.find(c=>c.id===id);if(!c||c.driven)return;
  const input=document.createElement('input');input.type='text';input.inputMode='decimal';input.dataset.expression='';input.dataset.noBadge='';input.dataset.unit=c.type==='angle'?'deg':'mm';input.id='sketch-dim-edit';input.className='sk-dim-edit';input.setAttribute('aria-label','Edit dimension value');input.value=fieldText(sketch(),`dim.${id}`,v=>String(Number(v.toFixed(6))));
  input.addEventListener('pointerdown',event=>event.stopPropagation());
  input.addEventListener('keydown',event=>{
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeDimEdit();refresh();return;}
   if(event.key!=='Enter')return;event.preventDefault();event.stopPropagation();
   // A number or an expression (expression-field.js): the sketch keeps the expression and the solver gets its value.
   const read=readField(input.value,c.type==='angle'?'deg':'mm');if(read.error){say(read.error);return;}if(!Number.isFinite(read.value)){say('Type a value or an expression.');return;}
   const r=draft.dimension(id,read.value,input.value);if(!r.ok){say(r.error);return;}closeDimEdit();update();
  });
  dimEdit={id,input};container.append(input);placeDimEdit();input.focus();input.select();
 }
 function closeDimEdit(){if(dimEdit){dimEdit.input.remove();dimEdit=null;}}
 function placeDimEdit(){
  if(!dimEdit)return;const s=sketch(),c=s?.constraints.find(c=>c.id===dimEdit.id);if(!c){closeDimEdit();return;}
  const p=labelPoint(s,c);if(!p)return;const q=viewport.project(planePoint(plane,...p));
  dimEdit.input.style.left=`${q.x-40}px`;dimEdit.input.style.top=`${q.y-14}px`;
 }
 const angleAt=(c,p)=>Math.atan2(p[1]-c[1],p[0]-c[0]);
 // The end of a line or arc at `p`, with the direction a tangent arc continues in.
 function tangentAt(p){
  const s=sketch();
  for(const e of [...s.entities].reverse()){
   if(e.kind!=='line'&&e.kind!=='arc')continue;
   const c=curveOf(s,e);
   for(const end of e.kind==='line'?['a','b']:['s','e']){
    const q=coordinates(s,e[end]);if(distance(q,p)>1e-6)continue;
    if(e.kind==='line'){const o=coordinates(s,e[end==='a'?'b':'a']);return {point:q,direction:[q[0]-o[0],q[1]-o[1]],entity:e.id};}
    const r=[q[0]-c.c[0],q[1]-c.c[1]],forward=c.ccw?[-r[1],r[0]]:[r[1],-r[0]];
    return {point:q,direction:end==='e'?forward:forward.map(v=>-v),entity:e.id};
   }
  }
  return null;
 }
 // Enter point / size (the panel button, Enter in a panel field or a canvas field): Local X/Y for a first point, otherwise
 // the typed sizes (the canvas and panel fields hold the same values) and, for any not typed, the pointer.
 function typed(){
  if(phase!=='draw')return;
  if(MODIFY.includes(tool)){applyTyped();return;}
  if(!positions.length||!currentStep()){
   const numeric=input=>fieldNumber(input.value,'mm'),p=[numeric(inputs.u),numeric(inputs.v)];
   if(!p.every(Number.isFinite)){say('Enter finite local coordinates.');return;}
   take(p);return;
  }
  placeTyped();
 }
 function placeTyped(){
  const step=currentStep();if(!step)return;
  const pick=lastPointer?drawPoint(lastPointer):null;
  const r=typedPlacement(step,pick?.pointer??null,typedTexts);
  if(r.error){say(r.error);return;}
  // The pointer's snap and inferred direction stay only when they are where the click lands.
  const info=pick&&distance(pick.p,r.point)<1e-9?pick:null;
  blurTyped();take(r.point,true,info);
 }
 const LABELS={dimension:'Sketch Dimension',project:'Project',spline:'Fit Point Spline',...NAMES,select:'Select',line:'Line',rectangle:'2-Point Rectangle',rectangle3:'3-Point Rectangle',centerRectangle:'Center Rectangle',circle:'Center Circle',circle2:'2-Point Circle',circle3:'3-Point Circle',arc:'3-Point Arc',arcCenter:'Center Point Arc',arcTangent:'Tangent Arc',polygon:'Polygon',polygonEdge:'Edge Polygon',slot:'Center to Center Slot',slotOverall:'Overall Slot',slotCenter:'Center Point Slot',point:'Point',ellipse:'Ellipse',text:'Text',trim:'Trim',extend:'Extend',break:'Break',fillet:'Fillet',chamfer:'Chamfer',offset:'Offset',mirror:'Mirror',move:'Move/Copy'};
 const toolLabel=()=>tool==='polygon'?(polygonMode==='circumscribed'?'Circumscribed Polygon':'Inscribed Polygon'):LABELS[tool];
 const PROMPTS={dimension:'Sketch Dimension: pick a line, circle, arc, ellipse or point (or two), then click where the dimension goes',project:'Project: click a body edge, face or vertex',spline:'Spline: click fit points; Enter or double-click ends, click the first point to close',
  coincident:'Coincident: two points, or a point and a curve',collinear:'Collinear: two lines',concentric:'Concentric: two circles, arcs or ellipses',midpoint:'Midpoint: a point and a line or arc',fix:'Fix/Unfix: a point or curve',parallel:'Parallel: two lines',perpendicular:'Perpendicular: two lines',horizontal:'Horizontal: a line or two points',vertical:'Vertical: a line or two points',tangent:'Tangent: a line, circle or arc and a circle or arc',equal:'Equal: two lines, or two circles / arcs',symmetric:'Symmetry: two points or curves, then the line of symmetry',
  line:'Line chain: start → end',rectangle:'Rectangle: opposite corners',rectangle3:'3-Point Rectangle: edge start → edge end → height',centerRectangle:'Center Rectangle: centre → corner',circle:'Circle: centre → radius',circle2:'2-Point Circle: diameter start → end',circle3:'3-Point Circle: three points on it',arc:'Arc: start → through → end',arcCenter:'Center Point Arc: centre → start → end (sweep follows the pointer)',arcTangent:'Tangent Arc: end of a line or arc → arc end',polygon:'Polygon: centre → vertex (circumscribed: edge midpoint)',polygonEdge:'Edge Polygon: edge start → edge end → side',slot:'Slot: centre → centre → width',slotOverall:'Overall Slot: end → end → width',slotCenter:'Center Point Slot: centre → arc centre → width',point:'Point: click to place',ellipse:'Ellipse: centre → first axis end → second radius',text:'Text: click where the text goes (its anchor), then type it in the Text panel',
  trim:'Trim: click the part of a curve to remove (red preview)',extend:'Extend: click near the free end of a line or arc',break:'Break: click a curve between intersections',fillet:'Fillet: pick two curves or their shared corner, set Radius, Enter',chamfer:'Chamfer: pick two lines or their corner, set Distance, Enter',offset:'Offset: pick a curve (its chain), move to the side, click or type Distance',mirror:'Mirror: pick objects, then Mirror line, Enter',move:'Move/Copy: pick objects, then base point → target (or type ΔX/ΔY/Angle, Enter)',select:'Select entities or drag points'};
 const raw=event=>viewport.pointOnPlane(event.clientX,event.clientY,plane);
 const reachAt=p=>viewport.unitsPerPixel(planePoint(plane,...p))*10;
 function nearestEntity(p,kinds=['line','arc','circle','ellipse','ellipseArc','spline','point']){
  const s=sketch();let best=null;
  for(const e of s.entities){if(!kinds.includes(e.kind)||(NOT_BASELINE.includes(tool)&&textOfLine(s,e.id)))continue;const c=e.kind==='point'?null:curveOf(s,e);const d=e.kind==='point'?distance(coordinates(s,e.p),p):c?distanceToCurve(p,c):Infinity;if(!best||d<best.d)best={id:e.id,d};}
  return best&&best.d<=reachAt(p)?best.id:null;
 }
 // Curves joined end to end through points shared by exactly two curves of the same kind of geometry.
 function chainOf(id){
  const s=sketch(),e=entityOf(s,id);if(!e||e.kind==='circle')return e?[id]:[];
  const ends=x=>x.kind==='line'?[x.a,x.b]:[x.s,x.e];
  const curves=s.entities.filter(x=>(x.kind==='line'||x.kind==='arc')&&x.construction===e.construction);
  const out=new Set([id]),stack=[e];
  while(stack.length){const cur=stack.pop();for(const pid of ends(cur)){const users=curves.filter(x=>ends(x).includes(pid));if(users.length!==2)continue;for(const x of users)if(!out.has(x.id)){out.add(x.id);stack.push(x);}}}
  return [...out];
 }
 const toggle=(list,id)=>list.includes(id)?list.filter(v=>v!==id):[...list,id];
 const typedUnit=input=>/angle|deg|°/i.test(input.closest('label')?.textContent??'')?'deg':'mm';
 const numberOf=id=>fieldNumber($(id).value,typedUnit($(id)));
 function applyModify(r){
  if(!r.ok){say(r.error);return false;}
  const res=draft.modify(r);if(!res.ok){say(res.error);return false;}
  note=notesText(LABELS[tool],r.notes);selected=[];
  resetMod();
  update();return true;
 }
 function offsetDistance(){
  const typedValue=numberOf('#sketch-mod-a');
  const magnitude=mod.typed&&Number.isFinite(typedValue)?typedValue:mod.side.distance;
  const circle=mod.chain.length===1&&entityOf(sketch(),mod.chain[0])?.kind==='circle';
  return (circle?mod.side.outward:mod.side.left)*magnitude;
 }
 function modifyPick(id,p){
  const s=sketch(),e=entityOf(s,id);if(!e)return;
  if(NOT_BASELINE.includes(tool)&&textOfLine(s,id)){const other=nearestEntity(p);if(other)modifyPick(other,p);else say(`${LABELS[tool]} does not act on a text's baseline: it places the text.`);return;}
  if(['trim','extend','break'].includes(tool)){applyModify({trim:trimSketch,extend:extendSketch,break:breakSketch}[tool](s,id,p));return;}
  if(tool==='fillet'||tool==='chamfer'){if(!['line','arc'].includes(e.kind)){say(`${LABELS[tool]} works on lines${tool==='fillet'?' and arcs':''}.`);return;}if(mod.picks.length>=2)mod.picks=[];if(!mod.picks.some(q=>q.id===id))mod.picks.push({id,p});error='';refresh();return;}
  if(tool==='offset'){if(mod.chain.length&&!mod.chain.includes(id)){mod.chain=[];}if(!mod.chain.length){if(!['line','arc','circle'].includes(e.kind)){say('Offset works on lines, arcs and circles.');return;}mod.chain=chainOf(id);updateOffsetSide(p);error='';refresh();return;}applyOffset();return;}
  if(tool==='mirror'){if(mod.field==='line'){if(e.kind!=='line'){say('Pick a straight line as the mirror line.');return;}mod.line=id;}else mod.objects=toggle(mod.objects,id);error='';refresh();return;}
  if(tool==='move'){if(mod.base){modifyAt(p);return;}mod.objects=toggle(mod.objects,id);error='';refresh();}
 }
 function modifyAt(p,rawPoint=p){
  if(tool==='move'&&mod.objects.length){if(!mod.base){mod.base=p;refresh();return;}applyMove({dx:p[0]-mod.base[0],dy:p[1]-mod.base[1]});return;}
  if(tool==='offset'&&mod.chain.length){updateOffsetSide(rawPoint);applyOffset();return;}
  if((tool==='fillet'||tool==='chamfer')){
   const s=sketch(),q=s.points.find(q=>distance([q.u,q.v],p)<1e-6);
   const users=q?s.entities.filter(e=>(e.kind==='line'||e.kind==='arc')&&!textOfLine(s,e.id)&&(e.kind==='line'?[e.a,e.b]:[e.s,e.e]).includes(q.id)):[];
   if(users.length===2){mod.picks=users.map(e=>({id:e.id}));error='';refresh();return;}
  }
  const id=nearestEntity(rawPoint);if(id)modifyPick(id,rawPoint);
 }
 function updateOffsetSide(p){const r=offsetSide(sketch(),mod.chain,p);if(r.ok)mod.side=r;}
 function applyOffset(){const L=offsetDistance();if(!Number.isFinite(L)||L===0){say('Enter a non-zero offset distance.');return;}applyModify(offsetSketch(sketch(),mod.chain,L));}
 function applyMove(delta){
  const angle=numberOf('#sketch-mod-c')||0,about=selectionCentre(sketch(),mod.objects);
  applyModify(moveSketch(sketch(),mod.objects,{...delta,angle,about},{copy:$('#sketch-copy').checked}));
 }
 function filletPreview(){
  const [a,b]=mod.picks;if(!a||!b)return null;
  return tool==='fillet'?filletGeometry(sketch(),a.id,b.id,numberOf('#sketch-mod-a'),[a.p,b.p]):chamferGeometry(sketch(),a.id,b.id,numberOf('#sketch-mod-a'),Number.isFinite(numberOf('#sketch-mod-b'))?numberOf('#sketch-mod-b'):numberOf('#sketch-mod-a'),[a.p,b.p]);
 }
 // Enter / Apply for the modify tools that take typed values.
 function applyTyped(){
  if(tool==='fillet'||tool==='chamfer'){
   if(mod.picks.length<2){say(`${LABELS[tool]}: pick two curves or their shared corner first.`);return;}
   const [a,b]=mod.picks,v=numberOf('#sketch-mod-a'),w=numberOf('#sketch-mod-b');
   applyModify(tool==='fillet'?filletSketch(sketch(),a.id,b.id,v,[a.p,b.p]):chamferSketch(sketch(),a.id,b.id,v,Number.isFinite(w)?w:v,[a.p,b.p]));return;
  }
  if(tool==='offset'){if(!mod.chain.length){say('Offset: pick a curve first.');return;}mod.typed=true;applyOffset();return;}
  if(tool==='mirror'){if(!mod.objects.length||!mod.line){say('Mirror: pick the objects and a mirror line.');return;}applyModify(mirrorSketch(sketch(),mod.objects,mod.line));return;}
  if(tool==='move'){if(!mod.objects.length){say('Move/Copy: pick the objects to move.');return;}const dx=numberOf('#sketch-mod-a'),dy=numberOf('#sketch-mod-b');if(![dx,dy].every(Number.isFinite)){say('Enter finite ΔX and ΔY.');return;}applyMove({dx,dy});return;}
  say(`${LABELS[tool]} has no typed value: click the geometry.`);
 }
 // Plain curves that show what the active modify tool would do.
 function modifyPreview(){
  const s=sketch(),out={add:[],remove:[]};
  try{
   if(tool==='trim'&&mod.hover){const t=trimPreview(s,mod.hover.id,mod.hover.p);if(t)out.remove.push(t.curve);}
   if((tool==='fillet'||tool==='chamfer')&&mod.picks.length===2){const g=filletPreview();if(g?.ok)out.add.push(g.curve);else if(g)out.error=g.error;}
   if(tool==='offset'&&mod.chain.length){const g=offsetGeometry(s,mod.chain,offsetDistance());if(g.ok)out.add.push(...g.curves);else out.error=g.error;}
   const added=r=>r.sketch.entities.filter(e=>!entityOf(s,e.id)).map(e=>curveOf(r.sketch,e)).filter(Boolean);
   if(tool==='mirror'&&mod.line&&mod.objects.length){const r=mirrorSketch(s,mod.objects,mod.line);if(r.ok)out.add.push(...added(r));else out.error=r.error;}
   if(tool==='move'&&mod.base&&cursor&&mod.objects.length){
    const r=moveSketch(s,mod.objects,{dx:cursor[0]-mod.base[0],dy:cursor[1]-mod.base[1],angle:numberOf('#sketch-mod-c')||0,about:selectionCentre(s,mod.objects)},{copy:$('#sketch-copy').checked});
    if(r.ok)out.add.push(...($('#sketch-copy').checked?added(r):mod.objects.map(id=>entityOf(r.sketch,id)).filter(Boolean).map(e=>curveOf(r.sketch,e)).filter(Boolean)));else out.error=r.error;
   }
  }catch(e){out.error=e.message;}
  return out;
 }
 // A constraint button: applied to the selection when it is complete, otherwise it becomes the active
 // constraint tool (Fusion's way) with the selection as its first picks. 'dimension' is Set dimension.
 function constrain(type){
  if(!draft||phase!=='draw')return;
  const s=sketch();
  if(type==='dimension'){
   const typed=$('#sketch-dimension').value;
   const one=selected.length===1?entityOf(s,selected[0]):null;
   let c;
   if(one)c=one.kind==='line'?{type:'length',line:one.id}:one.kind==='circle'?{type:'diameter',entity:one.id}:one.kind==='arc'?{type:'radius',entity:one.id}:null;
   if(!c&&selected.length===2){const r=dimensionFor(s,selected.map(id=>({id})),null);if(r.spec)c=r.spec;}
   if(!c){say('Select one line, circle or arc (or two points or lines) to dimension.');return;}
   const read=readField(typed,c.type==='angle'?'deg':'mm');if(read.error){say(read.error);return;}const value=read.value;
   if(c.type==='angle'&&!(value>0&&value<360)){say('An angle must be between 0 and 360 degrees.');return;}
   const r=draft.constrain({...c,value});if(!r.ok){offer=r.canDrive?{...c,value,driven:true}:null;say(r.error);}else{offer=null;if(read.expression)draft.adopt({expressions:{...(draft.sketch.expressions??{}),[`dim.${r.constraint}`]:read.expression}});update();}
   return;
  }
  const r=constraintFor(s,type,selected.map(baselineOf));
  if(r.spec){applyConstraint(r.spec);return;}
  if(r.error&&selected.length>=CONSTRAINT_PICKS[type]){say(r.error);return;}
  // An incomplete selection is not taken as the first picks: the tool starts picking afresh.
  tool=type;picks=[];selected=[];positions=[];error='';refresh();
 }
 function select(id,event){
  selected=event.shiftKey||event.ctrlKey||event.metaKey?(selected.includes(id)?selected.filter(v=>v!==id):[...selected,id]):[id];
  const c=sketch()?.constraints.find(c=>c.id===id);if(c&&isDimension(c))$('#sketch-dimension').value=String(c.value);
  tool='select';positions=[];refresh();
 }
 function undo(redo=false){if(!draft||phase!=='draw')return;textUI.dismiss();draft[redo?'redo':'undo']();positions=[];selected=[];tangentStart=null;sweep=null;resetMod();resetTyping();note='';update();}
 // Returns true for the keys a sketch uses (keyboard-shortcuts.js then does nothing more with them). Any other key is left to keyboard-shortcuts.js, which
 // lets through only the view keys and the radial menu key: a Solid shortcut must not start a second command from a sketch.
 function key(event){
  if(!active())return false;
  // The inline dimension editor owns its keys (Enter applies, Esc closes); nothing else may act on them.
  if(dimEdit&&event.target===dimEdit.input)return true;
  // The Text panel and a text's context menu own their keys; elsewhere Esc cancels the open Text panel and Enter is its OK.
  if(textUI.owns(event.target))return true;
  if(textUI.open&&(event.key==='Escape'||event.key==='Enter')){event.preventDefault();if(event.key==='Escape')textUI.cancel();else if(!event.repeat)textUI.commit();return true;}
  // Delete waits while the Text panel is open (the selection may be the text it edits).
  if(textUI.open&&['Delete','Backspace'].includes(event.key)&&!event.target.closest?.('input,select,textarea')){event.preventDefault();return true;}
  if(phase==='draw'&&event.target.closest?.('[data-pattern]')&&['Enter',' '].includes(event.key)){event.preventDefault();openSketchPattern(event.target.closest('[data-pattern]').dataset.pattern);return true;}
  if(drag){if(event.key==='Escape'){event.preventDefault();abortDrag();}else if(event.key==='Enter')event.preventDefault();return true;}
  const plain=!event.ctrlKey&&!event.metaKey&&!event.altKey;
  // A digit, minus or point (not a numpad digit: those are the view keys) starts typing the next click's size at the pointer.
  if(phase==='draw'&&plain&&!event.shiftKey&&/^[-0-9.]$/.test(event.key)&&/^(Digit[0-9]|Minus|Period|NumpadDecimal|NumpadSubtract)$/.test(event.code)&&!event.target.closest?.('input,select,textarea')&&typedField.shown){
   event.preventDefault();startTyping(event.key);return true;
  }
  if(event.key==='Escape'){
   event.preventDefault();
   if(closeMenus())return true;
   // Esc while typing a size clears what was typed first (the pointer steers again); the next Esc ends the entity as before.
   if(phase==='draw'&&anyTyped()){typedTexts={};typedFrom={};blurTyped();retype();refresh();return true;}
   if(phase==='spat'){cancelSketchPattern();return true;}
   // Esc ends what the tool is doing, then the tool itself, then the selection. As in Fusion it never leaves the sketch:
   // that takes Finish Sketch or Cancel Sketch.
   if(dimEdit){closeDimEdit();refresh();return true;}
   if(labelDrag){labelDrag=null;refresh();return true;}
   // A spline in progress is kept (Esc ends it, as in Fusion) when it already has two fit points.
   if(phase==='draw'&&OPEN_ENDED.has(tool)&&positions.length>=2){finishOpenEnded(false);return true;}
   const busy=positions.length||picks.length||offer||mod.picks.length||mod.chain.length||mod.base||mod.line||(MODIFY.includes(tool)&&mod.objects.length);
   if(phase==='draw'&&busy){positions=[];picks=[];offer=null;tangentStart=null;sweep=null;resetMod();resetTyping();error='';refresh();}
   else if(phase==='draw'&&tool!=='select'){setTool('select');error='';refresh();}
   else if(phase==='draw'&&selected.length){selected=[];error='';refresh();}
   else if(phase==='draw'){error='';hint='Esc stays in the sketch · leave it with Finish Sketch or Cancel Sketch';refresh();}
   // Choosing a plane and the profile Extrude are ordinary commands: Esc cancels them.
   else leave();return true;
  }
  const input=event.target.closest?.('input,select,textarea');
  if((event.ctrlKey||event.metaKey)&&['z','y'].includes(event.key.toLowerCase())){
   if(input)return true;
   event.preventDefault();undo(event.shiftKey||event.key.toLowerCase()==='y');return true;
  }
  if(event.key==='Enter'&&phase==='spat'){event.preventDefault();commitSketchPattern();return true;}
  if(event.key==='Enter'){
   // Enter in a typed field at the pointer (or with sizes typed and no other field focused) places the entity.
   if(phase==='draw'&&(typedField.contains(event.target)||(anyTyped()&&typedField.shown&&!event.target.closest?.('input,select,textarea,button')))){event.preventDefault();if(!event.repeat)placeTyped();return true;}
   // Main's keyboard router runs in capture phase; canvas fields own Enter.
   if(controls.contains(event.target))return true;
   event.preventDefault();
   const pending=MODIFY.includes(tool)&&(mod.picks.length===2||mod.chain.length||(tool==='mirror'&&mod.line)||(tool==='move'&&mod.objects.length));
   if(phase==='draw'&&OPEN_ENDED.has(tool)&&positions.length>=2&&!Object.values(inputs).includes(event.target))finishOpenEnded(false);
   else if(phase==='draw'&&tool==='dimension'&&picks.length&&cursor&&!Object.values(inputs).includes(event.target))placeDimension(cursor);
   else if(phase==='draw'&&Object.values(inputs).includes(event.target))typed();
   else if(phase==='draw'&&event.target===$('#sketch-dimension'))applyDimension();
   else if(phase==='draw'&&(event.target.closest?.('#sketch-modify')||pending))applyTyped();
   else if(phase==='draw'&&event.target===$('#sketch-sides'))refresh();
   else void finish();return true;
  }
  if(!input&&phase==='draw'){
   if(['Delete','Backspace'].includes(event.key)){event.preventDefault();draft.remove(selected);selected=[];update();return true;}
   // E (or the key Extrude is given: main.js extrudeKey) finishes the sketch and starts Extrude on it, when nothing is half drawn.
   if(extrudeKey(event)){
    event.preventDefault();
    const chained=tool==='line'&&positions.length===1&&lastLine&&distance(lastLine.end,positions[0])<1e-9;
    const midway=(positions.length&&!chained)||picks.length||offer||mod.picks.length||mod.chain.length||mod.base||anyTyped();
    if(!event.repeat&&!midway&&!editor.state.pending)void finish(true);
    else if(midway){hint='E (Extrude) waits: finish or Esc what is being drawn first';refresh();}
    return true;
   }
   // P is Fusion's Project; D its Sketch Dimension. (Sketch Pattern stays on the ribbon and menu.)
   if(!input&&phase==='draw'&&event.key.toLowerCase()==='p'&&!event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();setTool('project');error='';refresh();return true;}
   if(!input&&phase==='draw'&&event.key.toLowerCase()==='d'&&!event.ctrlKey&&!event.metaKey&&!event.altKey){event.preventDefault();setTool('dimension');error='';refresh();return true;}
   if(event.key.toLowerCase()==='x'&&!event.ctrlKey&&!event.metaKey){event.preventDefault();toggleConstruction();return true;}
   const shortcuts={l:'line',r:'rectangle',c:'circle',a:'arc',s:'select',t:'trim',o:'offset',m:'move'};
   if(!event.ctrlKey&&!event.metaKey&&!event.altKey&&shortcuts[event.key.toLowerCase()]){setTool(shortcuts[event.key.toLowerCase()]);error='';refresh();return true;}
  }
  // Not a sketch key: keyboard-shortcuts.js passes on only the view and radial menu keys.
  return false;
 }
 function applyDimension(){
  const existing=selected.length===1&&sketch().constraints.find(c=>c.id===selected[0]&&isDimension(c));
  if(existing){const typed=$('#sketch-dimension').value,read=readField(typed,existing.type==='angle'?'deg':'mm');if(read.error){say(read.error);return;}const r=draft.dimension(existing.id,read.value,typed);if(!r.ok)say(r.error);else update();}
  else constrain('dimension');
 }
 const svgPath=(points,close=false)=>points.map((p,i)=>{const q=viewport.project(planePoint(plane,...p));return `${i?'L':'M'}${q.x.toFixed(2)},${q.y.toFixed(2)}`;}).join(' ')+(close?' Z':'');
 // Re-projected only when the view (or the plane) changed: a text's profiles have many points and the draft redraws on every move.
 const profilePaths=new WeakMap();
 function profilePath(profile){const known=profilePaths.get(profile);if(known&&known.view===lastView&&known.plane===plane)return known.d;const d=[profile.outer,...profile.holes].map(loop=>svgPath(loop.polygon,true)).join(' ');profilePaths.set(profile,{view:lastView,plane,d});return d;}
 function curvePath(s,e){const curve=curveOf(s,e);return curve?svgPath(curveSamples(curve,96),e.kind==='circle'||e.kind==='ellipse'):'';}
 // Finished (not drafted) sketches are drawn by the GPU from a cache, so that a camera change costs no JavaScript per curve:
 // `shownCache` holds the shown sketches of one model state (resolved once per state, visibility and draft), and `sketchGroups` one
 // entry per shown sketch, built once per sketch content and plane, selection and layer mode (the group key in draw): its GPU
 // buffers (sketch-drawing.js; all shown sketches go to viewport.setSketchLines in one mesh, only when an entry or their order
 // changes) and an SVG group of the same profiles, curves and point marks, kept as invisible pointer targets (hover, picks,
 // double-click; style.css `g[data-gpu]`). Hidden sketches have no entry. The sketch being drafted is drawn in SVG and rebuilt on
 // every draw, as its handles, dimensions and glyphs follow every pointer move.
 //
 // The pointer targets follow the camera lazily: while the view moves the layer is marked `data-view-moving` (the targets take no
 // pointer and show no hover) and they are re-projected once, when a whole frame has passed without the view changing and no
 // button is held, or at once when the buttons are released (the end of an orbit or pan) or the pointer moves with no button held
 // -- before the next pointer event. Pointer moves come at most once a frame, so that costs at most one re-projection a frame.
 // A press needs more: it always has a button held, and the browser has chosen its target (the canvas, the targets being off)
 // before any handler runs, so a touch tap or a click with the mouse resting still, during a camera animation (a view-cube turn,
 // Fit, Home) or in the frames after any view change (Finish Sketch), would miss the profile under it. So a primary press on the
 // canvas while the layer is moving settles the targets first and, when one of them lies under the pointer, is handed to it
 // (handPress): the canvas never sees it, and the pointer is captured to the target, so its pointerup and click go there too.
 // Other buttons (the middle button's orbit and pan) reach the canvas as before.
 let shownCache=null,sketchGroups=new Map(),noticeSignature='',patternGlyphCount=0;
 let drawnEntries=[],lastView=null,viewSerial=0,settleRequest=0,buttonsHeld=false,pointerAt=null;
 // The finished profile under the pointer ({sketch, key}): the paths are hidden, so the GPU draws the hover CSS gives the path
 // (`.sk-profile:hover`, styled as `.sk-profile.selected`). It follows the paths' own pointer events, and is looked up again
 // where the pointer is once the targets have followed a camera move.
 // A profile an open face Extrude takes (`data-mix`) hovers only where a click on it would take it, not the face under it
 // (extrudeMix.faceFirst): that is looked up again as the pointer moves over it and when Shift is pressed or let go.
 // `data-hover-profile` on the layer is the hovered profile ("sketch key", read-only).
 // When the open face Extrude's picks or its model before the step change (extrudeMix.state), what a click on a profile takes may
 // change with the pointer at rest: the hover is looked up again then (draw, `mixShown`).
 let hoverProfile=null,shiftHeld=false,mixShown='null';
 const profileOf=node=>node instanceof Element&&node.matches('g[data-gpu] > .sk-profile')?{sketch:node.parentNode.dataset.sketch,key:node.dataset.profile}:null;
 // The sketch plane of each finished profile target (a face Extrude asks whether the profile lies in front of the face under it).
 const profilePlanes=new WeakMap();
 const hoverAt=(node,x,y)=>{const next=profileOf(node);return next&&node.hasAttribute('data-mix')&&extrudeMix?.faceFirst?.({clientX:x,clientY:y,shiftKey:shiftHeld},profilePlanes.get(node)??null)?null:next;};
 // (After the draw that changed the targets; a moving view settles its hover itself, settleHits.)
 const rehover=()=>{if(!pointerAt||layer.hasAttribute('data-view-moving'))return;const under=document.elementFromPoint(pointerAt.x,pointerAt.y);setHover(under?hoverAt(under,pointerAt.x,pointerAt.y):null);};
 const showHover=next=>{hoverProfile=next;const mark=next?`${next.sketch} ${next.key}`:'';if((layer.dataset.hoverProfile??'')!==mark)layer.dataset.hoverProfile=mark;};
 function setHover(next){if((next?.sketch??null)===(hoverProfile?.sketch??null)&&(next?.key??null)===(hoverProfile?.key??null))return;showHover(next);draw();}
 layer.addEventListener('pointerover',event=>{shiftHeld=event.shiftKey;setHover(hoverAt(event.target,event.clientX,event.clientY));});
 layer.addEventListener('pointermove',event=>{if(!(event.target instanceof Element)||!event.target.hasAttribute('data-mix'))return;shiftHeld=event.shiftKey;setHover(hoverAt(event.target,event.clientX,event.clientY));});
 layer.addEventListener('pointerout',event=>{if(!profileOf(event.relatedTarget))setHover(null);});
 for(const type of ['keydown','keyup'])window.addEventListener(type,event=>{
  if(event.key!=='Shift'||event.repeat)return;
  shiftHeld=type==='keydown';
  const under=pointerAt?document.elementFromPoint(pointerAt.x,pointerAt.y):null;
  if(under instanceof Element&&under.hasAttribute('data-mix'))setHover(hoverAt(under,pointerAt.x,pointerAt.y));
 });
 const gpuSketches=typeof viewport?.setSketchLines==='function';
 // Computed styles of the SVG classes the GPU draws (style.css stays the one place they are set), read once per class list from
 // probes outside the layer.
 const styleProbe=(()=>{const svg=el('svg',{'aria-hidden':'true',width:0,height:0,'data-sketch-style-probe':''});svg.style.cssText='position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';const probes={path:el('path'),circle:el('circle',{r:3})};svg.append(probes.path,probes.circle);container.append(svg);return probes;})();
 const drawingStyles=new Map();
 const styleOf=(tag,className)=>{
  const key=tag+' '+className;let style=drawingStyles.get(key);
  if(!style){const node=styleProbe[tag];node.setAttribute('class',className);style=drawingStyle(getComputedStyle(node));node.removeAttribute('class');if(style.fill||style.stroke)drawingStyles.set(key,style);}
  return style;
 };
 const triangulate=(contour,holes)=>ShapeUtils.triangulateShape(contour.map(([u,v])=>new Vector2(u,v)),holes.map(ring=>ring.map(([u,v])=>new Vector2(u,v))));
 function settleHits(){
  if(settleRequest){cancelAnimationFrame(settleRequest);settleRequest=0;}
  if(!layer.hasAttribute('data-view-moving'))return;
  const view=viewKey();
  for(const entry of sketchGroups.values())reprojectGroup(entry,view);
  layer.removeAttribute('data-view-moving');
  const under=pointerAt?document.elementFromPoint(pointerAt.x,pointerAt.y):null;
  showHover(under?hoverAt(under,pointerAt.x,pointerAt.y):null);if(hoverProfile)draw();
 }
 // Settles the targets once a frame has passed with the view as it is (and no button held: the release settles them then).
 function requestSettle(){
  if(settleRequest)return;
  let seen=viewSerial;
  const check=()=>{settleRequest=0;if(buttonsHeld||!layer.hasAttribute('data-view-moving'))return;if(seen!==viewSerial){seen=viewSerial;settleRequest=requestAnimationFrame(check);return;}settleHits();};
  settleRequest=requestAnimationFrame(()=>{seen=viewSerial;settleRequest=requestAnimationFrame(check);});
 }
 // A finished sketch's pointer target under a client point, or null.
 const targetAt=(x,y)=>{const under=document.elementFromPoint(x,y);return under instanceof Element&&layer.contains(under)&&under.matches('g[data-gpu] > *')?under:null;};
 // A press the canvas was given while the targets were off, handed to the target under it (or left to the canvas when none is):
 // the same pointerdown, dispatched to the target (its handlers and everything on the way see it as theirs), and the pointer
 // captured to that target -- or, when its handler redrew the layer, to the target now under the pointer -- for the rest of the
 // press.
 function handPress(event){
  settleHits();
  const target=targetAt(event.clientX,event.clientY);
  if(!target)return;
  event.stopImmediatePropagation();
  const init={bubbles:true,cancelable:true,composed:true,view:window,detail:event.detail,screenX:event.screenX,screenY:event.screenY,clientX:event.clientX,clientY:event.clientY,ctrlKey:event.ctrlKey,shiftKey:event.shiftKey,altKey:event.altKey,metaKey:event.metaKey,button:event.button,buttons:event.buttons,pointerId:event.pointerId,width:event.width,height:event.height,pressure:event.pressure,tangentialPressure:event.tangentialPressure,tiltX:event.tiltX,tiltY:event.tiltY,twist:event.twist,pointerType:event.pointerType,isPrimary:event.isPrimary};
  const handed=new PointerEvent('pointerdown',init);
  target.dispatchEvent(handed);
  if(handed.defaultPrevented)event.preventDefault();
  const owner=target.isConnected?target:targetAt(event.clientX,event.clientY);
  try{if(owner&&buttonsHeld)owner.setPointerCapture(event.pointerId);}catch{ /* the pointer is gone already */ }
 }
 const pointerButtons=event=>{
  buttonsHeld=event.type==='pointercancel'?false:event.buttons!==0;
  pointerAt=event.type==='pointercancel'?null:{x:event.clientX,y:event.clientY};
  if(!layer.hasAttribute('data-view-moving'))return;
  if(event.type==='pointerdown'&&event.isTrusted&&event.button===0&&event.target===viewport.canvas){handPress(event);return;}
  if(buttonsHeld)return;
  settleHits();
 };
 for(const type of ['pointerdown','pointermove','pointerup','pointercancel'])window.addEventListener(type,pointerButtons,true);
 const sketchValueKeys=new WeakMap();
 const sketchValueKey=s=>{let key=sketchValueKeys.get(s);if(key===undefined){key=JSON.stringify(s.plane??null)+'\n'+sketchAnalysisKey(s);sketchValueKeys.set(s,key);}return key;};
 function shownSketches(state){
  const hiddenKey=[...hidden].sort().join('\n'),excluded=['draw','spat'].includes(phase)?state.draft?.id:undefined;
  if(shownCache&&shownCache.state===state&&shownCache.hiddenKey===hiddenKey&&shownCache.excluded===excluded)return shownCache;
  // Match the authoritative solid preview, including a successful empty result.
  // Resolve downstream sketch supports against the previewed upstream feature,
  // not the accepted history; Cancel naturally returns both to accepted state.
  // A previewed new step (a Move of sketches) is included at the marker too (timeline-view.js previewDocument).
  const shownFeatures=state.previewFeature?(geometryFeatures(state).some(f=>f.id===state.previewFeature.id)?geometryFeatures(state).map(f=>f.id===state.previewFeature.id?state.previewFeature:f):previewDocument(state)):geometryFeatures(state);
  let resolved=[];try{resolved=resolveFeatures(shownFeatures);}catch{ /* document errors appear in main status */ }
  const all=resolved.filter(f=>f.type==='sketch');
  const items=all.filter(f=>!hidden.has(f.id)&&!(excluded!==undefined&&excluded===f.id)).map(f=>live(f,state));
  shownCache={state,hiddenKey,excluded,items,number:new Map(all.map((f,i)=>[f.id,i+1]))};
  return shownCache;
 }
 // The view as six projected points (unrounded) and the canvas size: equal keys project every point alike.
 const viewKey=()=>`${container.clientWidth}x${container.clientHeight}:`+[[0,0,0],[1,0,0],[0,1,0],[0,0,1],[1,1,1],[1,2,3]].map(p=>{const q=viewport.project(p);return `${q.x},${q.y}`;}).join(';');
 // World points (x, y, z flat) of plane points (their screen path: sketch-screen-path.js).
 const worldPoints=(frame,points)=>{const out=new Float64Array(points.length*3);points.forEach(([u,v],i)=>{for(let a=0;a<3;a++)out[i*3+a]=frame.origin[a]+frame.right[a]*u+frame.up[a]*v;});return out;};
 function reprojectGroup(entry,view){
  if(entry.view===view)return;
  entry.view=view;
  for(const item of entry.paths){const d=item.loops.map(loop=>screenPath(loop.points,loop.close,viewport.project)).join(' ');if(item.d!==d){item.d=d;item.node.setAttribute('d',d);}}
  for(const item of entry.marks){const q=viewport.project(item.point);item.node.setAttribute('cx',q.x);item.node.setAttribute('cy',q.y);}
 }
 // A finished sketch's group: its closed profiles (picked on the idle canvas, in the open Extrude and in a profile Extrude of this
 // sketch), its curves and its point marks. `mode` is what the group's classes and pointer handling depend on (all in its key).
 function buildFinishedGroup(s,analysis,mode){
  const frame=frameOf(s.plane),entry={group:el('g',{'data-sketch':s.id,'data-draft':'false'}),paths:[],marks:[],view:null,chunk:null};
  const {group}=entry,drawing=[];
  if(gpuSketches)group.setAttribute('data-gpu','');
  // One pointer target per profile, except a text's letters: one target picks the whole text (`text:<id>`), as in Fusion, and Alt
  // picks the one letter region under the pointer (sketch-text.js profileTargets).
  for(const {key,members,text} of profileTargets(analysis.profiles)){
   const selectedProfile=mode.profiles.includes(key);
   const keyAt=event=>{if(!event.altKey||members.length<2)return key;const p=viewport.pointOnPlane(event.clientX,event.clientY,s.plane);return (p&&members.find(m=>m.contains(p))?.key)??key;};
   const path=el('path',{class:`sk-profile${selectedProfile?' selected':''}`,'fill-rule':'evenodd','data-profile':key});
   path.style.pointerEvents=mode.idle||mode.waiting||mode.extruding?'fill':'none';
   if(mode.mixing){path.setAttribute('data-mix','');profilePlanes.set(path,s.plane);}
   if(mode.waiting)path.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    event.preventDefault();event.stopPropagation();
    extrudePick(s.id,keyAt(event));
   });
   else if(mode.extruding)path.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    event.preventDefault();event.stopPropagation();
    if(mode.mixing)extrudeMix.toggle(s.id,keyAt(event),event,s.plane);else toggleExtrusionProfile(keyAt(event));
   });
   else if(!mode.active)path.addEventListener('pointerdown',event=>{
    if(event.button!==0||!canStart())return;
    event.preventDefault();event.stopPropagation();
    // A double-click on a text opens its sketch with the Text panel on it.
    if(text!==undefined&&textUI.doublePress(key)){edit((lastState||editor.state).features.findIndex(f=>f.id===s.id));if(phase==='draw')textUI.edit(text);return;}
    const additive=event.ctrlKey||event.metaKey||event.shiftKey,picked=keyAt(event);
    const old=profileSelection?.sketch===s.id?profileSelection.keys:[];
    profileSelection={sketch:s.id,keys:additive?(old.includes(picked)?old.filter(k=>k!==picked):[...old,picked]):[picked]};
    // A profile picked by hand (even picked off again) ends the after-Finish rule: E then extrudes what is selected, or opens empty.
    justFinished=null;
    error='';changed();refresh();
   });
   entry.paths.push({node:path,d:null,loops:members.flatMap(profile=>[profile.outer,...profile.holes]).map(loop=>({points:worldPoints(frame,loop.polygon),close:true}))});
   group.append(path);
   if(gpuSketches)for(const profile of members){const picked=selectedProfile||mode.profiles.includes(profile.key),fill=styleOf('path',`sk-profile${picked?' selected':''}`).fill,hover=picked?fill:styleOf('path','sk-profile selected').fill;if(fill||hover){const t=profileTriangles([profile.outer,...profile.holes].map(loop=>loop.polygon),triangulate);drawing.push({kind:'fill',profile:key,points:worldPoints(frame,t.points),triangles:t.triangles,color:fill,hover});}}
  }
  for(const e of s.entities){
   if(e.kind==='point'){
    const mark=el('circle',{r:3,class:`sk-entity sk-point-mark${e.construction?' construction':''}`,'data-entity':e.id});
    entry.marks.push({node:mark,point:planePoint(s.plane,...coordinates(s,e.p))});group.append(mark);
    if(gpuSketches){const style=styleOf('circle',mark.getAttribute('class'));drawing.push({kind:'mark',point:entry.marks.at(-1).point,radius:3,color:style.stroke,width:style.width});}
    continue;
   }
   const key=s.id+'|'+e.id;
   const path=el('path',{class:`sk-entity${e.construction?' construction':''}${e.projected!==undefined?' projected':''}${mode.picked.has(key)?' picked':''}${mode.pre===key?' pre':''}`,'data-entity':e.id});
   if(mode.patternPicking){path.style.pointerEvents='stroke';path.addEventListener('pointerdown',ev=>{if(ev.button!==0)return;ev.preventDefault();ev.stopPropagation();patternPick(s.id,e.id);});}
   else if(mode.active||!mode.canStart)path.style.pointerEvents='none';
   path.addEventListener('dblclick',()=>edit((lastState||editor.state).features.findIndex(f=>f.id===s.id)));
   const curve=curveOf(s,e);
   // A text is its glyph outlines (one closed line each); it is picked through its profiles.
   const loops=e.kind==='text'?textGeometry(s,e).contours.map(c=>({points:worldPoints(frame,c.polygon),close:true})):curve?[{points:worldPoints(frame,curveSamples(curve,96)),close:e.kind==='circle'||e.kind==='ellipse'}]:[];
   // Construction text has no profiles: its letters are its own target, so a double-click opens the sketch with Edit Text on it.
   if(e.kind==='text'&&e.construction&&!mode.active&&mode.canStart&&!mode.patternPicking){
    path.setAttribute('fill-rule','evenodd');path.setAttribute('data-text-target',e.id);path.style.pointerEvents='fill';
    path.addEventListener('pointerdown',event=>{
     if(event.button!==0)return;
     event.preventDefault();event.stopPropagation();
     if(textUI.doublePress(s.id+'|'+e.id)){edit((lastState||editor.state).features.findIndex(f=>f.id===s.id));if(phase==='draw')textUI.edit(e.id);}
    });
   }else if(e.kind==='text')path.style.pointerEvents='none';
   entry.paths.push({node:path,d:null,loops});
   group.append(path);
   if(gpuSketches&&loops.length){const style=styleOf('path',path.getAttribute('class'));for(const loop of loops)drawing.push({kind:'line',points:loop.points,close:loop.close,color:style.stroke,width:style.width,dash:style.dash});}
  }
  entry.drawing=drawing;entry.hover=undefined;
  return entry;
 }
 function draw(){
  if(!viewport)return;
  drawExtrusion();
  const width=container.clientWidth,height=container.clientHeight,view=viewKey();
  // A view other than the last draw's: the camera (or the canvas) moved, and the finished sketches' targets wait for it to settle.
  if(lastView!==null&&view!==lastView&&gpuSketches){viewSerial++;if(sketchGroups.size&&!layer.hasAttribute('data-view-moving'))layer.setAttribute('data-view-moving','');requestSettle();}
  lastView=view;
  const moving=layer.hasAttribute('data-view-moving');
  if(phase!=='draw'){controls.replaceChildren();controls.dataset.signature='';}
  const box=`0 0 ${width} ${height}`;if(layer.getAttribute('viewBox')!==box)layer.setAttribute('viewBox',box);
  const state=lastState||editor.state;
  const shown=shownSketches(state);
  const items=[...shown.items];
  if(['draw','spat'].includes(phase)&&draft)items.push({...sketch(),plane,id:state.draft?.id,draft:true});
  const currentPlane=plane;
  // What the finished sketches' groups depend on besides their content (groupKey).
  const flags={active:active(),canStart:canStart(),idleEnabled,waiting:!active()&&extrudeWaiting(),patternPicking:Boolean(patternPicking()),phase};
  flags.idle=!flags.active&&flags.canStart&&idleEnabled;
  const picksBySketch=new Map();for(const key of idleSel){const id=key.slice(0,key.indexOf('|'));if(!picksBySketch.has(id))picksBySketch.set(id,new Set());picksBySketch.get(id).add(key);}
  // A face Extrude open (extrude-ui.js): the closed profiles of its sketch (of any shown sketch before the step while it has none) are
  // picked like faces.
  const mix=phase===null?extrudeMix?.state()??null:null;
  const flagKey=JSON.stringify(flags);
  // The layer keeps the finished sketches' groups; everything else in it is drawn afresh. Groups go in the order of `items`.
  const cached=new Set([...sketchGroups.values()].map(entry=>entry.group));
  for(const child of [...layer.children])if(!cached.has(child))child.remove();
  const notices=[],kept=new Set(),entries=[];let placed=0,chunksChanged=false;
  const placeGroup=node=>{const at=layer.children[placed];if(at!==node)layer.insertBefore(node,at??null);placed++;};
  patternGlyphCount=0;
  for(const s of items){
   const analysis=analyzeSketchCached(s);
   if(!flags.active&&(flags.canStart||extrudeWaiting())&&analysis.error)notices.push([s.id,`Sketch ${shown.number.get(s.id)??0}: ${analysis.error}`]);
   if(!s.draft){
    const mixing=Boolean(mix)&&(mix.sketch===null||mix.sketch===s.id)&&mix.sketches.includes(s.id)&&!extrudeOptions.picking&&!state.pending;
    const extruding=(phase==='extrude'&&extrusion?.sketch===s.id&&!extrusion.curves?.length&&!extrudeOptions.picking&&!state.pending)||mixing;
    const profiles=phase==='extrude'?(extrusion&&extrusion.sketch===s.id?extrusion.profiles:[]):mix?(mix.sketch===s.id?mix.profiles:[]):(profileSelection&&profileSelection.sketch===s.id?profileSelection.keys:[]);
    const picked=picksBySketch.get(s.id)??new Set(),pre=idlePre!==null&&idlePre.startsWith(s.id+'|')?idlePre:null;
    const key=[sketchValueKey(s),flagKey,extruding,mixing,profiles.join('\n'),[...picked].join('\n'),pre,fontSerial()].join('\u0000');
    let entry=sketchGroups.get(s.id);
    if(!entry||entry.key!==key){entry?.group.remove();entry=buildFinishedGroup(s,analysis,{...flags,extruding,mixing,profiles,picked,pre});entry.key=key;sketchGroups.set(s.id,entry);}
    kept.add(s.id);entries.push(entry);
    // The GPU buffers: the entry's drawing with the hovered profile (none while the view moves) drawn hovered.
    const hover=gpuSketches&&!moving&&hoverProfile?.sketch===s.id?hoverProfile.key:null;
    if(gpuSketches&&entry.hover!==hover){entry.hover=hover;entry.chunk=sketchChunk(entry.drawing.map(item=>item.profile!==undefined&&item.profile===hover?{...item,color:item.hover}:item));chunksChanged=true;}
    if(!moving)reprojectGroup(entry,view);
    placeGroup(entry.group);
    continue;
   }
   plane=s.plane;
   const group=el('g',{'data-sketch':s.id,'data-draft':'true'});placeGroup(group);
   // Fully constrained geometry is drawn differently (computed when not dragging; cached by value).
   if(!drag)status=constraintStatus(s);
   const done=status?status.entities:new Set(),donePoints=status?status.points:new Set();
   for(const profile of analysis.profiles){
    const selectedProfile=Boolean(profileSelection&&profileSelection.sketch===s.id&&profilePicked(profileSelection.keys,profile));
    const path=el('path',{d:profilePath(profile),class:`sk-profile${selectedProfile?' selected':''}`,'fill-rule':'evenodd','data-profile':profile.key});
    path.style.pointerEvents='none';
    group.append(path);
   }
   for(const e of s.entities){
    // Draft points are drawn (and picked) as point handles below.
    if(e.kind==='point')continue;
    const picked=mod.picks.some(q=>q.id===e.id)||mod.chain.includes(e.id)||mod.objects.includes(e.id)||mod.line===e.id||picks.some(q=>q.id===e.id);
    // A text is drawn as its outlines and picked by its frame (sketch-text-ui.js); a double-press or its context menu edits it.
    const isTextEntity=e.kind==='text';
    const path=el('path',{d:isTextEntity?textUI.outlinePath(s,e,view):curvePath(s,e),class:`sk-entity${isTextEntity?' sk-text':''}${e.construction?' construction':''}${e.projected!==undefined?' projected':''}${done.has(e.id)?' constrained':''}${selected.includes(e.id)?' selected':''}${picked?' modify-pick':''}${mod.hover?.id===e.id?' hover':''}`,'data-entity':e.id});
    const target=isTextEntity?el('path',{d:textUI.framePath(s,e),class:`sk-text-frame${selected.includes(e.id)||picked?' selected':''}`,'data-text':e.id}):path;
    if(isTextEntity){group.append(target);target.addEventListener('pointerdown',event=>{if(event.button===2&&phase==='draw'&&!textUI.open)textUI.contextMenu(event,e.id);});}
    target.addEventListener('pointerdown',event=>{
     if(event.button!==0)return;
     event.preventDefault();event.stopPropagation();
     if(phase==='spat'){pickSketchPatternEntity(e.id);return;}
     if(tool==='project'){projectAt(event);return;}
     if(PICKING.includes(tool)){const p=raw(event);if(p)pickTarget(e.id,p);return;}
     if(MODIFY.includes(tool)){const p=raw(event);if(p)modifyPick(e.id,p);}
     else if(tool!=='select'){const d=drawPoint(event);if(d)take(d.p,!event.altKey,d);}else{select(e.id,event);if(isTextEntity&&!event.shiftKey&&!event.ctrlKey&&!event.metaKey&&textUI.doublePress(e.id))textUI.edit(e.id);}
    });
    group.append(path);
   }
   if(s.draft){
    for(const pat of (s.patterns??[])){const gp=pat.glyph?.point;if(!gp)continue;const gq=viewport.project(planePoint(plane,...gp));if(!Number.isFinite(gq.x+gq.y))continue;const gx=Math.max(14,Math.min(container.clientWidth-14,gq.x-22)),gy=Math.max(14,gq.y-24);group.append(el('path',{d:`M${gq.x},${gq.y}L${gx},${gy}`,class:'pattern-leader','data-pattern-leader':pat.id}));const gdot=el('circle',{cx:gx,cy:gy,r:8,class:'sketch-repeat-glyph','data-pattern':pat.id,'data-anchor-x':gq.x,'data-anchor-y':gq.y,'aria-label':'Edit sketch pattern '+pat.id,role:'button',tabindex:'0'});if(s.draft){gdot.style.cursor='pointer';gdot.addEventListener('pointerdown',ev=>{if(ev.button!==0)return;ev.preventDefault();ev.stopPropagation();if(phase==='draw')openSketchPattern(pat.id);});}group.append(gdot);patternGlyphCount++;}
   for(const p of (phase==='spat'?[]:s.points)){
     const q=viewport.project(planePoint(plane,p.u,p.v));
     const dot=el('circle',{cx:q.x,cy:q.y,r:4,class:`sk-point${selected.includes(p.id)||picks.some(k=>k.id===p.id)?' selected':''}${donePoints.has(p.id)?' constrained':''}`,'data-point':p.id});
     dot.addEventListener('pointerdown',event=>{
      if(event.button!==0)return;event.preventDefault();event.stopPropagation();
      if(tool==='project'){projectAt(event);return;}
      if(PICKING.includes(tool)){pickTarget(p.id,[p.u,p.v]);return;}
      if(tool!=='select'){const d=event.altKey?drawPoint(event):placeFrom([p.u,p.v],{kind:'point',p:[p.u,p.v]},false);if(d)take(d.p,!event.altKey,d);return;}
      select(p.id,event);
      if(event.shiftKey||event.ctrlKey||event.metaKey)return;
      const entity=s.entities.find(e=>entityPointIds(e).includes(p.id));
      const rect=entity&&rectangleOf(s,entity.id);
      startHandle(event,entity?.id,rect?`corner:${p.id}`:entity?.c===p.id?'move':`point:${p.id}`,[p.u,p.v]);
     });group.append(dot);
    }
    drawAnnotations(group,s);
   }
  }
  // Groups of sketches no longer shown (hidden, deleted, being edited) leave the layer and the cache.
  while(layer.children.length>placed)layer.lastElementChild.remove();
  for(const id of [...sketchGroups.keys()])if(!kept.has(id))sketchGroups.delete(id);
  if(gpuSketches&&(chunksChanged||entries.length!==drawnEntries.length||entries.some((entry,i)=>entry!==drawnEntries[i]))){drawnEntries=entries;viewport.setSketchLines(mergeChunks(entries.map(entry=>entry.chunk)));}
  const mixKey=JSON.stringify(mix);
  if(mixKey!==mixShown){mixShown=mixKey;if(pointerAt)queueMicrotask(rehover);}
  const noticeKey=JSON.stringify(notices);
  if(noticeKey!==noticeSignature){
   noticeSignature=noticeKey;profileNotices.replaceChildren();profileNotices.hidden=!notices.length;
   for(const [id,text] of notices){const notice=document.createElement('p');notice.dataset.profileError=id;notice.textContent=text;profileNotices.append(notice);}
  }
  plane=currentPlane;
  if(phase==='draw'){
   // The local sketch axes and a bounded, zoom-dependent plane grid.
   const step=viewport.gridStep();const rect=container.getBoundingClientRect();
   const corners=[[0,0],[container.clientWidth,container.clientHeight]].map(([x,y])=>viewport.pointOnPlane(rect.left+x,rect.top+y,plane)).filter(Boolean);
   if(corners.length===2){
    const grid=el('g',{class:'sk-grid'});layer.prepend(grid);
    const low=corners[0].map((v,i)=>Math.min(v,corners[1][i])),high=corners[0].map((v,i)=>Math.max(v,corners[1][i]));
    for(let axis=0;axis<2;axis++){
     const start=Math.floor(low[axis]/step)*step;
     for(let v=start,n=0;v<=high[axis]&&n<160;v+=step,n++){
      const pair=axis===0?[[v,low[1]],[v,high[1]]]:[[low[0],v],[high[0],v]];
      grid.append(el('path',{d:svgPath(pair),class:Math.abs(v)<1e-6?`sk-axis axis-${axis}`:''}));
     }
    }
   }
   if(MODIFY.includes(tool)){
    const preview=modifyPreview();
    for(const c of preview.remove)layer.append(el('path',{d:svgPath(curveSamples(c,96),c.kind==='circle'),class:'sk-trim-preview'}));
    for(const c of preview.add)layer.append(el('path',{d:svgPath(curveSamples(c,96),c.kind==='circle'||c.kind==='ellipse'),class:'sk-mod-preview'}));
    layer.dataset.modifyPreview=JSON.stringify({add:preview.add.length,remove:preview.remove.length,error:preview.error??null});
    $('#sketch-note').textContent=preview.error?`Preview: ${preview.error}`:note;$('#sketch-note').hidden=!(preview.error||note);
   }else if(positions.length&&cursor&&!LEGACY_PREVIEW.includes(tool)){
    let shown=false;
    if(positions.length===CLICKS[tool]-1||OPEN_ENDED.has(tool)){
     try{const temp=createSketchDraft(emptySketch(sketch().placement));temp.draw(tool,[...positions,cursor],construction,true,drawOptions());const t=temp.sketch;for(const e of t.entities){const c=curveOf(t,e);if(c)layer.append(el('path',{d:svgPath(curveSamples(c,96),c.kind==='circle'||c.kind==='ellipse'),class:`sk-preview${e.construction?' construction':''}`}));}shown=true;}catch{/* an invalid hover position: show the rubber band only */}
    }
    if(!shown)layer.append(el('path',{d:svgPath([...positions,cursor]),class:'sk-preview'}));
   }else if(positions.length&&cursor){
    let points=[...positions,cursor];
    if(tool==='rectangle')points=[positions[0],[cursor[0],positions[0][1]],cursor,[positions[0][0],cursor[1]],positions[0]];
    if(tool==='circle')points=curveSamples({kind:'circle',c:positions[0],r:distance(positions[0],cursor)}).concat([[positions[0][0]+distance(positions[0],cursor),positions[0][1]]]);
    if(tool==='arc'&&positions.length===2){const c=circumcircle(...points);if(c)points=curveSamples({kind:'arc',c:c.center,s:points[0],e:points[2],ccw:c.ccw});}
    layer.append(el('path',{d:svgPath(points),class:'sk-preview'}));
   }
   drawControls();
  }
  drawTyped();
  if(phase!=='draw'){hideInfer();}
  if(phase==='spat')renderSkPatPanel();
  placePatternGlyphs();
  placeDimEdit();
 }
 // Dimensions (extension and dimension lines, arrows, the value; driven ones in parentheses) and the
 // constraint glyphs beside the geometry. Labels drag; double-click edits; both select for Delete.
 function drawAnnotations(group,s){
  const project=p=>viewport.project(planePoint(plane,...p));
  const shown=labelDrag?{...s,constraints:s.constraints.map(c=>c.id===labelDrag.id?{...c,label:labelDrag.label}:c)}:s;
  const list=[...shown.constraints];
  if(tool==='dimension'&&picks.length&&cursor){const r=dimensionFor(s,picks,cursor);if(r.spec){const g=dimensionGeometry(s,{...r.spec,value:r.value});if(g)list.push({...r.spec,value:r.value,id:'preview',preview:true,label:[cursor[0]-g.anchor[0],cursor[1]-g.anchor[1]]});}}
  const arrow=(at,toward)=>{const d=[toward.x-at.x,toward.y-at.y],l=Math.hypot(...d)||1,u=[d[0]/l,d[1]/l],n=[-u[1],u[0]];return `M${at.x},${at.y}L${at.x+u[0]*8+n[0]*3},${at.y+u[1]*8+n[1]*3}L${at.x+u[0]*8-n[0]*3},${at.y+u[1]*8-n[1]*3}Z`;};
  for(const c of list){
   if(!isDimension(c))continue;
   const g=dimensionGeometry(shown,c),at=g&&labelPoint(shown,c);if(!g||!at)continue;
   const L=project(at);if(!Number.isFinite(L.x+L.y))continue;
   const lines=[],heads=[];
   if(g.kind==='linear'){
    const off=(p)=>{const k=(at[0]-p[0])*-g.dir[1]+(at[1]-p[1])*g.dir[0];return [p[0]-g.dir[1]*k,p[1]+g.dir[0]*k];};
    const pa=off(g.p),pb=off(g.q),A=project(g.p),B=project(g.q),PA=project(pa),PB=project(pb);
    lines.push(`M${A.x},${A.y}L${PA.x},${PA.y}`,`M${B.x},${B.y}L${PB.x},${PB.y}`,`M${PA.x},${PA.y}L${PB.x},${PB.y}`,`M${(PA.x+PB.x)/2},${(PA.y+PB.y)/2}L${L.x},${L.y}`);
    heads.push(arrow(PA,PB),arrow(PB,PA));
   }else if(g.kind==='radius'||g.kind==='diameter'||g.kind==='axis'){
    const C=project(g.centre),E=project(g.kind==='axis'?g.end:g.anchor);
    if(g.kind==='diameter'){const far=project([2*g.centre[0]-g.anchor[0],2*g.centre[1]-g.anchor[1]]);lines.push(`M${far.x},${far.y}L${E.x},${E.y}`);heads.push(arrow(far,E));}
    else lines.push(`M${C.x},${C.y}L${E.x},${E.y}`);
    heads.push(arrow(E,C));lines.push(`M${E.x},${E.y}L${L.x},${L.y}`);
   }else if(g.kind==='angle'||g.kind==='arcLength'){
    const pts=Array.from({length:25},(_,i)=>project([g.centre[0]+g.r*Math.cos(g.start+g.sweep*i/24),g.centre[1]+g.r*Math.sin(g.start+g.sweep*i/24)]));
    lines.push(pts.map((q,i)=>`${i?'L':'M'}${q.x},${q.y}`).join(''));heads.push(arrow(pts[0],pts[1]),arrow(pts[24],pts[23]));
   }
   const cls=`${c.driven?' driven':''}${c.preview?' preview':''}${selected.includes(c.id)?' selected':''}`;
   group.append(el('path',{d:lines.join(' '),class:`sk-dim-line${cls}`}));
   if(heads.length)group.append(el('path',{d:heads.join(' '),class:`sk-dim-arrow${cls}`}));
   if(c.preview){const t=el('text',{x:L.x,y:L.y,class:'sk-dim-preview-text'});t.textContent=dimensionText(c);group.append(t);continue;}
   // A dimension driven by an expression shows Fusion's fx: before its value.
   const fx=!c.driven&&s.expressions?.[`dim.${c.id}`]?'fx: ':'';
   const text=el('text',{x:L.x+4,y:L.y-4,class:`sk-dimension${cls}${fx?' expression':''}`,'data-dimension':c.id,role:'button','aria-label':`Dimension ${c.id} ${fx}${dimensionText(c)}`});text.textContent=fx+dimensionText(c);if(fx){text.dataset.expression=s.expressions[`dim.${c.id}`];const tip=el('title',{});tip.textContent=s.expressions[`dim.${c.id}`];text.append(tip);}
   text.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;event.preventDefault();event.stopPropagation();
    // A second press on the same label soon after is a double-click (the first redraws the layer,
    // so the browser's own dblclick never reaches one element): edit the value in place.
    const now=performance.now();
    if(lastLabelPress&&lastLabelPress.id===c.id&&now-lastLabelPress.at<450){lastLabelPress=null;labelDrag=null;openDimEdit(c.id);return;}
    lastLabelPress={id:c.id,at:now};
    // Labels select and drag whatever tool is active (the Dimension tool stays active).
    if(tool==='dimension'&&!picks.length){selected=[c.id];$('#sketch-dimension').value=String(c.value);refresh();}
    else if(PICKING.includes(tool))return;
    else select(c.id,event);
    const start=raw(event);if(start)labelDrag={id:c.id,pointer:event.pointerId,x:event.clientX,y:event.clientY,start,base:c.label??[at[0]-g.anchor[0],at[1]-g.anchor[1]],label:c.label??[at[0]-g.anchor[0],at[1]-g.anchor[1]],moved:false};
   });
   if(tool!=='select'&&tool!=='dimension')text.style.pointerEvents='none';
   text.addEventListener('dblclick',event=>{event.preventDefault();event.stopPropagation();labelDrag=null;openDimEdit(c.id);});
   group.append(text);
  }
  // Glyphs, stacked beside the item they sit on.
  const stack=new Map();
  for(const c of shown.constraints){
   if(isDimension(c))continue;
   for(const p of glyphAnchors(shown,c)){
    const q=project(p);if(!Number.isFinite(q.x+q.y))continue;
    const key=`${Math.round(q.x/6)},${Math.round(q.y/6)}`,n=stack.get(key)??0;stack.set(key,n+1);
    const x=q.x+12+n*15,y=q.y-12;
    const glyph=el('g',{class:`sk-glyph${selected.includes(c.id)?' selected':''}`,'data-glyph':c.id,role:'button','aria-label':`${NAMES[c.type]??c.type} constraint ${c.id}`});
    glyph.append(el('rect',{x:x-7,y:y-7,width:14,height:14,rx:3}));
    const t=el('text',{x,y:y+4});t.textContent=GLYPHS[c.type]??'?';glyph.append(t);
    const title=el('title');title.textContent=`${NAMES[c.type]??c.type} (${c.id}) · click to select, Delete removes`;glyph.append(title);
    // Glyphs pick only in Select; while a drawing, modify or pick tool is active they let clicks reach the geometry.
    if(tool!=='select')glyph.style.pointerEvents='none';
    glyph.addEventListener('pointerdown',event=>{if(event.button!==0)return;event.preventDefault();event.stopPropagation();select(c.id,event);});
    group.append(glyph);
   }
  }
  // The sketch origin, which constraints and dimensions can use.
  const o=project([0,0]);if(Number.isFinite(o.x+o.y))group.append(el('circle',{cx:o.x,cy:o.y,r:3.5,class:`sk-origin${picks.some(k=>k.id===ORIGIN)?' selected':''}`,'data-reference':'origin'}));
 }

 function placePatternGlyphs(){
 // Only the drafted sketch has pattern glyphs: without any, nothing is measured (no layout on every camera frame).
 if(!patternGlyphCount)return;
 const cr=container.getBoundingClientRect(),rect=e=>{const b=e.getBoundingClientRect();return {left:b.left-cr.left,top:b.top-cr.top,right:b.right-cr.left,bottom:b.bottom-cr.top};};
 const obstacles=[...container.querySelectorAll('.sk-handles circle,#sketch-controls label,#sketch-panel:not([hidden]),#sketch-pattern-panel:not([hidden]),.viewcube')].map(rect);
 for(const glyph of layer.querySelectorAll('[data-pattern]')){
  const x=Number(glyph.dataset.anchorX),y=Number(glyph.dataset.anchorY);let position=[x-22,y-24];
  outer:for(const radius of [34,60,90,120])for(let n=0;n<12;n++){const a=(n*30+210)*Math.PI/180,p=[x+radius*Math.cos(a),y+radius*Math.sin(a)],b={left:p[0]-12,right:p[0]+12,top:p[1]-12,bottom:p[1]+12};if(b.left<14||b.top<40||b.right>container.clientWidth-14||b.bottom>container.clientHeight-40)continue;if(obstacles.some(r=>b.left<r.right+8&&b.right>r.left-8&&b.top<r.bottom+8&&b.bottom>r.top-8))continue;position=p;obstacles.push(b);break outer;}
  glyph.setAttribute('cx',position[0]);glyph.setAttribute('cy',position[1]);const leader=layer.querySelector(`[data-pattern-leader="${glyph.dataset.pattern}"]`);leader?.setAttribute('d',`M${x},${y}L${position[0]},${position[1]}`);layer.append(glyph);
 }
 }
 function previewShape(){
  if(!positions.length||!cursor||!LEGACY_PREVIEW.includes(tool)||(tool==='arc'&&positions.length!==2))return null;
  try{const temp=createSketchDraft(emptySketch(sketch().placement));temp.draw(tool,[...positions,cursor],construction);return {sketch:temp.sketch,points:[...positions,cursor]};}catch{return null;}
 }
 function startHandle(event,id,action,anchor,preview=null){
  if(event.button!==0||editor.state.pending||drag)return;
  event.preventDefault();event.stopPropagation();
  const press=viewport.pointOnPlane(event.clientX,event.clientY,plane);if(!press)return;
  const drawingTool=tool;
  if(preview){
   // The press places the shape being drawn (then drags it): with what the click snapped to and inferred, and the typed sizes.
   let pick=hoverPick&&distance(hoverPick.p,preview.points.at(-1))<1e-9?hoverPick:null;
   // The final click may bypass the snap used by the last hover. Re-evaluate it.
   if(action==='radius'||distance(anchor,preview.points.at(-1))<1e-6){
    pick=drawPoint(event);if(!pick)return;
    const points=[...preview.points.slice(0,-1),pick.p];
    const temp=createSketchDraft(emptySketch(sketch().placement));
    try{temp.draw(tool,points,construction);preview={points,sketch:temp.sketch};}catch{return;}
   }
   const read=typedNow();if(read.error){say(read.error);return;}
   const before=new Set(sketch().entities.map(e=>e.id));
   try{const r=placeShape(preview.points,true,[...clickInfo,{snap:pick?.snap??null,infer:pick?.infer??null}],{...stepTyped,...read.typed});note=notesText(toolLabel(),r.notes);}catch(e){say(e.message);return;}
   const entities=sketch().entities.filter(e=>!before.has(e.id));
   const original=preview.sketch.entities.findIndex(e=>e.id===id);id=entities[Math.max(0,original)].id;
   // Preview point ids belong to a temporary sketch. Map them to placed point ids.
   if(action.includes(':')&&!action.startsWith('edge:')){
    const old=coordinates(preview.sketch,action.split(':')[1]);
    const found=sketch().points.find(p=>distance([p.u,p.v],old)<1e-7);action=action.split(':')[0]+':'+found.id;
   }
  }
  if(preview)anchor=sketchControls(sketch(),id).handles.find(h=>h.action===action)?.point||anchor;
  positions=[];selected=[id];tool='select';dragHistory=draft;
  const initial=sketch(),entity=entityOf(initial,id),rect=rectangleOf(initial,id);
  drag={id,action,anchor,press,initial,preview,drawingTool,x:event.clientX,y:event.clientY,pointer:event.pointerId,moved:false,shifted:false,
   exclude:new Set(rect?rect.ids:entityPointIds(entity))};
  viewport.setNavigationEnabled(false);container.setPointerCapture?.(event.pointerId);refresh();
 }
 function abortDrag(){
  if(!drag)return;const pointer=drag.pointer;
  draft=dragHistory||createSketchDraft(drag.initial);drag=null;dragHistory=null;
  if(container.hasPointerCapture?.(pointer))container.releasePointerCapture(pointer);
  viewport.setNavigationEnabled(true);refresh();
 }
 function drawControls(){
  const preview=previewShape();let s=preview?.sketch||sketch();
  let id=preview?s.entities[0]?.id:selected.find(id=>entityOf(s,id));
  // Selecting a stored driving dimension exposes the same shape controls.
  if(!id&&!preview){const c=s.constraints.find(c=>selected.includes(c.id));id=c?.line||c?.entity;}
  const model=sketchControls(s,id);
  if(!model){controls.replaceChildren();controls.dataset.signature='';return;}
  const root=el('g',{class:'sk-handles'});layer.append(root);
  const project=p=>viewport.project(planePoint(plane,...p));
  const area=container.getBoundingClientRect();
  const obstacles=[...container.querySelectorAll('#sketch-panel,#view-cube,#home-view,#nav-bar,#doc-banner,.sk-dimension')].filter(e=>!e.hidden).map(e=>{const r=e.getBoundingClientRect();return {left:r.left-area.left,top:r.top-area.top,width:r.width,height:r.height};});
  const hits=[];
  for(const h of model.handles){
   const anchor=project(h.point);if(!Number.isFinite(anchor.x+anchor.y))continue;
   const q=placeSketchHandle(anchor,container.clientWidth,container.clientHeight,[...obstacles,...hits]);
   if(Math.hypot(q.x-anchor.x,q.y-anchor.y)>1)root.append(el('path',{d:`M${anchor.x},${anchor.y}L${q.x},${q.y}`,class:'sk-control-leader'}));
   hits.push({left:q.x-14,top:q.y-14,width:28,height:28});
   const g=el('g',{'data-sketch-handle':h.action,'aria-label':h.label,class:'sk-handle',role:'button'});
   const pointId=/^(point|corner):/.test(h.action)?h.action.split(':')[1]:null;
   if(pointId&&!preview){layer.querySelector(`[data-point="${pointId}"]`)?.remove();g.setAttribute('data-point',pointId);}
   g.append(el('circle',{cx:q.x,cy:q.y,r:13,class:'sk-handle-hit'}));
   g.append(el('circle',{cx:q.x,cy:q.y,r:h.action==='move'?6:5,class:'sk-handle-dot'}));
   if(h.action==='move')g.append(el('path',{d:`M${q.x-9},${q.y}h18 M${q.x},${q.y-9}v18`,class:'sk-handle-cross'}));
   const title=el('title');title.textContent=h.label+' · drag · Alt bypasses snapping';g.append(title);
   g.addEventListener('pointerdown',event=>{
    if(event.shiftKey||event.ctrlKey||event.metaKey){event.preventDefault();event.stopPropagation();select(pointId||id,event);return;}
    startHandle(event,id,h.action,h.point,preview);
   });root.append(g);
  }
  // While drawing, the typed fields at the pointer (drawTyped) are the shape's size fields.
  const fields=preview?[]:model.fields;
  const signature=JSON.stringify([id,Boolean(preview),fields.map(f=>f.action)]);
  if(controls.dataset.signature!==signature){controls.replaceChildren();controls.dataset.signature=signature;}
  for(const [index,f]of fields.entries()){
   let label=controls.children[index];
   if(!label){
    label=document.createElement('label');label.className='sk-live-dimension';
    const span=document.createElement('span');span.textContent=f.label;const input=document.createElement('input');
    input.type='text';input.inputMode='decimal';input.dataset.expression='';input.setAttribute('aria-label',`Sketch ${f.label.toLowerCase()}`);input.dataset.action=f.action;
    label.append(span,input);controls.append(label);
    input.addEventListener('pointerdown',event=>event.stopPropagation());
    input.addEventListener('keydown',event=>label.apply(event));
   }
   label.apply=event=>{
     const input=label.querySelector('input');
     if(event.key!=='Enter')return;event.preventDefault();event.stopPropagation();
     const value=fieldNumber(input.value,/angle/i.test(f.label)?'deg':'mm')/f.factor;
     if(input.value.trim()===''||!(value>0)){say('Enter a size greater than zero.');return;}
     let target=id;
     if(preview){
      const before=new Set(sketch().entities.map(e=>e.id));draft.draw(tool,preview.points,construction);
      target=sketch().entities.find(e=>!before.has(e.id)).id;positions=[];tool='select';selected=[target];
     }
     const r=draft.handle(target,f.action,value,{editDimension:true});
     if(!r.ok)say(r.error);else {selected=[target];input.blur();update();}
   };
   const input=label.querySelector('input');if(document.activeElement!==input)input.value=String(Number(f.value.toFixed(4)));
   const anchor=project(f.point),box=placeLabel(anchor,[[18,-38],[18,18],[-130,-38],[-130,18]],container.clientWidth,container.clientHeight,[...obstacles,...hits]);
   label.style.left=box.left+'px';label.style.top=box.top+'px';obstacles.push(box);
   const end=leaderEnd(anchor,box);root.prepend(el('path',{d:`M${anchor.x},${anchor.y}L${end.x},${end.y}`,class:'sk-control-leader'}));
  }
 }

 // The value fields at the pointer while drawing (gizmo-field.js, as the Solid gizmos use): the live size(s) of the next
 // click; a typed value locks (it holds while the pointer steers the others) and becomes a driving dimension. The panel's
 // size fields show and take the same values.
 const typedField=createGizmoField(container,{
  onInput(index,text){const f=currentStep()?.fields[index];if(!f)return;if(String(text).trim()){typedTexts[f.key]=text;typedFrom[f.key]='canvas';}else delete typedTexts[f.key];retype();},
  // Tab goes round the fields; past the last one, back to the first.
  onTab(backwards){const n=currentStep()?.fields.length??0;if(!n)return false;typedField.focus(backwards?n-1:0);return true;},
  avoid:'#sketch-panel,#view-cube,#nav-bar',
 });
 typedField.element.id='sketch-typed';typedField.element.setAttribute('aria-label','Typed sketch size');
 const blurTyped=()=>{const a=document.activeElement;if(typedField.contains(a)||Object.values(inputs).includes(a))container.focus({preventScroll:true});};
 // What was typed changed: the click (and its preview) follows at once, from the last pointer position (or the typed values alone).
 function retype(){
  const d=lastPointer?drawPoint(lastPointer):null;
  if(d){hoverPick={...d,event:null};cursor=d.p;}
  else{const step=currentStep(),r=step?typedPlacement(step,null,typedTexts):null;if(r?.point)cursor=r.point;}
  draw();
 }
 // A digit, minus or point typed with no field focused starts the first field (Fusion's way); what was typed replaces its value.
 function startTyping(key){
  typedField.focus(0);
  const input=typedField.element.querySelector('input');if(!input||document.activeElement!==input)return false;
  input.value=key;input.dispatchEvent(new Event('input',{bubbles:true}));return true;
 }
 function drawTyped(){
  // A new click (or tool) starts with nothing typed, and the pointer must move again before it measures anything.
  let fresh=false;
  if(typedFor!==positions||typedTool!==tool){typedTexts={};typedFrom={};typedFor=positions;typedTool=tool;lastPointer=null;typedSerial++;fresh=true;}
  // A click placed the last one while a canvas field had the focus: the next size starts afresh (a digit starts it again).
  if(fresh&&typedField.contains(document.activeElement))container.focus({preventScroll:true});
  const step=phase==='draw'&&!editor.state.pending?currentStep():null;
  // Nothing to type: hidden, touching the page only when it was shown (this runs on every viewport frame).
  if(!step){if(typedField.shown){if(typedField.contains(document.activeElement))container.focus({preventScroll:true});typedField.update(null);delete container.dataset.sketchTyped;}return;}
  const at=cursor??positions.at(-1),live=step.measure(at),q=viewport.project(planePoint(plane,...at));
  const slots=step.fields.map((f,i)=>{const text=typedText(f.key);return {text:text?typedTexts[f.key]:formatFieldValue(live[i]),unit:f.unit,label:f.aria,locked:Boolean(text),invalid:Boolean(text)&&Boolean(typedValues({fields:[f]},{[f.key]:text}).error)};});
  // A focused field whose whole text is selected (Tab, nothing typed yet) stays selected as the pointer changes its value, so
  // typing still replaces it.
  const focusedInput=typedField.contains(document.activeElement)?document.activeElement:null;
  const allSelected=focusedInput&&focusedInput.selectionStart===0&&focusedInput.selectionEnd===focusedInput.value.length;
  if(Number.isFinite(q.x+q.y))typedField.update({mode:'edit',key:String(typedSerial),anchor:{x:q.x,y:q.y,away:{x:1,y:1}},slots});else typedField.update(null);
  if(allSelected&&document.activeElement===focusedInput&&(focusedInput.selectionStart!==0||focusedInput.selectionEnd!==focusedInput.value.length))focusedInput.select();
  // The panel's fields show the same values (a focused one keeps what is being typed, until the next click).
  [inputs.size,inputs.second].forEach((input,i)=>{const f=step.fields[i];if(!f)return;input.dataset.unit=f.unit;const focused=document.activeElement===input;if((!focused||fresh)&&input.value!==slots[i].text){input.value=slots[i].text;refreshField(input);if(focused)input.select();}});
  container.dataset.sketchTyped=JSON.stringify({fields:step.fields.map(f=>f.key),locked:step.fields.filter(f=>typedText(f.key)).map(f=>f.key),values:live.map(v=>Number.isFinite(v)?Math.round(v*1e6)/1e6:null)});
 }
 for(const [i,input] of [inputs.size,inputs.second].entries())input.addEventListener('input',()=>{const f=currentStep()?.fields[i];if(!f)return;if(input.value.trim()){typedTexts[f.key]=input.value;typedFrom[f.key]='panel';}else delete typedTexts[f.key];retype();});
 // What the open panel's message line shows for `state`: the sketch panel, the profile Extrude's panel or the sketch pattern's
 // (render.js routes the editor's error by it, from the state, not the page, as this module draws after the messages are placed).
 function panelMessage(state){
  if(!phase)return '';
  return error||(phase==='extrude'?extrudeOptions.notice:'')||state.error||'';
 }
 function refresh(){
  // One snapshot of the editor state for the whole refresh (reading `editor.state` copies nothing; the snapshot keeps the refresh consistent).
  const shared=editor.state;
  if(profileSelection&&!geo().some(f=>f.id===profileSelection.sketch))profileSelection=null;
  const contextual=['plane','draw','spat'].includes(phase);
  ribbon.hidden=!contextual;$('#sketch-tab').hidden=!contextual;$('#sketch-tab').setAttribute('aria-pressed',String(contextual));
  $('#solid-tab').setAttribute('aria-pressed',String(!contextual));$('#solid-tab').disabled=contextual;$('#solid-ribbon').hidden=contextual;
  panel.hidden=!phase||phase==='extrude'||phase==='spat'||textUI.open;textUI.render();
  if(skPatPanel){skPatPanel.hidden=phase!=='spat';skPatPanel.dataset.kind=skPatState?.kind??'rectangular';}
  panel.dataset.phase=phase||'';
  for(const node of document.querySelectorAll('#sketch-panel [data-drawing],#sketch-ribbon [data-drawing]'))node.hidden=phase!=='draw';
  const drawing=tool!=='select'&&!MODIFY.includes(tool)&&!PICKING.includes(tool),step=currentStep();
  $('#sketch-prompt').textContent=phase==='plane'?'Select an origin plane or a planar face':`${tool==='polygon'?`${toolLabel()}: centre → ${polygonMode==='circumscribed'?'edge midpoint':'vertex'}`:PROMPTS[tool]} · ${MODIFY.includes(tool)?'Esc ends the tool':step?'Type a size at the pointer (Tab: next value; typed values become dimensions) or click':'Local X/Y for the next point'} · Alt bypasses snaps and inferred constraints`;
  showPanelMessage($('#sketch-error'),error||shared.error,{command:'sketch'});
  if(phase==='extrude'){
   showPanelMessage(extrudeError,panelMessage(shared),{command:'extrude'});
   extrudeOptions.render({disabled:shared.pending,thinLocked:Boolean(extrusion?.curves?.length)});
   extrudeOk.disabled=shared.pending;distanceInput.readOnly=false;operationInput.disabled=shared.pending;
  }
  $('#sketch-finish').disabled=phase!=='draw'||shared.pending;
  $('#sketch-undo').disabled=!draft?.canUndo||shared.pending;$('#sketch-redo').disabled=!draft?.canRedo||shared.pending;
  ribbon.querySelectorAll('button[data-constraint]:not([role=menuitem])').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.constraint===tool)));
  ribbon.querySelectorAll('[data-sketch-tool],[data-sketch-menu-tool]').forEach(b=>{const on=(b.dataset.sketchTool??b.dataset.sketchMenuTool)===tool&&(!b.dataset.polygonMode||b.dataset.polygonMode===polygonMode);if(b.getAttribute('role')==='menuitem')b.setAttribute('aria-checked',String(on));else b.setAttribute('aria-pressed',String(on));});
  $('#sketch-construction').checked=construction;
  for(const control of document.querySelectorAll('#sketch-panel button,#sketch-panel input,#sketch-ribbon button,#sketch-ribbon input')){
   if(!['sketch-cancel','sketch-finish','sketch-undo','sketch-redo'].includes(control.id))control.disabled=shared.pending;
  }
  $('#sketch-coordinate-entry').hidden=!drawing||Boolean(step);
  $('#sketch-size-entry').hidden=!step;
  $('#sketch-enter').hidden=!drawing;
  if(step){inputs.second.closest('label').hidden=!step.fields[1];$('#sketch-size-label').textContent=step.fields[0].label;$('#sketch-second-label').textContent=step.fields[1]?.label??'';}
  $('#sketch-polygon-options').hidden=!(tool==='polygon'||tool==='polygonEdge');
  const modifying=MODIFY.includes(tool);$('#sketch-modify').hidden=!modifying;
  if(modifying){
   const cfg={fillet:['Radius','Fillet radius'],chamfer:['Distance','Chamfer distance','Distance 2 (blank: equal)','Chamfer second distance'],offset:['Distance','Offset distance'],move:['ΔX','Move ΔX','ΔY','Move ΔY']}[tool];
   $('#sketch-mod-a-row').hidden=!cfg;$('#sketch-mod-b-row').hidden=!cfg?.[2];$('#sketch-mod-c-row').hidden=tool!=='move';
   if(cfg){$('#sketch-mod-a-label').textContent=cfg[0];$('#sketch-mod-a').setAttribute('aria-label',cfg[1]);if(cfg[2]){$('#sketch-mod-b-label').textContent=cfg[2];$('#sketch-mod-b').setAttribute('aria-label',cfg[3]);}}
   $('#sketch-mod-c').setAttribute('aria-label','Move angle');
   $('#sketch-mirror-fields').hidden=tool!=='mirror';
   $('#sketch-mirror-objects').textContent=`Objects (${mod.objects.length})`;$('#sketch-mirror-objects').setAttribute('aria-pressed',String(mod.field==='objects'));
   $('#sketch-mirror-line').textContent=`Mirror line: ${mod.line??'pick'}`;$('#sketch-mirror-line').setAttribute('aria-pressed',String(mod.field==='line'));
   $('#sketch-copy-row').hidden=tool!=='move';
   $('#sketch-mod-apply').hidden=['trim','extend','break'].includes(tool);
  }
  $('#sketch-note').textContent=note;$('#sketch-note').hidden=!note;
  $('#sketch-selection').textContent=PICKING.includes(tool)&&tool!=='project'?(picks.length?`Picked: ${picks.map(q=>pickLabel(q.id)).join(', ')}`:'Pick the geometry (the origin and its axes count)'):selected.length?`Selected: ${selected.join(', ')}`:'Nothing selected · Ctrl/Shift adds';
  const list=$('#sketch-constraints');list.replaceChildren();
  if(draft)for(const c of sketch().constraints){
   const b=document.createElement('button');b.type='button';const fx=isDimension(c)&&!c.driven&&sketch().expressions?.[`dim.${c.id}`];b.textContent=isDimension(c)?`${NAMES[c.type]??c.type} ${fx?`fx: ${dimensionText(c)} = ${fx}`:dimensionText(c)}`:(NAMES[c.type]??c.type);b.title=`${c.id}: ${c.line||c.entity||(c.points||c.lines||c.entities||[]).join(', ')}`;
   b.setAttribute('aria-label',`Select constraint ${c.id}`);b.setAttribute('aria-pressed',String(selected.includes(c.id)));b.disabled=shared.pending;
   b.addEventListener('click',event=>select(c.id,event));list.append(b);
  }
  const analysis=draft?analyzeSketchCached(sketch()):null;
  $('#sketch-profiles').textContent=analysis?(analysis.error||`${analysis.profiles.length} closed profiles · ${analysis.openCount} open chains`):'';
  // Fusion's per-sketch constraint state, the driven-dimension offer and the dimension options.
  const st=draft&&!drag?constraintStatus(sketch()):status;
  const dof=$('#sketch-dof');
  if(dof){dof.textContent=!draft?'':st?.fully?'Fully constrained':Number.isFinite(st?.dof)?`Under-constrained · ${st.dof} degree${st.dof===1?'':'s'} of freedom`:'';dof.dataset.fully=String(Boolean(st?.fully));}
  container.dataset.sketchDof=draft&&Number.isFinite(st?.dof)?String(st.dof):'';container.dataset.sketchFully=String(Boolean(draft&&st?.fully));
  $('#sketch-offer').hidden=!offer;
  const one=draft&&selected.length===1?sketch().constraints.find(c=>c.id===selected[0]):null;
  $('#sketch-driven-toggle').hidden=!(one&&isDimension(one));if(one&&isDimension(one))$('#sketch-driven-toggle').textContent=one.driven?'Make driving':'Make driven';
  const round=one&&['radius','diameter'].includes(one.type)&&['circle','arc'].includes(entityOf(sketch(),one.entity)?.kind);
  $('#sketch-radius-toggle').hidden=!round;if(round)$('#sketch-radius-toggle').textContent=one.type==='radius'?'Show as diameter':'Show as radius';
  const linked=draft?selected.map(id=>entityOf(sketch(),id)?.projected).filter(Boolean):[];
  $('#sketch-break-link').hidden=!linked.length;
  container.dataset.sketchPicks=JSON.stringify(picks.map(q=>q.id));
  if(lastState){
   const f=geometryFeatures(lastState).filter(f=>f.type==='sketch');
   const signature=JSON.stringify([f.map(f=>[f.id,f.entities.length,displayName(lastState.features,f.id)]),[...hidden],active(),canStart(),foldedSketches]);
   tree.hidden=!f.length;
   const shown=folderVisibility(f.length,f.filter(s=>hidden.has(s.id)).length);
   // The palette's Show All / Hide All Sketches (index.html #view-commands-menu): available when they would change something.
   const showAll=$('#sketches-show-all'),hideAll=$('#sketches-hide-all');
   if(showAll){showAll.disabled=!f.length||shown==='shown';showAll.dataset.reason=f.length?'Every sketch is already shown.':'There are no sketches.';}
   if(hideAll){hideAll.disabled=!f.length||shown==='hidden';hideAll.dataset.reason=f.length?'Every sketch is already hidden.':'There are no sketches.';}
   if(signature!==treeSignature){
    treeSignature=signature;const rows=[];
    // The folder row: a caret that folds the list away, and one checkbox for every sketch (checked: all shown, unchecked: all
    // hidden, mixed: some hidden; a click from mixed shows them all).
    const title=document.createElement('div');title.className='tree-row depth-1 sketches-folder';
    const twist=document.createElement('button');twist.type='button';twist.className='tree-twist';twist.dataset.sketchesTwist='';twist.textContent=foldedSketches?'▸':'▾';
    twist.setAttribute('aria-expanded',String(!foldedSketches));twist.setAttribute('aria-label','Expand or collapse Sketches');twist.title=foldedSketches?'Show the list of sketches':'Fold the list of sketches away';
    twist.addEventListener('click',()=>{foldedSketches=!foldedSketches;refresh();});
    const all=document.createElement('input');all.type='checkbox';all.id='sketches-visibility';all.checked=shown==='shown';all.indeterminate=shown==='mixed';all.dataset.state=shown;
    all.setAttribute('aria-label','Show all sketches');
    all.title=shown==='shown'?'Hide every sketch':shown==='hidden'?'Show every sketch':'Some sketches are hidden: click to show every sketch';
    all.addEventListener('change',()=>setAllShown(folderClickShows(shown)));
    const label=document.createElement('span');label.className='tree-name';label.textContent='Sketches';
    title.append(twist,all,label);rows.push(title);
    f.forEach(s=>{
     const name=displayName(lastState.features,s.id);
     const row=document.createElement('div');row.className='tree-row depth-2';row.dataset.sketch=s.id;row.hidden=foldedSketches;
     const eye=document.createElement('input');eye.type='checkbox';eye.checked=!hidden.has(s.id);eye.setAttribute('aria-label',`Show ${name}`);eye.title=`Show or hide ${name}`;
     eye.addEventListener('change',()=>{if(eye.checked)hidden.delete(s.id);else hidden.add(s.id);if(profileSelection?.sketch===s.id&&!eye.checked)profileSelection=null;refresh();visibilityChanged(s.id,eye.checked);});
     const b=document.createElement('button');b.type='button';b.className='sketch-name';b.textContent=name;b.title=name;b.disabled=!canStart();b.setAttribute('aria-label',`Edit ${name}`);b.addEventListener('click',()=>edit(lastState.features.findIndex(f=>f.id===s.id)));
     const pick=document.createElement('button');pick.type='button';pick.className='sketch-select';pick.textContent='Select';pick.disabled=!canStart();pick.setAttribute('aria-label',`Select ${name}`);pick.title='Select every curve of this sketch (Ctrl/Shift adds)';
     pick.addEventListener('click',event=>selectSketch(s.id,event.ctrlKey||event.metaKey||event.shiftKey));
     row.append(eye,b,pick);rows.push(row);
    });
    // One write to the page for the whole list, however many sketches there are.
    tree.replaceChildren(...rows);
   }
   markTree();
  }
  const allowed=canStart();buttons.forEach(b=>b.disabled=!allowed);
  container.dataset.sketchPhase=phase||'';
  container.dataset.sketchDraft=draft?JSON.stringify(sketch()):'';
  container.dataset.profileSelection=JSON.stringify(profileSelection);
  container.dataset.sketchTool=tool;container.dataset.sketchPolygonMode=polygonMode;
  container.dataset.sketchModify=JSON.stringify({objects:mod.objects,line:mod.line,field:mod.field,picks:mod.picks.map(q=>q.id),chain:mod.chain,base:mod.base,side:mod.side});container.dataset.sketchNote=note;container.dataset.sketchHint=hint;
  container.dataset.skPatternPhase=phase==='spat'?'true':'';
  container.dataset.skPatternState=skPatState?JSON.stringify({kind:skPatState.kind,entities:skPatState.entities,editId:skPatState.editId??null}):'';
  $('#status').dataset.sketching=phase||'';
  if(active()&&!shared.pending&&!shared.previewPending&&!shared.error&&!instantHooks?.shown()){$('#status').textContent=hint||statusNote()|| (phase==='plane'?'Sketch · select a plane or face':phase==='draw'?'Sketch · drawing · Finish Sketch commits one history step':phase==='spat'?'Sketch Pattern · select sources/references · Enter: OK · Esc: Cancel':extrudeOptions.picking?(extrudeOptions.picking==='startObject'?'Extrude · select a plane or flat face to start from':'Extrude · select a plane, face or body to extrude to'):'Extrude sketch profiles');$('#status').dataset.state=error?'error':'ready';}
  draw();if(phase==='spat')renderSkPatPanel();else patternHandles.draw([]);
 }
 const glyphs={select:'M4 3v17l5-5 4 8 3-2-4-7h7Z',line:'M4 20L20 4 M3 19h3v3H3Z M18 3h3v3h-3Z',rectangle:'M3 5h18v14H3Z',circle:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M9 12h6 M12 9v6',arc:'M3 18Q12-8 21 18 M2 17h3v3H2Z M19 17h3v3h-3Z',
  rectangle3:'M3 9l12-6 6 12-12 6Z',centerRectangle:'M3 5h18v14H3Z M10 12h4 M12 10v4',circle2:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M3 12h18',circle3:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M3 11h2v2H3Z M19 11h2v2h-2Z M11 2h2v2h-2Z',
  arcCenter:'M4 18a8 8 0 0 1 16 0 M11 17h2v2h-2Z',arcTangent:'M2 18h8 M10 18a7 7 0 0 0 12-6',polygon:'M12 3l8 5v8l-8 5-8-5V8Z',polygonEdge:'M12 3l8 5v8l-8 5-8-5V8Z M4 16l8 5',slot:'M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7Z',slotOverall:'M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7Z M3 12h18',slotCenter:'M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7Z M11 11h2v2h-2Z',
  point:'M10 10h4v4h-4Z M12 3v4 M12 17v4 M3 12h4 M17 12h4',text:'M5 6V4h14v2 M12 4v16 M9 20h6',ellipse:'M21 12c0 3.3-4 6-9 6s-9-2.7-9-6 4-6 9-6 9 2.7 9 6Z',
  fillet:'M4 20V12a8 8 0 0 1 8-8h8',chamfer:'M4 20V10l6-6h10',trim:'M4 4l16 16 M20 4L13 11 M7 16l-3 4 M8 20l-4-4',extend:'M3 12h12 M15 12h6 M18 9l3 3-3 3 M21 4v16',break:'M3 12h7 M14 12h7 M12 6v12',
  spline:'M3 18c4-14 8 6 12-6s4-4 6-6 M2 17h3v3H2Z M10 9h3v3h-3Z M19 4h3v3h-3Z',project:'M4 4h16v6H4Z M12 10v10 M8 16l4 4 4-4',dimension:'M3 8v8 M21 8v8 M3 12h18 M6 10l-3 2 3 2 M18 10l3 2-3 2',
  offset:'M4 20V9a5 5 0 0 1 5-5h11 M8 20v-9a3 3 0 0 1 3-3h9',mirror:'M12 2v20 M9 6L3 18h6Z M15 6l6 12h-6Z',move:'M12 2v20 M2 12h20 M12 2l-3 3h6Z M12 22l-3-3h6Z M2 12l3-3v6Z M22 12l-3-3v6Z'};
 ribbon.querySelectorAll('[data-sketch-tool],[data-sketch-menu-tool]').forEach(b=>{const icon=el('svg',{viewBox:'0 0 24 24','aria-hidden':'true'});icon.append(el('path',{d:glyphs[b.dataset.sketchTool??b.dataset.sketchMenuTool]??glyphs.line}));b.prepend(icon);});
 buttons.forEach(b=>b.addEventListener('click',start));
 $('#sketch-pattern')?.addEventListener('click',()=>{if(phase==='draw')openSketchPattern();});
 // Menu items carry data-sketch-menu-tool so `[data-sketch-tool]` still names exactly one ribbon button per tool.
 ribbon.querySelectorAll('[data-sketch-tool],[data-sketch-menu-tool]').forEach(b=>b.addEventListener('click',()=>{if(b.dataset.polygonMode)polygonMode=b.dataset.polygonMode;setTool(b.dataset.sketchTool??b.dataset.sketchMenuTool);defaults();closeMenus();note='';update();}));
 // Typed-value defaults for the modify tool just chosen.
 function defaults(){const d={fillet:['5',''],chamfer:['5',''],offset:['',''],move:['0','0']}[tool];if(d){$('#sketch-mod-a').value=d[0];$('#sketch-mod-b').value=d[1];$('#sketch-mod-c').value='0';}}
 // Ribbon drop-down menus (Fusion's Create / Modify / Constraints), placed like the SOLID ribbon's.
 const menus=[['#sketch-create-button','#sketch-create-menu'],['#sketch-modify-button','#sketch-modify-menu'],['#sketch-constraints-button','#sketch-constraints-menu']].map(([b,m])=>({button:$(b),menu:$(m)}));
 function closeMenus(){let open=false;for(const {button,menu} of menus){if(!menu.hidden)open=true;menu.hidden=true;button.setAttribute('aria-expanded','false');}return open;}
 for(const {button,menu} of menus){
  button.addEventListener('click',event=>{const open=menu.hidden;closeMenu();closeMenus();menu.hidden=!open;button.setAttribute('aria-expanded',String(open));if(open&&event.detail===0)menu.querySelector('[role=menuitem]:not(:disabled)')?.focus();});
  menu.addEventListener('click',event=>{if(event.target.closest('[role=menuitem]'))closeMenus();});
  menu.addEventListener('keydown',event=>{
   const items=[...menu.querySelectorAll('[role=menuitem]:not(:disabled)')],at=items.indexOf(document.activeElement);
   const go=i=>items[(i+items.length)%items.length]?.focus();
   if(event.key==='ArrowDown')go(at+1);else if(event.key==='ArrowUp')go(at<0?-1:at-1);else if(event.key==='Home')go(0);else if(event.key==='End')go(-1);
   else if(event.key==='Escape'){closeMenus();button.focus();}else return;
   event.preventDefault();event.stopPropagation();
  });
 }
 document.addEventListener('pointerdown',event=>{if(menus.some(({button,menu})=>!menu.hidden&&!menu.contains(event.target)&&!button.contains(event.target)))closeMenus();});
 ribbon.querySelector('[data-sketch-menu-pattern]').addEventListener('click',()=>{if(phase==='draw')openSketchPattern();});
 ribbon.querySelector('[data-sketch-menu-delete]').addEventListener('click',()=>{$('#sketch-delete').click();});
 ribbon.querySelector('[data-sketch-menu-dimension]').addEventListener('click',applyDimension);
 $('#sketch-mod-apply').addEventListener('click',applyTyped);
 $('#sketch-mirror-objects').addEventListener('click',()=>{mod.field='objects';refresh();});
 $('#sketch-mirror-line').addEventListener('click',()=>{mod.field='line';refresh();});
 for(const id of ['#sketch-mod-a','#sketch-mod-b','#sketch-mod-c'])$(id).addEventListener('input',()=>{if(tool==='offset'&&id==='#sketch-mod-a')mod.typed=true;draw();});
 $('#sketch-copy').addEventListener('change',()=>draw());
 $('#sketch-sides').addEventListener('input',()=>draw());
 ribbon.querySelectorAll('[data-constraint]').forEach(b=>b.addEventListener('click',()=>constrain(b.dataset.constraint)));
 $('#sketch-construction').addEventListener('change',()=>{construction=$('#sketch-construction').checked;if(selected.some(id=>entityOf(sketch(),id))){const r=draft.construction(selected.filter(id=>entityOf(sketch(),id)));if(r&&r.ok===false){say(r.error);return;}}update();});
 // X (Fusion's Normal / Construction): toggles the selected entities, or the mode for new geometry.
 function toggleConstruction(){const ids=selectedEntities();if(ids.length){const r=draft.construction(ids);if(r&&r.ok===false){say(r.error);return;}}else construction=!construction;update();}
 $('#sketch-delete').addEventListener('click',()=>{draft.remove(selected);selected=[];update();});
 $('#sketch-set-dimension').addEventListener('click',applyDimension);
 $('#sketch-offer').addEventListener('click',()=>{if(!offer||!draft)return;const r=draft.constrain(offer);offer=null;if(!r.ok)say(r.error);else{selected=[r.constraint];update();}});
 $('#sketch-driven-toggle').addEventListener('click',()=>{const c=draft&&sketch().constraints.find(c=>c.id===selected[0]);if(!c)return;const r=draft.driven(c.id,!c.driven);if(!r.ok){offer=null;say(r.error);}else update();});
 $('#sketch-radius-toggle').addEventListener('click',()=>{
  const s=sketch(),c=draft&&s.constraints.find(c=>c.id===selected[0]);if(!c)return;
  // Radius <-> diameter is the same measurement: swap it in place (one Undo step).
  const next=structuredClone(s),d=next.constraints.find(x=>x.id===c.id);d.type=c.type==='radius'?'diameter':'radius';d.value=c.type==='radius'?c.value*2:c.value/2;
  try{draft.replace(next);update();}catch(e){say(e.message);}
 });
 $('#sketch-break-link').addEventListener('click',()=>{const ids=[...new Set(selected.map(id=>entityOf(sketch(),id)?.projected).filter(Boolean))];for(const id of ids){const r=draft.breakLink(id);if(!r.ok){say(r.error);return;}}note=`Link broken: the projected geometry is ordinary sketch geometry now.`;update();});
 $('#sketch-undo').addEventListener('click',()=>undo());$('#sketch-redo').addEventListener('click',()=>undo(true));
 $('#sketch-enter').addEventListener('click',typed);
 $('#sketch-finish').addEventListener('click',()=>void finish());$('#sketch-cancel').addEventListener('click',requestCancel);
 // Cancel Sketch's question (index.html #sketch-discard). Esc, or closing it any other way, keeps the sketch.
 discardDialog?.addEventListener('close',()=>{if(discardDialog.returnValue==='keep'||discardDialog.returnValue==='')container.focus({preventScroll:true});});
 $('#sketch-discard-keep')?.addEventListener('click',()=>discardDialog.close('keep'));
 $('#sketch-discard-ok')?.addEventListener('click',()=>{discardDialog.close('discard');if(active())leave();});
 distanceInput.addEventListener('input',()=>{if(phase==='extrude')void previewExtrusion();});
 operationInput.addEventListener('change',()=>{if(phase==='extrude'){explicitOperation=true;void previewExtrusion();}});
 const canvas=viewport.canvas;
 canvas.addEventListener('pointerdown',event=>{
  if(!active()||phase==='extrude'||event.button!==0)return;
  hint='';
  if(phase==='spat'){event.preventDefault();event.stopImmediatePropagation();if(skPatState?.pickingField==='center'){skPatState.center=coordinate(event);skPatState.pickingField=null;previewSketchPattern();}return;}


  event.preventDefault();event.stopImmediatePropagation();
  if(phase==='plane'){const p=supportFromPick(viewport.pickSupport(event.clientX,event.clientY));if(p)choose(p);return;}
  if(tool==='project'){projectAt(event);return;}
  if(PICKING.includes(tool)){const at=raw(event);if(at)pickTarget(pickAt(at),at);return;}
  if(creating()){const d=drawPoint(event);if(d)take(d.p,!event.altKey,d);return;}
  const p=coordinate(event);if(p){if(tool==='select'){selected=[];refresh();}else if(MODIFY.includes(tool))modifyAt(p,raw(event)??p);}
 },true);
 canvas.addEventListener('dblclick',event=>{if(phase==='draw'&&OPEN_ENDED.has(tool)&&positions.length>=2){event.preventDefault();finishOpenEnded(false);}},true);
 layer.addEventListener('dblclick',event=>{if(phase==='draw'&&OPEN_ENDED.has(tool)&&positions.length>=2){event.preventDefault();finishOpenEnded(false);}});
 // Project: what is under the pointer on the model (vertex, then edge, then face). The kernel finds it
 // again in the bodies before this sketch and computes the exact projected geometry.
 function projectSource(event){
  const x=event.clientX,y=event.clientY,mesh=editor.state.mesh;
  // A construction axis or point (drawn over the model) projects as a linked line or point.
  const mark=pickMark(x,y);
  if(mark)return {kind:'construction',construction:mark.id};
  const vertex=viewport.pickVertex(x,y);
  if(vertex&&!vertex.origin&&vertex.body)return {kind:'vertex',body:vertex.body,point:vertex.point};
  const edges=viewport.pickEdges(mesh?.selectionEdges??[],x,y);
  if(edges.length){const r=edges[0].record;return {kind:'edge',body:r.body,a:r.a,m:r.m,b:r.b};}
  const face=viewport.pickFace(x,y);
  if(face&&face.body&&Number.isInteger(face.index))return {kind:'face',body:face.body,index:face.index,center:face.center,...(face.plane?{normal:face.normal}:{})};
  return null;
 }
 async function projectAt(event){
  if(!draft||editor.state.pending)return;
  const source=projectSource(event);
  if(!source){say('Project: click an edge, face or vertex of a body, or a construction axis or point.');return;}
  const token=++projectToken,before=draft.sketch;
  const made=draft.project(source);if(!made.ok){say(made.error);return;}
  error='';note='Projecting…';refresh();
  const ok=await editor.preview(sketch());
  if(token!==projectToken||!draft)return;
  const data=editor.state.previewMesh?.sketchProjections?.[editor.state.draft?.id];
  const message=editor.state.error;
  editor.discardPreview();
  if(!ok||!data){draft.undo();note='';if(JSON.stringify(draft.sketch)!==JSON.stringify(before))draft.replace(before);say(message||'That could not be projected onto this sketch.');return;}
  try{draft.adopt(data);}catch(e){draft.undo();note='';say(e.message);return;}
  note=`Projected ${source.kind} ${made.id}: linked to the body; it follows changes to it.`;selected=draft.sketch.entities.filter(e=>e.projected===made.id).map(e=>e.id);update();
 }
 canvas.addEventListener('pointermove',event=>{
  if(phase==='plane'){
   const picked=viewport.pickSupport(event.clientX,event.clientY);viewport.highlightPlane(picked?.kind==='origin'?picked.name:null);viewport.highlightFace(picked?.kind==='face'?picked.face:null);return;
  }
  if(phase!=='draw'||drag)return;
  hover(event);
 },true);
 // Over drawn geometry the canvas does not see the pointer, so the layer's curves report it too.
 // Only while a preview depends on it: redrawing under the pointer otherwise replaces what it is over.
 layer.addEventListener('pointermove',event=>{if(phase==='draw'&&!drag&&!labelDrag&&event.target!==layer&&(MODIFY.includes(tool)||positions.length||(tool==='dimension'&&picks.length)))hover(event);});
 function hover(event){
  const at=raw(event);
  if(creating()){lastPointer={clientX:event.clientX,clientY:event.clientY,altKey:event.altKey};const d=drawPoint(event);hoverPick=d?{...d,event}:null;cursor=d?d.p:null;showInfer(d,event);}
  else{hideInfer();cursor=tool==='dimension'?at:coordinate(event);}
  if(at&&['trim','extend','break'].includes(tool)){const id=nearestEntity(at,['line','arc','circle']);mod.hover=id?{id,p:at}:null;}
  if(at&&tool==='offset'&&mod.chain.length&&!mod.typed){updateOffsetSide(at);if(document.activeElement!==$('#sketch-mod-a')&&Number.isFinite(mod.side.distance))$('#sketch-mod-a').value=String(Number(mod.side.distance.toFixed(4)));}
  if(cursor&&tool==='arcCenter'&&positions.length===2&&sweep){const a=angleAt(positions[0],cursor);let d=a-sweep.last;d=Math.atan2(Math.sin(d),Math.cos(d));sweep.total+=d*180/Math.PI;sweep.last=a;}
  draw();
 }

 // Dragging a dimension label: display only while dragging, one draft Undo step on release.
 window.addEventListener('pointermove',event=>{
  if(!labelDrag||phase!=='draw'||event.pointerId!==labelDrag.pointer)return;
  if(Math.hypot(event.clientX-labelDrag.x,event.clientY-labelDrag.y)<3&&!labelDrag.moved)return;
  const p=raw(event);if(!p)return;
  labelDrag.moved=true;labelDrag.label=[labelDrag.base[0]+p[0]-labelDrag.start[0],labelDrag.base[1]+p[1]-labelDrag.start[1]];draw();
 });
 window.addEventListener('pointerup',event=>{
  if(!labelDrag||event.pointerId!==labelDrag.pointer)return;
  const {id,label,moved}=labelDrag;labelDrag=null;
  if(moved&&draft){const r=draft.label(id,label);if(!r.ok)say(r.error);else update();}
 });
 window.addEventListener('pointermove',event=>{
  if(!drag||phase!=='draw'||event.pointerId!==drag.pointer)return;
  event.preventDefault();
  const raw=viewport.pointOnPlane(event.clientX,event.clientY,plane);if(!raw)return;
  if(Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<3)return;
  drag.moved=true;
  const delta=raw.map((v,i)=>v-drag.press[i]);
  let target=drag.anchor.map((v,i)=>v+delta[i]);
  const e=entityOf(drag.initial,drag.id);
  if(drag.action==='radius'){
   const c=coordinates(drag.initial,e.c),radius=e.kind==='circle'?e.r:distance(c,coordinates(drag.initial,e.s));
   const d=distance(c,drag.anchor)||1;
   target=radius+delta.reduce((sum,v,i)=>sum+v*(drag.anchor[i]-c[i])/d,0);
   // A radius is a length: it snaps to the zoom-adaptive step at the grabbed point (drag-snap.js), decided on the first move and
   // kept for the drag; points keep snapping to other points and to the visible grid below.
   if(!event.altKey){
    if(!drag.step){const out=drag.anchor.map((v,i)=>v+(drag.anchor[i]-c[i])/d),a=planePoint(plane,...drag.anchor),b=planePoint(plane,...out);drag.step=handleSnapStep(viewport,a,b.map((v,i)=>v-a[i]));}
    target=snapLength(target,drag.step);
   }
  }else if(!event.altKey){
   const reach=viewport.unitsPerPixel(planePoint(plane,...target))*9;
   const nearest=drag.initial.points.filter(p=>!drag.exclude.has(p.id)).map(p=>[p.u,p.v]).find(p=>distance(p,target)<reach);
   target=nearest||target.map(v=>Math.round(v/viewport.gridStep())*viewport.gridStep());
  }
  // A pointer drag (editHandle `drag`): every move starts again from where the drag began, and a circle or arc Tangent to a
  // line keeps the side of it that it was on in the move last accepted (shown: `previous`), so a line turned slowly round
  // carries its circle with it.
  // Once a move of the drag has moved the geometry (`shifted`), a move that would leave the shape where it is shown is taken
  // silently (editHandle `still`): the refusal message is only for a drag that has moved nothing and cannot.
  const temporary=createSketchDraft(drag.initial),r=temporary.handle(drag.id,drag.action,target,{drag:true,previous:sketch(),shifted:drag.shifted});
  if(r.ok){draft=temporary;error='';if(!drag.shifted)drag.shifted=dragMoved(drag.initial,temporary.head);}else error=r.still?'':r.error;
  $('#sketch-error').textContent=error;$('#sketch-error').hidden=!error;
  container.dataset.sketchDraft=JSON.stringify(sketch());draw();
 });
 window.addEventListener('pointerup',event=>{
  if(!drag||event.pointerId!==drag.pointer)return;
  const final=sketch(),moved=drag.moved,pointer=drag.pointer;
  if(!moved&&drag.preview){tool=drag.drawingTool;positions=tool==='line'?[drag.preview.points.at(-1)]:[];}
  else if(!moved&&/^(point|corner):/.test(drag.action))selected=[drag.action.split(':')[1]];
  drag=null;
  draft=dragHistory;if(moved&&JSON.stringify(final)!==JSON.stringify(draft.sketch))draft.replace(final);
  dragHistory=null;if(container.hasPointerCapture?.(pointer))container.releasePointerCapture(pointer);
  viewport.setNavigationEnabled(true);refresh();
 });
 let dragHistory=null;
 window.addEventListener('pointercancel',abortDrag);
 container.addEventListener('lostpointercapture',()=>{if(drag)abortDrag();});
 window.addEventListener('blur',abortDrag);

 function buildSkPatSpec(){
  const s=skPatState;
  if(!s||!s.entities.length)return null;
  const spec={kind:s.kind,entities:[...s.entities],suppressed:[...(s.suppressed??[])]};
  if(s.kind==='rectangular'){
   spec.directions=[{vector:s.dir1??[1,0],count:s.count1??3,distance:s.dist1??20,mode:s.mode1??'spacing',symmetric:Boolean(s.sym1)}];
   if(s.useDir2)spec.directions.push({vector:s.dir2??[0,1],count:s.count2??3,distance:s.dist2??20,mode:s.mode2??'spacing',symmetric:Boolean(s.sym2)});
  }else{
   if(!s.center)return null;
   spec.center=[...s.center];spec.count=s.circCount??6;spec.angle=s.circAngle??360;
   spec.mode=Math.abs(s.circAngle??360)===360?'full':'angle';if(Boolean(s.circSym))spec.symmetric=true;
  }
  return spec;
 }
 function isSkPatValid(){return Boolean(skPatPreview?.ok);}
 function openSketchPattern(editId=null){
  if(phase!=='draw'||!draft)return;
  const base=draft.sketch,rec=base.patterns?.find(p=>p.id===editId);
  skPatState={base:clone(base),kind:rec?.kind??'rectangular',editId,entities:[...(rec?.entities??selectedEntities())],dir1:[1,0],dir2:[0,1],useDir2:false,count1:3,dist1:20,mode1:'spacing',sym1:false,count2:3,dist2:20,mode2:'spacing',sym2:false,center:rec?.center??[0,0],circCount:rec?.count??6,circAngle:rec?.angle??360,circSym:Boolean(rec?.symmetric),suppressed:[...(rec?.suppressed??[])],pickingField:null};
  for(const [i,d] of (rec?.directions??[]).entries()){const n=i+1;Object.assign(skPatState,{['dir'+n]:d.vector,['count'+n]:d.count,['dist'+n]:d.distance,['mode'+n]:d.mode,['sym'+n]:d.symmetric});if(i===1)skPatState.useDir2=true;}
  // What was typed into the number fields when it is an expression (kept with the pattern's values in sketch.expressions).
  skPatState.texts=editId?Object.fromEntries(Object.entries(SKPAT_PATHS).map(([key,path])=>[key,base.expressions?.[`pattern.${editId}.${path}`]]).filter(([,text])=>text)):{};
  phase='spat';error='';attachSkPatListeners();previewSketchPattern();
 }
 function patternChanges(spec){const {kind,entities,...changes}=spec;return changes;}
 // The pattern inputs the number fields drive (parameters.js sketch pattern paths) and their units.
 const SKPAT_PATHS={count1:'directions.0.count',dist1:'directions.0.distance',count2:'directions.1.count',dist2:'directions.1.distance',circCount:'count',circAngle:'angle'};
 const SKPAT_UNITS={count1:'',count2:'',circCount:'',dist1:'mm',dist2:'mm',circAngle:'deg'};
 function typedSkPat(prop,text){skPatState.texts??={};const read=readField(text,SKPAT_UNITS[prop]);if(read.expression)skPatState.texts[prop]=text.trim();else delete skPatState.texts[prop];skPatState[prop]=read.value;}
 // The sketch's expressions after the pattern `id` was made or changed: its old ones replaced by what is typed now.
 function withSkPatExpressions(id,texts){
  const current=draft.sketch,prefix=`pattern.${id}.`;
  const expressions=Object.fromEntries(Object.entries(current.expressions??{}).filter(([path])=>!path.startsWith(prefix)));
  for(const [prop,text] of Object.entries(texts??{}))if(text)expressions[prefix+SKPAT_PATHS[prop]]=text;
  const kept=pruneExpressions({...current,expressions});
  draft.adopt({expressions:kept.expressions??{}});
 }
 function previewSketchPattern(){
  if(!skPatState)return;
  const spec=buildSkPatSpec();if(spec){try{const normalized=normalizeSketchPattern({...spec,suppressed:[]}),keys=patternSlots(normalized).map(i=>i.key);spec.suppressed=spec.suppressed.filter(k=>keys.includes(k));skPatState.suppressed=spec.suppressed;}catch{}}skPatPreview=spec?(skPatState.editId?updateSketchPattern(skPatState.base,skPatState.editId,patternChanges(spec)):createSketchPattern(skPatState.base,spec)):null;
  error=skPatPreview?.ok?'':skPatPreview?.error??'Select existing sketch entities.';
  if(skPatPreview?.ok)void editor.preview(skPatPreview.sketch);else editor.discardPreview();
  refresh();
 }
 function cancelSketchPattern(){
  if(phase!=='spat')return;patternHandles.end();skPatState=null;skPatPreview=null;phase='draw';error='';editor.discardPreview();refresh();
 }
 function commitSketchPattern(){
  if(!isSkPatValid()||editor.state.pending)return;
  const spec=buildSkPatSpec(),r=skPatState.editId?draft.updatePattern(skPatState.editId,patternChanges(spec)):draft.pattern(spec);
  if(!r.ok){error=r.error;renderSkPatPanel();return;}
  const madeId=skPatState.editId??r.pattern?.id;if(madeId)withSkPatExpressions(madeId,skPatState.texts);
  patternHandles.end();skPatState=null;skPatPreview=null;phase='draw';error='';update();
 }
 function pickSketchPatternEntity(id){
  const s=skPatState;if(!s)return;const e=entityOf(s.base,id);
  if(['dir1','dir2'].includes(s.pickingField)){
   if(e?.kind!=='line'){error='Pick a straight sketch line for this direction.';renderSkPatPanel();return;}
   const a=coordinates(s.base,e.a),b=coordinates(s.base,e.b),d=b.map((v,i)=>v-a[i]),n=Math.hypot(...d);s[s.pickingField]=d.map(v=>v/n);s.pickingField=null;
  }else if(s.pickingField==='center'){
   const c=curveOf(s.base,e);if(c?.c)s.center=[...c.c];else return;s.pickingField=null;
  }else if(!s.editId){s.entities=s.entities.includes(id)?s.entities.filter(v=>v!==id):[...s.entities,id];}
  previewSketchPattern();
 }
 function renderSkPatPanel(){
  if(!skPatPanel||!skPatState)return;
  const sp=skPatState,locked=editor.state.pending;
  skPatPanel.dataset.kind=sp.kind;
  document.querySelectorAll('[data-sketch-repeat-kind]').forEach(b=>{b.setAttribute('aria-pressed',String(b.dataset.sketchRepeatKind===sp.kind));b.disabled=Boolean(sp.editId)||locked;});
  $('#sketch-repeat-entities-info').textContent=`${sp.entities.length} selected`;
  $('#sketch-repeat-dir2-rows').hidden=sp.kind!=='rectangular'||!sp.useDir2;$('#sketch-repeat-use-dir2').setAttribute('aria-pressed',String(sp.useDir2));
  const setv=(id,v)=>{const e=$('#sketch-repeat-'+id);if(e&&document.activeElement!==e)e.value=v;};
  const typedOr=(prop)=>sp.texts?.[prop]??sp[prop];
  for(const n of [1,2]){setv('count'+n,typedOr('count'+n));setv('dist'+n,typedOr('dist'+n));setv('mode'+n,sp['mode'+n]);$('#sketch-repeat-sym'+n).checked=sp['sym'+n];const b=$('#sketch-repeat-dir'+n+'-btn');b.textContent=sp['dir'+n].map(v=>Number(v.toFixed(2))).join(', ');b.dataset.active=String(sp.pickingField==='dir'+n);}
  setv('cx',sp.center?.[0]??'');setv('cy',sp.center?.[1]??'');setv('circ-count',typedOr('circCount'));setv('circ-angle',typedOr('circAngle'));setv('sweep',Math.abs(sp.circAngle)===360?'full':'angle');$('#sketch-repeat-circ-sym').checked=sp.circSym;
  $('#sketch-repeat-center-btn').textContent=sp.center?sp.center.map(v=>Number(v.toFixed(1))).join(', '):'Pick center';$('#sketch-repeat-center-btn').dataset.active=String(sp.pickingField==='center');
  const rec=skPatPreview?.ok?skPatPreview.pattern:null,insts=(rec?.instances??[]).filter(i=>i.active);
  $('#sketch-repeat-suppress-section').hidden=!insts.length;
  const list=$('#sketch-repeat-suppress-list'),sig=JSON.stringify(insts.map(i=>[i.key,i.suppressed]));
  if(list.dataset.sig!==sig){list.dataset.sig=sig;list.replaceChildren(...insts.map(i=>{const label=document.createElement('label');label.className='suppress-item';const cb=document.createElement('input');cb.type='checkbox';cb.checked=!i.suppressed;cb.setAttribute('aria-label',`Include sketch instance ${i.key}`);cb.addEventListener('change',()=>{if(!skPatState)return;skPatState.suppressed=cb.checked?skPatState.suppressed.filter(k=>k!==i.key):[...skPatState.suppressed,i.key];previewSketchPattern();});label.append(cb,document.createTextNode(i.key));return label;}));}
  showPanelMessage($('#sketch-repeat-note'),panelMessage(editor.state),{command:'sketch'});$('#sketch-repeat-ok').disabled=!isSkPatValid()||locked;
  $('#sketch-repeat-title').textContent=sp.kind==='circular'?'SKETCH CIRCULAR PATTERN':'SKETCH RECTANGULAR PATTERN';$('#sketch-repeat-delete').hidden=!sp.editId;
  const items=[],gp=rec?.glyph?.point;
  if(gp&&sp.kind==='rectangular')for(const n of sp.useDir2?[1,2]:[1]){const vector=sp['dir'+n],dist=sp['dist'+n],factor=sp['mode'+n]==='extent'?1:sp['count'+n]-1,local=gp.map((v,i)=>v+vector[i]*dist*factor),point=planePoint(plane,...local),a=viewport.project(point),b=viewport.project(planePoint(plane,...local.map((v,i)=>v+vector[i]*factor)));items.push({key:'dist'+n,label:'Distance '+n,value:dist,point,vector:{x:b.x-a.x,y:b.y-a.y}});}
  if(gp&&sp.kind==='circular'){
   const c=sp.center,a=sp.circAngle*Math.PI/180,r=Math.max(10,distance(gp,c)),local=[c[0]+r*Math.cos(a),c[1]+r*Math.sin(a)],point=planePoint(plane,...local),q=viewport.project(point),next=viewport.project(planePoint(plane,c[0]+r*Math.cos(a+Math.PI/180),c[1]+r*Math.sin(a+Math.PI/180)));
   items.push({key:'circAngle',label:'Angle',value:sp.circAngle,point,vector:{x:next.x-q.x,y:next.y-q.y}});
  }
  patternHandles.draw(items);
 }
 function attachSkPatListeners(){
  if(skPatPanel.dataset.skpatListeners)return;skPatPanel.dataset.skpatListeners='1';
  const on=(id,type,fn)=>$('#sketch-repeat-'+id)?.addEventListener(type,fn);
  document.querySelectorAll('[data-sketch-repeat-kind]').forEach(b=>b.addEventListener('click',()=>{if(!skPatState||skPatState.editId)return;skPatState.kind=b.dataset.sketchRepeatKind;skPatState.suppressed=[];previewSketchPattern();}));
  on('entities','click',()=>{skPatState.pickingField=null;});
  for(const n of [1,2]){
   on('dir'+n+'-btn','click',()=>{skPatState.pickingField='dir'+n;renderSkPatPanel();});
   for(const [letter,vec] of [['h',[1,0]],['v',[0,1]]])on('dir'+n+'-'+letter,'click',()=>{skPatState['dir'+n]=vec;previewSketchPattern();});
   for(const [name,prop,type] of [['count','count','input'],['dist','dist','input'],['mode','mode','change'],['sym','sym','change']])on(name+n,type,e=>{if(name==='count'||name==='dist')typedSkPat(prop+n,e.target.value);else skPatState[prop+n]=name==='sym'?e.target.checked:e.target.value;previewSketchPattern();});
  }
  on('use-dir2','click',()=>{skPatState.useDir2=!skPatState.useDir2;previewSketchPattern();});
  on('center-btn','click',()=>{skPatState.pickingField='center';renderSkPatPanel();});
  for(const [name,i] of [['cx',0],['cy',1]])on(name,'input',e=>{skPatState.center??=[0,0];skPatState.center[i]=fieldNumber(e.target.value,'mm');previewSketchPattern();});
  for(const [name,prop] of [['circ-count','circCount'],['circ-angle','circAngle']])on(name,'input',e=>{typedSkPat(prop,e.target.value);previewSketchPattern();});
  on('sweep','change',e=>{skPatState.circAngle=e.target.value==='full'?360:Math.abs(skPatState.circAngle)===360?180:skPatState.circAngle;previewSketchPattern();});
  on('circ-sym','change',e=>{skPatState.circSym=e.target.checked;previewSketchPattern();});
  on('ok','click',commitSketchPattern);on('cancel','click',cancelSketchPattern);
  on('delete','click',()=>{const r=draft.removePattern(skPatState.editId);if(!r.ok){error=r.error;renderSkPatPanel();return;}cancelSketchPattern();update();});
 }

 // Show (true) or hide (false) every sketch at once: the same session state as the rows' checkboxes, changed in one go with one
 // redraw. The sketch being edited is left shown, and a hidden sketch drops its profile selection as its own checkbox does.
 // -> whether anything changed.
 function setAllShown(show){
  const state=lastState||editor.state;
  const editing=['draw','spat'].includes(phase)?state.draft?.id??null:null;
  const ids=geometryFeatures(state).filter(f=>f.type==='sketch'&&f.id!==editing).map(f=>f.id).filter(id=>hidden.has(id)===show);
  if(!ids.length){treeSignature='';refresh();return false;}
  for(const id of ids){if(show)hidden.delete(id);else hidden.add(id);}
  if(!show&&profileSelection&&ids.includes(profileSelection.sketch))profileSelection=null;
  refresh();visibilityChanged(null,show);
  return true;
 }
 $('#sketches-show-all')?.addEventListener('click',()=>setAllShown(true));
 $('#sketches-hide-all')?.addEventListener('click',()=>setAllShown(false));
 function markTree(){
  for(const row of tree.querySelectorAll('[data-sketch]')){
   const id=row.dataset.sketch,curves=[...idleSel].filter(key=>key.startsWith(id+'|')).length,profiles=profileSelection?.sketch===id?profileSelection.keys.length:0;
   row.setAttribute('aria-selected',String(curves+profiles>0));row.dataset.selectedCurves=String(curves);row.dataset.selectedProfiles=String(profiles);
   row.dataset.hover=String(idlePre!==null&&idlePre.startsWith(id+'|'));
  }
 }
 // Every curve of every shown sketch as a world polyline: what idle selection picks and boxes. Hidden sketches are absent.
 function idleGeometry(){
  const state=lastState||editor.state;
  if(active()||state.draft)return [];
  const hiddenKey=[...hidden].sort().join(',');
  if(idleCache&&idleCache.state===state&&idleCache.hidden===hiddenKey)return idleCache.data;
  let resolved=[];try{resolved=resolveFeatures(geometryFeatures(state));}catch{ /* document errors appear in main status */ }
  const data=[];
  for(const s of resolved){
   if(s.type!=='sketch'||hidden.has(s.id))continue;
   for(const e of s.entities){
    const curve=curveOf(s,e);if(!curve)continue;
    data.push({key:s.id+'|'+e.id,sketch:s.id,entity:e.id,construction:Boolean(e.construction),points:curveSamples(curve).map(([u,v])=>planePoint(s.plane,u,v))});
   }
  }
  idleCache={state,hidden:hiddenKey,data};
  return data;
 }
 function setIdleSelection({selected=[],pre=null,enabled=true}={}){
  const signature=JSON.stringify([selected,pre,enabled]);
  if(signature===idleSignature)return;
  idleSignature=signature;idleSel=new Set(selected);idlePre=pre;idleEnabled=enabled;
  draw();markTree();
 }
 return {panelMessage,get active(){return active();},get planePicking(){return phase==='plane';},get selectedProfile(){return profileSelection;},get extrudeOptions(){return phase==='extrude'?extrudeOptions:null;},
  // What a profile Extrude extrudes, for the panel's Profile chip (extrude-ui.js): counts of closed profiles and open curves; null outside one.
  get extrusionPick(){return phase==='extrude'&&extrusion?{profiles:extrusion.profiles.length,curves:extrusion.curves?.length??0,editing:extrusionIndex!==null}:null;},
  // The participating bodies of the open profile Extrude, for the panel's Objects row (extrude-ui.js): the list (null: every body, a step
  // made before the list existed), the operation and whether the list is still the default. Null outside one.
  get extrudeTargets(){return phase==='extrude'&&extrusion?{targets:extrusion.targets??null,operation:operationInput.value,auto:autoTargets}:null;},
  // A body picked for Objects (extrude-ui.js): added, or removed when listed; the list is the user's own from then on.
  toggleExtrudeTarget(id){
   if(phase!=='extrude'||!extrusion||editor.state.pending||!TARGET_OPERATIONS.includes(operationInput.value))return false;
   // The operation on screen stays too (as when it is chosen): it is no longer re-inferred from every body, hidden ones included.
   extrusion.targets=toggleTarget(extrusion.targets??[],id);autoTargets=false;explicitOperation=true;void previewExtrusion();return true;
  },
  extrudeOptionChanged,extrudePickingChanged(){refresh();extrudePickingChanged();},extrudeProfiles,extrudeHint,
  // A flat face clicked inside this profile Extrude (extrude-ui.js): the Extrude continues as a face Extrude holding the profiles beside
  // the face (a mixed Extrude), in the same draft position. Ends this session (its draft too) and returns what it was: the candidate,
  // its timeline index (null: a new step), whether the operation was chosen and Objects is still the default, the arrow's anchor and
  // sketch plane (the handle stays on the item picked first) and the model before the step. Null when there is nothing to hand
  // over; { error } when it cannot be mixed (open sketch curves extrude thin on their own).
  handOffExtrusion(){
   if(phase!=='extrude'||!extrusion||editor.state.pending)return null;
   if(extrusion.curves?.length){say('Open sketch curves are extruded thin on their own: a face cannot be added to them. Extrude the face in a step of its own.');return {error};}
   const handed={feature:candidate(),index:extrusionIndex,explicitOperation,autoTargets,handle:extrudeAnchor&&extrudeFrame?{pivot:[...extrudeAnchor],plane:extrudeSource?.plane??null}:null,inputMesh:extrudeInput};
   serial++;extrudeGizmo.release();extrudeGizmo2.release();instantHooks?.cancel();
   phase=null;extrusion=null;error='';editor.cancel();changed();refresh();
   return handed;
  },
  // A note in the panel's line; `untilInput`: it is about the model before the step not having come yet, and goes when it comes.
  extrusionNotice(message,{untilInput=false}={}){if(phase!=='extrude')return;inputNote=untilInput&&!extrudeInput?message:'';say(message);},
  // The profiles of a face Extrude whose last face was taken away (extrude-ui.js): it continues as this profile Extrude, in the same draft
  // position, with the operation and Objects as they were.
  continueExtrusion(feature,index,carried){if(phase)return false;beginExtrusion(clone(feature),index,carried);return phase==='extrude';},get extrudeInputMesh(){return phase==='extrude'?extrudeInput:null;},
  // The model before the step as a pick target for faces, built only once the canvas is clicked (extrude-ui.js asks with wantFacePick,
  // which says whether that is new), so pointer moves and an Extrude of profiles alone cost no pick mesh.
  // The sketch plane of a profile target a face Extrude takes (`data-mix`), or null.
  profilePlane(node){return node instanceof Element?profilePlanes.get(node)??null:null;},
  get extrudeFacePickMesh(){return phase==='extrude'&&facePick?extrudeInput:null;},
  wantFacePick(){if(phase!=='extrude'||facePick)return false;facePick=true;return true;},
  // The profile Extrude as its instant preview needs it (instant-previews.js): the candidate, the sketch plane and profiles, whether the
  // operation was chosen (else the kernel infers it), whether Objects is still the default (inferred too), the model before the step. Null outside a solid profile Extrude.
  instantExtrusion(){
   if(phase!=='extrude'||!extrusion||!extrudeSource||extrudeOptions.picking)return null;
   return {feature:candidate(),plane:extrudeSource.plane,profiles:extrudeSource.profiles,explicit:explicitOperation,autoTargets,base:extrudeInput};
  },
  requestExtrusionPreview:()=>previewExtrusion(true),clearProfileSelection(){profileSelection=null;markTree();},resetHidden(){hidden=new Set();markTree();},hiddenIds:()=>[...hidden],setHidden(ids){hidden=new Set(ids);markTree();},setAllShown,idleGeometry,setIdleSelection,isHidden:id=>hidden.has(id),start,choose,edit,cancel,finish,key,startExtrude,draw,
  render(state){lastState=state;refresh();},
  // The sketch being drawn, for a recovery copy (recovery-ui.js): the draft itself, not a copy (read-only; a new object after every
  // change). Null outside drawing or while it has no geometry yet (Finish would refuse it).
  get openSketch(){const s=(phase==='draw'||phase==='spat')&&draft?draft.head:null;return s&&(s.entities?.length??0)>0?s:null;},
  // Insert SVG / DXF into this sketch: the plane being drawn on, and one draft step that adds the geometry (validated first).
  get drawingPlane(){return phase==='draw'?plane:null;},
  insertDrawing(mutate){
   if(phase!=='draw'||!draft)return {ok:false,error:'Open a sketch to insert into it.'};
   const s=draft.sketch;let report;
   try{report=mutate(s);draft.replace(s);}catch(e){return {ok:false,error:e instanceof Error?e.message:String(e)};}
   selected=[];error='';note=`Inserted geometry: one draft step (Draft Undo removes it).`;update();
   return {ok:true,report};
  },
  closeMenus,get popups(){return menus;},
  // A size is being typed at the pointer (digits are the sketch's, not a custom key's).
  get typingSize(){return phase==='draw'&&typedField.shown;},
 };
}
