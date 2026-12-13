type Point = readonly [number,number];
type Polygon = readonly Point[];
const epsilon=1e-8;
const cross=(a:Point,b:Point)=>a[0]*b[1]-a[1]*b[0];
const subtract=(a:Point,b:Point):Point=>[a[0]-b[0],a[1]-b[1]];
function onSegment(p:Point,a:Point,b:Point){
  return Math.abs(cross(subtract(p,a),subtract(b,a)))<epsilon&&p[0]>=Math.min(a[0],b[0])-epsilon&&p[0]<=Math.max(a[0],b[0])+epsilon&&p[1]>=Math.min(a[1],b[1])-epsilon&&p[1]<=Math.max(a[1],b[1])+epsilon;
}
function contains(p:Point,polygon:Polygon) {
  let inside=false;
  for(let i=0;i<polygon.length;i++){
    const a=polygon[i],b=polygon[(i+1)%polygon.length];
    if(onSegment(p,a,b))return true;
    if((a[1]>p[1])!==(b[1]>p[1]) && p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
  }
  return inside;
}
export function canTraverse(a:Point,b:Point,walkable:readonly Polygon[],restricted:readonly Polygon[]) {
  const allowed=(p:Point)=>walkable.some(polygon=>contains(p,polygon))&&!restricted.some(polygon=>contains(p,polygon));
  if(!allowed(a)||!allowed(b))return false;
  const direction=subtract(b,a),cuts=[0,1];
  for(const polygon of [...walkable,...restricted])for(let i=0;i<polygon.length;i++){
    const c=polygon[i],d=polygon[(i+1)%polygon.length],side=subtract(d,c);
    const denominator=cross(direction,side);
    if(Math.abs(denominator)<epsilon){
      const axis=Math.abs(direction[0])>Math.abs(direction[1])?0:1;
      if(Math.abs(direction[axis])>epsilon&&Math.abs(cross(subtract(c,a),direction))<epsilon)for(const point of [c,d]){
        const t=(point[axis]-a[axis])/direction[axis];
        if(t>0&&t<1)cuts.push(t);
      }
      continue;
    }
    const t=cross(subtract(c,a),side)/denominator, u=cross(subtract(c,a),direction)/denominator;
    if(t>0&&t<1&&u>=-epsilon&&u<=1+epsilon)cuts.push(t);
  }
  cuts.sort((x,y)=>x-y);
  const at=(t:number):Point=>[a[0]+direction[0]*t,a[1]+direction[1]*t];
  return cuts.every((t,i)=>allowed(at(t))&&(i===0||allowed(at((t+cuts[i-1])/2))));
}
