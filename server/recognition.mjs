import { z } from 'zod';
import { canTraverse } from '../src/geometry.ts';

const polygon=z.array(z.tuple([z.number(),z.number()])).min(3);
export const recognitionSchema=z.strictObject({
  areas:z.array(polygon).max(32),
  connections:z.array(z.tuple([z.string(),z.string()])).max(500)
});
const walkableLabel=/\b(concourse|walkway|corridor|footbridge|underpass|passage|circulation)\b/i;
export const vectorRecognition={
  recognise(page,nodes){
    const {width,height,scale,labels,vectorPolygons=[],rasterPolygons=[]}=page;
    const anchors=labels.filter(label=>walkableLabel.test(label.text));
    const relative=new Set();
    const areas=[];
    const candidates=[...vectorPolygons,...rasterPolygons].map(polygon=>({polygon,size:Math.abs(polygon.reduce((sum,[x,y],i)=>{
      const [nextX,nextY]=polygon[(i+1)%polygon.length];
      return sum+x*nextY-y*nextX;
    },0))/2})).filter(item=>item.size>=width*height*.0025&&item.size<=width*height*.7).sort((a,b)=>a.size-b.size);
    for(const anchor of anchors.slice(0,32)){
      const point=[anchor.x,anchor.y];
      const match=candidates.find(({polygon})=>canTraverse(point,point,[polygon],[]));
      if(!match||relative.has(match.polygon))continue;
      relative.add(match.polygon);
      areas.push(match.polygon.map(([x,y])=>[(x-width/2)*scale,(y-height/2)*scale]));
    }
    const connections=[];
    const limited=nodes.slice(0,150);
    for(const [i,a] of limited.entries()){
      const near=limited.slice(i+1).map(b=>({b,length:Math.hypot(a.x-b.x,a.z-b.z)})).sort((x,y)=>x.length-y.length);
      for(const {b} of near.slice(0,3)){
        if(connections.length<500&&canTraverse([a.x,a.z],[b.x,b.z],areas,[]))connections.push([a.id,b.id]);
      }
    }
    return {areas,connections};
  }
};
export async function recognisePage(page,nodes,provider=vectorRecognition){
  const result=recognitionSchema.parse(await provider.recognise(page,nodes));
  const ids=new Set(nodes.map(node=>node.id));
  for(const [from,to] of result.connections)if(from===to||!ids.has(from)||!ids.has(to))throw Error('Recognition returned an ambiguous connection.');
  return result;
}
