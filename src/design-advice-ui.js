import {esc} from './manufacturing-ui.js';
import {adviceThresholdsText} from './design-advice-thresholds.js';
export const ADVICE_TABS=[['thickness','Thickness'],['undercuts','Undercuts'],['draft','Minimum Draft'],['knifeEdges','Knife Edges']];
export function visibleAdviceAlerts(review){
 return review.result.alerts.filter(a=>a.type===review.tab&&(!review.filters||review.tab!=='thickness'||review.filters[a.subtype]!==false));
}
export function createAdviceReview({container,onChange,onReanalyze,onClose,canReanalyze=()=>true}){
 const panel=document.createElement('section');panel.id='design-advice-review';panel.hidden=true;panel.setAttribute('role','region');panel.setAttribute('aria-label','Design Advice review');container.append(panel);
 panel.innerHTML='<header><h2>Design Advice</h2><button type="button" id="advice-review-close" aria-label="Close Design Advice review">×</button></header><div class="advice-review-scroll"><p id="advice-review-status" role="status"></p><div id="advice-summary"></div><div id="advice-tabs" role="tablist"></div><div id="advice-review-controls"></div><div id="advice-alerts"></div><p id="advice-coverage" class="analysis-note"></p></div><footer><button type="button" id="advice-reanalyze">Reanalyze</button><button type="button" id="advice-show-all">Show all</button></footer>';
 const $=s=>panel.querySelector(s);let current=null;
 function render(review){
  current=review;panel.hidden=!review;if(!review)return;
  $('#advice-reanalyze').disabled=!canReanalyze();
  const {result}=review;
  $('#advice-review-status').textContent=review.stale?'Geometry or thresholds changed. Reanalyze required; stale overlays are cleared.':'Review available. Modeling tools remain active; changes require Reanalyze.';
  $('#advice-summary').innerHTML=ADVICE_TABS.map(([key,label])=>'<button type="button" data-advice-tab="'+key+'">'+label+'<strong>'+result.alerts.filter(a=>a.type===key&&!review.ignored.has(a.id)).length+' / '+result.alerts.filter(a=>a.type===key).length+'</strong></button>').join('');
  $('#advice-tabs').innerHTML=ADVICE_TABS.map(([key,label])=>'<button type="button" role="tab" aria-selected="'+(key===review.tab)+'" data-advice-tab="'+key+'">'+label+'</button>').join('');
  $('#advice-review-controls').innerHTML=review.tab==='thickness'?'<label>Thickness display<select id="advice-thickness-display"><option value="range" '+(!review.alertsOnly?'selected':'')+'>Full sampled range</option><option value="alerts" '+(review.alertsOnly?'selected':'')+'>Alerts Only</option></select></label>'+[['tooThin','Too thin'],['tooThick','Too thick'],['variation','Variation']].map(([key,label])=>'<label><input type="checkbox" data-advice-filter="'+key+'" '+(review.filters[key]?'checked':'')+'>'+label+'</label>').join(''):'';
  const alerts=visibleAdviceAlerts(review);
  $('#advice-alerts').innerHTML=alerts.length?alerts.map(a=>'<article class="advice-alert '+(review.selected===a.id?'selected':'')+'" data-alert="'+esc(a.id)+'"><button type="button" data-select-alert="'+esc(a.id)+'">'+esc(a.subtype??ADVICE_TABS.find(([key])=>key===a.type)?.[1]??a.type)+' · '+(a.sampleCount??a.refs?.length??1)+' affected samples/references'+(Number.isFinite(a.value)?' · '+a.value.toPrecision(5)+(a.subtype==='variation'?' %':a.type==='draft'?'°':' mm'):'')+'</button><p>'+esc(a.recommendation)+'</p><button type="button" data-isolate-alert="'+esc(a.id)+'" '+(review.stale?'disabled':'')+'>Isolate</button><button type="button" data-ignore-alert="'+esc(a.id)+'">'+(review.ignored.has(a.id)?'Restore':'Ignore')+'</button>'+(review.ignored.has(a.id)?'<span>Ignored for this review</span>':'')+'</article>').join(''):'<p>No '+esc(review.tab)+' alerts for the sampled coverage and assigned rule.</p>';
  const s=result.sampling;
  $('#advice-coverage').textContent=adviceThresholdsText(result.thresholds)+'. '+s.samples+' samples; '+s.classifiedThicknessSamples+' classified thickness, '+s.unclassifiedSamples+' unknown, '+s.excludedBoundarySamples+' boundary samples excluded. Sampled thickness '+(s.minimumThickness===null?'unavailable':s.minimumThickness.toPrecision(5)+' to '+s.maximumThickness.toPrecision(5)+' mm')+'. Variation '+(s.variationPct===null?'unavailable':s.variationPct.toPrecision(5)+'%')+'; '+s.variationDefinition+'. Lattice '+s.effectiveDivisions+'/'+s.requestedDivisions+(s.budgetLimited?' (budget limited)':'')+'. '+s.thicknessMethod+'. Knife edges: '+s.knifeEdgeMethod+'.';
  panel.dataset.review=JSON.stringify({stale:review.stale,tab:review.tab,ignored:[...review.ignored],selected:review.selected,isolate:review.isolate,summary:result.summary,sampling:result.sampling,thresholds:result.thresholds,alerts:result.alerts.map(a=>({id:a.id,type:a.type,subtype:a.subtype,value:a.value,samples:a.sampleCount}))});
 }
 panel.addEventListener('click',event=>{
  if(!current)return;
  const tab=event.target.closest('[data-advice-tab]'),select=event.target.closest('[data-select-alert]'),isolate=event.target.closest('[data-isolate-alert]'),ignore=event.target.closest('[data-ignore-alert]');
  if(tab){current.tab=tab.dataset.adviceTab;current.selected=null;current.isolate=false;}
  if(select)current.selected=select.dataset.selectAlert;
  if(isolate){current.selected=isolate.dataset.isolateAlert;current.isolate=true;}
  if(ignore){const id=ignore.dataset.ignoreAlert;current.ignored.has(id)?current.ignored.delete(id):current.ignored.add(id);}
  if(tab||select||isolate||ignore){render(current);onChange();}
 });
 panel.addEventListener('change',event=>{
  if(event.target.id==='advice-thickness-display')current.alertsOnly=event.target.value==='alerts';
  if(event.target.dataset.adviceFilter)current.filters[event.target.dataset.adviceFilter]=event.target.checked;
  render(current);onChange();
 });
 $('#advice-review-close').onclick=onClose;$('#advice-reanalyze').onclick=onReanalyze;$('#advice-show-all').onclick=()=>{if(current){current.isolate=false;current.selected=null;render(current);onChange();}};
 panel.addEventListener('keydown',event=>{if(event.key==='Escape'){event.stopPropagation();onClose();}if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)&&event.target.getAttribute('role')==='tab'){const buttons=[...panel.querySelectorAll('[role=tab]')],at=buttons.indexOf(event.target),next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(at+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;const target=buttons[next].dataset.adviceTab;buttons[next].click();panel.querySelector('[role=tab][data-advice-tab='+target+']').focus();event.preventDefault();}});
 return {render,contains:element=>panel.contains(element)};
}
