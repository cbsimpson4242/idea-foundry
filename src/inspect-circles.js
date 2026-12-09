// Analytic circular measurements. Display polylines never enter these calculations.
const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
const add = (a, b) => a.map((x, i) => x + b[i]);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const scale = (a, k) => a.map((x) => x * k);
const norm = (a) => Math.hypot(...a);
const unit = (a) => scale(a, 1 / norm(a));
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const valid = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
const project = (p, n) => sub(p, scale(n, dot(p, n)));
function circleOf(detail) {
  const circle = detail?.circle ?? (detail?.curve === 'CIRCLE' ? detail : null);
  if (!circle || !valid(circle.center) || !valid(circle.axis) || norm(circle.axis) < 1e-12 || !Number.isFinite(circle.radius) || circle.radius <= 0) return null;
  return { ...circle, axis: unit(circle.axis) };
}
function basis(n) {
  const u = unit(cross(n, Math.abs(n[0]) < .8 ? [1, 0, 0] : [0, 1, 0]));
  return [u, cross(n, u)];
}
// Exact maximum of one harmonic on a closed parameter interval.
function harmonicMaximum(a, b, frequency, lo, hi) {
  const phase = Math.atan2(b, a);
  const firstPeak = Math.ceil((frequency * lo - phase) / (2*Math.PI));
  if (phase + firstPeak * 2*Math.PI <= frequency * hi) return Math.hypot(a, b);
  return Math.max(a*Math.cos(frequency*lo)+b*Math.sin(frequency*lo), a*Math.cos(frequency*hi)+b*Math.sin(frequency*hi));
}
function maximumDistance(a, b, tolerance, maxIterations) {
  const d = sub(a.center, b.center);
  const [u, v] = basis(a.axis);
  if (norm(cross(a.axis, b.axis)) <= 1e-12) {
    const lateral = project(d, a.axis);
    const e = norm(lateral) > 1e-12 ? unit(lateral) : u;
    const points = [add(a.center, scale(e, a.radius)), sub(b.center, scale(e, b.radius))];
    return { value: norm(sub(...points)), points, error: 0 };
  }
  const A = project(d, b.axis), B = project(scale(u, a.radius), b.axis), C = project(scale(v, a.radius), b.axis);
  const q0 = dot(d,d)+a.radius*a.radius, qc = 2*a.radius*dot(d,u), qs = 2*a.radius*dot(d,v);
  const h0 = dot(A,A)+(dot(B,B)+dot(C,C))/2, hc = 2*dot(A,B), hs = 2*dot(A,C);
  const hc2 = (dot(B,B)-dot(C,C))/2, hs2 = dot(B,C);
  const [bu] = basis(b.axis);
  let best = { value: -Infinity };
  function evaluate(t) {
    const p = add(a.center, scale(add(scale(u,Math.cos(t)), scale(v,Math.sin(t))),a.radius));
    const projected = project(sub(p,b.center), b.axis);
    const q = sub(b.center, scale(norm(projected) > 1e-14 ? unit(projected) : bu,b.radius));
    const value = norm(sub(p,q));
    if (value > best.value) best = { value, points: [p,q] };
  }
  const upper = (lo,hi) => Math.sqrt(Math.max(0,q0+harmonicMaximum(qc,qs,1,lo,hi)+b.radius*b.radius+2*b.radius*Math.sqrt(Math.max(0,h0+harmonicMaximum(hc,hs,1,lo,hi)+harmonicMaximum(hc2,hs2,2,lo,hi)))));
  const heap = [];
  function push(item) {
    let i = heap.length; heap.push(item);
    while (i > 0) { const p=(i-1)>>1; if (heap[p].bound >= item.bound) break; heap[i]=heap[p]; i=p; }
    heap[i]=item;
  }
  function pop() {
    const first=heap[0], last=heap.pop();
    if (heap.length) { let i=0; while (2*i+1<heap.length) { let j=2*i+1; if(j+1<heap.length && heap[j+1].bound>heap[j].bound)j++; if(heap[j].bound<=last.bound)break; heap[i]=heap[j];i=j;} heap[i]=last; }
    return first;
  }
  for(let i=0;i<16;i++){ const lo=i*Math.PI/8,hi=(i+1)*Math.PI/8; evaluate(lo);evaluate((lo+hi)/2);push({lo,hi,bound:upper(lo,hi)}); }
  const epsilon=tolerance*Math.max(1,norm(d),a.radius,b.radius);
  for(let iteration=0;iteration<maxIterations;iteration++) {
    const next=pop();
    if(next.bound-best.value<=epsilon) return {...best,error:Math.max(0,next.bound-best.value)};
    const mid=(next.lo+next.hi)/2;
    for(const [lo,hi] of [[next.lo,mid],[mid,next.hi]]){evaluate((lo+hi)/2);push({lo,hi,bound:upper(lo,hi)});}
  }
  return { unsupported: 'Maximum circular distance did not converge to the required tolerance.' };
}
export function circularMeasurements(first, second, { tolerance = 1e-7, maxIterations = 32768 } = {}) {
  const a=circleOf(first), b=circleOf(second);
  if(!a || !b)return null;
  const center={value:norm(sub(a.center,b.center)),points:[a.center,b.center]};
  const maximum=a.closed && b.closed ? maximumDistance(a,b,tolerance,maxIterations) : {unsupported:'Maximum distance requires two complete circles.'};
  return { center, maximum };
}
