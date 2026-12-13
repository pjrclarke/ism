import * as T from 'three';
import R from '@dimforge/rapier3d-compat';
import clipping from 'polygon-clipping';
import type { Station } from '../model';
import { buildLevel, radius } from './level.ts';

type Finding={type:'spawn'|'surface'|'obstruction'|'connector'|'access'|'architecture';id:string;message:string};
export async function validatePhysicalLevel(station:Station){
  await R.init();
  const world=new R.World({x:0,y:-9.81,z:0});
  const findings:Finding[]=[];
  let level:ReturnType<typeof buildLevel>|undefined;
  try{
    level=buildLevel(station,world,new T.Scene());
    world.step();
    const graph=new Map(station.nodes.map(node=>[node.id,new Set<string>()]));
    const nodes=new Map(station.nodes.map(node=>[node.id,node]));
    const options=R.QueryFilterFlags.EXCLUDE_SENSORS;
    const marble=new R.Ball(radius-.025);
    const inspected=new Map<string,'surface'|'obstruction'|null>();
    const zones=new Map(station.architecture?.zones.map(zone=>[zone.id,zone]));
    const units=station.architecture?.retail??[];
    const area=(ring:[number,number][])=>Math.abs(T.ShapeUtils.area(ring.map(point=>new T.Vector2(...point))));
    const measure=(multi:[number,number][][][])=>multi.reduce((sum,[outer,...holes])=>sum+area(outer)-holes.reduce((size,hole)=>size+area(hole),0),0);
    for(const [i,unit] of units.entries()){
      const zone=zones.get(unit.zone)!;
      const outside=measure(clipping.difference([unit.footprint],[zone.extent??zone.outline]));
      if(outside>Math.max(.04,area(unit.footprint)*.023))findings.push({type:'architecture',id:unit.unit,message:'Retail footprint extends outside its registered architectural zone.'});
      for(const other of units.slice(i+1)){
        if(zones.get(other.zone)?.floor!==zone.floor)continue;
        const overlap=measure(clipping.intersection([unit.footprint],[other.footprint]));
        if(overlap>.04)findings.push({type:'architecture',id:unit.unit,message:'Retail footprint overlaps unit '+other.unit+'.'});
      }
    }
    function inspect(point:T.Vector3){
      const key=point.toArray().map(n=>n.toFixed(3)).join(',');
      if(inspected.has(key))return inspected.get(key)!;
      const above=point.clone().add(new T.Vector3(0,radius+.07,0));
      const contact=world.castRay(new R.Ray(above,{x:0,y:-1,z:0}),radius+.23,true,options);
      const obstruction=world.intersectionWithShape(above,new T.Quaternion(),marble,options);
      const fault=obstruction?'obstruction':!contact||Math.abs(contact.timeOfImpact-radius-.07)>.145?'surface':null;
      inspected.set(key,fault);
      return fault;
    }
    const allowedSpawns=new Set([...level.spawnPoints.keys()]);
    const locations=station.places.filter(place=>['entrance','exit','platform','shop','lift','stair','escalator','ramp','accessible-toilet','assistance'].includes(place.kind));
    for(const id of station.game?.spawns??[]){
      if(!allowedSpawns.has(id)||inspect(level.at(id)))findings.push({type:'spawn',id,message:'Starting point lacks stable floor or marble clearance.'});
    }
    for(const edge of station.edges){
      if(edge.public===false)continue;
      const a=level.at(edge.from),b=level.at(edge.to);
      const connector=level.links.find(link=>link.edge.id===edge.id);
      const crossFloor=nodes.get(edge.from)!.floor!==nodes.get(edge.to)!.floor;
      if(crossFloor&&!connector){
        findings.push({type:'connector',id:edge.id,message:'No supported physical connector between these elevations.'});
        continue;
      }
      if(crossFloor&&(station.status==='draft'||edge.source.verification!=='verified'||edge.public!==true||edge.kind==='escalator'&&edge.direction==='both')){
        findings.push({type:'connector',id:edge.id,message:'Connection geometry is visible for review. Public use or operating direction is unconfirmed.'});
        continue;
      }
      if(!connector){
        const steps=Math.max(1,Math.ceil(a.distanceTo(b)/.24));
        const docked=(id:string)=>level!.links.some(link=>link.edge.kind==='lift'&&(link.edge.from===id||link.edge.to===id));
        const nearStart=docked(edge.from),nearEnd=docked(edge.to);
        let blocked=false;
        for(let step=0;step<=steps;step++){
          const position=a.clone().lerp(b,step/steps);
          if(nearStart&&position.distanceTo(a)<1.21||nearEnd&&position.distanceTo(b)<1.21)continue;
          const fault=inspect(position);
          if(!fault)continue;
          findings.push({type:fault,id:edge.id,message:(fault==='surface'?'Missing or uneven floor':'Marble clearance obstructed')+' near '+position.x.toFixed(2)+', '+position.z.toFixed(2)+'.'});
          blocked=true;break;
        }
        if(blocked)continue;
      }else{
        const fault=connector.points.findIndex(point=>!world.castRay(new R.Ray(point.clone().add(new T.Vector3(0,1.6,0)),{x:0,y:-1,z:0}),1.99,true,options));
        if(fault>=0&&connector.edge.kind!=='lift'){
          findings.push({type:'connector',id:edge.id,message:'Connection has no landing support on '+connector.floors[fault]+'.'});
          continue;
        }
      }
      if(edge.direction!=='reverse')graph.get(edge.from)?.add(edge.to);
      if(edge.direction!=='forward')graph.get(edge.to)?.add(edge.from);
    }
    const entryIds=station.places.filter(place=>place.kind==='entrance').map(place=>place.node).filter(id=>!inspect(level!.at(id)));
    const previous=new Map<string,string|null>(entryIds.map(id=>[id,null])),queue=[...entryIds];
    for(const id of queue)for(const next of graph.get(id)??[])if(!previous.has(next)){previous.set(next,id);queue.push(next);}
    for(const place of locations){
      const fault=inspect(level.at(place.node));
      if(fault)findings.push({type:fault,id:place.id,message:'Interaction point has no stable floor or adequate clearance.'});
      if(entryIds.length&&!previous.has(place.node))findings.push({type:'access',id:place.id,message:place.name+' has no supported route from a tested entrance.'});
    }
    const platformRoutes=station.places.filter(place=>place.kind==='platform'&&previous.has(place.node)).map(place=>{
      const nodes:string[]=[];
      for(let cursor:string|null=place.node;cursor;cursor=previous.get(cursor)??null)nodes.unshift(cursor);
      return {platform:place.platform??place.id,nodes};
    });
    return {station:station.name,entrances:entryIds.length,locations:locations.length,probes:inspected.size,platformRoutes,findings};
  }finally{level?.dispose();world.free();}
}

