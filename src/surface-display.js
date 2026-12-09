import * as THREE from 'three';
const textures=new Map();
export function curvatureColor(packet,index,params){
 if(!packet.valid[index])return [.28,.28,.28];
 if(params.type==='minimum')return packet.minimum[index]<=(params.limit??.1)?[.12,.65,.2]:[.95,.06,.03];
 if(params.type==='maximum')return packet.maximum[index]>=(params.limit??.1)?[.12,.65,.2]:[.95,.06,.03];
 let t=Math.tanh(packet.gaussian[index]*(params.scale??100));if(params.bands)t=Math.round(t*3)/3;
 return t>=0?[.12+.83*t,.65-.59*t,.2*(1-t)]:[.12*(1+t),.65*(1+t),.2-.65*t];
}
function environment(name){
 if(textures.has(name))return textures.get(name);
 const width=256,height=128,data=new Float32Array(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const u=x/width,v=y/height,at=(y*width+x)*4,wrap=d=>Math.min(Math.abs(d),1-Math.abs(d));
  const box=(cx,cy,w,h)=>Math.exp(-Math.pow(wrap(u-cx)/w,8)-Math.pow((v-cy)/h,8));
  const light=name==='strips'?box(.15,.5,.025,.3)*10+box(.5,.4,.04,.35)*8+box(.8,.6,.025,.2)*10:box(.25,.45,.12,.16)*10+box(.7,.35,.08,.22)*6;
  const sky=name==='outdoor'?Math.max(0,1-v)*1.2:.12;
  data.set([.04+light+sky*.65,.05+light+sky*.8,.07+light+sky,1],at);
 }
 const texture=new THREE.DataTexture(data,width,height,THREE.RGBAFormat,THREE.FloatType);
 texture.mapping=THREE.EquirectangularReflectionMapping;texture.needsUpdate=true;textures.set(name,texture);return texture;
}
export function disposeSurfaceEnvironments(){for(const t of textures.values())t.dispose();textures.clear();}
function zebraShader(material,zebra){
 if(!zebra)return;
 material.customProgramCacheKey=()=>'inspect-zebra-v1';
 material.onBeforeCompile=program=>{
  program.uniforms.zebraRepeats={value:zebra.repeats??12};program.uniforms.zebraOpacity={value:(zebra.opacity??100)/100};
  program.uniforms.zebraHorizontal={value:zebra.direction==='horizontal'?1:0};program.uniforms.zebraLock={value:zebra.lock?1:0};
  program.uniforms.zebraObserver={value:new THREE.Vector3(...(zebra.observer??[100,-140,100]))};
  program.uniforms.zebraObserverDirection={value:new THREE.Vector3(...(zebra.observerDirection??[0,0,-1]))};program.uniforms.zebraObserverOrthographic={value:zebra.observerOrthographic?1:0};
  const vary='varying vec3 analysisWorld; varying vec3 analysisNormal;';
  program.vertexShader=program.vertexShader.replace('#include <common>','#include <common>\n'+vary).replace('#include <begin_vertex>','#include <begin_vertex>\nanalysisWorld=(modelMatrix*vec4(position,1.)).xyz; analysisNormal=mat3(modelMatrix)*normal;');
  program.fragmentShader=program.fragmentShader.replace('#include <common>','#include <common>\n'+vary+' uniform float zebraRepeats;uniform float zebraOpacity;uniform float zebraHorizontal;uniform float zebraLock;uniform vec3 zebraObserver;uniform vec3 zebraObserverDirection;uniform float zebraObserverOrthographic;');
  program.fragmentShader=program.fragmentShader.replace('#include <opaque_fragment>',[
    'vec3 observer=mix(cameraPosition,zebraObserver,zebraLock);',
    'vec3 incident=isOrthographic ? -vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]) : normalize(analysisWorld-cameraPosition);',
    'vec3 lockedIncident=mix(normalize(analysisWorld-observer),zebraObserverDirection,zebraObserverOrthographic);',
    'vec3 reflectDirection=reflect(mix(incident,lockedIncident,zebraLock),normalize(analysisNormal)*(gl_FrontFacing?1.0:-1.0));',
    'float coordinate=mix(atan(reflectDirection.y,reflectDirection.x)/6.2831853,asin(clamp(reflectDirection.z,-1.0,1.0))/3.14159265,zebraHorizontal)*zebraRepeats;',
    'float width=max(fwidth(coordinate),0.001);',
    'float stripe=smoothstep(0.0,width,sin(coordinate*6.2831853));',
    'outgoingLight=mix(outgoingLight,vec3(stripe),zebraOpacity);',
    '#include <opaque_fragment>'].join('\n'));
 };
}
export function surfaceObjects({packets=[],styles=[],curveResults=[],clippingPlanes=[]}){
 const objects=[],covered=new Set();
 const applies=(s,p)=>s.refs.some(r=>r.kind==='body'?r.id===p.body:r.kind==='face'&&r.body===p.body&&r.index===p.face);
 for(const p of packets){
  const active=styles.filter(s=>applies(s,p)),env=active.findLast(s=>s.command==='environmentMap'),zebra=active.findLast(s=>s.command==='zebra'),map=active.findLast(s=>s.command==='curvatureMap');
  if(!env&&!zebra&&!map)continue;covered.add(p.body+'|'+p.face);
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(p.vertices,3));geometry.setAttribute('normal',new THREE.Float32BufferAttribute(p.normals,3));geometry.setIndex(new THREE.Uint32BufferAttribute(p.triangles,1));
  if(map){const base=new THREE.Color(0xa4a9b0).toArray(),colors=new Float32Array(p.valid.length*3),opacity=(map.params.opacity??100)/100;for(let i=0;i<p.valid.length;i++){const color=curvatureColor(p,i,map.params);for(let axis=0;axis<3;axis++)colors[i*3+axis]=base[axis]*(1-opacity)+color[axis]*opacity;}geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));}
  const material=new THREE.MeshStandardMaterial({color:map?0xffffff:0xa4a9b0,roughness:env?(env.params.mirror===false?.24:.025):.7,metalness:env?1:.05,vertexColors:Boolean(map),side:THREE.DoubleSide,clippingPlanes});
  if(env&&env.params.mirror!==false){material.envMap=environment(env.params.environment??'studio');material.envMapIntensity=1;material.envMapRotation=new THREE.Euler(0,0,(env.params.rotation??0)*Math.PI/180);}
  zebraShader(material,zebra?.params);
  geometry.computeBoundingSphere();const mesh=new THREE.Mesh(geometry,material);mesh.raycast=()=>{};objects.push(mesh);
 }
 for(const result of curveResults)for(const curve of result.curves??[]){
  for(const [key,color,segments] of [['points',0x52c9ed,false],['teeth',0xf7ce68,true],['envelope',0xf18bdc,true]]){
   if(!curve[key]?.length)continue;
   const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(curve[key],3));
   const material=new THREE.LineBasicMaterial({color,clippingPlanes,depthWrite:false});
   const line=segments?new THREE.LineSegments(geometry,material):new THREE.Line(geometry,material);line.raycast=()=>{};line.renderOrder=3;objects.push(line);
  }
 }
 return {objects,covered};
}
