export const SURFACE_COMMAND_IDS=['curvatureComb','curvatureMap','environmentMap','isocurve','zebra'];
export const isSurface=id=>SURFACE_COMMAND_IDS.includes(id);
export const surfaceDefaults=(command,observer)=>({
 curvatureComb:{density:20,scale:10},
 curvatureMap:{type:'gaussian',bands:false,scale:100,limit:.1,opacity:100,highQuality:false},
 environmentMap:{environment:'studio',rotation:0,mirror:true},
 isocurve:{direction:'both',count:5,combs:false,density:20,scale:10,filter:'body'},
 zebra:{direction:'vertical',repeats:12,opacity:100,lock:false,observer,highQuality:false},
})[command];
export const targetBodies=refs=>[...new Set(refs.map(r=>r.kind==='body'?r.id:r.body))];
export function surfaceQuery(item){
 const {command,params,refs}=item;validateSurfaceParams(command,params);if(!refs.length)return null;
 const targets={bodies:targetBodies(refs),wholeBodies:refs.filter(r=>r.kind==='body').map(r=>r.id)};
 if(command==='curvatureComb')return {op:'edgeCombs',...targets,edges:refs.filter(r=>r.kind==='edge').map(r=>({body:r.body,index:r.index})),density:params.density,scale:params.scale};
 if(command==='isocurve')return {op:'isocurves',...targets,faces:refs.filter(r=>r.kind==='face').map(r=>({body:r.body,index:r.index})),direction:params.direction,count:params.count,combs:params.combs,density:params.density,scale:params.scale};
 return {op:'surfaceMesh',...targets,highQuality:Boolean(params.highQuality)};
}
export function validateSurfaceParams(command,p){
 const range=(value,min,max,name,integer=false)=>{if(!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isInteger(value)))throw new Error(name+' must be '+(integer?'a whole number ':'')+'between '+min+' and '+max+'.');};
 if(['curvatureComb','isocurve'].includes(command)){range(p.density,2,100,'Density',true);range(p.scale,0,1e6,'Comb scale');}
 if(command==='isocurve'){range(p.count,1,50,'Isocurves',true);if(!['both','u','v'].includes(p.direction))throw new Error('Choose U, V or both isocurve directions.');}
 if(command==='zebra'){range(p.repeats,1,100,'Repeats',true);range(p.opacity,0,100,'Opacity');if(!['vertical','horizontal'].includes(p.direction))throw new Error('Choose a stripe direction.');}
 if(command==='curvatureMap'){range(p.scale,1e-9,1e9,'Map scale');range(p.limit,-1e6,1e6,'Curvature limit');range(p.opacity,0,100,'Opacity');if(!['gaussian','minimum','maximum'].includes(p.type))throw new Error('Choose a curvature map type.');}
 if(command==='environmentMap'){range(p.rotation,-1e9,1e9,'Environment rotation');if(!['studio','strips','outdoor'].includes(p.environment))throw new Error('Choose an environment.');}
}
