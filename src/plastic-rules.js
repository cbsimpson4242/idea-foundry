const positive=(value,name)=>{if(!Number.isFinite(value)||value<=0)throw new Error(name+' must be greater than zero.');return value;};
const nonnegative=(value,name)=>{if(!Number.isFinite(value)||value<0)throw new Error(name+' cannot be negative.');return value;};
export function plasticRule(input){
 if(!input||typeof input.name!=='string'||!input.name.trim())throw new Error('Name the plastic rule.');
 const rule={id:String(input.id??'design-default'),name:input.name.trim(),material:String(input.material??'User-defined plastic'),nominalThickness:positive(input.nominalThickness,'Nominal thickness'),minThickness:positive(input.minThickness,'Minimum thickness'),maxThickness:positive(input.maxThickness,'Maximum thickness'),maxVariationPct:nonnegative(input.maxVariationPct,'Thickness variation'),minDraft:nonnegative(input.minDraft,'Minimum draft angle'),knifeGap:nonnegative(input.knifeGap,'Knife-edge gap threshold')};
 if(rule.minThickness>rule.nominalThickness||rule.nominalThickness>rule.maxThickness)throw new Error('Nominal thickness must lie within the thickness range.');
 if(rule.minDraft>90)throw new Error('Minimum draft angle cannot exceed 90°.');
 if(input.density!==undefined&&input.density!==null&&input.density!=='')rule.density=positive(Number(input.density),'Density');
 else rule.density=null;
 rule.densityUnits='g/cm³';
 return rule;
}
export function createPlasticRuleStore(){
 let next=1,selected=null;const rules=new Map(),assignments=new Map(),listeners=new Set();
 const emit=()=>listeners.forEach(fn=>fn()),copy=value=>value?structuredClone(value):null;
 return {
  list:()=>[...rules.values()].map(copy),get:id=>copy(rules.get(id)),get defaultId(){return selected;},
  create(input){while(rules.has('plastic-rule-'+next))next++;const id='plastic-rule-'+next++,rule=plasticRule({...input,id});rules.set(id,rule);if(!selected)selected=id;emit();return copy(rule);},
  edit(id,input){if(!rules.has(id))throw new Error('That plastic rule is missing.');const rule=plasticRule({...input,id});rules.set(id,rule);emit();return copy(rule);},
  remove(id){if(!rules.has(id))throw new Error('That plastic rule is missing.');rules.delete(id);for(const [component,rule] of assignments)if(rule===id)assignments.delete(component);if(selected===id)selected=rules.keys().next().value??null;emit();},
  setDefault(id){if(!rules.has(id))throw new Error('That plastic rule is missing.');selected=id;emit();},
  assign(component,id){if(!component||!rules.has(id))throw new Error('Choose a component and an existing plastic rule.');assignments.set(component,id);emit();},
  resolve:component=>copy(rules.get(assignments.get(component)??selected)),
  subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},
  export(){return {rules:[...rules.values()].map(copy),defaultId:selected,assignments:[...assignments]};},
  import(data){const restored=new Map((data?.rules??[]).map(input=>{const rule=plasticRule(input);return [rule.id,rule];}));if(new Set(restored.keys()).size!==(data?.rules??[]).length)throw new Error('Plastic rule IDs must be unique.');const bound=new Map(data?.assignments??[]);if(data?.defaultId&&!restored.has(data.defaultId))throw new Error('The default plastic rule is missing.');for(const id of bound.values())if(!restored.has(id))throw new Error('An assigned plastic rule is missing.');rules.clear();restored.forEach((r,id)=>rules.set(id,r));assignments.clear();bound.forEach((r,c)=>assignments.set(c,r));selected=data?.defaultId??restored.keys().next().value??null;next=1;while(rules.has('plastic-rule-'+next))next++;emit();}
 };
}
