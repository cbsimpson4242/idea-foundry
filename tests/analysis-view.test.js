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
