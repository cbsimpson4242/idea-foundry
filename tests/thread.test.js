import assert from 'node:assert/strict';
import {before,test} from 'node:test';
import {initializeKernel,evaluateDocument,createDocumentEvaluator} from '../src/kernel.js';
import {resolveFeatures,describeFeature,featureName} from '../src/document.js';
import {defaultThread,validateThread,compatibleThread,threadDefinition,threadSupportFaces} from '../src/thread.js';
import {deletionImpact,timelinePlan} from '../src/timeline.js';
import {createEditor} from '../src/editor.js';
import {filterMeshBodies} from '../src/display-mesh.js';

before(async()=>{await initializeKernel();});
const cylinder=(rest={})=>({id:'f1',type:'cylinder',operation:'new',placement:{origin:'XY'},u:0,v:0,diameter:6,height:4,...rest});
const run=features=>evaluateDocument(resolveFeatures(features));
function threadFor(features,options={},internal=false){
 const mesh=run(features),wall=mesh.faces.find(f=>f.cylinder?.internal===internal);
 assert.ok(wall,'an exact cylindrical support');
 return {...defaultThread(wall.cylinder),id:'f'+(features.length+1),faces:[{body:wall.body,center:wall.center}],...options};
}
const near=(a,b,tol=1e-5)=>assert.ok(Math.abs(a-b)<tol, a+' vs '+b);

test('catalog defaults, complete cylinder detection and reference validation',()=>{
 const c=cylinder(),mesh=run([c]),wall=mesh.faces.find(f=>f.cylinder);
 assert.equal(wall.cylinder.internal,false);near(wall.cylinder.radius,3);near(wall.cylinder.length,4);
 const f=threadFor([c]);assert.equal(f.designation,'M6 × 1');assert.equal(f.class,'6g');
 validateThread(f);assert.match(describeFeature(f),/Cosmetic/);assert.equal(featureName([c,f],f.id),'Thread 1');
 assert.throws(()=>validateThread({...f,faces:[]}),/Select/);
 assert.throws(()=>validateThread({...f,faces:[f.faces[0],f.faces[0]]}),/once/);
 assert.throws(()=>validateThread({...f,offset:NaN}),/Offset/);
 assert.throws(()=>compatibleThread(wall.cylinder,{...f,fullLength:false,offset:3,length:2}),/exceed/);
 assert.equal(compatibleThread(wall.cylinder,{...f,modeled:true,size:'8 mm',designation:'M8 × 1.25'}).resizeDiameter,7.972);
 assert.throws(()=>compatibleThread(wall.cylinder,{...f,class:'6H'}),/class/);
});

test('cosmetic thread preserves volume, persists as JSON, moves, patterns and hides with its body',()=>{
 const c=cylinder(),f=threadFor([c]),base=run([c]),mesh=run(JSON.parse(JSON.stringify([c,f])));
 near(mesh.volume,base.volume);assert.equal(mesh.cosmeticThreads.length,1);assert.ok(mesh.cosmeticThreads[0].segments.length>100);
 const move={id:'f3',type:'move',bodies:['f1'],r:[90,0,0],t:[10,0,0],pivot:[0,0,0]};
 const moved=run([c,f,move]);near(moved.cosmeticThreads[0].segments[0],mesh.cosmeticThreads[0].segments[0]+10);
 const box={id:'f9',type:'box',operation:'new',placement:{origin:'XY'},u:20,v:20,length:2,width:2,height:2};
 assert.equal(filterMeshBodies(run([c,f,box]),new Set(['f1'])).cosmeticThreads.length,0);
 const pattern={id:'f3',type:'pattern',kind:'rectangular',objectType:'bodies',objects:['f1'],compute:'identical',suppressed:[],directions:[{reference:{origin:'X'},count:2,spacing:12,distribution:'one-direction'}]};
 const copied=run([c,f,pattern]);assert.equal(copied.cosmeticThreads.length,2);
 near(copied.cosmeticThreads[1].segments[0]-copied.cosmeticThreads[0].segments[0],12);
});

test('modeled external partial thread is a valid cut confined to requested offset and length, either hand/end',()=>{
 const c=cylinder();
 for(const direction of ['right','left']){
  const f=threadFor([c],{modeled:true,fullLength:false,offset:1,length:2,direction});
  const mesh=run([c,f]);
  assert.ok(mesh.volume<run([c]).volume-2);
  assert.equal(mesh.bodies.length,1);assert.equal(mesh.cosmeticThreads.length,0);
  const threadFaces=mesh.faces.filter(face=>face.surface==='BSPLINE_SURFACE');
  assert.ok(threadFaces.length>0);
  for(const face of threadFaces){assert.ok(face.bounds.min[2]>=1-1e-4);assert.ok(face.bounds.max[2]<=3+1e-4);}
  const reverse=run([c,{...f,offset:.5,reversed:true}]);
  assert.ok(reverse.volume>0);
  for(const face of reverse.faces.filter(face=>face.surface==='BSPLINE_SURFACE')){assert.ok(face.bounds.min[2]>=1.5-1e-4);assert.ok(face.bounds.max[2]<=3.5+1e-4);}
 }
});

test('internal tap bore and arbitrary moved shaft use the same exact thread feature',()=>{
 const stock={id:'f1',type:'box',operation:'new',placement:{origin:'XY'},u:-6,v:-6,length:12,width:12,height:4};
 const bore=cylinder({id:'f2',diameter:5,operation:'cut'});
 const f=threadFor([stock,bore],{modeled:true},true);
 assert.equal(f.designation,'M6 × 1');assert.equal(f.class,'6H');
 const threaded=run([stock,bore,f]);assert.ok(threaded.volume<run([stock,bore]).volume-1);
 const c=cylinder(),move={id:'f2',type:'move',bodies:['f1'],r:[37,23,11],t:[13,-4,7],pivot:[0,0,0]};
 const t=threadFor([c,move],{modeled:true,fullLength:false,offset:.5,length:2});
 const mesh=run([c,move,t]);assert.equal(mesh.bodies.length,1);assert.ok(mesh.volume<run([c,move]).volume);
});

test('one feature can thread multiple bodies and stale references fail atomically',()=>{
 const a=cylinder(),b=cylinder({id:'f2',u:12}),base=run([a,b]);
 const faces=base.faces.filter(f=>f.cylinder).map(f=>({body:f.body,center:f.center}));
 const f={...threadFor([a,b]),faces,modeled:true};
 const mesh=run([a,b,f]);assert.equal(mesh.bodies.length,2);assert.ok(mesh.volume<base.volume-4);
 assert.throws(()=>run([a,b,{...f,faces:[faces[0],{body:'f2',center:[0,0,999]}]}]),/no longer exists/);
 near(run([a,b]).volume,base.volume);
 const planar=base.faces.find(f=>f.plane);
 assert.throws(()=>run([a,b,{...f,faces:[{body:planar.body,center:planar.center}]}]),/cylindrical/);
});

test('real editor preview, accept, edit, cancel, suppression and undo/redo retain thread history',async()=>{
 const evaluator=createDocumentEvaluator();
 const editor=createEditor({evaluate:fs=>evaluator.evaluate(fs)});
 try{
  const c=cylinder();editor.begin(c);await editor.apply({...c,id:editor.state.draft.id});
  const f=threadFor(editor.state.features);
  editor.begin(f);const candidate={...f,id:editor.state.draft.id};
  assert.equal(await editor.preview(candidate),true);assert.equal(editor.state.features.length,1);
  assert.equal(await editor.apply(candidate),true);
  assert.equal(editor.state.features.length,2);assert.equal(editor.state.mesh.cosmeticThreads.length,1);
  assert.equal(await editor.undo(),true);assert.equal(editor.state.mesh.cosmeticThreads.length,0);
  await editor.redo();assert.equal(editor.state.mesh.cosmeticThreads.length,1);
  editor.begin(null,1);const modeled={...editor.state.draft,modeled:true};
  assert.equal(await editor.preview(modeled),true);assert.ok(editor.state.previewMesh.volume<editor.state.mesh.volume);
  editor.cancel();assert.equal(editor.state.features[1].modeled,false);
  const saved=JSON.parse(JSON.stringify(editor.state.features));assert.equal(run(saved).cosmeticThreads.length,1);
  assert.equal(timelinePlan([saved[0],{...saved[1],timelineSuppressed:true}],2).states[1].status,'suppressed');
  assert.equal(deletionImpact(saved,0).dependents[0].feature.type,'thread');
 }finally{evaluator.dispose();}
});


test('drawn 44.721 mm shaft suggests M45 and visibly models full-length threads in an arbitrary orientation',()=>{
 const c=cylinder({diameter:44.72135955,height:25,placement:{origin:'XZ'}});
 const f=threadFor([c],{modeled:true});
 assert.equal(f.designation,'M45 × 4.5');
 const mesh=run([c,f]),base=run([c]);
 assert.equal(mesh.bodies.length,1);
 assert.ok(mesh.faces.some(face=>face.surface==='BSPLINE_SURFACE'));
 assert.ok(Math.abs(mesh.volume-base.volume)>100);
 // The selected nominal major radius, rather than the drawn radius, sets the final envelope.
 assert.ok(Math.max(...Array.from(mesh.vertices).filter((v,i)=>i%3===0))>22.3);
});

test('changing selected size resizes the modeled region, without silently leaving a smooth shaft',()=>{
 const c=cylinder({diameter:10,height:6});
 for(const size of ['3 mm','12 mm']){
  const f=threadFor([c],{modeled:true,size,designation:size==='3 mm'?'M3 × 0.5':'M12 × 1.75',fullLength:false,offset:1,length:4});
  const mesh=run([c,f]);
  assert.equal(mesh.bodies.length,1);
  assert.ok(mesh.faces.some(face=>face.surface==='BSPLINE_SURFACE'));
  // End shoulders still have the original diameter.
  assert.ok(mesh.faces.some(face=>face.surface==='PLANE'&&face.bounds.max[2]<1e-5));
  const cosmetic=run([c,{...f,modeled:false}]);near(cosmetic.volume,run([c]).volume);
 }
});

test('internal modeled threads resize either a too-small or too-large bore to selected tap size',()=>{
 const stock={id:'f1',type:'box',operation:'new',placement:{origin:'XY'},u:-8,v:-8,length:16,width:16,height:4};
 for(const diameter of [4,7]){
  const bore=cylinder({id:'f2',diameter,operation:'cut'});
  const f=threadFor([stock,bore],{modeled:true,size:'6 mm',designation:'M6 × 1',class:'6H'},true);
  const mesh=run([stock,bore,f]);assert.equal(mesh.bodies.length,1);assert.ok(mesh.faces.some(face=>face.surface==='BSPLINE_SURFACE'));
 }
});


test('editing a thread resolves the correct annular nut face when inner and outer centers coincide',()=>{
 const stock=cylinder({diameter:12,height:4}),hole=cylinder({id:'f2',diameter:5,operation:'cut'});
 const mesh=run([stock,hole]),face=mesh.faces.find(f=>f.cylinder?.internal);
 assert.ok(face);
 const f={...defaultThread(face.cylinder),id:'f3',faces:[{body:face.body,center:face.center}]};
 const selected=threadSupportFaces(f,mesh);
 assert.equal(selected.length,1);assert.equal(selected[0].cylinder.internal,true);
 near(selected[0].cylinder.radius,2.5);
 const external=threadSupportFaces({...f,class:'6g'},mesh);
 assert.equal(external.length,1);near(external[0].cylinder.radius,6);
});


// The user's confirmed case: a drawn Ø10 × 25 mm XZ cylinder with M10 × 1.5. The same feature must
// remain a smooth cylinder when cosmetic and become physically grooved when modeled.
// The assertions use basic geometry (envelope bounds, vertex radii), not the profile formula.
function radialSamples(mesh,{from=2,to=23,wedge=null}={}){
 const v=mesh.vertices,min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let i=0;i<v.length;i++){min[i%3]=Math.min(min[i%3],v[i]);max[i%3]=Math.max(max[i%3],v[i]);}
 const extent=min.map((m,i)=>max[i]-m),axis=extent.findIndex(e=>Math.abs(e-25)<1e-4);
 assert.ok(axis>=0,'the 25 mm axis is found from the mesh extents');
 const [a,b]=[0,1,2].filter(i=>i!==axis),out=[];
 for(let i=0;i<v.length;i+=3){
  const z=v[i+axis]-min[axis],r=Math.hypot(v[i+a],v[i+b]);
  if(z<from||z>to||r<3)continue;
  if(wedge!==null&&Math.abs(Math.atan2(v[i+b],v[i+a]))>wedge)continue;
  out.push({z,r});
 }
 return out;
}
test('confirmed Ø10×25 XZ M10×1.5: cosmetic is the exact smooth cylinder, modeled has a physically varying radius',()=>{
 const c=cylinder({diameter:10,height:25,placement:{origin:'XZ'}});
 const base=run([c]),f=threadFor([c]);
 assert.equal(f.designation,'M10 × 1.5');assert.equal(f.modeled,false,'the pure API default is unchanged; the UI chooses Modeled');
 const cosmetic=run([c,{...f,modeled:false}]),modeled=run([c,{...f,modeled:true}]);
 // Cosmetic: identical solid and a continuous silhouette (every side vertex on the drawn radius).
 assert.equal(cosmetic.volume,base.volume);
 assert.equal(cosmetic.cosmeticThreads.length,1);assert.ok(cosmetic.cosmeticThreads[0].segments.length>0);
 for(const {r} of radialSamples(cosmetic))near(r,5,1e-5);
 // Modeled: no cosmetic overlay, a smaller solid bounded by the minor and drawn cylinders.
 assert.equal(modeled.cosmeticThreads.length,0);assert.equal(modeled.bodies.length,1);
 assert.ok(modeled.volume<base.volume-100,'grooves remove material');
 assert.ok(modeled.volume>Math.PI*4**2*25,'but not more than an M10 root (≥ Ø8) would');
 assert.ok(modeled.triangles.length>base.triangles.length*10,'helical flanks add real surface');
 const side=radialSamples(modeled,{wedge:.5});
 assert.ok(side.length>50,'enough side vertices on one azimuth: '+side.length);
 const radii=side.map(s=>s.r),shallow=Math.min(...radii),crest=Math.max(...radii);
 // Along a fixed azimuth the radius oscillates between crest and root (depth is < 0.62 × pitch).
 assert.ok(crest>4.9&&crest<=5+1e-6,'crest near the drawn major radius: '+crest);
 assert.ok(crest-shallow>0.5&&crest-shallow<1,'root is ~0.9 mm deeper at the same azimuth: '+(crest-shallow));
 // The oscillation repeats along the axis, so it is a thread and not one cut ring.
 const crossings=side.sort((x,y)=>x.z-y.z).filter((s,i,all)=>i&&(all[i-1].r-4.5)*(s.r-4.5)<0).length;
 assert.ok(crossings>=8,'radius crosses the mid-depth repeatedly along 21 mm of 1.5 mm pitch: '+crossings);
});
