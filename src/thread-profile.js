// Axial 60-degree thread profiles, in millimetres. Public dimensional references
// and the two observed Fusion library records are documented in docs/THREAD_RESEARCH.md.
const references = {
 '6:1': {external:[5.884,5.268,4.7435],internal:[6.147,5.425,5.035]},
 '45:4.5': {external:[44.687,41.8962,39.5358],internal:[45.4823,42.2347,40.4636]},
};
const gAllowance = new Map([[.25,.018],[.35,.019],[.4,.019],[.45,.020],[.5,.020],[.7,.022],[.75,.022],[.8,.024],[1,.026],[1.25,.028],[1.5,.032],[1.75,.034],[2,.038],[2.5,.042],[3,.048],[3.5,.053],[4,.060],[4.5,.063],[5,.071],[5.5,.075],[6,.080]]);
export function threadDimensions({diameter,pitch,standard},internal) {
 const metric=standard==='ISO Metric profile';
 const row=metric?references[diameter+':'+pitch]:null;
 const H=Math.sqrt(3)*pitch/2;
 // Outside the explicitly referenced records, use a maximum-material basic
 // profile with positive external allowance, not an invented class midpoint.
 const allowance=metric?(gAllowance.get(pitch)??(.015+.011*pitch)):.025*pitch;
 const [major,pitchDiameter,minor]=row?.[internal?'internal':'external']??(internal
  ?[diameter,diameter-.75*H,diameter-1.25*H]
  :[diameter-allowance,diameter-.75*H-allowance,diameter-17/12*H-allowance]);
 const result={major,pitchDiameter,minor,pitch,angle:60,internal,
  basis:row?'reference-dimensions':'basic-clearance'};
 if(!(minor>0&&minor<pitchDiameter&&pitchDiameter<major))throw new Error('Invalid thread major, pitch or minor diameter.');
 const halfAt=r=>pitch/4+(internal?-1:1)*(r-pitchDiameter/2)/Math.sqrt(3);
 if(halfAt(internal?major/2:minor/2)<=0||halfAt(internal?minor/2:major/2)>=pitch/2)throw new Error('Thread dimensions do not define a valid 60° profile.');
 // A circular external root tangent to both flanks preserves the specified
 // minimum diameter. Internal roots use a flat truncation.
 result.rootRadius=internal?0:Math.sqrt(3)*halfAt(minor/2);
 return result;
}
export function grooveHalfWidth(dimensions,radius) {
 return dimensions.pitch/4+(dimensions.internal?-1:1)*(radius-dimensions.pitchDiameter/2)/Math.sqrt(3);
}
// Radius at an axial/angular phase, independent of the OCCT implementation.
// The bolt's groove is phase zero; the hole's groove is half a pitch later.
export function axialThreadRadius(d,z,theta=0,hand='right') {
 const sign=hand==='left'?-1:1,phase=d.internal?d.pitch/2:0;
 let q=z-sign*d.pitch*theta/(2*Math.PI)-phase;
 q-=Math.floor(q/d.pitch+.5)*d.pitch;
 const a=Math.abs(q),rp=d.pitchDiameter/2;
 if(d.internal)return Math.max(d.minor/2,Math.min(d.major/2,rp+(d.pitch/4-a)*Math.sqrt(3)));
 const R=d.rootRadius,zT=R*Math.sqrt(3)/2;
 if(a<zT)return d.minor/2+R-Math.sqrt(Math.max(0,R*R-a*a));
 return Math.min(d.major/2,rp+(a-d.pitch/4)*Math.sqrt(3));
}
