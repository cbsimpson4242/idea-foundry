# Linked sketch pattern API (v1)

`src/sketch-patterns.js`: pure `createSketchPattern(sketch,spec)`, `updateSketchPattern(sketch,id,changes)`, `removeSketchPattern(sketch,id)`.
Success `{ok:true,sketch,pattern}` (recipe object; omitted on removal); failure `{ok:false,code,error}`. No input mutations.
Draft: `pattern(spec)`, `updatePattern(id,changes)`, `removePattern(id)`; local Undo/Redo.

## Specs
Common `{kind:'rectangular'|'circular',entities:[entityId,...],suppressed:[]}`.
Sources: existing lines/circles/arcs, not generated entities. Sources and kind cannot change on update. No nested patterns/cycles. Construction flags follow sources. Maximum 100 active/nominal slots, 100 source entities, and 1000 materialized entities per recipe.

Rectangular `directions:[{vector:[1,0],count:3,distance:10,mode:'spacing',symmetric:false},{vector:[0,1],count:1,distance:10,mode:'spacing',symmetric:false}]`.
One or two directions. Vectors normalized. `extent` divides signed distance by count-1. Distance nonzero for count>1. Counts include original. Symmetric means count EACH side including source: indices -(count-1)..count-1; extent to each extreme. Slot keys `i,j`, e.g. `1,0`, `-1,0`; original `0,0` cannot suppress.

Circular `{center:[u,v],count:6,angle:360,mode:'full',symmetric:false}`.
Degrees. `full`: count slots around signed 360, no duplicate endpoint. `angle`: count slots across signed angle including endpoint. Symmetric angle indices -(count-1)..count-1; angle to each extreme. Symmetric full refused. Slot keys integer strings (`1`, `-1`); original `0` cannot suppress. Nonzero angles, distinct transforms and noncoincident entities required.

## Persistence/UI
Optional sketch `patterns:[]`; materialized ordinary points/entities for active copies.
Recipe = normalized spec + `id`, `instances:[{key,suppressed,points:{sourcePointId:copyPointId},entities:{sourceEntityId:copyEntityId}}]`, `glyph:{point:[u,v]}`.
Instances retain suppressed and retired slots as ID reservations; suppressed copies absent from geometry. Pass stable slot keys in `suppressed`. Surviving, restored and shrunk/regrown slots retain IDs. Reopen reads recipe directly; glyph point local sketch coordinates. Shared allocator prevents collisions. JSON data only.

## Links/edits
Solver eliminates generated variables: exact transformed source coordinates/radii. Source dimensions/drags/draft handles update copies. Generated point drag inverse-transforms target onto source; copy constraints propagate or fail atomically. Direct copy handles refused (edit source, constraints or recipe instead). Source construction toggles propagate; direct copy toggle refused.
Draft entity/point deletion involving a pattern refuses atomically. Remove pattern first (copies removed, sources kept). Suppression/count reduction/removal refuses if disappearing geometry has user constraints; remove constraints first. Invalid/missing links, malformed recipes, ID collisions and coincident geometry refuse. Legacy sketches without patterns unaffected.

## Canvas anchors
Each stored instance also has `active:boolean`, `anchor:[u,v]` in local sketch coordinates,
including suppressed/retired slots. Source slot is not included in instances (use `glyph.point`).
Rectangular direction handle endpoints: glyph.point + normalized vector * distance
(`extent`) or vector * distance * (count-1) (`spacing`); symmetric opposite handle is its negative.
Circular center is `center`; angular handle can use any noncentral source point rotated by angle.
Updates replace the `directions` array as a whole; suppressed replaces the whole key list.

## Validation and parity qualification

Stored recipes must be canonical normalized records, not raw command specs: unit direction vectors, explicit normalized mode/symmetric fields and normalized circular full-turn angle. Validation checks the stored recipe itself before replay; it does not validate one normalized temporary while evaluating a different raw record. Stale materialized coordinates, glyphs, mappings and slot state are refused. Retired slots from a former second direction remain valid reservations when that direction is removed; regrowth restores their IDs.

The symmetric count/extent description above is the **implemented contract**, not verified Autodesk equivalence. Autodesk's instructions confirm independent sketch direction choices but do not explicitly settle total-versus-per-side quantity or full-versus-half extent for Symmetric. See "Open numerical equivalence gate" in `PATTERNS.md`; this remains an explicit reference-product acceptance question rather than an assumption that solid/sketch differences are correct.
