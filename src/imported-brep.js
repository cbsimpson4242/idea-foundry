
import {getOC,cast,iterTopo,deserializeShape,makeCompound,measureVolume,measureShapeSurfaceProperties} from 'replicad';
let nextFile=1;
const free=items=>items.forEach(item=>item?.delete());
const shellsOf=shape=>[...iterTopo(shape.wrapped,'shell')].map(shell=>cast(shell));
const area=shape=>{const p=measureShapeSurfaceProperties(shape);try{return p.area;}finally{p.delete();}};
function validity(shape){const tool=new (getOC()).BRepCheck_Analyzer(shape.wrapped,true,false,true);try{return tool.IsValid();}finally{tool.delete();}}
function sewing(shape,tolerance,repair){
 const tool=new (getOC()).BRepBuilderAPI_Sewing(tolerance,repair,true,true,false);
 tool.Add(shape.wrapped);tool.Perform();return tool;
}


// A straight-edged planar face is contained in the convex hull of its vertices,
// including faces with holes. A supporting plane can therefore certify that two
// faces are disjoint, or meet only at their shared topological vertex/line edge.
// Anything near the plane, coplanar, curved or ambiguous still gets exact Booleans.
function planarRecord(face,edges){
 if(face.geomType!=='PLANE'||edges.some(edge=>edge.geomType!=='LINE'))return null;
 const vertices=[...iterTopo(face.wrapped,'vertex')].map(vertex=>cast(vertex));
 const unique=[],byHash=new Map(),hashes=[];
 for(const vertex of vertices){
  const hash=vertex.hashCode,bucket=byHash.get(hash)??[];
  if(bucket.some(other=>other.isSame(vertex)))vertex.delete();
  else{unique.push(vertex);hashes.push(hash);bucket.push(vertex);byHash.set(hash,bucket);}
 }
 if(unique.length<3){free(unique);return null;}
 const normal=face.normalAt();
 try{return {vertices:unique,hashes,byHash,points:unique.map(vertex=>vertex.asTuple()),normal:normal.toTuple()};}
 catch(error){free(unique);throw error;}
 finally{normal.delete();}
}
function separatedPlanarFaces(one,two,shared,tolerance){
 if(!one||!two)return false;
 const smaller=one.vertices.length<=two.vertices.length?one:two,larger=smaller===one?two:one;
 const contains=(record,polygon,index)=>(record.byHash.get(polygon.hashes[index])??[]).some(vertex=>vertex.isSame(polygon.vertices[index]));
 const common=smaller.vertices.filter((_,index)=>contains(larger,smaller,index));
 // With two common vertices only a shared straight topological edge may be ignored.
 // Multiple shared segments are deliberately left to the exact checker.
 if(common.length>2||(common.length===2&&!shared.length))return false;
 const separated=(plane,polygon)=>{
  const origin=plane.points[0];let side=0,offPlane=0;
  for(let index=0;index<polygon.points.length;index++){
   const point=polygon.points[index],distance=plane.normal.reduce((sum,n,axis)=>sum+n*(point[axis]-origin[axis]),0);
   if(contains(plane,polygon,index)){
    if(Math.abs(distance)>tolerance)return false;
    continue;
   }
   // Strict separation, with a guard band. Never infer separation from rounding
   // or skip a non-shared vertex on/near the other face's plane.
   if(Math.abs(distance)<=tolerance)return false;
   const sign=Math.sign(distance);if(side&&side!==sign)return false;side=sign;offPlane++;
  }
  return offPlane>0;
 };
 return separated(larger,smaller)||separated(smaller,larger);
}

function faceIntersections(shape,tolerance,{maxPairs=2000,planarSeparation=false}={}){
 const oc=getOC(),faces=shape.faces,issues=[],uncertain=[];let checkedPairs=0;
 const records=[];let candidatePairs=0,separatedPairs=0;
 const bounds=faces.map(face=>{const box=face.boundingBox;try{return box.bounds;}finally{box.delete();}});
 const near=(a,b)=>a[0].every((low,i)=>low<=b[1][i]+tolerance&&b[0][i]<=a[1][i]+tolerance);
 try{
  if(planarSeparation)for(const face of faces){const edges=face.edges;try{const byHash=new Map();for(const edge of edges){const hash=edge.hashCode,bucket=byHash.get(hash)??[];bucket.push(edge);byHash.set(hash,bucket);}
   records.push({edges,byHash,planar:planarRecord(face,edges)});}catch(error){free(edges);throw error;}}
  // Sweep the longest overall bounding-box axis rather than visit every pair.
  const spans=[0,1,2].map(axis=>bounds.reduce((max,box)=>Math.max(max,box[1][axis]),-Infinity)-bounds.reduce((min,box)=>Math.min(min,box[0][axis]),Infinity));
  const axis=spans.indexOf(Math.max(...spans)),order=faces.map((_,index)=>index).sort((a,b)=>bounds[a][0][axis]-bounds[b][0][axis]||a-b);
  for(let at=0;at<order.length;at++)for(let next=at+1;next<order.length;next++){
  const a=order[at],b=order[next];
  if(bounds[b][0][axis]>bounds[a][1][axis]+tolerance)break;
  if(!near(bounds[a],bounds[b]))continue;
  candidatePairs++;
  const left=records[a]?.edges??faces[a].edges,right=records[b]?.edges??faces[b].edges;
  const smaller=left.length<=right.length?left:right,target=smaller===left?records[b]:records[a];
  const shared=planarSeparation?smaller.filter(edge=>(target.byHash.get(edge.hashCode)??[]).some(other=>edge.isSame(other))):left.filter(one=>right.some(two=>one.isSame(two)));
  if(planarSeparation&&separatedPlanarFaces(records[a].planar,records[b].planar,shared,tolerance)){separatedPairs++;continue;}
  if(++checkedPairs>maxPairs){if(!planarSeparation){free(left);free(right);}throw new Error(planarSeparation?'Mesh conversion exceeded its detailed intersection-check budget. Reduce mesh complexity before retrying; the imported mesh is unchanged.':'Standard validation exceeds its nearby face-pair budget. Select fewer surfaces.');}
  let common,commonOperation,section,sectionShape,sharedShape;
  try{
   commonOperation=new oc.BRepAlgoAPI_Common(faces[a].wrapped,faces[b].wrapped);common=cast(commonOperation.Shape());
   const overlapping=common.faces;let overlapArea;try{overlapArea=overlapping.reduce((n,face)=>n+area(face),0);}finally{free(overlapping);}
   if(overlapArea>tolerance**2){issues.push({faces:[a,b],kind:'overlapping',area:overlapArea});continue;}
   // Common returns only same-domain faces here. Section supplies transverse
   // intersection curves, trimmed to both bounded faces.
   section=new oc.BRepAlgoAPI_Section(faces[a].wrapped,faces[b].wrapped,true);sectionShape=cast(section.Shape());
   const lines=sectionShape.edges;
   try{
    if(shared.length)sharedShape=makeCompound(shared.map(edge=>edge.clone()));
    let crossingLength=0;
    for(const edge of lines){
     if(edge.length<=tolerance||shared.some(original=>edge.isSame(original)))continue;
     if(!sharedShape){crossingLength+=edge.length;continue;}
     // Remove actual shared topological boundaries with exact curve booleans;
     // no finite-point guess can certify that a whole curve is shared.
     const cut=new oc.BRepAlgoAPI_Cut(edge.wrapped,sharedShape.wrapped);let remainder;
     try{remainder=cast(cut.Shape());const pieces=remainder.edges;try{crossingLength+=pieces.reduce((n,piece)=>n+piece.length,0);}finally{free(pieces);}}
     finally{remainder?.delete();cut.delete();}
    }
    if(crossingLength>tolerance)issues.push({faces:[a,b],kind:'intersecting',length:crossingLength});
   }finally{free(lines);}
  }catch(error){uncertain.push({faces:[a,b],reason:error.message});}
  finally{if(!planarSeparation){free(left);free(right);}common?.delete();commonOperation?.delete();section?.delete();sectionShape?.delete();sharedShape?.delete();}
 }}finally{for(const record of records){free(record.edges);free(record.planar?.vertices??[]);}free(faces);}
 return {checkedPairs,candidatePairs,separatedPairs,issues,uncertain,method:'exact bounded face overlaps and section curves; shared topological boundaries subtracted'+(planarSeparation?'; supporting-plane separation certificates for planar polygon faces':'')};
}

export function importedSummary(shape,{tolerance=1e-6,level='basic',intersectionOptions}={}){
 if(!['basic','standard'].includes(level))throw new Error('Choose Basic or Standard checking.');
 const intersections=level==='standard'?faceIntersections(shape,tolerance,intersectionOptions):null;
 const faces=shape.faces,edges=shape.edges,solids=shape.solids??[],sewer=sewing(shape,tolerance,false);
 try{
  const checker=new (getOC()).BRepCheck_Analyzer(shape.wrapped,true,false,true);
  try{return {valid:checker.IsValid()&&(!intersections||(!intersections.issues.length&&!intersections.uncertain.length)),topologyValid:checker.IsValid(),level,intersections,faces:faces.length,edges:edges.length,solids:solids.length,area:area(shape),volume:solids.length?Math.abs(measureVolume(shape)):null,freeEdges:sewer.NbFreeEdges(),multipleEdges:sewer.NbMultipleEdges(),invalidFaces:faces.flatMap((f,i)=>checker.IsValid(f.wrapped)?[]:[i]),invalidEdges:edges.flatMap((e,i)=>checker.IsValid(e.wrapped)?[]:[i])};}
  finally{checker.delete();}
 }finally{free(faces);free(edges);free(solids);sewer.delete();}
}
export function readSTEP(data,{maxBytes=50000000}={}){
 const bytes=typeof data==='string'?new TextEncoder().encode(data):data instanceof ArrayBuffer?new Uint8Array(data):ArrayBuffer.isView(data)?new Uint8Array(data.buffer,data.byteOffset,data.byteLength):null;
 if(!bytes?.length||bytes.length>maxBytes)throw new Error('Choose a nonempty STEP file within its byte budget.');
 const oc=getOC(),file='/inspect-import-'+nextFile+++'.step',reader=new oc.STEPControl_Reader();let shape=null;
 try{
  oc.FS.writeFile(file,bytes);
  const status=reader.ReadFile(file);if(status!==oc.IFSelect_ReturnStatus.IFSelect_RetDone)throw new Error('OCCT could not read this STEP file.');
  reader.SetSystemLengthUnit(1);
  if(!reader.TransferRoots())throw new Error('The STEP file has no transferable geometry.');
  const raw=reader.OneShape();if(raw.IsNull()){raw.delete();throw new Error('The STEP file contains no usable geometry.');}
  shape=cast(raw);const faces=shape.faces;try{if(!faces.length)throw new Error('The STEP file contains no faces.');}finally{free(faces);}
  const serialized=shape.serialize();return {serialized,summary:importedSummary(shape),units:'mm',sourceFormat:'STEP'};
 }finally{shape?.delete();reader.delete();try{oc.FS.unlink(file);}catch{}}
}
export function promoteSewnSurfaces(sewn,tolerance){
 const oc=getOC(),shells=shellsOf(sewn),parts=[],candidates=[],usedFaces=new Set(),diagnostics=[];
 try{
  for(const shell of shells){
   const members=shell.faces;try{members.forEach(face=>usedFaces.add(face.hashCode));}finally{free(members);}
   if(!shell.wrapped.Closed()){parts.push(shell.clone());continue;}
   const fixer=new oc.ShapeFix_Solid();let solid;
   try{fixer.SetPrecision(tolerance);solid=cast(fixer.SolidFromShell(shell.wrapped));if(!validity(solid))throw new Error('A closed shell could not form a valid solid.');const volume=Math.abs(measureVolume(solid));if(!(volume>tolerance**3))throw new Error('A closed shell has no finite material volume.');candidates.push({solid,volume,parent:null});solid=null;}
   catch(error){parts.push(shell.clone());diagnostics.push({reason:error.message});}
   finally{solid?.delete();fixer.delete();}
  }
  if(candidates.length>64)throw new Error('Automatic solid assembly exceeds its closed-shell budget. Select fewer surfaces.');
  // Derive nested cavities from exact solid intersections. Independent closed
  // outer shells become separate solids; contained inner shells become voids.
  for(let a=0;a<candidates.length;a++)for(let b=a+1;b<candidates.length;b++){
   const one=candidates[a],two=candidates[b],common=one.solid.intersect(two.solid);
   try{
    const pieces=common.solids??[];let overlap=0;try{if(pieces.length)overlap=Math.abs(measureVolume(common));}finally{free(pieces);}
    const eps=Math.max(tolerance**3,1e-7*Math.max(one.volume,two.volume));
    if(overlap<=eps)continue;
    if(Math.abs(overlap-Math.min(one.volume,two.volume))>eps)throw new Error('Closed shells intersect; automatic solid assembly would be ambiguous.');
    if(Math.abs(one.volume-two.volume)<=eps)throw new Error('Coincident closed shells cannot be classified as a unique cavity.');
    const child=one.volume<two.volume?one:two,parent=child===one?b:a;
    if(child.parent===null||candidates[parent].volume<candidates[child.parent].volume)child.parent=parent;
   }finally{common.delete();}
  }
  const depth=index=>{let n=0;while(candidates[index].parent!==null){index=candidates[index].parent;if(++n>candidates.length)throw new Error('Cyclic shell containment.');}return n;};
  for(let i=0;i<candidates.length;i++)if(depth(i)%2===0){
   const maker=new oc.BRepBuilderAPI_MakeSolid(),owned=[];
   try{
    const outer=shellsOf(candidates[i].solid);owned.push(...outer);outer.forEach(shell=>maker.Add(shell.wrapped));
    for(let j=0;j<candidates.length;j++)if(candidates[j].parent===i){
     const inner=shellsOf(candidates[j].solid);owned.push(...inner);
     for(const shell of inner){const reversed=shell.wrapped.Reversed(),typed=oc.TopoDS.Shell(reversed);try{maker.Add(typed);}finally{typed.delete();reversed.delete();}}
    }
    const result=cast(maker.Solid());if(!validity(result)){result.delete();throw new Error('The repaired shell assembly does not form a valid solid.');}parts.push(result);
   }finally{free(owned);maker.delete();}
  }
  const faces=sewn.faces;try{for(const face of faces)if(!usedFaces.has(face.hashCode))parts.push(face.clone());}finally{free(faces);}
  if(!parts.length)throw new Error('No surfaces remain after sewing.');
  return {shape:parts.length===1?parts.pop():makeCompound(parts.splice(0)),diagnostics};
 }catch(error){free(parts);throw error;}
 finally{free(shells);free(candidates.map(c=>c.solid));}
}
export function validateImported(serialized,{tolerance=1e-6,repair=false,level='basic'}={}){
 if(typeof serialized!=='string'||!serialized.length||serialized.length>100000000)throw new Error('Choose valid serialized imported geometry.');
 if(!Number.isFinite(tolerance)||tolerance<1e-7||tolerance>1000)throw new Error('Tolerance must be between0.0000001 and1000 mm.');
 const source=deserializeShape(serialized);let result=null,sewer=null;const fixed=[];
 try{
  const before=importedSummary(source,{tolerance,level});
  if(!repair)return {before,after:before,serialized,changed:false,diagnostics:[]};
  if(before.solids&&before.valid)return {before,after:before,serialized,changed:false,diagnostics:[]};
  const oc=getOC(),faces=source.faces;
  try{for(const face of faces){
   if(validity(face)){fixed.push(face.clone());continue;}
   const tool=new oc.ShapeFix_Face(face.wrapped);try{tool.SetPrecision(tolerance);tool.SetMaxTolerance(tolerance);tool.Perform();fixed.push(cast(tool.Face()));}finally{tool.delete();}
  }}finally{free(faces);}
  const compound=makeCompound(fixed.splice(0));
  try{sewer=sewing(compound,tolerance,true);const sewn=cast(sewer.SewedShape());try{const promoted=promoteSewnSurfaces(sewn,tolerance);result=promoted.shape;const after=importedSummary(result,{tolerance,level});return {before,after,serialized:result.serialize(),changed:true,diagnostics:promoted.diagnostics};}finally{sewn.delete();}}
  finally{compound.delete();}
 }finally{free(fixed);result?.delete();sewer?.delete();source.delete();}
}
