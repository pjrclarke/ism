import * as T from 'three';
import { MinQueue } from '../queue';

export type Destination={id:string,name:string,point:T.Vector3};
export type Crossing={from:T.Vector3,to:T.Vector3,label:string};
type Cell={x:number,z:number,y:number};
type Visit={cell:Cell,cost:number,distance:number,previous?:Visit};
const spacing=.65;
const directions=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]];

export function findInGamePath(start:T.Vector3,targets:Destination[],crossings:Crossing[],clear:(point:T.Vector3)=>boolean){
  if(!targets.length)return null;
  const cell=(point:T.Vector3):Cell=>({x:Math.round((point.x-start.x)/spacing),z:Math.round((point.z-start.z)/spacing),y:point.y});
  const point=({x,y,z}:Cell)=>new T.Vector3(start.x+x*spacing,y,start.z+z*spacing);
  const key=({x,y,z}:Cell)=>x+','+y+','+z;
  const passable=new Map<string,boolean>();
  const canUse=(cell:Cell)=>{
    const id=key(cell);
    if(!passable.has(id))passable.set(id,clear(point(cell)));
    return passable.get(id)!;
  };
  const goals=new Map<string,Destination>();
  for(const target of targets){
    const center=cell(target.point);
    for(const [dx,dz] of [[0,0],...directions]){
      const candidate={...center,x:center.x+dx,z:center.z+dz};
      if(canUse(candidate))goals.set(key(candidate),target);
    }
  }
  if(!goals.size)return null;
  const portals=new Map<string,{to:Cell,label:string}[]>();
  for(const crossing of crossings){
    const from=cell(crossing.from),to=cell(crossing.to);
    if(!canUse(from)||!canUse(to))continue;
    const id=key(from);
    portals.set(id,[...(portals.get(id)??[]),{to,label:crossing.label}]);
  }
  const goalPoints=[...goals.keys()].map(id=>{
    const [x,y,z]=id.split(',').map(Number);
    return point({x,y,z});
  });
  const estimate=(cell:Cell)=>{
    const here=point(cell);
    return Math.min(...goalPoints.map(goal=>here.distanceTo(goal)));
  };
  const begin=cell(start);
  const pending=new MinQueue<Visit>();
  pending.push({cell:begin,cost:estimate(begin),distance:0});
  const best=new Map([[key(begin),0]]);
  for(let count=0;count<40_000;count++){
    const visit=pending.pop();
    if(!visit)break;
    const id=key(visit.cell);
    if(visit.distance!==best.get(id))continue;
    const destination=goals.get(id);
    if(destination){
      const chain:Cell[]=[];
      for(let step:Visit|undefined=visit;step;step=step.previous)chain.push(step.cell);
      chain.reverse();
      const nextFloor=chain.findIndex(cell=>cell.y!==start.y);
      const segment=nextFloor<0?chain:chain.slice(0,nextFloor);
      const points=segment.filter((cell,i)=>{
        if(i===0||i===segment.length-1)return true;
        const before=segment[i-1],after=segment[i+1];
        return cell.x-before.x!==after.x-cell.x||cell.z-before.z!==after.z-cell.z;
      }).map(point);
      const crossing=nextFloor<0?undefined:portals.get(key(chain[nextFloor-1]))?.find(portal=>key(portal.to)===key(chain[nextFloor]))?.label;
      return {destination,points,crossing};
    }
    const add=(next:Cell,distance:number)=>{
      const id=key(next);
      const total=visit.distance+distance;
      if(total>=(best.get(id)??Infinity))return;
      best.set(id,total);pending.push({cell:next,distance:total,cost:total+estimate(next),previous:visit});
    };
    const {x,y,z}=visit.cell;
    for(const [dx,dz] of directions){
      const next={x:x+dx,y,z:z+dz};
      if(!canUse(next))continue;
      if(dx&&dz&&(!canUse({x:x+dx,y,z})||!canUse({x,y,z:z+dz})))continue;
      if(!clear(point(visit.cell).lerp(point(next),.5)))continue;
      add(next,spacing*Math.hypot(dx,dz));
    }
    for(const portal of portals.get(id)??[])add(portal.to,point(visit.cell).distanceTo(point(portal.to))+4);
  }
  return null;
}
