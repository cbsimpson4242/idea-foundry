import {frameOf} from './frames.js';
import {ADVICE_THRESHOLD_DEFAULTS,ADVICE_THRESHOLD_FIELDS,adviceThresholds} from './design-advice-thresholds.js';
export const MANUFACTURING_COMMANDS=['draft','accessibility','minimumRadius','designAdvice'];
export const isManufacturing=id=>MANUFACTURING_COMMANDS.includes(id);
export const manufacturingDefaults=command=>({draft:{flip:false,start:-5,stop:5,tolerance:false,toleranceStart:-1,toleranceStop:1,opacity:100,highQuality:false},accessibility:{flip:false,mode:'first',opacity:100,highQuality:false},minimumRadius:{minimumRadius:0,maximumToolRadius:10,sharpCurves:false,opacity:100,highQuality:false},designAdvice:{flip:false,highQuality:false,...ADVICE_THRESHOLD_DEFAULTS}})[command];
export function manufacturingNumber(text,label='Value'){if(String(text).trim()===''||!Number.isFinite(Number(text)))throw new Error('Enter a finite number for '+label+'.');return Number(text);}
export const draftLegendTicks=p=>[p.start,(p.start+p.stop)/2,p.stop];
const range=(n,min,max,label)=>{if(!Number.isFinite(n)||n<min||n>max)throw new Error(label+' must be between '+min+' and '+max+'.');};
export function validateManufacturing(command,p){
 if(command!=='designAdvice')range(p.opacity,0,100,'Opacity');
 if(command==='draft'){range(p.start,-90,90,'Gradient start');range(p.stop,-90,90,'Gradient stop');if(p.start>=p.stop)throw new Error('Gradient start must be below stop.');if(p.tolerance){range(p.toleranceStart,-90,90,'Tolerance start');range(p.toleranceStop,-90,90,'Tolerance stop');if(p.toleranceStart>p.toleranceStop)throw new Error('Tolerance start must not exceed stop.');}}
 if(command==='minimumRadius'){range(p.minimumRadius,0,1e9,'Minimum radius');range(p.maximumToolRadius,1e-9,1e9,'Maximum tool radius');if(p.minimumRadius>p.maximumToolRadius)throw new Error('Minimum radius must not exceed maximum tool radius.');}
 if(command==='accessibility'&&!['first','second','both'].includes(p.mode))throw new Error('Choose an accessibility direction mode.');
 if(command==='designAdvice')adviceThresholds(p);
}
export function manufacturingDirection(refs,flip=false){
 const ref=refs.find(r=>r.role==='direction')??{kind:'axis',axis:'z'};
 const v=ref.kind==='axis'?['x','y','z'].map(axis=>axis===ref.axis?1:0):ref.kind==='construction'?frameOf(ref.plane).normal:ref.vector;
 if(!Array.isArray(v)||v.length!==3||!v.every(Number.isFinite)||Math.hypot(...v)<1e-12)throw new Error('Choose a valid direction.');
 const length=Math.hypot(...v);return v.map(x=>x/length*(flip?-1:1)+0);
}
export function manufacturingQuery(item,{occluders}={}){
 const {command,params:p,refs}=item;validateManufacturing(command,p);
 const bodies=refs.filter(r=>r.kind==='body').map(r=>r.id);if(!bodies.length)return null;
 const query={op:command,bodies,highQuality:Boolean(p.highQuality)};
 if(command==='minimumRadius')return {...query,minimumRadius:p.minimumRadius,maximumToolRadius:p.maximumToolRadius,sharpCurves:Boolean(p.sharpCurves)};
 query.direction=manufacturingDirection(refs,p.flip);
 if(command==='accessibility')return {...query,mode:p.mode,occluders};
 // Design Advice: one set of thresholds for the whole analysis, from its own panel fields (design-advice-thresholds.js).
 if(command==='designAdvice'){if(bodies.length!==1)throw new Error('Design Advice needs exactly one body.');query.thresholds=adviceThresholds(p);}
 return query;
}
export function manufacturingSummary(result){
 let valid=0,unknown=0,min=Infinity,max=-Infinity;
 for(const p of result.packets??[])for(let i=0;i<p.valid.length;i++){if(!p.valid[i]){unknown++;continue;}valid++;if(p.values&&(!p.applicable||p.applicable[i])){min=Math.min(min,p.values[i]);max=Math.max(max,p.values[i]);}}
 return {faces:result.packets?.length??0,validSamples:valid,unknownSamples:unknown,range:Number.isFinite(min)?[min,max]:null,sampledMinimum:result.sampledMinimum??null,sharpEdges:result.edges?.length??0,sampleCount:result.sampleCount,accessibleSamples:result.accessibleSamples,inaccessibleSamples:result.inaccessibleSamples,unclassifiedSamples:result.unclassifiedSamples,sampleSettings:result.sampleSettings,summary:result.summary,sampling:result.sampling,diagnostics:(result.diagnostics??[]).filter(d=>d.reason).slice(0,20)};
}
export const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
const number=(key,label,value,min,max)=>'<label>'+label+'<input id="manufacturing-'+key+'" data-manufacturing-param="'+key+'" type="number" step="any" min="'+min+'" max="'+max+'" value="'+value+'"></label>';
const check=(key,label,value)=>'<label><input id="manufacturing-'+key+'" data-manufacturing-param="'+key+'" type="checkbox" '+(value?'checked':'')+'>'+label+'</label>';
export function manufacturingFields(session,{bodies,bodyName,faces,edges,planes}){
 const {command,params:p,refs}=session,advice=command==='designAdvice';
 let html='<fieldset><legend>'+ (advice?'One solid body':'Bodies')+'</legend>'+bodies.map(id=>'<label class="analysis-body-choice"><input type="'+(advice?'radio':'checkbox')+'" name="manufacturing-body" data-body="'+esc(id)+'" '+(refs.some(r=>r.kind==='body'&&r.id===id)?'checked':'')+'>'+esc(bodyName(id))+'</label>').join('')+'</fieldset>';
 if(!advice)html+='<button type="button" id="analysis-select-all">Select all bodies</button>';
 if(command!=='minimumRadius'){
 const ref=refs.find(r=>r.role==='direction'),key=ref?.kind==='axis'?'axis:'+ref.axis:ref?.kind==='construction'?'construction:'+ref.id:ref?ref.kind+':'+ref.body+':'+ref.index:'axis:z';
 html+='<label>Direction<select id="manufacturing-direction">'+['x','y','z'].map(axis=>'<option value="axis:'+axis+'" '+(key==='axis:'+axis?'selected':'')+'>'+axis.toUpperCase()+' origin axis</option>').join('');
 if(!advice){
  html+=planes.map(f=>'<option value="construction:'+esc(f.id)+'" '+(key==='construction:'+f.id?'selected':'')+'>Construction '+esc(f.id)+' normal</option>').join('');
  html+=faces.filter(f=>f.plane).map(f=>'<option value="face:'+f.body+':'+f.index+'" '+(key==='face:'+f.body+':'+f.index?'selected':'')+'>'+esc(bodyName(f.body))+' · Face '+(f.index+1)+' normal</option>').join('');
  html+=edges.filter(e=>e.type==='LINE'&&bodies.includes(e.body)).map(e=>'<option value="edge:'+e.body+':'+e.index+'" '+(key==='edge:'+e.body+':'+e.index?'selected':'')+'>'+esc(bodyName(e.body))+' · Edge '+(e.index+1)+'</option>').join('');
 }
 html+='</select></label>'+check('flip','Flip direction',p.flip);
 if(!advice)html+='<button type="button" id="manufacturing-pick-face">Pick face normal</button><button type="button" id="manufacturing-pick-edge">Pick straight edge</button>';
 }
 if(command==='draft')html+=number('start','Gradient start (°)',p.start,-90,90)+number('stop','Gradient stop (°)',p.stop,-90,90)+check('tolerance','Tolerance zone',p.tolerance)+(p.tolerance?number('toleranceStart','Tolerance start (°)',p.toleranceStart,-90,90)+number('toleranceStop','Tolerance stop (°)',p.toleranceStop,-90,90):'');
 if(command==='accessibility')html+='<label>Directions<select id="manufacturing-mode" data-manufacturing-param="mode">'+[['first','Direction 1'],['second','Direction 2'],['both','Both Directions']].map(([v,t])=>'<option value="'+v+'" '+(v===p.mode?'selected':'')+'>'+t+'</option>').join('')+'</select></label><p class="analysis-note">Blockers: all '+bodies.length+' current visible solid bodies, including unselected bodies. Sections clip the display only.</p>';
 if(command==='minimumRadius')html+=number('maximumToolRadius','Maximum Tool Radius (mm)',p.maximumToolRadius,1e-9,1e9)+number('minimumRadius','Minimum Radius (mm)',p.minimumRadius,0,1e9)+check('sharpCurves','Sharp Curves',p.sharpCurves);
 if(!advice)html+=number('opacity','Opacity (%)',p.opacity,0,100);
 html+=check('highQuality','High Quality',p.highQuality);
 if(advice)html+='<fieldset id="advice-thresholds"><legend>Thresholds</legend>'+ADVICE_THRESHOLD_FIELDS.map(([key,label,unit])=>number(key,label+' ('+unit+')',p[key],0,unit==='°'?90:unit==='%'?1e6:1e9)).join('')+'<p class="analysis-note" id="advice-thresholds-note">Editable starting values, not a material standard: enter your material’s and process’s limits. The last values used are remembered in this browser.</p></fieldset><p class="analysis-note">Analyze explicitly. Review stays open during modeling; edits require Reanalyze. Review uses sampled coverage and these thresholds.</p>';
 return html;
}
export function manufacturingResultText(command,result,params=manufacturingDefaults(command)){
 if(!result)return '';const s=manufacturingSummary(result);
 let html=(result.direction?'<p>Direction: ['+result.direction.map(v=>v.toFixed(3)).join(', ')+']</p>':'')+'<p>'+s.faces+' faces · '+s.validSamples+' classified samples · '+s.unknownSamples+' unknown</p>';
 if(command==='draft')html+='<div class="manufacturing-legend draft">'+draftLegendTicks(params).map(v=>'<span>'+v.toFixed(2)+'°</span>').join('')+'</div><p>Signed draft (degrees): '+s.range?.map(v=>v.toFixed(3)).join(' to ')+'°. Grey is unknown; optional tolerance zone is yellow.</p>';
 if(command==='minimumRadius')html+='<div class="manufacturing-legend"><span>Below minimum · red</span><span>Concave radius · mm</span></div><p>Sampled concave minimum: '+(s.sampledMinimum===null?'No concave samples':s.sampledMinimum.toPrecision(6)+' mm')+'. '+s.sharpEdges+' identified sharp concave edges (radius 0). Convex and flat surfaces are not radius zero.</p>';
 if(command==='accessibility')html+='<div class="manufacturing-legend accessible"><span>Inaccessible · red</span><span>Accessible · green</span></div><p>'+s.accessibleSamples+' accessible / '+s.inaccessibleSamples+' inaccessible / '+s.unclassifiedSamples+' unclassified samples. Exact solid occlusion along the chosen direction.</p><p>Sampling: '+(s.sampleSettings??[]).map(p=>p.effectiveDivisions+'/'+p.requestedDivisions+' lattice divisions'+(p.budgetLimited?' (budget limited)':'')).join(', ')+'</p>';
 html+='<p class="analysis-note">Display sampling does not prove global extrema. '+esc(s.diagnostics.map(d=>d.reason).filter((v,i,a)=>a.indexOf(v)===i).join(' '))+'</p>';
 return html;
}
