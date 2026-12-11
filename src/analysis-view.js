import * as THREE from 'three';
import {manufacturingObjects} from './manufacturing-display.js';
import {surfaceObjects,disposeSurfaceEnvironments} from './surface-display.js';
import { pointSurvives } from './analysis-geometry.js';
import { bodyTriangles, SECTION_CAP_STYLES } from './section-rules.js';
// `model()` is the displayed model ({ geometry, faces }): a section whose exact caps are still being computed (section.caps null)
// is filled from it on the GPU (stencil caps), so the cut is drawn in the same frame as the new plane.
// The stencil bit the exact caps' outlines claim: they are drawn before the caps, depth-tested against the model only, and the
// caps leave their pixels alone. A line lying on its own cap then never fights the cap for depth (it would lose, the caps being
// pulled forward to win over model faces on the plane), yet stays hidden behind any model geometry in front of it.
const OUTLINE_BIT=0x80;
export function createAnalysisView({scene,materials,model=()=>null}) {
  const layer=new THREE.Group(); layer.name='analysis-display'; scene.add(layer);
  let planes=[], caps=[], points=[], covered=new Set(),isolation=null,isolatedMeshes=[],shown=undefined,provisional=false,planesKey='',capLook={styles:{},outlines:0};
  // The shown solid bodies' triangles over the model's own position buffer (never copied): rebuilt only for another model or
  // other bodies. Retiring it removes only its own index buffer, never the model's positions.
  let fill={geometry:null,key:'',shared:null};
  const retireFill=()=>{if(fill.shared){fill.shared.deleteAttribute('position');fill.shared.dispose();}fill={geometry:null,key:'',shared:null};};
  // The section's materials are kept from one update to the next (a moving plane updates them every frame): a disposed
  // material frees its shader program, and linking a new one costs far more than drawing the frame.
  const pool=new Map();
  const pooled=(key,make)=>{let m=pool.get(key);if(!m){m=make();m.userData.pooled=true;pool.set(key,m);}return m;};
  const dispose=()=>{for(const child of [...layer.children]){layer.remove(child);if(!child.userData.sharedGeometry)child.geometry?.dispose();for(const material of Array.isArray(child.material)?child.material:[child.material])if(!material?.userData.pooled)material?.dispose();}caps=[];points=[];isolatedMeshes=[];};
  const meshGeometry=m=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(m.vertices,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(m.normals,3));g.setIndex(new THREE.Uint32BufferAttribute(m.triangles,1));g.computeBoundingSphere();return g;};
  const clip=()=>planes.map(p=>new THREE.Plane(new THREE.Vector3(...p.normal).negate(),new THREE.Vector3(...p.normal).dot(new THREE.Vector3(...p.origin))));
  // The section's look: its colour, and the hatch drawn in world space across the plane (exact and provisional caps alike).
  // `key` names the material's use (exact caps or a provisional square, and its plane's place in the list). `look` is the cap
  // owner's style (section-rules.js SECTION_CAP_STYLES): the hatch angle in the plane and a shade of the section colour; the
  // first style is the plain 45° hatch the provisional fill uses too.
  const capMaterial=(key,style,p,look=SECTION_CAP_STYLES[0])=>{
    const hatch=style.hatch!==false;
    const m=pooled(key+(hatch?':hatch':''),()=>{
      const m=new THREE.MeshStandardMaterial({side:THREE.DoubleSide,roughness:.9,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2});
      const hatchDirection={value:new THREE.Vector3()};m.userData.hatch={hatchDirection};
      if(hatch) m.onBeforeCompile=shader=>{
        shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 capWorld;').replace('#include <begin_vertex>','#include <begin_vertex>\ncapWorld=(modelMatrix*vec4(position,1.0)).xyz;');
        shader.uniforms.hatchDirection=hatchDirection;
        shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 capWorld; uniform vec3 hatchDirection;').replace('#include <color_fragment>','#include <color_fragment>\nfloat hatchCoord=dot(capWorld,hatchDirection); float hatchWidth=max(fwidth(hatchCoord),0.015); float stripe=1.0-smoothstep(0.06,0.06+hatchWidth,abs(fract(hatchCoord)-0.5)); diffuseColor.rgb*=1.0-0.45*stripe;');
      };
      return m;
    });
    m.color.set(style.color??'#e7b76a').multiplyScalar(look.shade);
    // Stripes run at `angle` in the plane's own (u, v) axes, one every √2 mm across them.
    const n=new THREE.Vector3(...p.normal),axis=Math.abs(n.z)<.9?new THREE.Vector3(0,0,1):new THREE.Vector3(0,1,0),u=axis.cross(n).normalize(),v=n.clone().cross(u);
    const t=look.angle*Math.PI/180;
    m.userData.hatch.hatchDirection.value.copy(u.multiplyScalar(Math.cos(t))).addScaledVector(v,Math.sin(t)).multiplyScalar(Math.SQRT1_2);
    return m;
  };
  // Stencil caps (the Three.js clipping-stencil technique): per plane, the shown bodies clipped by that plane alone count their
  // back faces up and front faces down in the stencil buffer, so a pixel is nonzero exactly where the plane passes through
  // material; a square on the plane, clipped by the other planes and depth-tested against the model, is drawn there in the
  // section's look, then the stencil is cleared for the next plane. Display only: nothing here is picked or measured.
  // `only` (bodies whose exact cap could not be made, solid-analysis.js `inexact`) fills just those, beside the exact caps of the rest.
  function provisionalCaps(section,styles,only=null){
    const source=model();
    if(!source?.geometry?.index||!source.faces?.length)return;
    // No body list (a section shown while a draft is open): every solid body the viewport draws, new and copied ones included.
    const bodies=only??section.bodies??(source.bodies?source.bodies.filter(b=>b.kind!=='surface').map(b=>b.id):[...new Set(source.faces.map(f=>f.body))]),key=bodies.join('\n');
    if(fill.geometry!==source.geometry||fill.key!==key){
      retireFill();
      const shared=new THREE.BufferGeometry();
      shared.setAttribute('position',source.geometry.getAttribute('position'));
      shared.setIndex(new THREE.Uint32BufferAttribute(bodyTriangles(source.geometry.index.array,source.faces,bodies),1));
      fill={geometry:source.geometry,key,shared};
    }
    if(!fill.shared.index.count)return;
    if(!source.geometry.boundingSphere)source.geometry.computeBoundingSphere();
    const sphere=source.geometry.boundingSphere,clips=clip();
    section.planes.forEach((p,i)=>{
      const order=-1000+i*3,own=[clips[i]],others=clips.filter((_,j)=>j!==i);
      for(const [side,op] of [[THREE.BackSide,THREE.IncrementWrapStencilOp],[THREE.FrontSide,THREE.DecrementWrapStencilOp]]){
        const m=pooled('count:'+i+':'+side,()=>new THREE.MeshBasicMaterial({side,colorWrite:false,depthWrite:false,depthTest:false,stencilWrite:true,stencilFunc:THREE.AlwaysStencilFunc,stencilFail:op,stencilZFail:op,stencilZPass:op}));
        m.clippingPlanes=own;
        const mesh=new THREE.Mesh(fill.shared,m);mesh.renderOrder=order;mesh.frustumCulled=false;mesh.raycast=()=>{};mesh.userData.sharedGeometry=true;layer.add(mesh);
      }
      const n=new THREE.Vector3(...p.normal),origin=new THREE.Vector3(...p.origin),center=sphere.center.clone().sub(n.clone().multiplyScalar(sphere.center.clone().sub(origin).dot(n)));
      const axis=Math.abs(n.z)<.9?new THREE.Vector3(0,0,1):new THREE.Vector3(0,1,0),u=axis.cross(n).normalize(),v=n.clone().cross(u),half=sphere.radius*1.05+1;
      const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>center.clone().addScaledVector(u,a*half).addScaledVector(v,b*half));
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.Float32BufferAttribute(corners.flatMap(c=>c.toArray()),3));
      g.setAttribute('normal',new THREE.Float32BufferAttribute(corners.flatMap(()=>n.toArray()),3));
      g.setIndex([0,1,2,0,2,3]);
      const m=capMaterial('fill:'+i,styles[i]??{},p);
      Object.assign(m,{clippingPlanes:others,stencilWrite:true,stencilRef:0,stencilFunc:THREE.NotEqualStencilFunc,stencilFail:THREE.ReplaceStencilOp,stencilZFail:THREE.ReplaceStencilOp,stencilZPass:THREE.ReplaceStencilOp});
      const quad=new THREE.Mesh(g,m);quad.renderOrder=order+2;quad.frustumCulled=false;quad.raycast=()=>{};quad.userData.provisionalCap=true;
      quad.onAfterRender=renderer=>renderer.clearStencil();
      layer.add(quad);
    });
  }
  // What was last shown is kept, so a new displayed model can be filled again (modelChanged).
  function update(value={}){shown=value;show(value);}
  function show({section=null,styles=[],centers=[],overlaps=[],surface={},manufacturing=[],isolationFaces=[],stacks=[]}) {
    dispose(); planes=section?.planes??[];provisional=Boolean(section&&!section.caps);capLook={styles:{},outlines:0,filled:[]};
    // Bodies the exact section could not cap exactly are filled on the GPU from the model drawn instead (never left uncut).
    const filled=section?.caps?[...new Set((section.inexact??[]).map(i=>i.body))]:[];capLook.filled=filled;
    planesKey=planes.map(p=>[...p.origin,...p.normal].map(x=>Math.round(x*1e4)/1e4).join(',')).join(';')+(provisional?' provisional':'');
    isolation=manufacturing.find(i=>i.command==='designAdvice'&&i.review?.isolate&&i.review.selected)??null;
    if(isolation){manufacturing=[isolation];surface={};centers=[];overlaps=[];}
    for(const material of materials){material.clippingPlanes=clip();material.needsUpdate=true;}
    if(!isolation&&provisional)provisionalCaps(section,styles);
    else if(!isolation&&filled.length)provisionalCaps(section,styles,filled);
    if(!isolation&&section?.caps?.triangles.length) {
      const geometry=meshGeometry(section.caps); geometry.clearGroups();
      // Caps are already exactly clipped by OCCT. Applying shader planes again introduces cracks.
      // One material per plane and owner style (bodyStyles: body -> style, solid-analysis-ui.js), shared by every face drawn so.
      const slots=new Map(),capMaterials=[];
      for(const face of section.caps.faces){
        const look=section.bodyStyles?.get(face.body)??0,slot=face.planeIndex+':'+look;
        if(!slots.has(slot)){
          slots.set(slot,capMaterials.length);
          const m=capMaterial('cap:'+slot,styles[face.planeIndex]??{},section.planes[face.planeIndex],SECTION_CAP_STYLES[look]??SECTION_CAP_STYLES[0]);
          Object.assign(m,{stencilWrite:true,stencilRef:OUTLINE_BIT,stencilFuncMask:OUTLINE_BIT,stencilWriteMask:0,stencilFunc:THREE.NotEqualStencilFunc,stencilFail:THREE.KeepStencilOp,stencilZFail:THREE.KeepStencilOp,stencilZPass:THREE.KeepStencilOp});
          capMaterials.push(m);
        }
        geometry.addGroup(face.start*3,face.count*3,slots.get(slot));
        capLook.styles[face.body]=look;
      }
      const mesh=new THREE.Mesh(geometry,capMaterials);mesh.userData.cap=true;mesh.renderOrder=2;
      mesh.userData.faces=section.caps.faces;layer.add(mesh);caps.push(mesh);
    }
    // Every cap edge (where two parts' caps meet, too) as one set of dark segments, drawn after the model and before the caps.
    const segments=[];
    for(const outline of isolation?[]:section?.caps?section.outlines??[]:[]){
      const p=outline.points;
      for(let i=0;i+5<p.length;i+=3)segments.push(p[i],p[i+1],p[i+2],p[i+3],p[i+4],p[i+5]);
    }
    if(segments.length){
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(segments,3));
      const m=pooled('outline',()=>new THREE.LineBasicMaterial({color:0x17110b,depthTest:true,depthWrite:true,stencilWrite:true,stencilRef:OUTLINE_BIT,stencilWriteMask:OUTLINE_BIT,stencilFunc:THREE.AlwaysStencilFunc,stencilFail:THREE.KeepStencilOp,stencilZFail:THREE.KeepStencilOp,stencilZPass:THREE.ReplaceStencilOp}));
      const line=new THREE.LineSegments(g,m);line.raycast=()=>{};line.renderOrder=1;line.frustumCulled=false;layer.add(line);
      capLook.outlines=segments.length/6;
    }
    const manufacturingSkin=manufacturingObjects({items:manufacturing,clippingPlanes:clip()});
    const skin=surfaceObjects({...surface,packets:(surface.packets??[]).filter(p=>!manufacturingSkin.covered.has(p.body+'|'+p.face)),clippingPlanes:clip()});covered=new Set([...skin.covered,...manufacturingSkin.covered]);if(isolation)for(const f of isolationFaces)covered.add(f.body+'|'+f.index);
    for(const object of [...skin.objects,...manufacturingSkin.objects]){layer.add(object);if(object.userData.analysisFace){object.geometry.computeBoundingBox();isolatedMeshes.push(object);}}
    for(const item of overlaps) {
      if(!item.mesh)continue;
      const mesh=new THREE.Mesh(meshGeometry(item.mesh),new THREE.MeshBasicMaterial({color:0xff4a35,transparent:true,opacity:.85,side:THREE.DoubleSide,clippingPlanes:clip(),polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-3}));
      mesh.raycast=()=>{};layer.add(mesh);
    }
    // Fastener stacks: one axis line per bolt, coloured by what the exact analysis found.
    const STACK_COLORS={ok:0x3fbf5f,issues:0xff5544,unclassified:0xe0b040};
    for(const stack of isolation?[]:stacks) {
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(stack.points,3));
      const line=new THREE.Line(g,new THREE.LineBasicMaterial({color:STACK_COLORS[stack.status]??0xe0b040,depthTest:false,depthWrite:false}));
      line.renderOrder=10;line.raycast=()=>{};line.userData.stack=stack.id;layer.add(line);
    }
    for(const item of centers) {
      if(!pointSurvives(item.center,planes))continue;
      points.push({point:item.center,analysis:item.id,label:item.name,analysisPoint:true});
      const size=item.size??1,positions=[];
      for(let axis=0;axis<3;axis++){const a=[...item.center],b=[...item.center];a[axis]-=size;b[axis]+=size;positions.push(...a,...b);}
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      const glyph=new THREE.LineSegments(g,new THREE.LineBasicMaterial({color:0xffdf66,depthTest:false,depthWrite:false}));glyph.renderOrder=10;glyph.raycast=()=>{};layer.add(glyph);
    }
  }
  function allows(p,body){
    if(!pointSurvives(p,planes))return false;
    if(!isolation)return true;
    if(body&&body!==isolation.result.body)return false;
    const at=new THREE.Vector3(...p),closest=new THREE.Vector3(),triangle=new THREE.Triangle(),margin=.15;
    for(const mesh of isolatedMeshes){
      if(!mesh.geometry.boundingBox.clone().expandByScalar(margin).containsPoint(at))continue;
      const positions=mesh.geometry.getAttribute('position'),ids=mesh.geometry.index.array;
      for(let i=0;i<ids.length;i+=3){
        triangle.a.fromBufferAttribute(positions,ids[i]);triangle.b.fromBufferAttribute(positions,ids[i+1]);triangle.c.fromBufferAttribute(positions,ids[i+2]);
        if(triangle.closestPointToPoint(at,closest).distanceToSquared(at)<=margin*margin)return true;
      }
    }
    return false;
  }
  // quiet(): no caps, section planes or isolation change what a ray meets, so the viewport may pick through its screen index.
  // A new displayed model while a provisional cut (or a body filled in place of its exact cap) is shown: fill it from the new model.
  const modelChanged=()=>{if(provisional||capLook.filled?.length)update(shown);else retireFill();};
  return {layer,update,modelChanged,provisional:()=>provisional,capLook:()=>capLook,planesKey:()=>planesKey,isolated:()=>Boolean(isolation),quiet:()=>!planes.length&&!caps.length&&!isolation,bodyAllows:body=>!isolation||body===isolation.result.body,covered:()=>covered,points:()=>points,planes:()=>planes,allows,nearest(raycaster,model){
    if(isolation){const hits=isolatedMeshes.flatMap(mesh=>raycaster.intersectObject(mesh)).filter(h=>pointSurvives(h.point.toArray(),planes)).sort((a,b)=>a.distance-b.distance);return hits[0]?{...hits[0],analysisFace:hits[0].object.userData.analysisFace}:null;}
    const original=raycaster.intersectObject(model).filter(h=>pointSurvives(h.point.toArray(),planes));
    const hits=[...original,...caps.flatMap(mesh=>raycaster.intersectObject(mesh))].sort((a,b)=>a.distance-b.distance);
    return hits[0]??null;
  },dispose(){dispose();retireFill();for(const m of pool.values())m.dispose();pool.clear();disposeSurfaceEnvironments();scene.remove(layer);}};
}
