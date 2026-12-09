import {surfaceDefaults,validateSurfaceParams} from './surface-commands.js';
export {surfaceDefaults};
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
const num=(key,label,value,min,max,step='any')=>'<label>'+label+'<input id="surface-'+key+'" data-param="'+key+'" type="number" value="'+value+'" min="'+min+'" max="'+max+'" step="'+step+'"></label>';
const check=(key,label,value)=>'<label><input id="surface-'+key+'" data-param="'+key+'" type="checkbox" '+(value?'checked':'')+'>'+label+'</label>';
const select=(key,label,value,options)=>'<label>'+label+'<select id="surface-'+key+'" data-param="'+key+'">'+options.map(([v,t])=>'<option value="'+v+'" '+(v===value?'selected':'')+'>'+t+'</option>').join('')+'</select></label>';
export function surfaceFields(session,{bodies,bodyName,faces,edges}) {
 const {command,params:p,refs}=session;
 const title=r=>r.kind==='body'?bodyName(r.id):bodyName(r.body)+' · '+r.kind+' '+(r.index+1);
 let html='<div class="surface-selections" role="group" aria-label="Selected geometry">'+refs.map((r,i)=>'<button type="button" data-remove-ref="'+i+'" aria-label="Remove '+esc(title(r))+'">'+esc(title(r))+' ×</button>').join('')+'</div>';
 if(command==='curvatureComb'){
  html+='<p class="analysis-note">Pick solid edges in the viewport. Sketch curves are not supported.</p><label>Available solid edges<select id="surface-add-edge"><option value="">Select an edge</option>'+edges.map(r=>'<option value="'+esc(JSON.stringify([r.body,r.index]))+'">'+esc(bodyName(r.body))+' · Edge '+(r.index+1)+' ('+esc(r.type)+')</option>').join('')+'</select></label>';
 }else{
  html+='<fieldset><legend>Bodies</legend>'+bodies.map(id=>'<label class="analysis-body-choice"><input type="checkbox" data-body="'+esc(id)+'" '+(refs.some(r=>r.kind==='body'&&r.id===id)?'checked':'')+'>'+esc(bodyName(id))+'</label>').join('')+'</fieldset><button type="button" id="analysis-select-all">Select all bodies</button>';
  if(command==='isocurve')html+=select('filter','Viewport selection',p.filter??'body',[['body','Bodies'],['face','Faces']])+'<label>Available faces<select id="surface-add-face"><option value="">Select a face</option>'+faces.map(r=>'<option value="'+esc(JSON.stringify([r.body,r.index]))+'">'+esc(bodyName(r.body))+' · Face '+(r.index+1)+'</option>').join('')+'</select></label>';
 }
 if(command==='curvatureComb'||command==='isocurve'){
  if(command==='isocurve')html+=select('direction','Direction',p.direction,[['both','U and V'],['u','U'],['v','V']])+num('count','Isocurves per direction',p.count,1,50,1)+check('combs','Show curvature combs',p.combs);
  html+=num('density','Comb density (teeth)',p.density,2,100,1)+num('scale','Comb scale (mm²)',p.scale,0,1e6);
 }else if(command==='curvatureMap'){
  html+=select('type','Type',p.type,[['gaussian','Gaussian'],['minimum','Principal Minimum'],['maximum','Principal Maximum']]);
  if(p.type==='gaussian')html+=select('bands','Color display',String(p.bands),[['false','Smooth'],['true','Bands']])+num('scale','Gaussian scale (mm²)',p.scale,1e-9,1e9);
  else html+=num('limit',p.type==='minimum'?'Maximum Limit (1/mm)':'Minimum Limit (1/mm)',p.limit,-1e6,1e6);
  html+=num('opacity','Opacity (%)',p.opacity,0,100)+check('highQuality','High Quality',p.highQuality);
 }else if(command==='zebra')html+=select('direction','Direction',p.direction,[['vertical','Vertical'],['horizontal','Horizontal']])+num('repeats','Repeats',p.repeats,1,100,1)+num('opacity','Opacity (%)',p.opacity,0,100)+check('lock','Lock Stripes',p.lock)+check('highQuality','High Quality',p.highQuality);
 else if(command==='environmentMap')html+=select('environment','Environment',p.environment,[['studio','Softbox Studio (procedural HDR)'],['strips','Strip-light Studio (procedural HDR)'],['outdoor','Open Sky (procedural HDR)']])+num('rotation','Rotate (°)',p.rotation,-1e9,1e9)+check('mirror','Mirror finish',p.mirror);
 return html;
}
export function surfaceSummary(command,result,params) {
 if(!result)return '';
 const curves=result.curves??[],packets=result.packets??[];
 const values=curves.flatMap(c=>c.curvatures??[]);
 const invalid=packets.reduce((n,p)=>n+p.valid.length-p.valid.reduce((a,b)=>a+b,0),0)+curves.reduce((n,c)=>n+(c.unsupportedSamples??0),0);
 let html='<p>'+ (packets.length?packets.length+' faces · '+packets.reduce((n,p)=>n+p.vertices.length/3,0)+' sampled vertices':curves.length+' trimmed curves · '+curves.reduce((n,c)=>n+c.teeth.length/6,0)+' teeth')+'</p>';
 if(command==='curvatureMap'){
  html+=params.type==='gaussian'?'<div class="curvature-legend" aria-label="Gaussian curvature legend"><span>Negative · cool</span><span>Zero · green</span><span>Positive · warm</span></div><p>Gaussian curvature: 1/mm². Scale controls color saturation.</p>':'<p>Principal curvature: 1/mm. Green meets the '+(params.type==='minimum'?'maximum':'minimum')+' limit; red exceeds it.</p>';
  html+='<p>Positive-convex convention. Grey samples are unclassified.</p>';
 }
 if(values.length){const low=values.reduce((n,v)=>Math.min(n,v),Infinity),high=values.reduce((n,v)=>Math.max(n,v),-Infinity);html+='<p>Curvature: '+low.toPrecision(6)+' – '+high.toPrecision(6)+' 1/mm</p>';}
 html+='<p class="analysis-note">Display samples exact derivatives. '+invalid+' unclassified samples.</p>';
 if(result.diagnostics?.length)html+='<p class="analysis-note">'+esc(result.diagnostics.map(d=>d.reason).filter((v,i,a)=>a.indexOf(v)===i).join(' '))+'</p>';
 return html;
}
export function surfaceResultSummary(result){
 const curvature=(result.packets??[]).flatMap(p=>Array.from(p.gaussian).filter((v,i)=>p.valid[i]));
 return {gaussianRange:curvature.length?[curvature.reduce((n,v)=>Math.min(n,v),Infinity),curvature.reduce((n,v)=>Math.max(n,v),-Infinity)]:null,faces:result.packets?.length??0,vertices:result.packets?.reduce((n,p)=>n+p.vertices.length/3,0)??0,curves:result.curves?.length??0,teeth:result.curves?.reduce((n,c)=>n+c.teeth.length/6,0)??0,diagnostics:result.diagnostics??[]};
}
export function readSurfaceParam(session,target,observer){
 const key=target.dataset.param;if(!key)return false;
 session.params[key]=target.type==='checkbox'?target.checked:target.type==='number'?Number(target.value):key==='bands'?target.value==='true':target.value;
 if(key==='lock'&&target.checked){
  session.params.observer=observer.position;
  const direction=observer.target.map((x,i)=>x-observer.position[i]),length=Math.hypot(...direction);
  session.params.observerDirection=direction.map(x=>x/length);session.params.observerOrthographic=observer.projection==='orthographic';
 }
 validateSurfaceParams(session.command,session.params);return true;
}
