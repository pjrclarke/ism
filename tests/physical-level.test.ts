import { expect,it } from 'vitest';
import * as T from 'three';
import R from '@dimforge/rapier3d-compat';
import { buildLevel,radius } from '../src/game/level';
import { stationSchema } from '../src/model';
import { validatePhysicalLevel } from '../src/game/validation';
import fixture from '../data/kings-cross-preview.json';
import { canTraverse } from '../src/geometry';

it('keeps station track lanes off the platform surfaces',()=>{
  const station=stationSchema.parse(fixture);
  const tracks=station.game!.tracks!;
  expect(tracks.flatMap(track=>[track.platform,track.oppositePlatform].filter(Boolean)).map(Number).sort((a,b)=>a-b)).toEqual([0,1,2,3,4,5,6,7,8,9,10]);
  for(const track of tracks){
    const floor=station.floors.find(floor=>floor.id===track.floor)!;
    const run=new T.Vector2(...track.to).sub(new T.Vector2(...track.from));
    const side=new T.Vector2(run.y,-run.x).normalize();
    // Check the occupied length including the width of the carriage.
    for(let distance=1;distance<run.length()-3.7;distance+=.5)for(const offset of [-1.18,0,1.18]){
      const point=new T.Vector2(...track.from).addScaledVector(run,distance/run.length()).addScaledVector(side,offset).toArray();
      expect(canTraverse(point,point,floor.walkable,floor.restricted),String(track.platform)+' at '+point.join(',')).toBe(false);
    }
  }
});

it('grounds the outside approaches and directs the marble through each entrance opening',async()=>{
  await R.init();
  const station=stationSchema.parse(fixture);
  const world=new R.World({x:0,y:-9.81,z:0});
  const level=buildLevel(station,world,new T.Scene());
  const filters=R.QueryFilterFlags.EXCLUDE_SENSORS;
  try{
    world.step();
    for(const [id,spawn] of [['euston','euston-start'],['west-entry','pancras-start'],['boulevard','boulevard-start']]){
      const point=level.at(id),outside=level.spawnPoints.get(spawn)!;
      expect(outside.distanceTo(point),id).toBeGreaterThan(8);
      const floor=world.castRay(new R.Ray(outside,{x:0,y:-1,z:0}),.8,true,filters);
      expect(floor,id).not.toBeNull();
      const bearing=station.game!.signage!.find(sign=>sign.place===id)!.bearing;
      const normal=new T.Vector3(Math.sin(bearing),0,Math.cos(bearing));
      const across=new T.Vector3(normal.z,0,-normal.x);
      const entry=point.clone().add(new T.Vector3(0,.5,0)).addScaledVector(normal,1.4);
      const forward=normal.clone().negate();
      expect(world.castRay(new R.Ray(entry,forward),2.8,true,filters),id).toBeNull();
      for(const offset of [-6,6]){
        const wing=world.castRay(new R.Ray(entry.clone().addScaledVector(across,offset),forward),2.8,true,filters);
        expect(wing,id+' wing').not.toBeNull();
      }
      const body=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(outside.x,outside.y,outside.z).setCcdEnabled(true).setCanSleep(false).setLinearDamping(.44));
      world.createCollider(R.ColliderDesc.ball(radius).setFriction(1.12),body);
      roll(world,body,point.clone().addScaledVector(forward,1.56),id+' opening');
      world.removeRigidBody(body);
    }
  }finally{level.dispose();world.free();}
},20000);

function roll(world:R.World,body:R.RigidBody,point:T.Vector3,name:string){
  const start=body.translation();
  const maxTicks=650+Math.ceil(Math.hypot(point.x-start.x,point.z-start.z)*65);
  for(let tick=0;tick<maxTicks;tick++){
    const position=body.translation(),velocity=body.linvel();
    const delta=new T.Vector3(point.x-position.x,0,point.z-position.z);
    if(delta.length()<.13&&Math.hypot(velocity.x,velocity.z)<.42){
      expect(position.y,name).toBeGreaterThan(0);
      return;
    }
    const control=delta.multiplyScalar(Math.min(2.8,3.1/(delta.length()||1))).sub(new T.Vector3(velocity.x,0,velocity.z));
    control.multiplyScalar(body.mass()*8/60);
    body.applyImpulse(control,true);world.step();
  }
  throw Error(name+' at '+JSON.stringify(body.translation()));
}

it('rolls a rigid body from the Euston Road entrance through the south gates to Platform 8',async()=>{
  await R.init();
  const station=stationSchema.parse(fixture);
  const world=new R.World({x:0,y:-9.81,z:0});
  world.timestep=1/60;
  const level=buildLevel(station,world,new T.Scene());
  try{
    const start=level.spawnPoints.get('euston-start')!;
    const body=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(start.x,start.y,start.z).setCcdEnabled(true).setCanSleep(false).setLinearDamping(.44));
    world.createCollider(R.ColliderDesc.ball(radius).setFriction(1.12),body);
    const route=['euston','ticket-south','ticket-approach','platform-gates','platform-gate-inner','platform-head','king-platform-8-access','king-platform-8'];
    for(const id of route)roll(world,body,level.at(id),id);
  }finally{level.dispose();world.free();}
},20000);

it('drives a physical marble from a mapped entrance to all eleven King’s Cross platforms',async()=>{
  const station=stationSchema.parse(fixture);
  const report=await validatePhysicalLevel(station);
  expect(report.platformRoutes.map(route=>Number(route.platform)).sort((a,b)=>a-b)).toEqual([0,1,2,3,4,5,6,7,8,9,10]);
  const world=new R.World({x:0,y:-9.81,z:0});
  world.timestep=1/60;
  const level=buildLevel(station,world,new T.Scene());
  try{
    for(const route of report.platformRoutes){
      const start=level.at(route.nodes[0]).add(new T.Vector3(0,radius+.09,0));
      const body=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(start.x,start.y,start.z).setCcdEnabled(true).setCanSleep(false).setLinearDamping(.56));
      world.createCollider(R.ColliderDesc.ball(radius).setFriction(1.12),body);
      for(const id of route.nodes.slice(1))roll(world,body,level.at(id),'Platform '+route.platform+' via '+id);
      world.removeRigidBody(body);
    }
  }finally{level.dispose();world.free();}
},45000);

it('places preview stairs, escalators and a lift between supported King’s Cross floors',async()=>{
  await R.init();
  const station=stationSchema.parse(fixture);
  const world=new R.World({x:0,y:-9.81,z:0});
  const level=buildLevel(station,world,new T.Scene());
  try{
    expect(level.links.map(link=>link.edge.kind).sort()).toEqual(['escalator','escalator','lift','stair']);
    for(const link of level.links){
      expect(link.floors).toEqual(['g','m']);
      expect(link.edge.source.verification).toBe('unverified');
      if(link.edge.kind==='lift'){
        const upper=link.points[1];
        const cabin=link.body!;
        expect(cabin).toBeDefined();
        cabin.setTranslation(upper.clone().add(new T.Vector3(0,-.08,0)),true);
        for(const gate of link.gates.slice(2))gate.setEnabled(false);
        for(const stop of link.cabinStops??[])stop.setEnabled(false);
        const start=upper.clone().add(new T.Vector3(0,radius+.05,0));
        const body=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(start.x,start.y,start.z).setCcdEnabled(true).setCanSleep(false).setLinearDamping(.44));
        world.createCollider(R.ColliderDesc.ball(radius).setFriction(1.12),body);
        roll(world,body,upper.clone().add(new T.Vector3(0,0,1.75)),'Upper lift exit');
        expect(body.translation().y).toBeCloseTo(upper.y+radius,1);
        world.removeRigidBody(body);
      }
      else{
        expect(link.steps).toBeDefined();
        const across=link.points[1].clone().sub(link.points[0]).setY(0).normalize();
        const normal=new T.Vector3(across.z,0,-across.x);
        for(let i=0;i<=48;i++)for(const offset of [-.94,0,.94]){
          const point=link.points[0].clone().lerp(link.points[1],i/48).addScaledVector(normal,offset);
          for(const shop of station.architecture!.retail){
            const y=station.floors.find(floor=>floor.id===station.architecture!.zones.find(zone=>zone.id===shop.zone)!.floor)!.elevation;
            if(point.y>y+2.86||point.y+.8<y)continue;
            expect(canTraverse([point.x,point.z],[point.x,point.z],[shop.footprint],[]),link.edge.id+' crosses '+shop.place).toBe(false);
          }
        }
        for(const point of link.points){
          world.step();
          const surface=world.castRay(new R.Ray(point.clone().add(new T.Vector3(0,.4,0)),{x:0,y:-1,z:0}),.5,true,R.QueryFilterFlags.EXCLUDE_SENSORS);
          expect(surface,link.edge.id).not.toBeNull();
        }
        for(const gate of link.gates)gate.setEnabled(false);
        const [from,to]=link.edge.direction==='reverse'?[...link.points].reverse():link.points;
        const axis=to.clone().sub(from).setY(0).normalize();
        const start=from.clone().addScaledVector(axis,-.38).add(new T.Vector3(0,radius+.08,0));
        const exit=to.clone().addScaledVector(axis,.60);
        const body=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(start.x,start.y,start.z).setCcdEnabled(true).setCanSleep(false).setLinearDamping(.44));
        world.createCollider(R.ColliderDesc.ball(radius).setFriction(1.12),body);
        roll(world,body,exit,link.edge.id+' far landing');
        expect(body.translation().y).toBeCloseTo(to.y+radius,1);
        world.removeRigidBody(body);
      }
    }
  }finally{level.dispose();world.free();}
});

it('takes the public concourse to storefront sensors and into the ticket office',async()=>{
  await R.init();
  const station=stationSchema.parse(fixture);
  const world=new R.World({x:0,y:-9.81,z:0});
  const level=buildLevel(station,world,new T.Scene());
  try{
    const start=level.at('ticket-south').add(new T.Vector3(0,radius+.08,0));
    const body=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(start.x,start.y,start.z).setCcdEnabled(true).setCanSleep(false).setLinearDamping(.44));
    const marble=world.createCollider(R.ColliderDesc.ball(radius).setFriction(1.12),body);
    const office=level.entities.find(entity=>entity.place?.id==='ticket')!;
    const indoor=office.sensors[1].translation();
    for(const point of [new T.Vector3(40,0,60),new T.Vector3(41,0,office.point.z),office.point,new T.Vector3(indoor.x,0,indoor.z)]){
      roll(world,body,point,'Ticket office doorway');
    }
    expect(world.intersectionPair(marble,office.sensors[1])).toBe(true);
    roll(world,body,office.point,'Return to concourse');
    roll(world,body,new T.Vector3(41,0,office.point.z),'Public concourse');
    for(const id of ['waitrose','buns','harry']){
      const shop=level.entities.find(entity=>entity.place?.id===id)!;
      roll(world,body,new T.Vector3(41,0,shop.point.z),'Pass the '+id+' frontage');
      roll(world,body,shop.point,id+' storefront');
      expect(shop.sensors.some(sensor=>world.intersectionPair(marble,sensor)),id).toBe(true);
      roll(world,body,new T.Vector3(41,0,shop.point.z),'Return to the station side');
    }
  }finally{level.dispose();world.free();}
},20000);
