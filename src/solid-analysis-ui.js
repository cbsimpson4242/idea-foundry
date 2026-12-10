import {isManufacturing,manufacturingDefaults,manufacturingQuery,manufacturingFields,manufacturingResultText,manufacturingSummary,validateManufacturing,manufacturingNumber} from './manufacturing-ui.js';
import {createPlasticRulesUI} from './plastic-rules-ui.js';
import {createAdviceReview} from './design-advice-ui.js';
import { analysisCommand } from './analysis.js';
import { componentForBody, effectivePlasticRule, visibleBodyIds } from './components.js';
import { componentRows } from './component-model.js';
import { boltBodies, isStack, stackDefaults, stackFields, stackHardwareRefs, stackMembers, stackOfBody, stackOverlay, stackRequest, stackResultHtml, stackSummary, validateEngagementFactor } from './stack-panel.js';
import { resolveAnalysisReference, sectionPlane } from './analysis-geometry.js';
import { frameOf } from './frames.js';
import { geometryFeatures, geometryToken } from './timeline-view.js';
import {isSurface,surfaceQuery,targetBodies} from './surface-commands.js';
import {surfaceFields,surfaceSummary,surfaceResultSummary,surfaceDefaults,readSurfaceParam} from './surface-panel.js';
import {sectionHover,sectionHoverKey,sectionRef,sectionPickPrompt,sectionPickOptions,sectionPickStatus,sectionPickNote} from './section-pick.js';
import {analysisProgressText} from './analysis-progress.js';
import {draftSectionDisplay,normalizedSectionPlanes,sectionCapStyles,sectionDragValue,sectionStep} from './section-rules.js';

const escape=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
const number=n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:6});
export function createSolidAnalysisUI({viewport,container,kernel,store,getState,getAssembly=()=>null,setComponentRule=()=>false,onCreateComponents=()=>false,resolveDocument:resolveFeatureList,bodyName,changed,canStart=()=>true,physicalDensity=()=>null}) {
  const panel=document.createElement('section');
  panel.id='solid-analysis-panel';panel.hidden=true;panel.tabIndex=-1;panel.setAttribute('role','group');container.append(panel);
  panel.innerHTML='<header><h2 id="solid-analysis-title"></h2><button type="button" id="solid-analysis-close" aria-label="Close analysis">×</button></header><div class="solid-analysis-scroll"><div id="solid-analysis-fields"></div><p id="solid-analysis-message" role="status" aria-live="polite"></p><div id="solid-analysis-results"></div></div><footer><button type="button" id="solid-analysis-compute">Compute</button><button type="button" id="solid-analysis-ok">OK</button><button type="button" id="solid-analysis-cancel">Cancel</button></footer>';
  const $=s=>panel.querySelector(s),fields=$('#solid-analysis-fields'),results=$('#solid-analysis-results'),message=$('#solid-analysis-message');
  const handles=document.createElement('div');handles.id='section-handles';handles.hidden=true;container.append(handles);
  handles.innerHTML='<button type="button" data-axis="offset" aria-label="Drag section offset">↕</button><button type="button" data-axis="tilt0" aria-label="Drag section first angle">↶</button><button type="button" data-axis="tilt1" aria-label="Drag section second angle">↷</button>';
  let assemblyState='';
  let session=null,sessionSerial=0,documentKey='',revisionKey='',requestKey='',requestSerial=0,display=null,displayKey='',provisional=null,busy=false,problem='',scheduled=false,inSync=false,press=null,hoverAt=null,drag=null,progress='',shownKey='null';
  const geometryCache=new Map();let topology=null,topologySerial=0;
  const state=()=>getState(),bodyIds=()=>state().mesh?.bodies.map(b=>b.id)??[];
  const doc=()=>geometryToken(state());
  // The resolved steps of the document on screen, worked out once per document: resolving every step of a large assembly takes
  // about 0.1 s, and a moving section plane asks for it several times per change (its support, handles, request).
  let resolvedOf={features:null,value:null};
  const resolveDocument=()=>{const features=geometryFeatures(state());if(resolvedOf.features!==features)resolvedOf={features,value:resolveFeatureList()};return resolvedOf.value;};
  const notify=()=>{if(!inSync)changed();};
  let review=null;
  const rulesUI=createPlasticRulesUI({container,getAssembly,setComponentRule,changed(){
    if(session?.command==='designAdvice'){renderFields();change();}
    if(review){review.stale=true;review.result={...review.result,packets:[]};requestKey='';schedule();adviceUI.render(review);}
    notify();publish();
  }});
  const adviceUI=createAdviceReview({container,onChange(){publish();notify();},canReanalyze:()=>canStart(),onClose(){const focus=review?.invoker;review=null;requestKey='';schedule();adviceUI.render(null);publish();notify();if(focus?.isConnected)focus.focus();},onReanalyze(){
    if(!canStart())return;
    start('designAdvice',{bodies:review.refs.filter(r=>r.kind==='body').map(r=>r.id),invoker:document.activeElement});
    session.params={...review.params};session.refs=[...session.refs.filter(r=>r.kind==='body'),...review.refs.filter(r=>r.kind==='axis')];renderFields();render();
  }});
  const manufacturingItems=()=>{
    const items=retained().filter(i=>isManufacturing(i.command));
    if(session&&isManufacturing(session.command)&&session.refs.some(r=>r.kind==='body'))items.push({...session,id:'preview'});
    return items;
  };
  const manufacturingDisplay=(view=display)=>{
    const items=manufacturingItems().filter(i=>i.command!=='designAdvice'&&view?.[i.id]).map(i=>({...i,result:view[i.id]}));
    if(review&&!review.stale&&review.document===documentKey&&!session)items.push({id:'advice-review',command:'designAdvice',params:review.params,result:review.result,review});
    return items;
  };
  const retained=()=>store.visible().filter(item=>item.id!==session?.editing);
  const hardwareMap=()=>new Map((state().mesh?.bodies??[]).filter(b=>b.fastener).map(b=>[b.id,b.fastener.kind]));
  const resolve=ref=>resolveAnalysisReference(ref,{features:resolveDocument(),bodies:bodyIds(),document:doc(),assembly:getAssembly(),hardware:hardwareMap()});
  const stackItems=()=>{
    const items=retained().filter(i=>isStack(i.command));
    if(session&&isStack(session.command)&&session.computed)items.push({...session,id:'preview'});
    return items;
  };
  const stackQuery=item=>stackRequest({params:item.params,bodies:item.params.scope==='selected'?queryBodies(item.refs.filter(r=>r.kind!=='fastener')):null,meshBodies:state().mesh?.bodies??[]});
  const stackDisplay=(view=display)=>stackItems().flatMap(i=>view?.[i.id]?stackOverlay(view[i.id],state().mesh?.bodies??[]).map(s=>({...s,id:i.id+':'+s.id})):[]);
  // Bodies, or the bodies of components, as the exact solid ids the worker is asked about.
  const refBodies=ref=>ref.kind==='component'?(resolve(ref).ref?.bodies??[]):ref.kind==='body'?[ref.id]:[];
  const queryBodies=refs=>[...new Set(refs.flatMap(refBodies))];
  const assemblyKey=()=>{const a=getAssembly();return a?JSON.stringify([a.components.map(c=>[c.id,c.parent,c.name,c.plasticRule]),a.owners]):'';};
  const ruleAdapter={get:id=>rulesUI.store.get(id),resolve:id=>rulesUI.store.resolve(id)};
  // The plastic rule of a body is that of its component, else the nearest explicit ancestor, else the root / design default.
  const ruleOfBody=body=>{
    const a=getAssembly();if(!a)return rulesUI.store.resolve('root');
    const owner=componentForBody(a,body),rule=effectivePlasticRule(a,owner.id,ruleAdapter);
    if(!rule)throw new Error('No plastic rule applies to '+owner.name+'. Assign one in Document Settings > Plastic Rules.');
    return rule;
  };
  // Design Advice judges the one body it analyzes by that body's component rule (see ruleOfBody); these resolve it for a session.
  const adviceRule=refs=>{const b=refs.find(r=>r.kind==='body');return b?ruleOfBody(b.id):rulesUI.store.resolve('root');};
  const safeAdviceRule=()=>{try{return adviceRule(session.refs);}catch{return null;}};
  const adviceProblem=()=>{try{adviceRule(session.refs);return '';}catch(error){return error.message;}};
  // One density per body (materials.js bodyDensity): its physical material when one applies; only otherwise its plastic rule's.
  const densityOf=body=>{
    const physical=physicalDensity(body);
    if(physical&&Number.isFinite(physical.density)&&physical.density>0)return physical.density;
    const rule=ruleOfBody(body),owner=componentForBody(getAssembly(),body);
    if(!Number.isFinite(rule.density)||rule.density<=0)throw new Error(owner.name+' uses plastic rule '+rule.name+', which has no density. Enter a density or choose Uniform Density.');
    return rule.density;
  };
  const massQuery=item=>{
    const bodies=queryBodies(item.refs);
    return item.params?.massMode==='material'?{bodies,massMode:'material',densities:Object.fromEntries(bodies.map(b=>[b,densityOf(b)]))}:{bodies,massMode:'uniform'};
  };
  const groupOf=refs=>{const g=new Map();for(const r of refs.filter(r=>r.kind==='component'))for(const b of refBodies(r))g.set(b,r.id);return g;};
  const crossGroup=(result,refs)=>{const g=groupOf(refs);return {...result,pairs:result.pairs.filter(p=>g.get(p.a)!==g.get(p.b))};};
  const support=refs=>{const ref=refs[0];if(!ref)throw new Error('Select a plane.');const r=resolve(ref);if(r.status!=='ok')throw new Error(r.reason);return r.ref.kind==='origin'?r.ref.name:r.ref.plane;};
  const sectionItems=()=>{
    const items=retained().filter(i=>i.command==='section');
    if(session?.command==='section'&&session.refs.length)items.push({id:'preview',refs:session.refs,params:session.params});
    return items;
  };
  const planeOf=i=>sectionPlane(support(i.refs),{...i.params,pivot:i.refs[0]?.pivot});
  // No plane ids: the geometry alone is the request, so OK (the same plane as a retained item) reuses the exact result shown.
  const sections=()=>sectionItems().map(planeOf);
  // A section cuts the solid bodies that are shown: a hidden body or component gets no cap (the other analyses still include them).
  const sectionBodies=()=>{const solid=(state().mesh?.bodies??[]).filter(b=>b.kind!=='surface').map(b=>b.id),a=getAssembly();return a?visibleBodyIds(a,solid):solid;};
  const sectionShown=()=>retained().some(i=>i.command==='section')||session?.command==='section'?sectionBodies():null;
  const styleList=()=>sectionItems().map(i=>({color:i.params.color,hatch:i.params.hatch}));
  // Each cap is hatched by its owner: its component, else the body itself (section-rules.js sectionCapStyles).
  const capStyles=caps=>{
    const a=getAssembly(),owner=body=>{const c=a&&componentForBody(a,body);return c&&c.id!=='root'?'component:'+c.id:'body:'+body;};
    return sectionCapStyles(caps?.faces.map(f=>f.body)??[],owner);
  };
  // A command's draft is open, or the document is being evaluated: what is drawn is not the document's exact geometry, so the
  // other analyses are hidden (their results would be stale) and the sections show their planes only, filled from the model drawn.
  const editing=()=>Boolean(state().pending||state().draft);
  // A Section Analysis with no plane yet waits for one in the viewport (enlarged, zoom-following origin; viewport.setPlanePicking); a
  // click on an origin plane, construction plane or flat face chooses it and ends picking. Pick re-arms it; the select still works.
  // The origin is drawn (and pickable) while picking even with its Browser eye off, so the prompt always offers the origin planes.
  const planePicking=()=>Boolean(session?.command==='section'&&(session.picking||!session.refs.length));
  const pickContext=()=>({originShown:true,construction:resolveDocument().some(f=>f.type==='plane')}),pickPrompt=()=>sectionPickPrompt(pickContext());
  // Section picking: a plane patch under the pointer wins over a face; Shift ignores the patches (section-pick.js).
  const sectionPickAt=(x,y,shift)=>sectionHover(viewport.pickSupport(x,y,sectionPickOptions(shift)));
  const setHover=next=>{if(sectionHoverKey(next)===sectionHoverKey(session.hover))return false;session.hover=next;return true;};
  const setPicking=on=>{session.picking=on;session.hover=null;};
  const surfaceItems=()=>{
    const items=retained().filter(i=>isSurface(i.command));
    if(session&&isSurface(session.command)&&session.refs.length)items.push({...session,id:'preview'});
    return items;
  };
  const surfaceDisplay=(view=display)=>{
    const items=surfaceItems(),styles=items.filter(i=>['curvatureMap','environmentMap','zebra'].includes(i.command));
    const packetsByFace=new Map(),curveResults=[];
    for(const item of items){
      const result=view?.[item.id];if(!result)continue;
      for(const packet of result.packets??[]){const key=packet.body+'|'+packet.face;if((packetsByFace.get(key)?.vertices.length??0)<packet.vertices.length)packetsByFace.set(key,packet);}
      if(result.curves)curveResults.push(result);
    }
    return {styles,packets:[...packetsByFace.values()],curveResults};
  };
  const desiredKey=()=>JSON.stringify([documentKey,assemblyKey(),sectionShown(),retained().map(i=>[i.id,i.revision]),session&&[session.command,sessionSerial,session.refs,session.params,session.computed],editing(),review&&[review.document,review.stale]]);
  const clearAnalyses=()=>{viewport.setAnalyses();delete container.dataset.stacks;};
  // What the viewport shows: the exact answer for what is asked now, else (while a section's exact cut is computed) the
  // provisional picture made the moment it was asked (recompute): the new planes, which the viewport fills itself, and every
  // result already known exactly. Neither, while anything else is computed: nothing. While a draft is open: its sections alone.
  const exactShown=()=>displayKey===desiredKey()&&display?display:null;
  const provisionalShown=()=>provisional&&provisional.key===desiredKey()&&!exactShown()?provisional.display:null;
  const sectionPending=()=>Boolean(provisionalShown()&&!provisional.display.draft);
  const shownDisplay=()=>exactShown()??provisionalShown();
  function publish() {
    const view=shownDisplay();
    if(view?.draft){delete container.dataset.stacks;viewport.setAnalyses({section:view.section,styles:view.styles});return;}
    const shownStacks=view?stackDisplay(view):[];
    if(shownStacks.length)container.dataset.stacks=JSON.stringify(shownStacks.map(s=>[s.id,s.status]));else delete container.dataset.stacks;
    if(!view) {clearAnalyses();return;}
    const centers=[];
    for(const i of retained().filter(i=>i.command==='centerOfMass')) {
      const result=view[i.id];if(result)centers.push({...result,id:i.id,name:i.name,size:viewport.unitsPerPixel(result.center)*9});
    }
    if(session?.command==='centerOfMass'&&view.preview)centers.push({...view.preview,id:'preview',name:'Center of Mass preview',size:viewport.unitsPerPixel(view.preview.center)*9});
    const overlaps=session?.command==='interference' ? (view.preview?.pairs??[]).filter(p=>!session.row||pairId(p)===session.row):[];
    viewport.setAnalyses({stacks:shownStacks,section:view.section?{...view.section,bodyStyles:capStyles(view.section.caps)}:null,styles:styleList(),centers,overlaps,surface:surfaceDisplay(view),manufacturing:manufacturingDisplay(view),isolationFaces:review&&!review.stale&&review.isolate&&review.selected?state().mesh?.faces??[]:[]});
  }
  function schedule() {
    if(scheduled)return;scheduled=true;
    queueMicrotask(()=>{scheduled=false;void recompute();});
  }
  async function recompute() {
    const key=desiredKey();if(key===requestKey)return;
    requestKey=key;const serial=++requestSerial;display=null;displayKey='';provisional=null;busy=false;problem='';progress='';
    if(editing()){
      // Nothing is asked of the analysis engine for geometry that is not the document's; the sections stay drawn, cutting the
      // model where the viewport draws it (a dragged body where it is dragged). OK or Cancel computes or restores the exact cut.
      const shown=draftSectionDisplay(sectionItems(),planeOf);
      if(shown)provisional={key,display:shown};
      publish();return;
    }
    const queries=[],tokens=[];
    try {
      if(session){const invalid=session.refs.map(resolve).find(r=>r.status!=='ok');if(invalid)problem=invalid.reason;}
      const planes=sections();
      const cut=planes.length?sectionBodies():[];if(cut.length)queries.push({id:'section',op:'section',planes,bodies:cut});
      for(const item of retained().filter(i=>i.command==='centerOfMass')){
        if(item.refs.every(r=>resolve(r).status==='ok')){queries.push({id:item.id,op:'centerOfMass',...massQuery(item)});tokens.push(store.begin(item.id));}
      }
      if(session?.command==='centerOfMass'&&session.refs.length)queries.push({id:'preview',op:'centerOfMass',...massQuery(session)});
      if(session?.command==='interference'&&session.computed&&queryBodies(session.refs).length>=2)queries.push({id:'preview',op:'interference',bodies:queryBodies(session.refs),includeCoincidentFaces:session.params.includeCoincidentFaces});
      for(const item of surfaceItems()){
        if(!item.refs.every(r=>resolve(r).status==='ok'))continue;
        const query=surfaceQuery(item);if(query){queries.push({id:item.id,...query});if(item.id!=='preview')tokens.push(store.begin(item.id));}
      }
      for(const item of manufacturingItems()){
        if(!item.refs.every(r=>resolve(r).status==='ok')||(item.command==='designAdvice'&&!session?.computed))continue;
        const query=manufacturingQuery({...item,refs:item.refs.map(r=>resolve(r).ref)},{occluders:bodyIds(),rule:session?.rule??(item.command==='designAdvice'?adviceRule(item.refs):rulesUI.store.resolve('root'))});
        if(query){queries.push({id:item.id,...query});if(item.id!=='preview')tokens.push(store.begin(item.id));}
      }
      for(const item of stackItems()){
        if(!item.refs.every(r=>resolve(r).status==='ok'))continue;
        queries.push({id:item.id,...stackQuery(item)});if(item.id!=='preview')tokens.push(store.begin(item.id));
      }
      if(!queries.length){display={};displayKey=key;publish();render();notify();return;}
      const cached=[],missing=[];
      for(const query of queries){
        const {id,...geometry}=query,cacheKey=JSON.stringify([documentKey,geometry]);
        if(geometryCache.has(cacheKey))cached.push({id,result:geometryCache.get(cacheKey)});
        else missing.push(query);
      }
      busy=Boolean(missing.length);
      // While a section is being computed the viewport cuts at the new planes at once (it fills the cut itself until the exact
      // caps arrive), and every result already known stays drawn; the exact answer replaces this picture when it comes.
      const sectionQuery=queries.find(q=>q.id==='section');
      if(missing.length&&sectionQuery){
        const early={};
        for(const item of cached)early[item.id]=shape(item);
        if(!early.section)early.section={planes:normalizedSectionPlanes(sectionQuery.planes),caps:null,outlines:[],bodies:sectionQuery.bodies};
        provisional={key,display:early};
      }
      publish();render();
      // Everything asked is known already: an older request of this panel still waiting is not needed.
      if(!missing.length)kernel.dropAnalysis?.('inspect');
      const answer=missing.length?await kernel.analyze(resolveDocument(),{op:'batch',queries:missing},{tag:'inspect',onProgress(update){
        // Which stage of three, and how far into it (analysis-progress.js); render() keeps showing the latest one.
        if(serial!==requestSerial)return;
        progress=analysisProgressText(update);if(!problem)message.textContent=progress;
      }}):{results:[]};
      if(serial!==requestSerial||key!==desiredKey())return;
      for(const answerItem of answer.results){
        if(answerItem.error)continue;
        const {id,...geometry}=missing.find(q=>q.id===answerItem.id);
        geometryCache.set(JSON.stringify([documentKey,geometry]),answerItem.result);if(geometryCache.size>32)geometryCache.delete(geometryCache.keys().next().value);
      }
      display={};
      for(const item of [...cached,...answer.results]){
        if(item.error)problem+=(problem?' ':'')+item.error;
        else display[item.id]=shape(item);
      }
      displayKey=key;busy=false;provisional=null;
      // The request key excludes store result data; completion never triggers another geometry computation.
      for(const token of tokens)if(display[token.id])store.complete(token,isStack(store.get(token.id)?.command)?stackSummary(display[token.id]):isSurface(store.get(token.id)?.command)?surfaceResultSummary(display[token.id]):isManufacturing(store.get(token.id)?.command)?manufacturingSummary(display[token.id]):display[token.id]);
      publish();render();
      // A section's own answer changes nothing else the app shows (see change): it is not drawn again for it.
      if(tokens.length||session?.command!=='section')notify();
      // OK was pressed while the exact cut was still being computed: it is here now, so keep it.
      if(session?.finishing){session.finishing=false;render();if(!problem)accept();return;}
      if(session?.command==='designAdvice'&&session.computed&&display?.preview){
        review={invoker:session.invoker,result:display.preview,document:documentKey,assembly:assemblyKey(),refs:structuredClone(session.refs),params:structuredClone(session.params),tab:'thickness',alertsOnly:false,filters:{tooThin:true,tooThick:true,variation:true},ignored:new Set(),selected:null,isolate:false,stale:false};
        close();
      }
    } catch(error){
      if(serial!==requestSerial)return;
      busy=false;problem=error.message;display=null;displayKey='';provisional=null;if(session)session.finishing=false;clearAnalyses();render();notify();
    }
  }
  const shape=item=>item.id==='preview'&&session?.command==='interference'&&session.params.selectBy==='component'?crossGroup(item.result,session.refs):item.result;
  const pairId=p=>JSON.stringify([p.a,p.b,p.kind]);
  // `quiet`: a section's offset, angles, flip or look changed; nothing the rest of the app shows depends on those (only the
  // panel and the viewport do), so the whole app is not drawn again for every step of a drag.
  function change(quiet=false) {
    sessionSerial++;session.computed=false;session.row=null;session.finishing=false;
    requestKey='';displayKey='';problem='';render();schedule();if(!quiet)notify();
  }
  const selectBy=()=>session.params.selectBy==='component'?'component':'body';
  function componentChoices() {
    const a=getAssembly();if(!a)return '';
    return componentRows(a,bodyIds()).filter(r=>r.id!=='root').map(r=>`<label class="analysis-body-choice"><input type="checkbox" data-component="${escape(r.id)}" ${session.refs.some(x=>x.kind==='component'&&x.id===r.id)?'checked':''}>${escape(r.name)} <span class="analysis-note">${r.bodies.length} ${r.bodies.length===1?'body':'bodies'}</span></label>`).join('')||'<p class="analysis-note">No components yet. Create one in Browser &gt; Components.</p>';
  }
  function bodyFields() {
    const by=selectBy();
    return '<fieldset class="analysis-select-by"><legend>Select</legend><label><input type="radio" name="select-by" data-select-by="body" '+(by==='body'?'checked':'')+'> Bodies</label><label><input type="radio" name="select-by" data-select-by="component" '+(by==='component'?'checked':'')+'> Components</label></fieldset>'+
      '<fieldset><legend>'+(by==='component'?'Components':'Bodies')+'</legend>'+(by==='component'?componentChoices():bodyChoices())+'</fieldset>'+(by==='body'?'<button type="button" id="analysis-select-all">Select all</button>':'')+
      (session.command==='interference'?'<label><input id="interference-coincident" type="checkbox" '+(session.params.includeCoincidentFaces?'checked':'')+'> Include coincident faces</label>'
        :'<label>Mass<select id="com-mass-mode"><option value="uniform" '+(session.params.massMode!=='material'?'selected':'')+'>Uniform density (no mass)</option><option value="material" '+(session.params.massMode==='material'?'selected':'')+'>Material density</option></select></label><p class="analysis-note">'+(session.params.massMode==='material'?'Each body takes the density of its physical material (its own, else its component\'s or the nearest ancestor\'s); a body with no physical material falls back to the nearest plastic rule with a density. Every selected body needs a positive density.':'Uniform density: the center is volume-weighted and mass is not computed.')+'</p>');
  }
  const massText=result=>{
    if(result.density!=='material')return '<p>Uniform density · mass unavailable</p>';
    return `<p data-fact="mass">Mass: ${number(result.mass)} g · material density</p><table class="com-bodies"><thead><tr><th>Body</th><th>Volume</th><th>Density</th><th>Mass</th></tr></thead><tbody>${result.bodies.map(b=>`<tr><td>${escape(bodyName(state(),b.body))}</td><td>${number(b.volume)} mm³</td><td>${number(b.density)} g/cm³</td><td>${number(b.mass)} g</td></tr>`).join('')}</tbody></table>`;
  };
  function bodyChoices() {
    return [...new Set([...bodyIds(),...session.refs.map(r=>r.id)])].map(id=>`<label class="analysis-body-choice"><input type="checkbox" data-body="${escape(id)}" ${session.refs.some(r=>r.id===id)?'checked':''}>${escape(bodyIds().includes(id)?bodyName(state(),id):id+' (missing)')}</label>`).join('');
  }
  function planeChoices() {
    return '<option value="">Select a plane or pick a flat face</option>'+['XY','XZ','YZ'].map(name=>`<option value="origin:${name}">${name} origin plane</option>`).join('')+resolveDocument().filter(f=>f.type==='plane').map(f=>`<option value="construction:${escape(f.id)}">Construction ${escape(f.id)}</option>`).join('')+(session.refs[0]?.kind==='face'?'<option value="face">Selected flat face</option>':'');
  }
  function renderFields(){
    if(!session)return;
    if(isManufacturing(session.command)){
      fields.innerHTML=manufacturingFields(session,{bodies:bodyIds(),bodyName:id=>bodyName(state(),id),faces:state().mesh?.faces??[],edges:topology?.edges??[],planes:resolveDocument().filter(f=>f.type==='plane'),rule:safeAdviceRule()});
    }else if(isSurface(session.command)){
      fields.innerHTML=surfaceFields(session,{bodies:bodyIds(),bodyName:id=>bodyName(state(),id),faces:state().mesh?.faces??[],edges:topology?.edges?.filter(e=>bodyIds().includes(e.body))??[]});
    }else if(session.command==='section') {
      fields.innerHTML=`<label>Section plane<select id="section-support">${planeChoices()}</select></label><div class="section-pick-row"><button type="button" id="section-pick" aria-pressed="false" title="Click an origin plane, construction plane or flat face in the viewport">Pick</button><p id="section-prompt" class="analysis-note"></p></div><label>Offset (mm)<input id="section-offset" type="number" step="any" value="${session.params.offset}"></label><label>Angle 1 (°)<input id="section-tilt0" type="number" min="-180" max="180" step="any" value="${session.params.tilt0}"></label><label>Angle 2 (°)<input id="section-tilt1" type="number" min="-180" max="180" step="any" value="${session.params.tilt1}"></label><label><input id="section-flip" type="checkbox" ${session.params.flip?'checked':''}> Flip direction</label><label><input id="section-hatch" type="checkbox" ${session.params.hatch?'checked':''}> Show hatch</label><label>Section color<input id="section-color" type="color" value="${session.params.color}"></label>`;
      const ref=session.refs[0];$('#section-support').value=ref?.kind==='origin'?'origin:'+ref.name:ref?.kind==='construction'?'construction:'+ref.id:ref?'face':'';
    }else if(isStack(session.command)){
      fields.innerHTML=stackFields(session,{bodies:bodyIds(),names:id=>bodyName(state(),id),boltCount:boltBodies(state().mesh?.bodies).length});
    }else{
      fields.innerHTML=bodyFields();
    }
  }
  function render(){
    adviceUI.render(session?.command==='designAdvice'?null:review);
    if(planePicking())container.dataset.sectionPicking='true';else delete container.dataset.sectionPicking;
    panel.hidden=!session;if(!session){handles.hidden=true;return;}
    const spec=analysisCommand(session.command);$('#solid-analysis-title').textContent=spec.label;
    panel.setAttribute('aria-label',spec.label);
    $('#solid-analysis-compute').hidden=!['interference','designAdvice','fastenerStack'].includes(session.command);
    $('#solid-analysis-compute').textContent=['designAdvice','fastenerStack'].includes(session.command)?'Analyze':'Compute';
    $('#solid-analysis-compute').disabled=busy||(isStack(session.command)?!boltBodies(state().mesh?.bodies).length||(session.params.scope==='selected'&&!queryBodies(session.refs).length):session.command==='designAdvice'?session.refs.filter(r=>r.kind==='body').length!==1||session.refs.some(r=>resolve(r).status!=='ok')||!safeAdviceRule():session.refs.length<2);
    $('#solid-analysis-ok').hidden=['interference','designAdvice'].includes(session.command);
    $('#solid-analysis-ok').disabled=session.command==='section'?Boolean(problem)||!session.refs.length||session.finishing||!(exactShown()||sectionPending()):isStack(session.command)?(busy||Boolean(problem)||!session.computed||displayKey!==desiredKey()||!display?.preview):busy||Boolean(problem)||!session.refs.length||displayKey!==desiredKey()||!display||((session.command==='centerOfMass'||isSurface(session.command)||isManufacturing(session.command))&&!display.preview);
    $('#solid-analysis-cancel').textContent=busy?'Cancel computation':'Cancel';
    message.textContent=problem||(session.command==='designAdvice'?adviceProblem():'')||(session.finishing?'Finishing the section…':'')|| (session.pickingDirection?'Pick a '+session.pickingDirection+' direction in the viewport.':'')|| (busy?progress||analysisProgressText():session.command==='interference'&&!session.computed?'Select two or more bodies, then Compute.':'');
    const result=displayKey===desiredKey()?display?.preview:null;
    if(isStack(session.command)){
      results.innerHTML=result?stackResultHtml(result,{names:id=>bodyName(state(),id),issuesOnly:Boolean(session.issuesOnly),selected:session.stackRow,bodies:state().mesh?.bodies??[]}):'';
    }else if(isManufacturing(session.command)){
      results.innerHTML=manufacturingResultText(session.command,result,session.params);
    }else if(isSurface(session.command)){
      results.innerHTML=surfaceSummary(session.command,result,session.params);
    }else if(session.command==='centerOfMass'&&result) {
      results.innerHTML='<h3>Center of Mass</h3>'+result.center.map((x,i)=>`<button type="button" class="analysis-coordinate" data-coordinate="${x}">${'XYZ'[i]}: ${number(x)} mm</button>`).join('')+`<p>Volume: ${number(result.volume)} mm³</p>${massText(result)}`;
    } else if(session.command==='section') {
      const pickButton=$('#section-pick'),note=$('#section-prompt');
      if(pickButton){pickButton.setAttribute('aria-pressed',String(planePicking()));pickButton.textContent=planePicking()?'Picking…':'Pick';}
      if(note)note.textContent=planePicking()?sectionPickNote(pickContext()):'Pick chooses a different plane or face in the viewport.';
      // The area is only ever the exact one for the planes shown; while they are being computed it says so instead.
      const cap=exactShown()?.section?.caps;
      results.innerHTML=cap?`<p data-section-area="exact">Section area (all visible planes): ${number(cap.faces.reduce((sum,f)=>sum+f.area,0))} mm²</p>`:sectionPending()&&session.refs.length?'<p data-section-area="updating">Section area (all visible planes): updating…</p>':'';
    } else if(session.command==='interference'&&result) {
      const pairs=[...result.pairs].sort((a,b)=>session.sort==='volume'?b.volume-a.volume:(bodyName(state(),a.a)+bodyName(state(),a.b)).localeCompare(bodyName(state(),b.a)+bodyName(state(),b.b)));
      results.innerHTML=`<p>${result.checkedPairs} pairs checked · ${pairs.length} results</p><label>Sort results<select id="interference-sort"><option value="volume">Volume</option><option value="bodies">Bodies</option></select></label><div class="interference-pairs">${pairs.map(p=>`<div class="interference-pair">${p.kind==='coincident'||!(p.volume>0)?'<span class="interference-pick" aria-hidden="true"></span>':`<input type="checkbox" class="interference-pick" data-overlap="${escape(pairId(p))}" ${session.overlapPicks?.has(pairId(p))?'checked':''} aria-label="Select ${escape(bodyName(state(),p.a))} and ${escape(bodyName(state(),p.b))} overlap for Create Components">`}<button type="button" data-pair="${escape(pairId(p))}" aria-pressed="${session.row===pairId(p)}">${escape(bodyName(state(),p.a))} / ${escape(bodyName(state(),p.b))}<br>${p.kind==='coincident'?'Coincident faces · 0 mm³ · '+number(p.area)+' mm²':number(p.volume)+' mm³ overlap'}</button></div>`).join('')}</div><button type="button" id="interference-create" ${session.overlapPicks?.size?'':'disabled'} title="Create a new component for each selected overlap solid; the original bodies are unchanged">Create Components (${session.overlapPicks?.size??0})</button>`;
      $('#interference-sort').value=session.sort;
    }else results.replaceChildren();
    draw();
    container.dataset.solidAnalysis=JSON.stringify({command:session.command,busy,error:problem,refs:session.refs,result:isSurface(session.command)&&result?surfaceResultSummary(result):isManufacturing(session.command)&&result?manufacturingSummary(result):result,params:session.params,section:exactShown()?.section?.caps.faces??null,...(session.command==='section'?{picking:planePicking(),hover:sectionHoverKey(session.hover)||null,pending:sectionPending(),finishing:Boolean(session.finishing)}:{})});
  }
  function draw() {
    handles.hidden=session?.command!=='section'||!session.refs.length;
    if(handles.hidden)return;
    try {
      const p=sectionPlane(support(session.refs),{...session.params,pivot:session.refs[0]?.pivot}),at=viewport.project(p.origin);
      handles.style.left=at.x+'px';handles.style.top=at.y+'px';handles.hidden=!at.visible;
    }catch{handles.hidden=true;}
  }
  function sync(unavailable=false) {
    inSync=true;
    try {
      const key=doc(),aKey=assemblyKey();
      // Metadata alone (ownership, names, rules) never invalidates exact face and edge references or cached geometry; it does
      // re-resolve component references and make any Design Advice result obsolete.
      if(key===documentKey&&aKey!==assemblyState){
        assemblyState=aKey;if(review&&review.assembly!==aKey){review.stale=true;review.result={...review.result,packets:[]};}
        requestKey='';displayKey='';display=null;++requestSerial;store.reconcile(key+'|'+aKey,resolve);
        if(session){session.refs=session.refs.filter(r=>resolve(r).status==='ok');session.computed=false;sessionSerial++;renderFields();}schedule();
      }
      if(key!==documentKey){
        documentKey=key;assemblyState=aKey;if(review&&review.document!==key){review.stale=true;review.result={...review.result,packets:[]};}geometryCache.clear();topology=null;topologySerial++;requestKey='';displayKey='';display=null;++requestSerial;
        store.reconcile(key+'|'+aKey,resolve);
        if(session){session.refs=session.refs.filter(r=>resolve(r).status==='ok');session.computed=false;sessionSerial++;renderFields();}schedule();
      }
      if(unavailable&&session)close();
      const next=JSON.stringify([store.list().map(i=>[i.id,i.visible,i.revision,i.status]),editing()]);
      if(next!==revisionKey){revisionKey=next;requestKey='';schedule();}
      // Showing or hiding a body changes what a section cuts.
      const shown=JSON.stringify(sectionShown());if(shown!==shownKey){shownKey=shown;requestKey='';schedule();}
      // A recompute already scheduled draws (or clears) what is shown in this same task: nothing to clear before it.
      if(!shownDisplay()&&!scheduled)clearAnalyses();
      render();
    }finally{inSync=false;}
  }
  function start(command,{editing=null,bodies=[],invoker=document.activeElement}={}) {
    if(session)return;
    const item=editing?store.get(editing):null;
    session={command,editing,invoker,refs:(isStack(command)?item?.refs.filter(r=>r.kind!=='fastener'):item?.refs)??(command==='section'||command==='curvatureComb'||isStack(command)?[]:bodies.map(id=>({kind:'body',id}))),params:item?.params??(isStack(command)?stackDefaults():isManufacturing(command)?manufacturingDefaults(command):isSurface(command)?surfaceDefaults(command,viewport.viewPose().position):command==='section'?{offset:0,tilt0:0,tilt1:0,flip:false,hatch:true,color:'#e7b76a'}:{includeCoincidentFaces:false,selectBy:'body',massMode:'uniform'}),computed:false,sort:'volume',row:null,overlapPicks:new Set()};
    if(command==='section')setPicking(false);
    if(isManufacturing(command)){
      if(!item&&command==='designAdvice')session.refs=session.refs.slice(0,1);
      if(command!=='minimumRadius'&&!session.refs.some(r=>r.role==='direction'))session.refs.push({kind:'axis',axis:'z',role:'direction'});
    }
    sessionSerial++;requestKey='';problem='';renderFields();render();
    // The analysis engine starts and takes the exact model now, while the plane, bodies or settings are still being chosen.
    kernel.prepareAnalysis?.(resolveDocument());
    schedule();notify();panel.focus();
    if(['curvatureComb','draft','accessibility'].includes(command)&&!topology){
      const serial=++topologySerial;
      kernel.inspect(resolveDocument(),{op:'topology'}).then(result=>{
        if(serial!==topologySerial||!session||!['curvatureComb','draft','accessibility'].includes(session.command))return;
        topology=result;renderFields();render();
      }).catch(error=>{if(serial===topologySerial&&session){problem=error.message;render();}});
    }
  }
  function close() {
    if(!session){if(rulesUI.active)rulesUI.close();return;}
    const focus=session.invoker;session=null;sessionSerial++;requestSerial++;requestKey='';busy=false;problem='';display=null;displayKey='';provisional=null;
    kernel.cancelAnalysis();panel.hidden=true;handles.hidden=true;delete container.dataset.solidAnalysis;delete container.dataset.sectionPicking;
    schedule();notify();if(focus?.isConnected)focus.focus();
  }
  function accept(){
    if(!session||['designAdvice','interference'].includes(session.command)||$('#solid-analysis-ok').disabled)return;
    // A section is kept with its exact cut: one still being computed is finished first (recompute calls this again).
    if(session.command==='section'&&!exactShown()){session.finishing=true;render();notify();return;}
    const {command,params,editing}=session;
    // A retained stack remembers the inserted hardware it analyzed (plus any chosen parts) so edits to that hardware make it stale.
    const refs=isStack(command)?[...stackHardwareRefs(state().mesh?.bodies??[]),...session.refs]:session.refs;
    if(editing)store.edit(editing,{refs,params});else store.create({command,refs,params});
    close();
  }
  // A Browser component row (or a clicked body, when Components are chosen) toggles that component.
  function toggleComponent(id){
    if(!session||!['interference','centerOfMass'].includes(session.command)||!id)return false;
    if(selectBy()!=='component'){session.params.selectBy='component';session.refs=[];}
    session.refs=session.refs.some(r=>r.kind==='component'&&r.id===id)?session.refs.filter(r=>r.kind!=='component'||r.id!==id):[...session.refs,{kind:'component',id}];
    renderFields();change();return true;
  }
  function toggleBody(id){
    if(!session||['section','curvatureComb'].includes(session.command)||!id)return;
    if(isStack(session.command)){
      // With a result showing, a click on any body of a stack selects that stack; otherwise it chooses parts to analyze.
      const result=displayKey===desiredKey()?display?.preview:null,bolt=result&&stackOfBody(result,id);
      if(bolt){session.stackRow=session.stackRow===bolt?null:bolt;render();return;}
      if(session.params.scope!=='selected')return;
    }
    if(['interference','centerOfMass'].includes(session.command)&&selectBy()==='component'){
      const a=getAssembly(),owner=a&&componentForBody(a,id);if(owner&&owner.id!=='root')toggleComponent(owner.id);else{problem='That body is not in a component.';render();}return;
    }
    if(session.command==='designAdvice'){session.refs=[...session.refs.filter(r=>r.role==='direction'),{kind:'body',id}];renderFields();change();return;}
    session.refs=session.refs.some(r=>r.kind==='body'&&r.id===id)?session.refs.filter(r=>r.kind!=='body'||r.id!==id):[...session.refs,{kind:'body',id}];
    renderFields();change();
  }
  function pick(event){
    if(!session||event.button!==0)return;
    if(session.pickingDirection){
      const kind=session.pickingDirection,hit=kind==='face'?viewport.pickFace(event.clientX,event.clientY):viewport.pickInspectEdge(topology?.edges?.filter(e=>e.type==='LINE'&&bodyIds().includes(e.body))??[],event.clientX,event.clientY);
      if(hit&&(kind!=='face'||hit.plane)){setDirection(kind+':'+hit.body+':'+hit.index);session.pickingDirection=null;renderFields();change();}
    }else if(session.command==='curvatureComb'){
      const edge=viewport.pickInspectEdge(topology?.edges?.filter(e=>bodyIds().includes(e.body))??[],event.clientX,event.clientY);if(edge)addSubreference('edge',edge.body,edge.index);
    }else if(session.command==='isocurve'&&session.params.filter==='face'){
      const face=viewport.pickFace(event.clientX,event.clientY);if(face)addSubreference('face',face.body,face.index);
    }else if(session.command==='section'){
      // Only while picking: once a plane is chosen a stray click (or a short press near a section handle) never replaces it.
      if(!planePicking())return;
      const ref=sectionRef(sectionPickAt(event.clientX,event.clientY,event.shiftKey),doc());if(!ref)return;
      session.refs=[ref];setPicking(false);
      renderFields();change();
    }else{
      const id=viewport.pickBody(event.clientX,event.clientY);if(!id)return;
      toggleBody(id);
    }
  }
  function addSubreference(kind,body,index){
    const exists=session.refs.some(r=>r.kind===kind&&r.body===body&&r.index===index);
    session.refs=exists?session.refs.filter(r=>!(r.kind===kind&&r.body===body&&r.index===index)):[...session.refs,{kind,body,index,document:doc()}];
    renderFields();change();
  }
  function setDirection(value){
    const parts=value.split(':'),kind=parts[0],id=parts.slice(1).join(':');let ref;
    if(kind==='axis')ref={kind,axis:id,role:'direction'};
    else if(kind==='construction')ref={kind,id,role:'direction'};
    else{
      const index=Number(parts.at(-1)),body=parts.slice(1,-1).join(':'),hit=(kind==='face'?state().mesh?.faces:topology?.edges)?.find(r=>r.body===body&&r.index===index);
      if(!hit)throw new Error('The direction reference is missing.');
      const vector=kind==='face'?frameOf(hit.plane).normal:hit.b.map((x,i)=>x-hit.a[i]);
      ref={kind,body,index,vector,document:doc(),role:'direction'};
    }
    session.refs=[...session.refs.filter(r=>r.role!=='direction'),ref];
  }
  fields.addEventListener('change',event=>{
    if(!session)return;const target=event.target,id=target.id;
    if(target.id==='manufacturing-direction'){try{setDirection(target.value);change();}catch(error){problem=error.message;render();}return;}
    if(target.dataset.manufacturingParam){
      const key=target.dataset.manufacturingParam;
      try{session.params[key]=target.type==='checkbox'?target.checked:target.type==='number'?manufacturingNumber(target.value,key):target.value;validateManufacturing(session.command,session.params);if(key==='tolerance')renderFields();change();}catch(error){problem=error.message;displayKey='';render();}
      return;
    }
    if(target.dataset.body&&isManufacturing(session.command)){
      if(session.command==='designAdvice')session.refs=[...session.refs.filter(r=>r.role==='direction'),{kind:'body',id:target.dataset.body}];
      else session.refs=target.checked?[...session.refs,{kind:'body',id:target.dataset.body}]:session.refs.filter(r=>r.kind!=='body'||r.id!==target.dataset.body);
      renderFields();change();return;
    }
    if(target.dataset.param){
      try{
        const rebuild=['type','filter'].includes(target.dataset.param);
        readSurfaceParam(session,target,viewport.viewPose());if(rebuild)renderFields();
        change();
      }catch(error){problem=error.message;displayKey='';render();}
      return;
    }
    if(id==='surface-add-edge'||id==='surface-add-face'){if(target.value){const [body,index]=JSON.parse(target.value);addSubreference(id.endsWith('edge')?'edge':'face',body,index);}return;}
    // Issues-only is a view filter over the computed result, not part of what is analyzed, so it never invalidates the result.
    if(target.dataset.stack==='issuesOnly'){session.issuesOnly=target.checked;render();return;}
    if(target.dataset.stack==='scope'){session.params.scope=target.value;session.refs=[];renderFields();change();return;}
    if(target.dataset.stack==='factor'){try{session.params.engagementFactor=target.value;validateEngagementFactor(target.value);problem='';change();}catch(error){problem=error.message;session.computed=false;displayKey='';render();}return;}
    if(target.dataset.selectBy){session.params.selectBy=target.dataset.selectBy;session.refs=[];session.row=null;session.overlapPicks=new Set();renderFields();change();return;}
    if(target.id==='com-mass-mode'){session.params.massMode=target.value;renderFields();change();return;}
    if(target.dataset.component){const id=target.dataset.component;session.refs=target.checked?[...session.refs,{kind:'component',id}]:session.refs.filter(r=>r.kind!=='component'||r.id!==id);renderFields();change();return;}
    if(target.dataset.body){const body=target.dataset.body;session.refs=target.checked?[...session.refs,{kind:'body',id:body}]:session.refs.filter(r=>r.id!==body);renderFields();}
    else if(id==='section-support'){const [kind,name]=target.value.split(':');session.refs=kind==='origin'?[{kind,name}]:kind==='construction'?[{kind,id:name}]:kind==='face'?session.refs:[];setPicking(false);}
    else if(id.startsWith('section-')){const key=id.slice(8);session.params[key]=target.type==='checkbox'?target.checked:target.type==='color'?target.value:Number(target.value);change(true);return;}
    else if(id==='interference-coincident')session.params.includeCoincidentFaces=target.checked;
    change();
  });
  // Arrow Up / Down in Offset or an Angle: one whole millimetre or degree at a time (section-rules.js sectionStep).
  fields.addEventListener('keydown',event=>{
    const key=event.target.id?.startsWith('section-')?event.target.id.slice(8):'';
    if(!session||session.command!=='section'||!['offset','tilt0','tilt1'].includes(key)||!['ArrowUp','ArrowDown'].includes(event.key)||event.altKey||event.ctrlKey||event.metaKey)return;
    event.preventDefault();
    const typed=event.target.value===''?session.params[key]:Number(event.target.value);
    const value=sectionStep(key,Number.isFinite(typed)?typed:session.params[key],event.key==='ArrowUp'?1:-1);
    event.target.value=String(value);
    if(value===session.params[key])return;
    session.params[key]=value;change(true);
  });
  fields.addEventListener('click',event=>{
    if(event.target.id==='advice-manage-rules'){rulesUI.open();return;}
    if(event.target.id==='section-pick'&&session?.command==='section'){setPicking(!planePicking());render();notify();return;}
    if(event.target.id==='manufacturing-pick-face'||event.target.id==='manufacturing-pick-edge'){session.pickingDirection=event.target.id.endsWith('face')?'face':'edge';render();return;}
    const remove=event.target.closest('[data-remove-ref]');if(remove){session.refs.splice(Number(remove.dataset.removeRef),1);renderFields();change();return;}
    if(event.target.id==='analysis-select-all'){session.refs=[...session.refs.filter(r=>r.role==='direction'),...bodyIds().map(id=>({kind:'body',id}))];renderFields();change();}});
  results.addEventListener('click',async event=>{
    const row=event.target.closest('[data-pair]');if(row){session.row=session.row===row.dataset.pair?null:row.dataset.pair;publish();render();}
    const coordinate=event.target.closest('[data-coordinate]');if(coordinate){try{await navigator.clipboard.writeText(coordinate.dataset.coordinate);message.textContent='Copied coordinate.';}catch{message.textContent='Clipboard unavailable.';}}
  });
  results.addEventListener('change',event=>{
    if(event.target.id==='interference-sort'){session.sort=event.target.value;render();}
    if(event.target.dataset.overlap!==undefined){const set=session.overlapPicks??=new Set();event.target.checked?set.add(event.target.dataset.overlap):set.delete(event.target.dataset.overlap);render();}
  });
  // Create Components: ask the exact kernel for each selected overlap solid, then hand the geometry to the asset command, which
  // inserts the new solids and their components in one history step. The original bodies are never edited.
  async function createComponents(){
    const result=display?.preview;if(!session||!result||!session.overlapPicks?.size)return;
    const picks=result.pairs.filter(p=>session.overlapPicks.has(pairId(p))&&p.kind!=='coincident'&&p.volume>0),serial=++requestSerial;
    busy=true;problem='';render();
    try{
      const geometry=[],groups=[];
      for(const p of picks){
        message.textContent='Computing overlap solid '+(groups.length+1)+' of '+picks.length+'…';
        const answer=await kernel.analyze(resolveDocument(),{op:'interferenceGeometry',pairs:[[p.a,p.b]]});
        if(serial!==requestSerial)return;
        groups.push({name:'Overlap '+bodyName(state(),p.a)+' ∩ '+bodyName(state(),p.b),count:answer.geometry.length,pair:[p.a,p.b],volume:p.volume});geometry.push(...answer.geometry);
      }
      busy=false;close();
      if(!onCreateComponents({geometry,groups})){problem='Finish the current command first.';}
    }catch(error){if(serial!==requestSerial)return;busy=false;problem=error.message;render();}
  }
  results.addEventListener('click',event=>{
    if(event.target.id==='interference-create')void createComponents();
    const row=event.target.closest('[data-stack-row]');
    if(row&&session){session.stackRow=session.stackRow===row.dataset.stackRow?null:row.dataset.stackRow;render();changed();}
  });
  $('#solid-analysis-close').onclick=close;$('#solid-analysis-cancel').onclick=close;$('#solid-analysis-ok').onclick=accept;
  $('#solid-analysis-compute').onclick=()=>{if(session.command==='designAdvice'){try{session.rule=adviceRule(session.refs);}catch(error){problem=error.message;render();return;}}session.computed=true;sessionSerial++;requestKey='';schedule();};
  handles.addEventListener('pointerdown',event=>{
    const button=event.target.closest('[data-axis]');if(!button||!session)return;
    event.preventDefault();button.setPointerCapture(event.pointerId);
    drag={id:event.pointerId,key:button.dataset.axis,y:event.clientY,value:session.params[button.dataset.axis]};
  });
  // Offset in whole millimetres, angles in whole degrees (Alt: free); a move that lands on the same value changes nothing.
  handles.addEventListener('pointermove',event=>{
    if(!drag||event.pointerId!==drag.id||!session)return;
    const scale=drag.key==='offset'?viewport.unitsPerPixel(sectionPlane(support(session.refs),{...session.params,pivot:session.refs[0]?.pivot}).origin):.5;
    const value=sectionDragValue(drag.key,drag.value,(drag.y-event.clientY)*scale,event.altKey);
    if(value===session.params[drag.key])return;
    session.params[drag.key]=value;
    const input=$('#section-'+drag.key);if(input)input.value=String(value);
    change(true);
  });
  handles.addEventListener('pointerup',()=>{drag=null;});handles.addEventListener('pointercancel',()=>{drag=null;});
  store.subscribe(()=>{schedule();});
  // The legacy density of a body from its plastic rule, for the one density resolver (materials.js bodyDensity): { density, rule } | null.
  const plasticRuleDensity=body=>{try{const rule=ruleOfBody(body);return Number.isFinite(rule?.density)&&rule.density>0?{density:rule.density,rule}:null;}catch{return null;}};
  return {get active(){return Boolean(session)||rulesUI.active;},openRules:()=>rulesUI.open(),rules:rulesUI.store,plasticRuleDensity,start,close,sync,draw,render,toggleBody,selectedBodies:()=>!session||['section','curvatureComb'].includes(session.command)?[]:isManufacturing(session.command)?session.refs.filter(r=>r.kind==='body').map(r=>r.id):isStack(session.command)?(session.stackRow&&displayKey===desiredKey()&&display?.preview?stackMembers(display.preview,session.stackRow):[]):['interference','centerOfMass'].includes(session.command)?queryBodies(session.refs):targetBodies(session.refs),setBodies(ids,component){if(component)toggleComponent(component);},
    pointerDown(event){press={x:event.clientX,y:event.clientY,id:event.pointerId};},
    planePicking,
    // Pre-selects what a click would choose while picking; true when the hover changed (the caller redraws).
    pointerMove(event){
      hoverAt={x:event.clientX,y:event.clientY};if(!planePicking())return false;
      return setHover(event.buttons?null:sectionPickAt(event.clientX,event.clientY,event.shiftKey));
    },
    // Shift pressed or released over the viewport while picking: the hover follows at the last pointer position; true when it changed.
    shiftChanged(shift){return Boolean(hoverAt&&planePicking())&&setHover(sectionPickAt(hoverAt.x,hoverAt.y,shift));},
    pointerLeave(){hoverAt=null;if(!session?.hover)return false;session.hover=null;return true;},
    // The viewport highlight while picking: the hovered flat face or origin plane (construction planes: constructionStatus).
    pickHighlight:()=>planePicking()?(session.hover?.face?{face:session.hover.face}:{origin:session.hover?.origin??null}):null,
    constructionStatus:()=>({hover:planePicking()?session.hover?.construction??null:null,chosen:null}),
    prompt:()=>planePicking()?pickPrompt():'',
    statusText:()=>planePicking()?sectionPickStatus(pickContext()):'Inspect analysis · Esc: Close',
    pointerUp(event){if(press&&event.pointerId===press.id&&Math.hypot(event.clientX-press.x,event.clientY-press.y)<=5)pick(event);press=null;},
    key(event){if(!session||rulesUI.active)return false;if(event.key==='Escape'){close();event.preventDefault();return true;}if(event.key==='Enter'&&!event.target.closest('button,select')){
      // Commit native input change before deciding whether the matching preview is ready.
      const before=sessionSerial,input=event.target.closest('input');
      if(input&&panel.contains(input))input.blur();
      if(before===sessionSerial)accept();
      event.preventDefault();return true;
    }return false;},
    edit(id){const item=store.get(id);if(item)start(item.command,{editing:id});}
  };
}
