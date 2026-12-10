import {groupManufacturingAlerts} from './manufacturing-regions.js';
import {surfaceMesh} from './surface-kernel.js';
import {sampleManufacturingFacesBudgeted} from './manufacturing-sampling.js';
import {signedDraft,outwardAccessible,createWallThicknessProbe,unitDirection} from './manufacturing-rays.js';
import {sharpConcaveEdges,narrowVoidGaps} from './manufacturing-details.js';
import {adviceThresholds} from './design-advice-thresholds.js';
const EPS=1e-6;
function selected(bodies,ids){
 const wanted=ids??bodies.filter(b=>!b.inspectOnly).map(b=>b.id);
 if(!Array.isArray(wanted)||!wanted.length||new Set(wanted).size!==wanted.length)throw new Error('Select one or more different solid bodies.');
 return wanted.map(id=>{const body=bodies.find(b=>b.id===id&&!b.inspectOnly);if(!body)throw new Error('A selected body is missing.');return body;});
}
const finite=(n,min,max,name)=>{if(!Number.isFinite(n)||n<min||n>max)throw new Error(name+' is outside the supported range.');return n;};
function displayPacket(packet,values,valid,extra={}){
 return {body:packet.body,face:packet.face,vertices:new Float32Array(packet.samples.flatMap(s=>s.point)),normals:new Float32Array(packet.samples.flatMap(s=>s.normal??[0,0,1])),triangles:packet.triangles,values:new Float64Array(values),valid:new Uint8Array(valid),...extra};
}
export function draftAnalysis(bodies,request,progress=()=>{}){
 const direction=unitDirection(request.direction),surface=surfaceMesh(bodies,{bodies:selected(bodies,request.bodies).map(b=>b.id),highQuality:request.highQuality},progress);
 return {...surface,direction,units:'degrees',packets:surface.packets.map(p=>({...p,values:new Float64Array([...p.valid].map((v,i)=>v?signedDraft([...p.normals.slice(i*3,i*3+3)],direction):0))}))};
}
export function minimumRadiusAnalysis(bodies,request,progress=()=>{}){
 const targets=selected(bodies,request.bodies),minimumRadius=finite(request.minimumRadius,0,1e9,'Minimum radius'),maximumToolRadius=finite(request.maximumToolRadius,0,1e9,'Maximum tool radius');
 if(maximumToolRadius<=0||minimumRadius>maximumToolRadius)throw new Error('Minimum radius must not exceed the positive maximum tool radius.');
 const surface=surfaceMesh(bodies,{bodies:targets.map(b=>b.id),highQuality:request.highQuality},progress),edges=[],diagnostics=[...surface.diagnostics];
 let sampledMinimum=Infinity;
 const packets=surface.packets.map(p=>{
  const applicable=new Uint8Array(p.valid.length),values=new Float64Array(p.valid.length),alerts=new Uint8Array(p.valid.length);
  for(let i=0;i<p.valid.length;i++)if(p.valid[i]&&p.minimum[i]<-1e-12){applicable[i]=1;values[i]=-1/p.minimum[i];sampledMinimum=Math.min(sampledMinimum,values[i]);alerts[i]=values[i]<minimumRadius-EPS?1:0;}
  return {...p,values,applicable,alerts};
 });
 if(request.sharpCurves)for(const body of targets){
  const sharp=sharpConcaveEdges(body);edges.push(...sharp.edges);diagnostics.push(...sharp.diagnostics);
  if(sharp.edges.length)sampledMinimum=0;
 }
 return {packets,edges,diagnostics,minimumRadius,maximumToolRadius,sampledMinimum:Number.isFinite(sampledMinimum)?sampledMinimum:null,units:'mm',sampling:'surface vertices; sharp concave edges when enabled'};
}
export function accessibilityAnalysis(bodies,request,progress=()=>{}){
 const targets=selected(bodies,request.bodies),direction=unitDirection(request.direction),mode=request.mode??'first';
 if(!['first','second','both'].includes(mode))throw new Error('Choose Direction 1, Direction 2 or Both Directions.');
 if(request.occluders!==undefined&&!Array.isArray(request.occluders))throw new Error('Choose a valid occluder body list.');
 const blockers=request.occluders===undefined?bodies.filter(b=>!b.inspectOnly):request.occluders.length?selected(bodies,request.occluders):[];
 const directions=mode==='both'?[direction,direction.map(x=>-x)]:[mode==='second'?direction.map(x=>-x):direction],packets=[],diagnostics=[];
 let completed=0,total=0,accessible=0,unclassified=0;
 const sets=targets.map(body=>sampleManufacturingFacesBudgeted(body,{divisions:request.highQuality?8:4,maxSamples:Math.min(request.highQuality?6000:3000,Math.floor((request.highQuality?20000:10000)/targets.length))},progress));
 total=sets.reduce((n,set)=>n+set.sampleCount,0);
 for(const set of sets){
  diagnostics.push(...set.diagnostics);
  for(const packet of set.packets){
   const values=[],valid=[];
   for(const sample of packet.samples){
    if(!sample.valid){values.push(0);valid.push(0);unclassified++;}
    else{
     const yes=directions.some(d=>outwardAccessible(blockers,sample.point,sample.normal,d).accessible);
     values.push(yes?1:0);valid.push(1);if(yes)accessible++;
    }
    progress({phase:'accessibility',current:++completed,total});
   }
   packets.push(displayPacket(packet,values,valid));
  }
 }
 return {packets,diagnostics,direction,mode,sampleCount:total,accessibleSamples:accessible,inaccessibleSamples:total-accessible-unclassified,unclassifiedSamples:unclassified,sampleSettings:sets.map(set=>set.plan),sampling:'projected bounded-face sample lattice'};
}
export function designAdviceAnalysis(bodies,request,progress=()=>{}){
 const targets=selected(bodies,request.bodies);if(targets.length!==1)throw new Error('Design Advice analyzes one solid body at a time.');
 const body=targets[0],limits=adviceThresholds(request.thresholds),direction=unitDirection(request.direction),sampled=sampleManufacturingFacesBudgeted(body,{divisions:request.highQuality?8:4,maxSamples:Math.min(request.highQuality?6000:3000,Math.floor((request.highQuality?20000:10000)/targets.length))},progress);
 const wallProbe=createWallThicknessProbe(body);
 const packets=[],alerts=[],diagnostics=[...sampled.diagnostics];let done=0,classified=0,unclassified=0,excludedBoundary=0,min=Infinity,max=-Infinity,minRef=null,maxRef=null;
 try{for(const packet of sampled.packets){
  const thickness=[],draft=[],undercut=[],valid=[],thicknessValid=[];
  for(let index=0;index<packet.samples.length;index++){
   const sample=packet.samples[index],ref={body:body.id,face:packet.face,sample:index,point:sample.point};
   if(!sample.valid){thickness.push(0);draft.push(0);undercut.push(0);valid.push(0);thicknessValid.push(0);unclassified++;}
   else{
    valid.push(1);
    const angle=Math.abs(signedDraft(sample.normal,direction));draft.push(angle);
    // Boundary samples are displayed, but do not create area-region thickness/draft claims:
    // normal rays exactly on a sharp edge can run along a neighbouring wall.
    const eligible=!sample.boundary;if(!eligible)excludedBoundary++;
    if(eligible&&angle<limits.minDraft-EPS)alerts.push({id:'draft|'+packet.face+'|'+index,type:'draft',ref,value:angle,limit:limits.minDraft,recommendation:'Taper the affected face along the pull direction to meet the minimum draft angle.'});
    let trapped=false;
    if(Math.abs(sample.normal.reduce((n,x,i)=>n+x*direction[i],0))>1e-8){
      trapped=![direction,direction.map(x=>-x)].some(d=>outwardAccessible([body],sample.point,sample.normal,d).accessible);
    }
    undercut.push(trapped?1:0);
    if(eligible&&trapped)alerts.push({id:'undercut|'+packet.face+'|'+index,type:'undercuts',ref,recommendation:'Open this region along the pull axis, change the parting arrangement, or evaluate a side action.'});
    const wall=eligible?wallProbe.measure(sample.point,sample.normal):{value:null,reason:'Boundary samples do not define a wall-thickness region.'};
    thickness.push(wall.value??0);thicknessValid.push(wall.value===null?0:1);
    if(eligible&&wall.value===null){unclassified++;diagnostics.push({...ref,reason:wall.reason});}
    if(wall.value!==null){
      classified++;if(wall.value<min){min=wall.value;minRef=ref;}if(wall.value>max){max=wall.value;maxRef=ref;}
      if(wall.value<limits.minThickness-EPS||wall.value>limits.maxThickness+EPS)alerts.push({id:'thickness|'+packet.face+'|'+index,type:'thickness',subtype:wall.value<limits.minThickness?'tooThin':'tooThick',ref,value:wall.value,range:[limits.minThickness,limits.maxThickness],recommendation:'Adjust this sampled wall region to the thickness range; core heavy sections or increase thin walls.'});
    }
   }
   progress({phase:'designAdvice',current:++done,total:sampled.sampleCount});
  }
  packets.push({...displayPacket(packet,thickness,valid),thickness:new Float64Array(thickness),thicknessValid:new Uint8Array(thicknessValid),draft:new Float64Array(draft),undercut:new Uint8Array(undercut)});
 }
 }finally{wallProbe.dispose();}
 const variation=classified?(max-min)/limits.nominalThickness*100:null;
 if(variation!==null&&variation>limits.maxVariationPct+EPS)alerts.push({id:'thickness|variation',type:'thickness',subtype:'variation',refs:[minRef,maxRef],value:variation,limit:limits.maxVariationPct,recommendation:'Reduce the sampled wall-thickness spread relative to nominal thickness; review transitions between heavy and thin regions.'});
 const gaps=limits.knifeGap>0?narrowVoidGaps(body,limits.knifeGap):{alerts:[],diagnostics:[]};diagnostics.push(...gaps.diagnostics);
 for(let index=0;index<gaps.alerts.length;index++){
  const gap=gaps.alerts[index];alerts.push({id:'knifeGap|'+gap.faces.join('|'),type:'knifeEdges',refs:gap.faces.map(face=>({body:body.id,face})),points:gap.points,value:gap.distance,limit:limits.knifeGap,recommendation:'Increase the gap or adjust the geometry to meet the knife-edge gap threshold.'});
 }
 const regions=groupManufacturingAlerts(alerts,packets);
 return {body:body.id,thresholds:limits,direction,packets,alerts:regions,diagnostics,summary:{thickness:regions.filter(a=>a.type==='thickness').length,undercuts:regions.filter(a=>a.type==='undercuts').length,draft:regions.filter(a=>a.type==='draft').length,knifeEdges:regions.filter(a=>a.type==='knifeEdges').length},sampling:{...sampled.plan,samples:sampled.sampleCount,classifiedThicknessSamples:classified,unclassifiedSamples:unclassified,excludedBoundarySamples:excludedBoundary,minimumThickness:classified?min:null,maximumThickness:classified?max:null,variationPct:variation,variationDefinition:'100 × (sampled maximum − sampled minimum) / nominal thickness',thicknessMethod:'sampled normal material intervals, verified by midpoint distance to the complete boundary; ambiguous spans are unclassified',knifeEdgeMethod:'bounded facing-face void gaps'}};
}
export function runManufacturingAnalysis(bodies,request,progress){
 if(request?.op==='draft')return draftAnalysis(bodies,request,progress);
 if(request?.op==='minimumRadius')return minimumRadiusAnalysis(bodies,request,progress);
 if(request?.op==='accessibility')return accessibilityAnalysis(bodies,request,progress);
 if(request?.op==='designAdvice')return designAdviceAnalysis(bodies,request,progress);
 throw new Error('Unknown manufacturing analysis.');
}
