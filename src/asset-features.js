import { validateMeshSimplification } from './mesh-convert-settings.js';

import {validateTriangleMesh} from './mesh-import.js';
import {validateMove} from './move-math.js';
import {validateBodyNames,validatePartLooks,validateProjectLink} from './part-model.js';
export const ASSET_TYPES=Object.freeze(['import','mesh','mesh-groups','mesh-convert','fastener','validate']);
export const isAssetFeature=feature=>ASSET_TYPES.includes(feature?.type);
// Imported meshes, solids and fasteners are identified by their name; the timeline may rename them but never clear it.
export const assetNameRequired=feature=>['import','mesh','fastener'].includes(feature?.type);
const name=value=>{if(typeof value!=='string'||!value.trim()||value.length>160)throw new Error('Choose an asset name between one and160 characters.');};
const bodyId=value=>typeof value==='string'&&value.length>0&&value.length<=200;
const positive=(value,label)=>{if(!Number.isFinite(value)||value<=0)throw new Error(label+' must be positive.');};
export function validateFastenerSpec(spec){
 if(!spec||!['bolt','nut','washer'].includes(spec.kind))throw new Error('Choose Bolt, Nut or Washer.');
 positive(spec.diameter,'Nominal diameter');
 for(const [key,fallback]of [['origin',[0,0,0]],['axis',[0,0,1]]]){
  const value=spec[key]??fallback;
  if(!Array.isArray(value)||value.length!==3||!value.every(Number.isFinite)||(key==='axis'&&Math.hypot(...value)<1e-12))throw new Error('Choose a finite fastener origin and nonzero axis.');
 }
 if(spec.hand!==undefined&&!['left','right'].includes(spec.hand))throw new Error('Choose a thread hand.');
 if(spec.kind==='bolt'){
  for(const key of ['length','threadLength','pitch','headDiameter','headHeight','minimumEngagement'])positive(spec[key],key);
  if(spec.threadLength>spec.length||spec.headDiameter<=spec.diameter)throw new Error('Thread length must fit the shaft and the head must exceed its diameter.');
  if(spec.minimumProtrusion!==undefined&&(!Number.isFinite(spec.minimumProtrusion)||spec.minimumProtrusion<0))throw new Error('Minimum protrusion cannot be negative.');
 }else{
  positive(spec.height,'Thickness');positive(spec.outerDiameter,'Outside diameter');
  const bore=spec.kind==='nut'?spec.diameter:spec.boreDiameter;
  positive(bore,'Bore diameter');
  if(spec.outerDiameter<=bore||bore<spec.diameter)throw new Error('The outside diameter must exceed a bore that clears the nominal diameter.');
  if(spec.kind==='nut')positive(spec.pitch,'Thread pitch');
 }
}
export function validateAssetFeature(feature){
 if(!isAssetFeature(feature))throw new Error('Unknown asset operation.');
 if(['import','mesh','fastener'].includes(feature.type))name(feature.name);
 if(feature.type==='import'){
  if(!Array.isArray(feature.geometry)||!feature.geometry.length||feature.geometry.length>1000||feature.geometry.some(s=>typeof s!=='string'||!s.length)||feature.geometry.reduce((n,s)=>n+s.length,0)>50000000)throw new Error('Choose imported BRep geometry within the50 MB budget.');
  if(feature.targets!==undefined&&(!Array.isArray(feature.targets)||!feature.targets.length||feature.targets.some(b=>!bodyId(b))||new Set(feature.targets).size!==feature.targets.length))throw new Error('Choose different existing replacement bodies.');
  if(feature.transform)validateMove(feature.transform);
  if(feature.transforms!==undefined){if(!Array.isArray(feature.transforms)||feature.transforms.length>1000)throw new Error('Choose a bounded rigid placement history.');feature.transforms.forEach(validateMove);}
  // A link with kind 'project' names a store project and save (a linked part, part-model.js); one without kind is a local library link.
  if(feature.link!==undefined&&feature.link?.kind!==undefined)validateProjectLink(feature.link);
  else if(feature.link!==undefined&&(!bodyId(feature.link?.id)||!Number.isSafeInteger(feature.link.version)||feature.link.version<1))throw new Error('Choose a versioned local library reference.');
  validateBodyNames(feature.bodyNames,feature.geometry.length);
  validatePartLooks(feature.partLooks,feature.geometry.length);
 }else if(feature.type==='mesh'){
  validateTriangleMesh(feature,{checkOnly:true});
  if(feature.groupAngle!==undefined&&(!Number.isFinite(feature.groupAngle)||feature.groupAngle<0||feature.groupAngle>180))throw new Error('Choose a face-group angle from0 to180 degrees.');
 }else if(feature.type==='mesh-groups'){
  if(!bodyId(feature.body)||!Number.isFinite(feature.angle)||feature.angle<0||feature.angle>180||!Number.isFinite(feature.connectivityTolerance??0)||(feature.connectivityTolerance??0)<0)throw new Error('Choose a mesh body and valid grouping settings.');
 }else if(feature.type==='mesh-convert'){
  validateMeshSimplification(feature.simplification);
  if(!bodyId(feature.body)||!Number.isFinite(feature.tolerance)||feature.tolerance<1e-7||feature.tolerance>1e-4)throw new Error('Choose a mesh body and conversion tolerance between 0.0000001 and 0.0001 mm.');
 }else if(feature.type==='fastener')validateFastenerSpec(feature.spec);
 else if(!bodyId(feature.body)||!['basic','standard'].includes(feature.level)||!Number.isFinite(feature.tolerance)||feature.tolerance<1e-7||feature.tolerance>1000)throw new Error('Choose an imported body, check level and tolerance between0.0000001 and1000 mm.');
}
export const assetFeatureEqual=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function describeAssetFeature(feature){
 if(feature.type==='mesh-convert')return 'Convert Mesh to Solid · '+(feature.simplification?feature.simplification.targetTriangles+' triangles · '+feature.simplification.maxErrorMm+' mm estimated error':'Preserve original');
 if(feature.type==='mesh-groups')return 'Generate Mesh Face Groups · '+feature.angle+'°';
 if(feature.type==='validate')return 'Validate · '+feature.level+' · '+feature.tolerance+' mm';
 if(feature.type==='fastener')return feature.name+' · Custom '+feature.spec.kind;
 if(feature.type==='mesh')return feature.name+' · '+feature.triangles.length/3+' triangles';
 if(feature.link?.kind==='project')return feature.name+' · Linked part, save '+feature.link.version;
 return feature.name+(feature.link?' · Local library v'+feature.link.version:' · Imported geometry');
}
