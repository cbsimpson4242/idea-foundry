export const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
export const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export function differentialSurface({du,dv,duu,dvv,duv},orientation=1){
 const n=cross(du,dv),length=Math.hypot(...n);
 if(!(length>1e-18)||!Number.isFinite(length))return null;
 const normal=n.map(x=>x/length*orientation),E=dot(du,du),F=dot(du,dv),G=dot(dv,dv),det=length*length;
 const e=-dot(normal,duu),f=-dot(normal,duv),g=-dot(normal,dvv),mean=(e*G-2*f*F+g*E)/(2*det),gaussian=(e*g-f*f)/det;
 const root=Math.sqrt(Math.max(0,mean*mean-gaussian));
 const minimum=mean-root,maximum=mean+root;
 return [minimum,maximum,gaussian,...normal].every(Number.isFinite)?{normal,minimum,maximum,gaussian}:null;
}
export function differentialCurve(d1,d2){
 const speed=Math.hypot(...d1);if(!(speed>1e-15))return null;
 const tangent=d1.map(x=>x/speed),normalAcceleration=d2.map((x,i)=>x-tangent[i]*dot(d2,tangent));
 const curvatureVector=normalAcceleration.map(x=>x/(speed*speed)),curvature=Math.hypot(...curvatureVector);
 return [curvature,...curvatureVector].every(Number.isFinite)?{curvature,curvatureVector,tangent}:null;
}
