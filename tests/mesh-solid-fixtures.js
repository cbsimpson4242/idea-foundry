// Closed faceted rounded tray: shared positions are reused exactly, as in a watertight STL.
// The old nearby-face-pair limit rejects it despite its ordinary manifold boundary.
export function roundedTrayTriangles(segments = 128) {
  const contour = (width,height,radius,z) => {
    const points=[];
    const corners=[[width/2-radius,height/2-radius],[-width/2+radius,height/2-radius],[-width/2+radius,-height/2+radius],[width/2-radius,-height/2+radius]];
    for(let corner=0;corner<4;corner++)for(let step=0;step<=segments;step++){
      const angle=(corner+step/segments)*Math.PI/2;
      points.push([corners[corner][0]+radius*Math.cos(angle),corners[corner][1]+radius*Math.sin(angle),z]);
    }
    return points;
  };
  const bottom=contour(100,80,5,0),top=contour(100,80,5,25),floor=contour(94,74,2,3),innerTop=contour(94,74,2,25),triangles=[];
  const quad=(a,b,c,d)=>triangles.push([a,b,c],[a,c,d]);
  for(let i=0;i<bottom.length;i++){
    const j=(i+1)%bottom.length;
    quad(bottom[i],bottom[j],top[j],top[i]);
    quad(top[i],top[j],innerTop[j],innerTop[i]);
    quad(floor[i],innerTop[i],innerTop[j],floor[j]);
    triangles.push([[0,0,0],bottom[j],bottom[i]],[[0,0,3],floor[i],floor[j]]);
  }
  return triangles;
}
