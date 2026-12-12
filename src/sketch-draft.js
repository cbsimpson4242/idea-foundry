import { createSketchPattern, updateSketchPattern, removeSketchPattern, patternOwnedIds, patternRelations, reconcileSketchPatternEdit } from './sketch-patterns.js';
import { allocate, constraintRefs, entityPointIds } from './sketch-model.js';
import { editHandle } from './sketch-handles.js';
import { buildShape } from './sketch-create.js';
import { addConstraint, dragPoint, setDimension, setDriven, settleTangentKinds, validateSketch } from './sketch-solver.js';
import { breakProjection } from './sketch-project.js';
import { relabel } from './sketch-dimension.js';
import { pruneExpressions, withExpression } from './parameters.js';
import { createText, updateText } from './sketch-text-edit.js';
import { textOfLine } from './sketch-text-model.js';

// A command-local history. No worker or document history until Finish.
export function createSketchDraft(initial) {
 let history=[structuredClone(initial)], cursor=0;
 const current=()=>history[cursor];
 // Dimension expressions (sketch.expressions['dim.<id>'], parameters.js) follow the sketch; those of dimensions that are gone or
 // made driven are dropped.
 const accept=(s)=>{validateSketch(s);if(s.expressions===undefined&&current().expressions)s.expressions=structuredClone(current().expressions);const kept=pruneExpressions(s);if(kept!==s){if(kept.expressions)s.expressions=kept.expressions;else delete s.expressions;}if(s.expressions&&!Object.keys(s.expressions).length)delete s.expressions;history=history.slice(0,cursor+1);history.push(structuredClone(s));cursor++;return s;};
 const result=(r)=>{if(r.ok)accept(r.sketch);return r;};
 return {
  get sketch(){return structuredClone(current());},
  // The current state itself, not a copy (read-only): its identity changes with every accepted change (recovery copies compare it).
  get head(){return current();},
  get canUndo(){return cursor>0;},get canRedo(){return cursor<history.length-1;},
  undo(){if(cursor>0)cursor--;},redo(){if(cursor<history.length-1)cursor++;},
  replace:accept,
  constrain(c){return result(addConstraint(current(),c));},
  // Accept the result of a Modify tool (sketch-modify.js): { ok, sketch } or a refusal, unchanged.
  modify(r){return result(r);},
  // `text`: what was typed, when it is an expression (stored with the dimension); a plain number clears the expression.
  dimension(id,value,text=null){const r=setDimension(current(),id,value);if(r.ok)r.sketch.expressions=withExpression(r.sketch,`dim.${id}`,text??'').expressions??{};return result(r);},
  driven(id,flag){return result(setDriven(current(),id,flag));},
  // Where a dimension's label sits: one Undo step. An angle's label dragged into a sector beside the one it measured measures
  // the angle there instead (sketch-dimension.js relabel), in the same step; the geometry does not change.
  label(id,offset){const s=structuredClone(current()),i=s.constraints.findIndex(c=>c.id===id);if(i<0)return {ok:false,error:'That dimension no longer exists.'};s.constraints[i]=relabel(s,s.constraints[i],offset.map(v=>Math.round(v*1e6)/1e6));accept(s);return {ok:true};},
  // Project: a new link whose geometry the kernel computes (adopt() fills it in, in the same Undo step).
  project(source){const s=structuredClone(current());s.projections=[...(s.projections??[])];const id=allocate(s,'j');s.projections.push({id,source});accept(s);return {ok:true,id};},
  adopt(data){const s={...structuredClone(current()),...structuredClone(data)};validateSketch(s);history[cursor]=s;return {ok:true};},
  breakLink(id){return result(breakProjection(current(),id));},
  unfix(ids){const s=structuredClone(current()),gone=new Set(ids);const before=s.constraints.length;s.constraints=s.constraints.filter(c=>!(c.type==='fix'&&[c.entity,...(c.points??[])].some(id=>gone.has(id))));if(s.constraints.length===before)return {ok:false,error:'Nothing selected is fixed.'};accept(s);return {ok:true};},
  // `options.drag`: a pointer drag (dragPoint `drag`).
  drag(id,p,options){return result(dragPoint(current(),id,p,options));},
  pattern(spec){return result(createSketchPattern(current(),spec));},
  updatePattern(id,changes){return result(updateSketchPattern(current(),id,changes));},
  removePattern(id){return result(removeSketchPattern(current(),id));},
  handle(id,action,value,options){
   if(!current().patterns?.length)return result(editHandle(current(),id,action,value,options));
   const input=settleTangentKinds(structuredClone(current())),linked=patternRelations(input);delete input.patterns;
   const dependent=new Set([...linked.points.keys(),...linked.entities.keys()]);
   // Constraints on pattern copies are left out of the edit: a Tangent kept whose On curve is left out holds its stored kind
   // on its own, which is why the kinds are settled first (as before a delete).
   const refs=c=>constraintRefs(c);
   input.constraints=input.constraints.filter(c=>!refs(c).some(id=>dependent.has(id)));
   const edited=editHandle(input,id,action,value,options);
   if(edited.ok)edited.sketch.constraints=current().constraints.map(c=>edited.sketch.constraints.find(q=>q.id===c.id)??structuredClone(c));
   return result(edited.ok?reconcileSketchPatternEdit(current(),edited.sketch):edited);
  },
  // One Create tool action (see sketch-create.js). Returns { ok, entities, notes } after accepting it.
  // `extras(sketch, entities)`: constraints and dimensions to add with the new geometry in the same Undo step (typed sizes,
  // inferred constraints: sketch-typed.js, sketch-infer.js), as [{ spec, text, quiet }]. Each goes through the solver in
  // order; one it refuses (over-constrained, conflicting, already there) is left out, with a note unless `quiet`. `text`:
  // the expression a dimension keeps. `added` lists the constraint ids made, in order.
  // Sketch text (sketch-text-edit.js): a new text and its baseline, or a text's fields and angle changed, as one step each.
  text(spec){return result(createText(current(),spec));},
  editText(id,values,options){return result(updateText(current(),id,values,options));},
  draw(tool,positions,construction=false,merge=true,options={},extras=null){
   let s=structuredClone(current());
   const made=buildShape(s,tool,positions,{...options,construction,merge});
   const added=[];
   if(extras){
    validateSketch(s);
    for(const item of extras(structuredClone(s),made.entities)??[]){
     const r=addConstraint(s,item.spec);
     if(!r.ok){if(!item.quiet&&r.code!=='duplicate')made.notes.push(`the typed ${item.key??'value'} was not added as a dimension: ${r.error.replace(/\.$/,'')}`);continue;}
     s=r.sketch;added.push(r.constraint);
     if(item.text)s.expressions={...(s.expressions??{}),[`dim.${r.constraint}`]:item.text};
    }
   }
   accept(s);
   return {ok:true,...made,added};
  },
  remove(ids){
   const owned=patternOwnedIds(current());
   if(ids.some(id=>owned.has(id)))return {ok:false,code:'pattern',error:'Remove the sketch pattern before deleting its source or generated geometry.'};
   const s=structuredClone(current()); const gone=new Set(ids);
   // A Tangent whose point is let go (its On curve deleted) holds the kind of touch on its own: take it from the geometry while
   // the point still holds it (a sketch saved before the kind was kept may store a stale one).
   settleTangentKinds(s);
   // A text goes with its baseline (which it owns), and the baseline with its text.
   for(const e of s.entities)if(e.kind==='text'&&gone.has(e.id))gone.add(e.line);
   s.entities=s.entities.filter(e=>!gone.has(e.id)&&!entityPointIds(e).some(p=>gone.has(p)));
   s.entities=s.entities.filter(e=>e.kind!=='text'||s.entities.some(l=>l.id===e.line));
   const entities=new Set(s.entities.map(e=>e.id));const used=new Set(s.entities.flatMap(entityPointIds));
   s.points=s.points.filter(p=>used.has(p.id));
   s.constraints=s.constraints.filter(c=>!gone.has(c.id)&&constraintRefs(c).every(id=>entities.has(id)||used.has(id)));
   if(s.projections){s.projections=s.projections.filter(p=>!gone.has(p.id)&&(s.entities.some(e=>e.projected===p.id)||!structuredClone(current()).entities.some(e=>e.projected===p.id)));s.entities=s.entities.filter(e=>e.projected===undefined||s.projections.some(p=>p.id===e.projected));if(!s.projections.length)delete s.projections;}
   return accept(s);
  },
  construction(ids){
   const s=structuredClone(current()),linked=patternRelations(s);
   if(ids.some(id=>linked.entities.has(id)))return {ok:false,code:'pattern',error:'Change construction on the pattern source, not a generated copy.'};
   if(ids.some(id=>textOfLine(s,id)))return {ok:false,code:'text',error:'A text\'s baseline is always construction geometry.'};
   s.entities.forEach(e=>{if(ids.includes(e.id))e.construction=!e.construction;});
   if(s.patterns?.length)return result(reconcileSketchPatternEdit(current(),s));
   return accept(s);
  },
 };
}
