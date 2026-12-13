import * as T from 'three';
import R from '@dimforge/rapier3d-compat';
import clipping from 'polygon-clipping';
import type { Edge, Place, Station } from '../model';
import { canTraverse } from '../geometry.ts';
import { createAssetFactory } from './assets.ts';
import type { Live } from '../live';
import { createLift, type LiftState } from './lifts.ts';
import { createArchitecture } from './architecture.ts';
import { buildPreviewTrains } from './trains.ts';

export const radius=.34;
export type Entity={id:string,title:string,point:T.Vector3,sensors:R.Collider[],place?:Place,link?:Link,landing?:0|1,mesh?:T.Mesh,board?:(feed:Live)=>void};
export type Link={edge:Edge,points:[T.Vector3,T.Vector3],floors:[string,string],gates:R.Collider[],steps?:T.InstancedMesh,deck?:T.Mesh,body?:R.RigidBody,lift?:LiftState,doors?:T.Mesh[][],cabinStops?:R.Collider[],conveying?:boolean,disabled?:string};
const surfaceColors=[0xb2a99a,0xc1b9a7,0xb1ada0];

export function buildLevel(station:Station,world:R.World,scene:T.Scene) {
  const objects=new T.Group();
  scene.add(objects);
  const floors=new Map(station.floors.map(floor=>[floor.id,floor]));
  const nodes=new Map(station.nodes.map(node=>[node.id,node]));
  const frontages=new Map(station.game?.frontages?.map(item=>[item.place,item]));
  const signage=new Map(station.game?.signage?.map(item=>[item.place,item.bearing]));
  const links:Link[]=[];
  const entities:Entity[]=[];
  const decorations:T.Mesh[]=[];
  const materials=new Map<number,T.MeshStandardMaterial>();
  function mat(color:number){
    if(!materials.has(color))materials.set(color,new T.MeshStandardMaterial({color,roughness:.7}));
    return materials.get(color)!;
  }
  const boxGeometry=new T.BoxGeometry(1,1,1);
  function mesh(geometry:T.BufferGeometry,color:number,position:T.Vector3){
    const object=new T.Mesh(geometry,mat(color));
    object.position.copy(position);object.castShadow=true;object.receiveShadow=true;
    objects.add(object);
    return object;
  }
  function block(point:T.Vector3,size:T.Vector3,color:number,rotation=new T.Quaternion(),collide=true){
    const object=mesh(boxGeometry,color,point);
    object.scale.copy(size);object.quaternion.copy(rotation);
    if(collide)addBox(point,size,rotation);
    else decorations.push(object);
    return object;
  }
  function addBox(point:T.Vector3,size:T.Vector3,rotation=new T.Quaternion(),body?:R.RigidBody){
    const descriptor=R.ColliderDesc.cuboid(size.x/2,size.y/2,size.z/2).setTranslation(point.x,point.y,point.z).setRotation(rotation).setFriction(.87);
    return world.createCollider(descriptor,body);
  }
  const factory=createAssetFactory(objects,block);
  const architecture=createArchitecture(objects,world,station,factory);
  const at=(id:string)=>{
    const node=nodes.get(id)!;
    return new T.Vector3(node.x,floors.get(node.floor)!.elevation,node.z);
  };
  for(const edge of station.edges){
    if(!['lift','stair','escalator','ramp','bridge','underpass'].includes(edge.kind))continue;
    const a=nodes.get(edge.from)!,b=nodes.get(edge.to)!;
    if(a.floor===b.floor&&edge.kind!=='ramp')continue;
    const preview=station.status==='draft'&&station.game?.previewLinks?.includes(edge.id);
    if(!preview&&(edge.source.verification!=='verified'||edge.public!==true))continue;
    const first=at(a.id),second=at(b.id);
    if(edge.kind==='lift'&&Math.hypot(first.x-second.x,first.z-second.z)>.25)continue;
    if(edge.kind!=='lift'&&Math.hypot(first.x-second.x,first.z-second.z)<Math.max(.7,Math.abs(second.y-first.y)*.7))continue;
    if(station.architecture&&[a,b].some(node=>{
      const floor=floors.get(node.floor)!;
      return !canTraverse([node.x,node.z],[node.x,node.z],floor.walkable,floor.restricted);
    }))continue;
    links.push({edge,points:[first,second],floors:[a.floor,b.floor],gates:[]});
  }
  const vecs=(polygon:number[][])=>polygon.map(([x,z])=>new T.Vector2(x,-z));
  const corners=(point:T.Vector3,half:number):[number,number][]=>[[point.x-half,point.z-half],[point.x+half,point.z-half],[point.x+half,point.z+half],[point.x-half,point.z+half]];
  function boundary(a:T.Vector3,b:T.Vector3, color:number){
    const delta=b.clone().sub(a);
    const length=delta.length();
    if(length<.02)return;
    const center=a.clone().lerp(b,.5).add(new T.Vector3(0,.31,0));
    const rotation=new T.Quaternion().setFromUnitVectors(new T.Vector3(1,0,0),delta.normalize());
    addBox(center,new T.Vector3(length+.08,.76,.15),rotation);
    if(station.architecture&&Math.min(a.y,b.y)>.8)architecture.balustrade(a,b);
    else {
      block(center,new T.Vector3(length,.085,.080),station.architecture?0x586464:color,rotation,false);
      if(station.architecture){
        const spans=Math.max(1,Math.ceil(length/1.25));
        for(let i=0;i<spans;i++){
          const base=a.clone().lerp(b,(i+.5)/spans);
          block(base.add(new T.Vector3(0,.15,0)),new T.Vector3(.065,.30,.065),0x586464,undefined,false);
        }
      }
    }
  }
  for(const [i,floor] of station.floors.entries()){
    if(!floor.walkable.length)continue;
    const landings=links.flatMap(link=>link.points.filter((_,index)=>link.floors[index]===floor.id&&link.edge.kind!=='lift'));
    const liftLandings=links.flatMap(link=>link.edge.kind==='lift'?link.points.filter((point,index)=>link.floors[index]===floor.id&&point.y>Math.min(...link.points.map(p=>p.y))):[]);
    const liftHoles=liftLandings.map(point=>corners(point,.92));
    const additions=floor.walkable.map(area=>[area]);
    const merged=clipping.union(additions[0],...additions.slice(1));
    const slopeHoles=links.flatMap(link=>{
      if(!station.architecture?.concourseCanopy||!['stair','escalator'].includes(link.edge.kind))return [];
      const [low,high]=[...link.points].sort((a,b)=>a.y-b.y);
      if(high.y!==floor.elevation)return [];
      const forward=high.clone().sub(low).setY(0).normalize();
      const right=new T.Vector3(forward.z,0,-forward.x);
      const end=high.clone().addScaledVector(forward,-.04);
      const back=high.clone().lerp(low,.55);
      const corner=(p:T.Vector3,sign:number):[number,number]=>[p.x+right.x*sign,p.z+right.z*sign];
      return [[corner(back,-1.04),corner(end,-1.04),corner(end,1.04),corner(back,1.04)]];
    });
    const cutouts=[...floor.restricted,...liftHoles,...slopeHoles].map(area=>[area]);
    const playable=cutouts.length?clipping.difference(merged,...cutouts):merged;
    for(const outline of playable){
      const [polygon,...inner]=outline.map(ring=>ring.slice(0,-1));
      const shape=new T.Shape(vecs(polygon));
      for(const hole of inner)shape.holes.push(new T.Path(vecs(hole)));
      const cap=new T.ShapeGeometry(shape);
      cap.rotateX(-Math.PI/2);cap.translate(0,floor.elevation,0);
      const vertices=Float32Array.from(cap.getAttribute('position').array);
      const indices=Uint32Array.from(cap.index!.array);
      world.createCollider(R.ColliderDesc.trimesh(vertices,indices).setFriction(.97));
      const surface=new T.Mesh(cap,factory.tileMaterial);
      surface.position.y=.012;surface.receiveShadow=true;objects.add(surface);
      const slab=new T.ExtrudeGeometry(shape,{depth:.29,bevelEnabled:true,bevelThickness:.06,bevelSize:.06,bevelSegments:2,steps:1});
      slab.rotateX(-Math.PI/2);
      mesh(slab,surfaceColors[i%surfaceColors.length],new T.Vector3(0,floor.elevation-.36,0));
      const lowest=Math.min(...station.floors.map(item=>item.elevation));
      if(floor.elevation-lowest>1&&!station.architecture?.zones.some(zone=>zone.floor===floor.id&&zone.kind==='mezzanine')){
        for(let j=0;j<polygon.length;j+=4){
          const [x,z]=polygon[j];
          const sitsOverCirculation=station.floors.some(item=>item.elevation<floor.elevation&&canTraverse([x,z],[x,z],item.walkable,item.restricted));
          if(sitsOverCirculation)continue;
          const height=floor.elevation-lowest-.29;
          block(new T.Vector3(x,lowest+height/2-.2,z),new T.Vector3(.19,height,.19),0x667a7e,undefined,false);
          block(new T.Vector3(x,lowest-.16,z),new T.Vector3(.39,.19,.39),0x9f9786,undefined,false);
        }
      }
      const rails=inner.filter(area=>![...liftHoles,...slopeHoles].some(hole=>area.every(p=>canTraverse(p,p,[hole],[]))));
      for(const area of [polygon,...rails])for(const [j,a] of area.entries()){
        const b=area[(j+1)%area.length];
        const start=new T.Vector3(a[0],floor.elevation,a[1]),end=new T.Vector3(b[0],floor.elevation,b[1]);
        const line=end.clone().sub(start), length=line.length();
        if(length<.02)continue;
        const axis=line.clone().normalize();
        const liftDoors=Math.abs(axis.x)>.55?liftLandings.flatMap(landing=>[-1,1].flatMap(side=>{
          const threshold=landing.clone().add(new T.Vector3(0,0,side*.92));
          const apron=threshold.clone().add(new T.Vector3(0,0,side*.35));
          return canTraverse([apron.x,apron.z],[apron.x,apron.z],floor.walkable,[...floor.restricted,...slopeHoles])?[threshold]:[];
        })):[];
        const gaps=[...landings,...liftDoors].flatMap(landing=>{
          const projection=landing.clone().sub(start).dot(axis);
          const distance=start.clone().addScaledVector(axis,projection).distanceTo(landing);
          const tolerance=liftDoors.includes(landing)?.38:.55;
          return distance<tolerance&&projection+1.14>0&&projection-1.14<length?[[Math.max(0,projection-1.14),Math.min(length,projection+1.14)]]:[];
        }).sort((x,y)=>x[0]-y[0]);
        let cursor=0;
        for(const [left,right] of gaps){if(left>cursor)boundary(start.clone().addScaledVector(axis,cursor),start.clone().addScaledVector(axis,left),0x497580);cursor=Math.max(cursor,right);}
        if(cursor<length)boundary(start.clone().addScaledVector(axis,cursor),end,0x497580);
      }
    }
  }
  function addSensor(id:string,title:string,point:T.Vector3,data:Partial<Entity>,positions=[point]){
    const sensors=positions.map(position=>world.createCollider(R.ColliderDesc.ball(1.18).setTranslation(position.x,position.y+.35,position.z).setSensor(true)));
    entities.push({id,title,point,sensors,...data});
  }
  const dummy=new T.Object3D();
  for(const strip of station.game?.platformEdges??[]){
    const y=floors.get(strip.floor)!.elevation+.029;
    const a=new T.Vector3(strip.from[0],y,strip.from[1]),b=new T.Vector3(strip.to[0],y,strip.to[1]);
    const delta=b.clone().sub(a),length=delta.length();
    if(length<.2)continue;
    const axis=delta.clone().normalize(),side=new T.Vector3(axis.z,0,-axis.x);
    const bearing=Math.atan2(axis.x,axis.z);
    const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),bearing);
    block(a.clone().lerp(b,.5),new T.Vector3(.20,.024,length),0xd8b265,rotation,false);
    const count=Math.ceil(length/.18);
    const studs=new T.InstancedMesh(boxGeometry,mat(0xaa8047),count*2);
    for(let i=0;i<count;i++)for(const lane of [0,1]){
      dummy.position.copy(a).lerp(b,(i+.5)/count).addScaledVector(side,lane===0?-.047:.047);
      dummy.position.y+=.022;dummy.quaternion.copy(rotation);dummy.scale.set(.044,.022,.043);
      dummy.updateMatrix();studs.setMatrixAt(i*2+lane,dummy.matrix);
    }
    objects.add(studs);
  }
  for(const track of station.game?.tracks??[]){
    if(station.status==='published'&&track.source.verification!=='verified')continue;
    const floor=floors.get(track.floor)!;
    const a=new T.Vector3(track.from[0],floor.elevation-.42,track.from[1]),b=new T.Vector3(track.to[0],floor.elevation-.42,track.to[1]);
    const delta=b.clone().sub(a),length=delta.length();
    if(length<.4)continue;
    const axis=delta.clone().normalize();
    const right=new T.Vector3(axis.z,0,-axis.x);
    const turn=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.atan2(axis.x,axis.z));
    block(a.clone().lerp(b,.5).add(new T.Vector3(0,-.16,0)),new T.Vector3(1.24,.25,length),0x456276,turn,false);
    for(const offset of [-.34,.34]){
      block(a.clone().lerp(b,.5).addScaledVector(right,offset),new T.Vector3(.07,.14,length),0x9eaab3,turn,false);
    }
    const count=Math.ceil(length/.48);
    const sleepers=new T.InstancedMesh(boxGeometry,mat(0x646361),count);
    sleepers.receiveShadow=true;
    for(let i=0;i<count;i++){
      dummy.position.copy(a).lerp(b,(i+.5)/count);dummy.position.y-=.075;
      dummy.quaternion.copy(turn);dummy.scale.set(1.1,.10,.13);dummy.updateMatrix();sleepers.setMatrixAt(i,dummy.matrix);
    }
    objects.add(sleepers);
  }
  const trains=buildPreviewTrains(objects,station);
  for(const link of links){
    const [a,b]=link.points;
    const name=station.assets.find(asset=>asset.id===link.edge.asset)?.name??(link.edge.kind==='stair'?'Stairs':link.edge.kind==='ramp'?'Ramp':'Level connection');
    if(link.edge.kind==='lift'){
      link.lift=createLift();link.doors=[];link.cabinStops=[];
      const cabin=R.RigidBodyDesc.kinematicPositionBased().setTranslation(a.x,a.y-.08,a.z);
      link.body=world.createRigidBody(cabin);
      const deck=new T.Mesh(boxGeometry,mat(0xb1a99b));
      deck.scale.set(1.72,.18,1.72);deck.receiveShadow=true;deck.castShadow=true;
      const liftGroup=new T.Group();
      liftGroup.add(deck);
      addBox(new T.Vector3(),new T.Vector3(1.72,.18,1.72),new T.Quaternion(),link.body);
      for(const side of [-1,1]){
        addBox(new T.Vector3(side*.80,.38,0),new T.Vector3(.12,.75,1.72),new T.Quaternion(),link.body);
        const sideRail=new T.Mesh(boxGeometry,mat(0x657f84));sideRail.scale.set(.09,.13,1.72);sideRail.position.set(side*.8,.35,0);liftGroup.add(sideRail);
        const glass=new T.Mesh(boxGeometry,mat(0x93a9a9));glass.scale.set(.045,.43,1.72);glass.position.set(side*.82,.28,0);liftGroup.add(glass);
        link.cabinStops.push(addBox(new T.Vector3(0,.36,side*.81),new T.Vector3(1.57,.72,.065),new T.Quaternion(),link.body));
      }
      objects.add(liftGroup);
      liftGroup.position.set(a.x,a.y-.08,a.z);link.deck=deck;
      const low=Math.min(a.y,b.y),high=Math.max(a.y,b.y);
      for(const x of [-.93,.93])for(const z of [-.93,.93]){
        block(new T.Vector3(a.x+x,(low+high)/2+.48,a.z+z),new T.Vector3(.095,high-low+1,.095),0x2e4d5e);
      }
      for(const [index,point] of link.points.entries()){
        for(const side of [-1,1]){
          const rail=point.clone().add(new T.Vector3(side*.95,.35,0));
          block(rail,new T.Vector3(.11,.63,1.9),0x426b72);
          link.gates.push(addBox(point.clone().add(new T.Vector3(0,.37,side*.92)),new T.Vector3(1.8,.74,.115)));
          const wings=[-1,1].map(part=>block(point.clone().add(new T.Vector3(part*.35,.64,side*.96)),new T.Vector3(.68,1.26,.085),0x9ba9a6,undefined,false));
          link.doors.push(wings);
          block(point.clone().add(new T.Vector3(0,1.33,side*.94)),new T.Vector3(1.8,.22,.18),0x3c565a,undefined,false);
          const label=floors.get(link.floors[index])!.name;
          const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),side<0?Math.PI:0);
          factory.sign(point.clone().add(new T.Vector3(0,1.34,side*1.04)),1.45,.19,rotation,name+label,label,'#233b42','#f9e6c1');
          block(point.clone().add(new T.Vector3(.91,.81,side*1.0)),new T.Vector3(.14,.26,.10),0xe6b969,undefined,false);
        }
      }
    }else{
      const delta=b.clone().sub(a),horizontal=new T.Vector3(delta.x,0,delta.z).normalize();
      const right=new T.Vector3().crossVectors(new T.Vector3(0,1,0),horizontal);
      const normal=new T.Vector3().crossVectors(delta.clone().normalize(),right).normalize();
      const rotation=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(right,normal,delta.clone().normalize()));
      addBox(a.clone().lerp(b,.5).addScaledVector(normal,-.14),new T.Vector3(1.65,.28,delta.length()+.16),rotation);
      if(link.edge.kind==='stair'||link.edge.kind==='escalator'){
        const stepCount=Math.ceil(delta.length()/.32);
        const steps=new T.InstancedMesh(boxGeometry,mat(link.edge.kind==='stair'?0xd4a881:0x43958d),stepCount);
        steps.castShadow=true;steps.receiveShadow=true;
        objects.add(steps);
        const stepLength=Math.hypot(delta.x,delta.z)/stepCount;
        steps.userData.animate=(phase:number)=>{
          for(let i=0;i<stepCount;i++){
            const t=(i+phase)/stepCount;
            dummy.position.copy(a).lerp(b,t);dummy.position.y-=.14;
            dummy.rotation.set(0,Math.atan2(horizontal.x,horizontal.z),0);
            dummy.scale.set(1.63,.24,stepLength*1.04);dummy.updateMatrix();
            steps.setMatrixAt(i,dummy.matrix);
          }
          steps.instanceMatrix.needsUpdate=true;
        };
        steps.userData.animate(0);link.steps=steps;
      }else block(a.clone().lerp(b,.5).addScaledVector(normal,-.15),new T.Vector3(1.66,.29,delta.length()),0x90bfc8,rotation,false);
      for(const offset of [-.87,.87])boundary(a.clone().addScaledVector(right,offset),b.clone().addScaledVector(right,offset),0x678a8d);
      if(link.edge.kind==='escalator'){
        for(const offset of [-.82,.82]){
          block(a.clone().lerp(b,.5).addScaledVector(right,offset).add(new T.Vector3(0,.175,0)),new T.Vector3(.12,.32,delta.length()),0x516b72,rotation,false);
          block(a.clone().lerp(b,.5).addScaledVector(right,offset).add(new T.Vector3(0,.56,0)),new T.Vector3(.09,.10,delta.length()),0x29383c,rotation,false);
        }
      }
      for(const index of [0,1] as const){
        const end=link.points[index];
        const toward=horizontal.clone().multiplyScalar(index===0?1:-1);
        const gate=addBox(end.clone().addScaledVector(toward,.46).add(new T.Vector3(0,.38,0)),new T.Vector3(1.58,.85,.13),new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.atan2(horizontal.x,horizontal.z)));
        link.gates.push(gate);
        const sign=link.edge.kind==='escalator'?(link.edge.direction==='both'?'Escalator':(link.edge.direction==='forward')===(index===0)?'↑ Escalator':'Exit') :link.edge.kind==='stair'?'Stairs':'Ramp';
        const face=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.atan2(toward.x,toward.z)+Math.PI);
        const post=end.clone().addScaledVector(right,-1.13).add(new T.Vector3(0,.83,0));
        block(post.clone().add(new T.Vector3(0,-.43,0)),new T.Vector3(.065,.86,.065),0x435862,face,false);
        factory.sign(post.clone().add(new T.Vector3(0,0,.039).applyQuaternion(face)),.85,.26,face,sign,sign,'#263f48','#faedd3');
      }
    }
    for(const index of [0,1] as const)addSensor(link.edge.id+'-'+index,name,link.points[index],{link,landing:index});
  }
  for(const place of station.places){
    const point=at(place.node);
    const floor=floors.get(nodes.get(place.node)!.floor)!;
    const onFloor=(p:T.Vector3)=>canTraverse([p.x,p.z],[p.x,p.z],floor.walkable,floor.restricted);
    if(!station.demonstration&&station.status==='published'&&place.source.verification!=='verified')continue;
    const bearing=signage.get(place.id)??0;
    let object:T.Mesh|undefined;
    let board:Entity['board'];
    let interaction:{point:T.Vector3,positions:T.Vector3[]}|undefined;
    if(place.kind==='shop'){
      const frontage=frontages.get(place.id);
      const store=architecture.retail(place,point,frontage?.accent);
      object=store?.shell??factory.retail(place,point,frontage).shell;
      interaction=store?.interaction;
    }
    else if(place.kind==='ticket-office'&&station.architecture?.ticketOffice?.place===place.id){
      const office=architecture.ticketOffice(point);
      object=office.shell;interaction=office.interaction;
    }
    else if(place.kind==='platform'){
      const panelPoint=point.clone().add(new T.Vector3(0,0,-.69));
      if(!station.architecture||onFloor(panelPoint)){
        const panel=factory.departureBoard(place,panelPoint,bearing);
        object=panel.shell;board=panel.status;
      }
    }else if(place.kind==='entrance'||place.kind==='exit'){
      object=station.architecture?.concourseCanopy?architecture.gateway(place,point,bearing):factory.gateway(place,point,bearing,station.name);
    }
    else if(!place.asset||!links.some(link=>link.edge.asset===place.asset)){
      const transport=place.kind==='lift'||place.kind==='stair'||place.kind==='escalator';
      const base=point.clone().add(new T.Vector3(-.54*Math.sin(bearing),0,-.54*Math.cos(bearing)));
      if(!station.architecture||(!transport&&onFloor(base)))object=factory.facility(place,point,bearing);
    }
    if(place.asset&&links.some(link=>link.edge.asset===place.asset))continue;
    addSensor(place.id,place.name,interaction?.point??point,{place,mesh:object,board},interaction?.positions);
  }
  const valid=(node:Station['nodes'][number])=>{
    const floor=floors.get(node.floor)!;
    return canTraverse([node.x,node.z],[node.x,node.z],floor.walkable,floor.restricted);
  };
  const selected=station.places.find(place=>place.kind==='entrance'&&nodes.has(place.node)&&valid(nodes.get(place.node)!));
  const spawnPoints=new Map((station.game?.spawns??[]).map(id=>nodes.get(id)!).filter(valid).map(node=>[node.id,at(node.id).add(new T.Vector3(0,radius+.11,0))]));
  const custom=station.game?.spawns?.map(id=>nodes.get(id)!).find(valid);
  const safe=custom??(selected?nodes.get(selected.node):station.nodes.find(valid));
  const spawnFloor=station.floors.find(floor=>floor.walkable.length);
  const area=spawnFloor?.walkable[0];
  let spawn=safe?at(safe.id):undefined;
  if(!spawn&&area&&spawnFloor){
    const polygon=vecs(area);
    const triangles=T.ShapeUtils.triangulateShape(polygon,[]);
    const candidates=triangles.map(triangle=>{
      const [a,b,c]=triangle.map(i=>polygon[i]);
      const point=a.clone().add(b).add(c).multiplyScalar(1/3);
      const size=Math.abs((b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y));
      return {point,size};
    }).sort((a,b)=>b.size-a.size);
    const candidate=candidates.find(({point})=>canTraverse([point.x,-point.y],[point.x,-point.y],spawnFloor.walkable,spawnFloor.restricted));
    if(candidate)spawn=new T.Vector3(candidate.point.x,spawnFloor.elevation,-candidate.point.y);
  }
  if(!spawn)throw Error('This draft has no supported spawn point on a walkable surface.');
  spawn.y+=radius+.11;
  const animated=new Set(links.flatMap(link=>link.doors?.flat()??[]));
  const interactive=new Set(entities.flatMap(entity=>entity.mesh?[entity.mesh]:[]));
  architecture.batchStatic(interactive);
  const staticBatches=new Map<T.Material,T.Mesh[]>();
  for(const part of decorations){
    if(animated.has(part)||interactive.has(part)||!(part.material instanceof T.Material))continue;
    const batch=staticBatches.get(part.material);
    if(batch)batch.push(part);
    else staticBatches.set(part.material,[part]);
  }
  for(const [material,batch] of staticBatches){
    if(batch.length<3)continue;
    const instances=new T.InstancedMesh(boxGeometry,material,batch.length);
    instances.castShadow=true;instances.receiveShadow=true;
    batch.forEach((part,index)=>{part.updateMatrix();instances.setMatrixAt(index,part.matrix);objects.remove(part);});
    instances.computeBoundingSphere();objects.add(instances);
  }
  const bounds=new T.Box3().setFromObject(objects);
  return {objects,links,entities,spawn,spawnPoints,bounds,at,canopy:architecture.canopy,dispose(){
    const geometries=new Set<T.BufferGeometry>();
    objects.traverse(object=>{if(object instanceof T.Mesh)geometries.add(object.geometry);});
    geometries.forEach(geometry=>geometry.dispose());materials.forEach(material=>material.dispose());factory.dispose();architecture.dispose();trains?.dispose();
    scene.remove(objects);
  }};
}
