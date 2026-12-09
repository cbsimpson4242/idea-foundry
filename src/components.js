
const ROOT='root';
const PALETTE=['#6ca7db','#e3ae61','#88bd83','#ca8bbb','#e27d75','#a49cdb','#63b6ad','#d2bd66','#91abbb','#bd9c86'];
const clone=value=>structuredClone(value);
const id=value=>typeof value==='string'&&value.length>0&&value.length<=160;
const root=()=>({id:ROOT,name:'Root',parent:null,hidden:false,color:null,plasticRule:null});
export function emptyAssembly(){return {version:1,components:[root()],owners:[]};}
export function validateAssembly(input){
 if(!input||input.version!==1||!Array.isArray(input.components)||!Array.isArray(input.owners))throw new Error('Choose a version 1 component document.');
 if(input.components.length>10000||input.owners.length>100000)throw new Error('The component document exceeds its item budget.');
 const components=input.components.map(c=>{
  if(!id(c?.id)||typeof c.name!=='string'||!c.name.trim()||c.name.trim().length>128)throw new Error('Components need unique identifiers and names.');
  if(c.parent!==null&&!id(c.parent))throw new Error('Choose a valid parent component.');
  if(c.hidden!==undefined&&typeof c.hidden!=='boolean')throw new Error('Component visibility must be a boolean.');
  if(c.color!=null&&!/^#[0-9a-f]{6}$/i.test(c.color))throw new Error('Choose a six-digit component color.');
  if(c.plasticRule!=null&&!id(c.plasticRule))throw new Error('Choose a valid plastic rule identifier.');
  if(c.grounded!==undefined&&typeof c.grounded!=='boolean')throw new Error('Component grounding must be a boolean.');
  if(c.grounded&&c.id===ROOT)throw new Error('The root component is always fixed; it cannot be grounded.');
  // Grounded (Assemble, version 12): joints and dragging never move the component. Absent unless true, so older documents are unchanged.
  return {id:c.id,name:c.name.trim(),parent:c.parent,hidden:Boolean(c.hidden),color:c.color??null,plasticRule:c.plasticRule??null,...(c.grounded?{grounded:true}:{})};
 });
 const byId=new Map(components.map(c=>[c.id,c]));
 if(byId.size!==components.length||!byId.has(ROOT)||byId.get(ROOT).parent!==null||components.some(c=>c.id!==ROOT&&c.parent===null))throw new Error('The component tree needs one unique root.');
 for(const c of components){
  const seen=new Set();let next=c;
  while(next){if(seen.has(next.id))throw new Error('Components cannot contain themselves or form a cycle.');seen.add(next.id);if(next.parent!==null&&!byId.has(next.parent))throw new Error('A parent component is missing.');next=byId.get(next.parent);}
 }
 const owners=input.owners.map(o=>{if(!id(o?.body)||!byId.has(o.component))throw new Error('Body ownership needs an existing component.');return {body:o.body,component:o.component};});
 if(new Set(owners.map(o=>o.body)).size!==owners.length)throw new Error('Each body can belong to only one component.');
 // Hidden bodies (the Browser's body eye): a display filter like a component's `hidden`, listed by body. Absent when empty,
 // so older documents are unchanged. Ids of bodies that rolled back or went away are kept, so they come back hidden.
 if(input.hiddenBodies!==undefined&&(!Array.isArray(input.hiddenBodies)||input.hiddenBodies.length>100000||!input.hiddenBodies.every(id)||new Set(input.hiddenBodies).size!==input.hiddenBodies.length))throw new Error('Hidden bodies must be a list of different body identifiers.');
 return {version:1,components,owners,...(input.hiddenBodies?.length?{hiddenBodies:[...input.hiddenBodies]}:{})};
}
export function componentForBody(assembly,body){
 return assembly.components.find(c=>c.id===(assembly.owners.find(o=>o.body===body)?.component??ROOT));
}
export function componentBodies(assembly,component,bodyIds,{nested=true}={}){
 if(!assembly.components.some(c=>c.id===component))throw new Error('That component is missing.');
 const included=new Set([component]);
 if(nested){let changed=true;while(changed){changed=false;for(const c of assembly.components)if(included.has(c.parent)&&!included.has(c.id)){included.add(c.id);changed=true;}}}
 return bodyIds.filter(body=>included.has(componentForBody(assembly,body).id));
}
export const isBodyHidden=(assembly,body)=>Boolean(assembly.hiddenBodies?.includes(body));
// Bodies neither hidden themselves nor inside a hidden component (or one of its ancestors).
export function visibleBodyIds(assembly,bodyIds){
 const byId=new Map(assembly.components.map(c=>[c.id,c])),hidden=new Set(assembly.hiddenBodies??[]);
 return bodyIds.filter(body=>{if(hidden.has(body))return false;let c=componentForBody(assembly,body);while(c){if(c.hidden)return false;c=byId.get(c.parent);}return true;});
}
export function componentColor(assembly,component){
 const c=assembly.components.find(c=>c.id===component);if(!c)throw new Error('That component is missing.');
 if(c.color)return c.color;
 let hash=2166136261;for(const letter of component){hash^=letter.codePointAt(0);hash=Math.imul(hash,16777619);}
 return PALETTE[(hash>>>0)%PALETTE.length];
}
export function effectivePlasticRule(assembly,component,rules){
 const byId=new Map(assembly.components.map(c=>[c.id,c]));let c=byId.get(component);
 if(!c)throw new Error('That component is missing.');
 while(c){if(c.plasticRule){const rule=rules.get(c.plasticRule);if(!rule)throw new Error('The assigned plastic rule is missing.');return rule;}c=byId.get(c.parent);}
 return rules.resolve(ROOT);
}
export function applyAssemblyAction(original,action,{bodyIds=[]}={}){
 const assembly=validateAssembly(original),byId=new Map(assembly.components.map(c=>[c.id,c]));
 const need=key=>{const c=byId.get(key);if(!c)throw new Error('That component is missing.');return c;};
 switch(action?.type){
 case 'create':{
  const parent=action.parent??ROOT;need(parent);let next=1;while(byId.has('component-'+next))next++;
  const identifier=action.id??'component-'+next;if(byId.has(identifier))throw new Error('The component identifier already exists.');
  assembly.components.push({...root(),id:identifier,name:action.name??'Component '+next,parent});break;
 }
 case 'rename':need(action.component).name=action.name;break;
 case 'reparent':{
  const c=need(action.component);if(c.id===ROOT)throw new Error('The root cannot be reparented.');need(action.parent);c.parent=action.parent;break;
 }
 case 'assign':{
  need(action.component);
  if(!Array.isArray(action.bodies)||!action.bodies.length||new Set(action.bodies).size!==action.bodies.length||action.bodies.some(body=>!bodyIds.includes(body)))throw new Error('Select existing different bodies.');
  const moved=new Set(action.bodies);assembly.owners=assembly.owners.filter(o=>!moved.has(o.body));
  if(action.component!==ROOT)assembly.owners.push(...action.bodies.map(body=>({body,component:action.component})));break;
 }
 case 'remove':{
  const c=need(action.component);if(c.id===ROOT)throw new Error('The root cannot be removed.');
  assembly.components=assembly.components.filter(item=>item.id!==c.id);
  for(const item of assembly.components)if(item.parent===c.id)item.parent=c.parent;
  for(const owner of assembly.owners)if(owner.component===c.id)owner.component=c.parent;
  assembly.owners=assembly.owners.filter(owner=>owner.component!==ROOT);break;
 }
 case 'visibility':need(action.component).hidden=action.hidden;break;
 case 'bodyVisibility':{
  // Show or hide bodies themselves; their component's own visibility is unchanged.
  if(!Array.isArray(action.bodies)||!action.bodies.length||action.bodies.some(body=>!bodyIds.includes(body)))throw new Error('Select existing bodies.');
  if(typeof action.hidden!=='boolean')throw new Error('Body visibility must be a boolean.');
  const changed=new Set(action.bodies),kept=(assembly.hiddenBodies??[]).filter(body=>!changed.has(body));
  const next=action.hidden?[...kept,...changed]:kept;
  if(next.length)assembly.hiddenBodies=next;else delete assembly.hiddenBodies;break;
 }
 case 'showAllBodies':delete assembly.hiddenBodies;break;
 case 'cycleColor':{
  const c=need(action.component),current=componentColor(assembly,c.id),used=new Set(assembly.components.filter(other=>other.id!==c.id).map(other=>componentColor(assembly,other.id)));
  const start=PALETTE.indexOf(current);
  const candidates=Array.from({length:PALETTE.length},(_,i)=>PALETTE[(Math.max(0,start)+i+1)%PALETTE.length]);
  c.color=candidates.find(color=>!used.has(color))??candidates[0];break;
 }
 case 'color':need(action.component).color=action.color;break;
 case 'plasticRule':need(action.component).plasticRule=action.rule;break;
 case 'ground':{const c=need(action.component);if(c.id===ROOT)throw new Error('The root component is always fixed; it cannot be grounded.');if(action.grounded)c.grounded=true;else delete c.grounded;break;}
 default:throw new Error('Unknown component action.');
 }
 return validateAssembly(assembly);
}
