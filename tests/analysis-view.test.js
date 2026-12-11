import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as THREE from 'three';
import {createAnalysisView} from '../src/analysis-view.js';
const cap={vertices:[0,0,5,10,0,5,10,10,5,0,10,5],normals:[0,0,1,0,0,1,0,0,1,0,0,1],triangles:[0,1,2,0,2,3],faces:[{body:'solid',planeIndex:0,start:0,count:2,area:100}]};
test('clipped model rays stop at exact caps while fully excluded bodies never offer old surfaces',()=>{
 const scene=new THREE.Scene(),material=new THREE.MeshBasicMaterial(),geometry=new THREE.BoxGeometry(10,10,10),model=new THREE.Mesh(geometry,material);
 model.position.set(5,5,5);scene.add(model);
 const view=createAnalysisView({scene,materials:[material]});
 view.update({section:{planes:[{origin:[0,0,5],normal:[0,0,1]}],caps:cap}});
 scene.updateMatrixWorld(true);
 const ray=new THREE.Raycaster(new THREE.Vector3(5,5,30),new THREE.Vector3(0,0,-1));
 const hit=view.nearest(ray,model);
 assert.equal(hit.object.userData.cap,true);assert.equal(hit.point.z,5);
 assert.equal(material.clippingPlanes.length,1);
 view.update({section:{planes:[{origin:[0,0,-2],normal:[0,0,1]}],caps:{...cap,triangles:[],faces:[]}}});
 scene.updateMatrixWorld(true);
 assert.equal(view.nearest(ray,model),null,'no invisible upper or lower face remains pickable');
 view.update();scene.updateMatrixWorld(true);
 assert.equal(view.nearest(ray,model).point.z,10);assert.deepEqual(material.clippingPlanes,[]);
 view.dispose();geometry.dispose();material.dispose();
});
test('analysis snap points disappear with clipping or removal and old display resources are disposed',()=>{
 const scene=new THREE.Scene(),view=createAnalysisView({scene,materials:[]});
 view.update({centers:[{id:'com',name:'Center of Mass',center:[2,3,4]}]});
 assert.equal(view.points()[0].analysis,'com');
 let disposed=0;view.layer.children[0].geometry.addEventListener('dispose',()=>disposed++);
 view.update({section:{planes:[{origin:[0,0,1],normal:[0,0,1]}],caps:{...cap,triangles:[],faces:[]}},centers:[{id:'com',center:[2,3,4]}]});
 assert.equal(disposed,1);assert.deepEqual(view.points(),[]);
 view.update();assert.deepEqual(view.points(),[]);view.dispose();
});

test('Advice Isolate hides other bodies from rays and snaps, then restores drawing and picking',()=>{
 const scene=new THREE.Scene(),material=new THREE.MeshBasicMaterial(),geometry=new THREE.BoxGeometry(10,10,10),model=new THREE.Mesh(geometry,material);
 model.position.set(5,5,15);scene.add(model);
 const p={body:'target',face:3,vertices:new Float32Array([0,0,5,10,0,5,10,10,5,0,10,5]),normals:new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1]),triangles:new Uint32Array([0,1,2,0,2,3]),valid:new Uint8Array([1,1,1,1]),thicknessValid:new Uint8Array([1,1,1,1]),thickness:new Float64Array([2,2,2,2])};
 const alert={id:'alert',type:'thickness',subtype:'tooThin',ref:{body:'target',face:3,sample:0},samples:[0,1,2,3]};
 const result={body:'target',packets:[p],alerts:[alert],sampling:{minimumThickness:2,maximumThickness:2}};
 const review={result,tab:'thickness',selected:'alert',isolate:true,ignored:new Set(),filters:{tooThin:true},alertsOnly:true};
 const view=createAnalysisView({scene,materials:[material]});
 view.update({manufacturing:[{command:'designAdvice',params:{},result,review}],isolationFaces:[{body:'target',index:3},{body:'blocker',index:0}]});scene.updateMatrixWorld(true);
 const ray=new THREE.Raycaster(new THREE.Vector3(5,5,30),new THREE.Vector3(0,0,-1)),hit=view.nearest(ray,model);
 assert.equal(hit.point.z,5);assert.deepEqual(hit.analysisFace,{body:'target',index:3});
 assert.equal(view.bodyAllows('blocker'),false);assert.equal(view.allows([5,5,20],'blocker'),false);assert.equal(view.allows([5,5,5],'target'),true);
 assert.ok(view.covered().has('blocker|0'),'hidden original body is masked without removing its geometry');
 view.update();scene.updateMatrixWorld(true);assert.equal(view.nearest(ray,model).point.z,20);assert.equal(view.bodyAllows('blocker'),true);assert.equal(view.covered().size,0);
 view.dispose();geometry.dispose();material.dispose();
});

// Two boxes' caps on one plane, touching along x = 10: body 'speaker' and body 'box'.
const touching={vertices:[0,0,5,10,0,5,10,10,5,0,10,5,10,0,5,20,0,5,20,10,5,10,10,5],normals:Array(24).fill(0).map((_,i)=>i%3===2?1:0),triangles:[0,1,2,0,2,3,4,5,6,4,6,7],faces:[{body:'speaker',planeIndex:0,start:0,count:2,area:100},{body:'box',planeIndex:0,start:2,count:2,area:100}]};
const outlines=[{body:'speaker',planeIndex:0,points:[0,0,5,10,0,5,10,10,5,0,10,5,0,0,5]},{body:'box',planeIndex:0,points:[10,0,5,20,0,5]}];
test('touching parts\' caps are hatched by owner and their outlines are drawn before the caps, which leave those pixels alone',()=>{
 const scene=new THREE.Scene(),view=createAnalysisView({scene,materials:[]}),plane={origin:[0,0,5],normal:[0,0,1]};
 view.update({section:{planes:[plane],caps:touching,outlines,bodyStyles:new Map([['speaker',0],['box',1]])},styles:[{color:'#e7b76a',hatch:true}]});
 const capMesh=view.layer.children.find(c=>c.userData.cap),line=view.layer.children.find(c=>c.isLineSegments);
 assert.equal(capMesh.material.length,2,'one material per owner style, not per face');
 assert.deepEqual(capMesh.geometry.groups.map(g=>g.materialIndex),[0,1]);
 const [first,second]=capMesh.material;
 assert.notDeepEqual(first.userData.hatch.hatchDirection.value.toArray(),second.userData.hatch.hatchDirection.value.toArray(),'another hatch angle');
 assert.ok(second.color.r<first.color.r,'and a shade of the same section colour');
 assert.equal(first.color.getHexString(),'e7b76a','the first owner keeps the chosen colour');
 assert.deepEqual(view.capLook(),{styles:{speaker:0,box:1},outlines:5,filled:[]},'four edges of one outline and one of the other, as segments');
 assert.equal(view.layer.children.filter(c=>c.isLine).length,1,'all outlines in one draw');
 assert.ok(line.renderOrder>0&&line.renderOrder<capMesh.renderOrder,'after the model, before the caps');
 assert.equal(line.material.depthTest,true,'geometry in front still hides an outline');
 assert.equal(line.material.stencilZPass,THREE.ReplaceStencilOp);
 for(const m of capMesh.material){assert.equal(m.stencilFunc,THREE.NotEqualStencilFunc);assert.equal(m.stencilWriteMask,0);assert.equal(m.stencilFuncMask,line.material.stencilWriteMask);}
 // Without hatching the owners still differ by shade; with no owner styles every cap is the plain style.
 view.update({section:{planes:[plane],caps:touching,outlines,bodyStyles:new Map([['speaker',0],['box',1]])},styles:[{color:'#e7b76a',hatch:false}]});
 assert.equal(view.layer.children.find(c=>c.userData.cap).material.length,2);
 view.update({section:{planes:[plane],caps:touching,outlines},styles:[{}]});
 assert.equal(view.layer.children.find(c=>c.userData.cap).material.length,1);
 assert.deepEqual(view.capLook().styles,{speaker:0,box:0});
 view.update();assert.deepEqual(view.capLook(),{styles:{},outlines:0,filled:[]});assert.equal(view.layer.children.length,0);
 view.dispose();
});
test('a body whose exact cap could not be made is filled from the displayed model beside the exact caps of the others',()=>{
 const scene=new THREE.Scene(),geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(27),3));geometry.setIndex([0,1,2,3,4,5,6,7,8]);
 const faces=[{body:'speaker',start:0,count:1},{body:'box',start:1,count:1},{body:'unsound',start:2,count:1}];
 let shown=geometry;
 const view=createAnalysisView({scene,materials:[],model:()=>({geometry:shown,faces,bodies:[{id:'speaker'},{id:'box'},{id:'unsound'}]})});
 const inexact=[{body:'unsound',planeIndex:0,reason:'part of its cut is missing',sound:false}];
 view.update({section:{planes:[{origin:[0,0,5],normal:[0,0,1]}],caps:touching,outlines,inexact},styles:[{}]});
 assert.equal(view.provisional(),false,'the exact caps are shown');
 assert.deepEqual(view.capLook().filled,['unsound']);
 assert.ok(view.layer.children.some(c=>c.userData.cap),'the exact caps of the other bodies');
 const fill=()=>view.layer.children.find(c=>c.userData.sharedGeometry);
 assert.deepEqual([...fill().geometry.index.array],[6,7,8],'only the unsound body is filled from the mesh');
 assert.equal(view.capLook().outlines,5,'the exact caps keep their outlines');
 // A new displayed model is filled again, as a provisional cut is.
 const next=geometry.clone();shown=next;view.modelChanged();
 assert.equal(fill().geometry.getAttribute('position'),next.getAttribute('position'));
 // An answer with every cap exact fills nothing.
 view.update({section:{planes:[{origin:[0,0,5],normal:[0,0,1]}],caps:touching,outlines,inexact:[]},styles:[{}]});
 assert.deepEqual(view.capLook().filled,[]);assert.equal(fill(),undefined);
 view.dispose();geometry.dispose();next.dispose();
});
test('a provisional cut shows no outlines; with no body list it fills every solid body the viewport draws, never a surface',()=>{
 const scene=new THREE.Scene(),geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(new Float32Array(27),3));geometry.setIndex([0,1,2,3,4,5,6,7,8]);
 const faces=[{body:'moved',start:0,count:1},{body:'copy',start:1,count:1},{body:'sheet',start:2,count:1}];
 const bodies=[{id:'moved'},{id:'copy'},{id:'sheet',kind:'surface'}];
 const view=createAnalysisView({scene,materials:[],model:()=>({geometry,faces,bodies})});
 view.update({section:{planes:[{origin:[0,0,0],normal:[0,0,1]}],caps:null,outlines,bodies:null},styles:[{}]});
 assert.equal(view.provisional(),true);assert.equal(view.capLook().outlines,0);
 const fill=view.layer.children.find(c=>c.userData.sharedGeometry);
 assert.deepEqual([...fill.geometry.index.array],[0,1,2,3,4,5],'the moved body and its copy, not the surface');
 view.dispose();geometry.dispose();
});
