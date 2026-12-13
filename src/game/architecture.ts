import * as T from 'three';
import R from '@dimforge/rapier3d-compat';
import clipping from 'polygon-clipping';
import type { Place,Station } from '../model';
import type { createAssetFactory } from './assets.ts';
import { canTraverse } from '../geometry.ts';

type Architecture=NonNullable<Station['architecture']>;
type Unit=Architecture['retail'][number];
type Ring=[number,number][];
const stone=0xcac0aa;
const graphite=0x323939;
const steel=0x777b78;
const warmWhite=0xe4dbbf;

function shapeOf(outline:Ring,holes:Ring[]=[]){
  const vector=(ring:Ring)=>ring.map(([x,z])=>new T.Vector2(x,-z));
  const shape=new T.Shape(vector(outline));
  for(const hole of holes)shape.holes.push(new T.Path(vector(hole)));
  return shape;
}

function frontage(outline:Ring,access:T.Vector3,walkwayScore:(edge:T.Vector2,outward:T.Vector2,access:T.Vector2)=>number){
  const point=new T.Vector2(access.x,access.z);
  const direction=T.ShapeUtils.area(outline.map(([x,z])=>new T.Vector2(x,z)))>0?1:-1;
  const edges=outline.map((start,i)=>{
    const [x,z]=outline[(i+1)%outline.length];
    const a=new T.Vector2(...start),b=new T.Vector2(x,z);
    const axis=b.clone().sub(a),len=axis.length();
    axis.normalize();
    const normal=new T.Vector2(axis.y,-axis.x).multiplyScalar(direction);
    const center=a.clone().lerp(b,.5);
    const visible=normal.dot(point.clone().sub(center));
    const separation=point.distanceTo(a.clone().addScaledVector(axis,T.MathUtils.clamp(point.clone().sub(a).dot(axis),0,len)));
    const score=visible>0&&len>=.30?separation+2.2/len+walkwayScore(center,normal,point):Infinity;
    return {index:i,center,normal,len,score};
  });
  const ranked=edges.filter(edge=>Number.isFinite(edge.score)).sort((a,b)=>a.score-b.score);
  const best=ranked[0];
  if(!best)return [];
  const front=[best];
  for(const step of [-1,1]){
    for(let offset=1;offset<edges.length;offset++){
      const edge=edges[(best.index+step*offset+edges.length)%edges.length];
      if(front.includes(edge))break;
      if(edge.len<.0001)continue;
      if(edge.normal.dot(best.normal)<.35)break;
      front.push(edge);
    }
  }
  return front;
}

export function createArchitecture(parent:T.Group,world:R.World,station:Station,signs:Pick<ReturnType<typeof createAssetFactory>,'sign'>){
  const materials=new Set<T.Material>();
  const textures=new Set<T.Texture>();
  const floorMap=new Map(station.floors.map(floor=>[floor.id,floor]));
  const zones=new Map(station.architecture?.zones.map(zone=>[zone.id,zone]));
  const units=new Map(station.architecture?.retail.map(unit=>[unit.place,unit]));
  const sharedBox=new T.BoxGeometry(1,1,1);
  const opaqueBoxes:T.Mesh[]=[];
  const material=(color:number,roughness:number,metalness=0)=>{
    const value=new T.MeshStandardMaterial({color,roughness,metalness});
    materials.add(value);return value;
  };
  const limestone=material(stone,.81);
  const plinth=material(0x878278,.89);
  const metal=material(graphite,.56,.36);
  const handrail=material(steel,.37,.62);
  const transom=material(warmWhite,.71);
  const brick=material(0x9a7967,.91);
  const glass=new T.MeshPhysicalMaterial({color:0xb3c5c5,roughness:.23,metalness:.13,transparent:true,opacity:.27,depthWrite:false,side:T.DoubleSide});
  materials.add(glass);
  const interior=material(0x554e45,.83);
  const bronze=material(0xa3906e,.48,.52);
  const display=new T.MeshStandardMaterial({color:0x9b8667,roughness:.67,emissive:0xc49055,emissiveIntensity:.13});
  materials.add(display);
  const brickPattern=station.architecture?.gatewayWalls?.length&&typeof document!=='undefined'?document.createElement('canvas'):undefined;
  if(brickPattern){
    brickPattern.width=256;brickPattern.height=128;
    const ctx=brickPattern.getContext('2d');
    if(ctx){
      ctx.fillStyle='#bcad97';ctx.fillRect(0,0,256,128);
      for(let row=0;row<8;row++)for(let col=-1;col<8;col++){
        ctx.fillStyle=['#ad8066','#a77a63','#b2866a','#a67c69'][(col*3+row*7+12)%4];
        ctx.fillRect(col*32+(row%2)*16+1,row*16+1,30,14);
      }
    }
  }
  const canopy=new T.Group();
  canopy.name='Western Concourse canopy';
  parent.add(canopy);
  function mesh(geometry:T.BufferGeometry,material:T.Material,point:T.Vector3,rotation?:T.Quaternion){
    const object=new T.Mesh(geometry,material);object.position.copy(point);
    if(rotation)object.quaternion.copy(rotation);
    object.castShadow=material!==glass;object.receiveShadow=true;
    parent.add(object);return object;
  }
  function box(material:T.Material,center:T.Vector3,scale:T.Vector3,rotation?:T.Quaternion){
    const part=mesh(sharedBox,material,center,rotation);
    part.scale.copy(scale);
    if(!material.transparent)opaqueBoxes.push(part);
    return part;
  }
  function solidBox(material:T.Material,center:T.Vector3,scale:T.Vector3,rotation=new T.Quaternion()){
    world.createCollider(R.ColliderDesc.cuboid(scale.x/2,scale.y/2,scale.z/2).setTranslation(center.x,center.y,center.z).setRotation(rotation));
    return box(material,center,scale,rotation);
  }
  function prism(outline:Ring,holes:Ring[],base:number,height:number,material:T.Material,bevel=.025){
    const geometry=new T.ExtrudeGeometry(shapeOf(outline,holes),{depth:height,steps:1,bevelEnabled:bevel>0,bevelThickness:bevel,bevelSize:bevel,bevelSegments:2});
    geometry.rotateX(-Math.PI/2);
    return mesh(geometry,material,new T.Vector3(0,base,0));
  }
  function collider(outline:Ring,base:number,height:number){
    const geometry=new T.ExtrudeGeometry(shapeOf(outline),{depth:height,steps:1,bevelEnabled:false});
    geometry.rotateX(-Math.PI/2);geometry.translate(0,base,0);
    const buffer=geometry.index?geometry.toNonIndexed():geometry;
    const positions=Float32Array.from(buffer.getAttribute('position').array);
    const indices=Uint32Array.from({length:positions.length/3},(_,i)=>i);
    world.createCollider(R.ColliderDesc.trimesh(positions,indices).setFriction(.75));
    if(buffer!==geometry)buffer.dispose();geometry.dispose();
  }
  function beam(a:T.Vector3,b:T.Vector3,width:number,material:T.Material){
    const delta=b.clone().sub(a);
    const rotation=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),delta.clone().normalize());
    box(material,a.clone().lerp(b,.5),new T.Vector3(width,delta.length()+width*.25,width),rotation);
  }
  if(station.architecture?.concourseCanopy){
    const steelWhite=material(0xe6e9e2,.57,.18);
    const daylight=0xdeeaf0;
    const skin=new T.MeshBasicMaterial({color:daylight,transparent:true,opacity:.13,side:T.DoubleSide,depthWrite:false});
    materials.add(skin);
    const point=(arc:number,radial:number)=>{
      const angle=Math.PI*arc;
      return new T.Vector3(56-62*Math.sin(angle)*radial,7+13*Math.pow(Math.sin(Math.PI*radial),.85),14-75*Math.cos(angle)*radial);
    };
    const sectors=16,bands=8;
    const members:T.Matrix4[]=[];
    const rib=(a:T.Vector3,b:T.Vector3,width:number)=>{
      const delta=b.clone().sub(a);
      const rotation=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),delta.clone().normalize());
      members.push(new T.Matrix4().compose(a.clone().lerp(b,.5),rotation,new T.Vector3(width,delta.length()+width*.25,width)));
    };
    const glazing:number[]=[];
    for(let row=0;row<bands;row++)for(let col=0;col<sectors;col++){
      const a=point(col/sectors,row/bands),b=point((col+1)/sectors,row/bands);
      const c=point(col/sectors,(row+1)/bands),d=point((col+1)/sectors,(row+1)/bands);
      rib(a,c,row===0?.27:.17);rib(c,d,.12);rib((row+col)%2===0?a:b,(row+col)%2===0?d:c,.078);
      if(col===sectors-1)rib(b,d,.19);
      if(row>0)for(const vertex of [a,b,d,a,d,c])glazing.push(...vertex.toArray());
    }
    const roof=new T.BufferGeometry();
    roof.setAttribute('position',new T.Float32BufferAttribute(glazing,3));
    canopy.add(new T.Mesh(roof,skin));
    for(const i of [0,4,8,12,16]){
      const head=point(i/sectors,1),foot=head.clone().setY(0);
      rib(foot,head,.27);
    }
    const funnel=new T.Vector3(56,0,14);
    for(let i=0;i<=sectors;i++){
      const top=point(i/sectors,1/bands);
      const foot=funnel.clone().lerp(top,.1).setY(0);
      rib(foot,foot.clone().lerp(top,.25).setY(4),.25);
      rib(foot.clone().lerp(top,.25).setY(4),top,.25);
    }
    const frame=new T.InstancedMesh(sharedBox,steelWhite,members.length);
    members.forEach((member,i)=>frame.setMatrixAt(i,member));
    canopy.add(frame);
  }
  function buildSupport(outlines:Ring[],base:number){
    if(!outlines.length)return;
    const shapes=outlines.map(ring=>[ring]);
    for(const [ring,...holes] of clipping.union(shapes[0],...shapes.slice(1))){
      prism(ring,holes,base-.36,.32,plinth,.012);
    }
  }
  for(const zone of zones.values()){
    // A map trace alone does not establish a deck or working bridge landings.
    if(zone.kind==='bridge')continue;
    const floor=floorMap.get(zone.floor)!;
    const outlines=[...units.values()].filter(unit=>unit.zone===zone.id).map(unit=>unit.footprint);
    buildSupport(outlines,floor.elevation);
    if(zone.kind==='mezzanine'&&floor.elevation>0){
      const base=Math.min(...station.floors.map(item=>item.elevation));
      const depth=floor.elevation-base-.35;
      const ground=station.floors.find(item=>item.elevation===base);
      // The surveyed extent also covers voids beside the balcony.
      const supports=[...outlines,...floor.walkable].map(ring=>[ring]);
      const deck=supports.length?clipping.union(supports[0],...supports.slice(1)):[];
      const nodes=new Map(station.nodes.map(node=>[node.id,node]));
      const approaches=station.edges.flatMap(edge=>{
        const from=nodes.get(edge.from)!,to=nodes.get(edge.to)!;
        if(from.floor!==ground?.id&&to.floor!==ground?.id)return [];
        return [new T.Line3(new T.Vector3(from.x,0,from.z),new T.Vector3(to.x,0,to.z))];
      });
      const projected=new T.Vector3();
      for(const [outline] of deck){
        let remaining=2.1;
        for(let i=1;i<outline.length&&depth>.4;i++){
          const a=new T.Vector3(outline[i-1][0],0,outline[i-1][1]),b=new T.Vector3(outline[i][0],0,outline[i][1]);
          const length=a.distanceTo(b);
          for(;remaining<length;remaining+=6.8){
            const p=a.clone().lerp(b,remaining/length);
            if(approaches.some(line=>line.closestPointToPoint(p,true,projected).distanceToSquared(p)<2.05**2))continue;
            const column=new T.Vector3(p.x,base+depth/2,p.z);
            box(handrail,column,new T.Vector3(.28,depth,.28));
            box(plinth,new T.Vector3(p.x,base+.11,p.z),new T.Vector3(.48,.22,.48));
            world.createCollider(R.ColliderDesc.cuboid(.14,depth/2,.14).setTranslation(column.x,column.y,column.z));
          }
          remaining-=length;
        }
      }
    }
  }
  for(const wall of station.architecture?.walls??[]){
    const floor=floorMap.get(wall.floor)!;
    const a=new T.Vector3(wall.from[0],floor.elevation,wall.from[1]),b=new T.Vector3(wall.to[0],floor.elevation,wall.to[1]);
    const axis=b.clone().sub(a),length=axis.length();
    if(length<.2)continue;
    const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.atan2(-axis.z,axis.x));
    const center=a.clone().lerp(b,.5);
    const build=wall.solid?solidBox:box;
    build(brick,center.clone().add(new T.Vector3(0,wall.height*.5,0)),new T.Vector3(length+.05,wall.height,wall.solid?.68:.19),rotation);
    for(const height of [.12,wall.height-.13])box(limestone,center.clone().add(new T.Vector3(0,height,0)),new T.Vector3(length+.04,.08,.21),rotation);
    const count=Math.ceil(length/1.55);
    for(let i=1;i<count;i++){
      const pilaster=a.clone().lerp(b,i/count);pilaster.y+=wall.height*.5;
      box(brick,pilaster,new T.Vector3(.14,wall.height,.24),rotation);
    }
  }
  const forecourts=station.architecture?.forecourts??[];
  let pavingTexture:T.CanvasTexture|undefined;
  if(forecourts.length){
    const paving=material(0xc1b9aa,.93);
    if(typeof document!=='undefined'){
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=256;
      const ctx=canvas.getContext('2d');
      if(ctx){
        ctx.fillStyle='#74746c';ctx.fillRect(0,0,256,256);
        for(let row=0;row<4;row++)for(let col=-1;col<4;col++){
          ctx.fillStyle=['#dad6cb','#c1c0b8','#d3cbbd'][(row*2+col+3)%3];
          ctx.fillRect(col*86+(row%2)*43+1,row*64+1,84,62);
        }
        pavingTexture=new T.CanvasTexture(canvas);
        pavingTexture.colorSpace=T.SRGBColorSpace;
        pavingTexture.wrapS=pavingTexture.wrapT=T.RepeatWrapping;
        pavingTexture.repeat.set(.32,.32);
        pavingTexture.anisotropy=4;
        paving.map=pavingTexture;
        textures.add(pavingTexture);
      }
    }
    const wood=material(0x826b51,.84),soil=material(0x6f6553,.95);
    const greens=[material(0x557056,.94),material(0x6a855b,.91),material(0x456953,.92)];
    const trunk=new T.CylinderGeometry(.082,.15,2.4,7);
    const leaf=new T.IcosahedronGeometry(1,1);
    for(const court of forecourts){
      const floor=floorMap.get(court.floor)!;
      const y=floor.elevation;
      const cutouts=floor.restricted.map(ring=>[ring]);
      const surfaces=cutouts.length?clipping.difference([court.outline],...cutouts):[[court.outline]];
      for(const [outline,...holes] of surfaces){
        const surface=new T.ShapeGeometry(shapeOf(outline,holes));
        surface.rotateX(-Math.PI/2);
        mesh(surface,paving,new T.Vector3(0,y+.022,0));
      }
      for(const [x,z] of court.planters){
        solidBox(limestone,new T.Vector3(x,y+.2,z),new T.Vector3(2.35,.40,2.05));
        box(soil,new T.Vector3(x,y+.412,z),new T.Vector3(2.02,.025,1.72));
        mesh(trunk,wood,new T.Vector3(x,y+1.52,z));
        for(const [i,green] of greens.entries()){
          const angle=i*2*Math.PI/3;
          const crown=mesh(leaf,green,new T.Vector3(x+Math.cos(angle)*.54,y+3.05+(i%2)*.49,z+Math.sin(angle)*.58));
          crown.scale.set(1.46,1.37,1.32);
        }
      }
      for(const [x,z] of court.benches){
        solidBox(wood,new T.Vector3(x,y+.50,z),new T.Vector3(2.55,.14,.62));
        box(wood,new T.Vector3(x,y+.78,z-.27),new T.Vector3(2.55,.36,.10));
        for(const offset of [-.92,.92])box(metal,new T.Vector3(x+offset,y+.27,z),new T.Vector3(.14,.51,.48));
      }
    }
  }
  function retail(place:Place,access:T.Vector3,accent?:string){
    const unit=units.get(place.id);
    if(!unit)return undefined;
    const outline=unit.footprint,zone=zones.get(unit.zone)!;
    const height=station.architecture?.concourseCanopy?(zone.kind==='exterior'?2.40:2.86):(zone.kind==='exterior'?1.44:1.72);
    collider(outline,access.y,height);
    const shell=prism(outline,[],access.y-.025,.055,interior,0);
    prism(outline,[],access.y+height-.105,.115,limestone,.006);
    const floor=floorMap.get(zone.floor)!;
    const neighbours=[...units.values()].filter(other=>other!==unit&&zones.get(other.zone)?.floor===zone.floor).map(other=>other.footprint);
    const excluded=[...floor.restricted,...neighbours,outline];
    const onApron=(p:T.Vector3)=>canTraverse([p.x,p.z],[p.x,p.z],floor.walkable,excluded);
    const scoreFront=(edge:T.Vector2,normal:T.Vector2,end:T.Vector2)=>{
      const point=(distance:number):[number,number]=>[edge.x+normal.x*distance,edge.y+normal.y*distance];
      const apron=point(.68);
      if(!canTraverse(point(.025),apron,[zone.extent??zone.outline],excluded))return Infinity;
      if(!canTraverse(apron,apron,floor.walkable,excluded))return Infinity;
      return canTraverse(apron,[end.x,end.y],floor.walkable,excluded)?0:1.1;
    };
    const supported=frontage(outline,access,scoreFront);
    const faces=supported.length?supported:frontage(outline,access,()=>0);
    const glazed=new Set(faces.map(face=>face.index));
    const vertices:number[]=[];
    for(const [i,[x,z]] of outline.entries()){
      if(glazed.has(i))continue;
      const [nextX,nextZ]=outline[(i+1)%outline.length];
      const a=[x,0,z],b=[nextX,0,nextZ],c=[nextX,height,nextZ],d=[x,height,z];
      for(const point of [a,b,c,a,c,d,c,b,a,d,c,a])vertices.push(...point);
    }
    const walls=new T.BufferGeometry();
    walls.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
    walls.computeVertexNormals();
    mesh(walls,brick,new T.Vector3(0,access.y,0));
    const positions:T.Vector3[]=[];
    let primary:T.Vector3|undefined;
    for(const [index,face] of faces.entries()){
      const bearing=Math.atan2(face.normal.x,face.normal.y);
      const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),bearing);
      const center=new T.Vector3(face.center.x,access.y,face.center.y);
      const at=(x:number,y:number,z:number)=>new T.Vector3(x,y,z).applyQuaternion(rotation).add(center);
      const facadeWidth=face.len;
      const part=(mat:T.Material,x:number,y:number,z:number,w:number,h:number,d:number)=>box(mat,at(x,y,z),new T.Vector3(w,h,d),rotation);
      const fascia=accent??'#343f40';
      const glazingHeight=height-.52;
      const panels=Math.max(1,Math.ceil(facadeWidth/1.13));
      part(metal,0,.055,.075,facadeWidth,.10,.06);
      part(glass,0,glazingHeight*.5+.065,0,facadeWidth,glazingHeight-.09,.018);
      for(let i=0;i<panels;i++){
        const width=facadeWidth/panels;
        const x=(i+.5-panels/2)*width;
        const shelf=at(x,.46,-.74);
        const interiorPoint:[number,number]=[shelf.x,shelf.z];
        if(width>.35&&canTraverse(interiorPoint,interiorPoint,[outline],[]))box(display,shelf,new T.Vector3(width*.73,.89,.35),rotation);
        if(panels<11&&width>.44)part(bronze,x+width*.28,.93,.105,.028,.19,.04);
      }
      for(const y of [.066,glazingHeight-.018,height-.1])part(metal,0,y,.07,facadeWidth,.047,.06);
      for(let i=0;facadeWidth>=.30&&i<=panels;i++){
        const x=(i/panels-.5)*facadeWidth;
        part(metal,x,glazingHeight*.5,.074,.035,glazingHeight,.055);
      }
      part(handrail,0,.025,.10,facadeWidth,.018,.18);
      const mark=place.name.split(' · ')[0];
      part(transom,0,height-.25,.092,facadeWidth,.44,.065);
      if(index===0){
        const signWidth=Math.min(facadeWidth*.96,Math.max(.95,mark.length*.23));
        const signHeight=Math.min(.38,signWidth*.48);
        signs.sign(at(0,height-.25,.129),signWidth,signHeight,rotation,'unit-'+unit.unit,mark,fascia,'#f5eee0');
      }
      const samples=Math.max(1,Math.ceil(facadeWidth/1.25));
      const apron=Array.from({length:samples},(_,i)=>at(((i+.5)/samples-.5)*facadeWidth,0,.78)).filter(onApron);
      if(index===0)primary=apron[Math.floor(apron.length/2)];
      positions.push(...apron);
    }
    // Keep the mapped approach as a fallback where the simplified polygon has a narrow apron.
    if(!positions.length&&onApron(access))positions.push(access);
    return {shell,interaction:positions.length?{point:primary??positions[0],positions}:undefined};
  }
  function ticketOffice(access:T.Vector3){
    const room=station.architecture!.ticketOffice!;
    const bounds=new T.Box2().setFromPoints(room.footprint.map(point=>new T.Vector2(...point)));
    const {min,max}=bounds;
    const y=access.y,height=4.45,entryZ=max.y-4.2,entryWidth=3.55;
    const solid=(mat:T.Material,x:number,z:number,width:number,depth:number,h=height)=>{
      const center=new T.Vector3(x,y+h/2,z);
      const shell=box(mat,center,new T.Vector3(width,h,depth));
      world.createCollider(R.ColliderDesc.cuboid(width/2,h/2,depth/2).setTranslation(center.x,center.y,center.z));
      return shell;
    };
    const shell=solid(brick,max.x-.14,(min.y+max.y)/2,.28,max.y-min.y);
    for(const side of [min.y+.14,max.y-.14])solid(brick,(min.x+max.x)/2,side,max.x-min.x,.28);
    for(const [a,b] of [[min.y,entryZ-entryWidth/2],[entryZ+entryWidth/2,max.y]]){
      const depth=b-a;
      solid(glass,min.x+.12,(a+b)/2,.18,depth,3.35);
      const frames=Math.ceil(depth/1.35);
      for(let i=0;i<=frames;i++)box(metal,new T.Vector3(min.x+.10,y+1.68,a+depth*i/frames),new T.Vector3(.23,3.36,.071));
    }
    box(limestone,new T.Vector3(min.x+.15,y+3.91,(min.y+max.y)/2),new T.Vector3(.52,1.12,max.y-min.y));
    const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),-Math.PI/2);
    signs.sign(new T.Vector3(min.x-.12,y+3.88,entryZ),entryWidth,.62,rotation,room.place,'Ticket Office','#234754','#fff4db');
    for(const z of [entryZ-1.85,entryZ+1.85])box(metal,new T.Vector3(min.x+.07,y+1.67,z),new T.Vector3(.27,3.34,.14));
    const deskX=min.x+6.6,deskZ=max.y-9.6;
    solid(transom,deskX,deskZ,1.05,6.45,1.02);
    box(plinth,new T.Vector3(deskX,y+1.06,deskZ),new T.Vector3(1.15,.12,6.65));
    for(const offset of [-2.15,0,2.15]){
      box(metal,new T.Vector3(deskX+.15,y+1.32,deskZ+offset),new T.Vector3(.12,.37,.57));
      box(glass,new T.Vector3(deskX+.34,y+1.55,deskZ+offset),new T.Vector3(.055,.91,1.75));
    }
    const point=new T.Vector3(min.x-.83,y,entryZ);
    return {shell,interaction:{point,positions:[point,new T.Vector3(min.x+2.3,y,entryZ),new T.Vector3(deskX-1.4,y,deskZ)]}};
  }
  function balustrade(a:T.Vector3,b:T.Vector3){
    const delta=b.clone().sub(a),length=delta.length();
    if(length<.08)return;
    const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.atan2(-delta.z,delta.x));
    const center=a.clone().lerp(b,.5);
    box(glass,center.clone().add(new T.Vector3(0,.345,0)),new T.Vector3(length,.61,.034),rotation);
    box(handrail,center.clone().add(new T.Vector3(0,.67,0)),new T.Vector3(length,.054,.058),rotation);
    const parts=Math.max(1,Math.ceil(length/1.05));
    for(let i=0;i<parts;i++)box(metal,a.clone().lerp(b,i/parts).add(new T.Vector3(0,.32,0)),new T.Vector3(.032,.64,.05),rotation);
  }
  function gateway(place:Place,point:T.Vector3,bearing:number){
    const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),bearing);
    const at=(x:number,y:number,z=0)=>new T.Vector3(x,y,z).applyQuaternion(rotation).add(point);
    const part=(mat:T.Material,x:number,y:number,z:number,w:number,h:number,d:number)=>box(mat,at(x,y,z),new T.Vector3(w,h,d),rotation);
    const barrier=(mat:T.Material,x:number,y:number,z:number,w:number,h:number,d:number)=>solidBox(mat,at(x,y,z),new T.Vector3(w,h,d),rotation);
    const masonry=place.id==='euston';
    const span=station.architecture?.gatewayWalls?.find(wall=>wall.place===place.id);
    const width=masonry?6.4:5.6;
    const height=masonry?4.2:3.65;
    let pier:T.Mesh|undefined;
    for(const sign of [-1,1]){
      const jamb=sign*width/2;
      pier=barrier(masonry?brick:metal,jamb,height/2,0,masonry?.69:.19,height,.74);
      part(limestone,jamb,.16,0,masonry?.84:.34,.32,.91);
      if(!masonry){
        barrier(glass,sign*(width/2+.68),1.79,0,1.24,3.58,.11);
        part(metal,sign*(width/2+1.31),1.79,0,.086,3.58,.14);
      }
    }
    if(masonry){
      const rad=width/2;
      for(let i=0;i<22;i++){
        const arc=(n:number)=>at(Math.cos(n*Math.PI/22)*rad,height+Math.sin(n*Math.PI/22)*rad*.70);
        beam(arc(i),arc(i+1),.51,i%4===0?limestone:brick);
      }
      part(metal,0,height-.31,0,width,.13,.36);
      for(const side of [-1,1]){
        const offset=side*(width/2+3.33), half=3.04, spring=4.1, top=7.34;
        const round=new T.Path();
        round.moveTo(-half,1.06);round.lineTo(half,1.06);round.lineTo(half,spring);
        round.absellipse(0,spring,half,2.34,0,Math.PI,false,0);
        round.lineTo(-half,1.06);
        const wall=new T.Shape();
        wall.moveTo(-3.36,0);wall.lineTo(3.36,0);wall.lineTo(3.36,top);wall.lineTo(-3.36,top);wall.closePath();
        wall.holes.push(round);
        mesh(new T.ExtrudeGeometry(wall,{depth:.47,bevelEnabled:false}),brick,at(offset,0,-.24),rotation);
        const window=new T.Shape(round.getPoints(30));
        mesh(new T.ShapeGeometry(window),glass,at(offset,0,-.08),rotation);
        const center=at(offset,top/2,0);
        world.createCollider(R.ColliderDesc.cuboid(3.36,top/2,.24).setTranslation(center.x,center.y,center.z).setRotation(rotation));
        for(const x of [-2,-1,0,1,2]){
          const end=spring+2.34*Math.sqrt(1-(x/half)**2);
          part(metal,offset+x,(end+1.06)/2,-.07,.066,end-1.06,.12);
        }
        part(metal,offset,spring,-.07,half*2,.089,.12);
        part(limestone,offset,top,0,6.75,.22,.63);
      }
      part(brick,0,7.46,0,width+.78,1.12,.55);
      part(limestone,0,8.08,0,width+.92,.18,.70);
      for(const side of [-1,1])part(brick,side*(width/2+.16),6.72,0,.53,1.57,.60);
    }else{
      part(metal,0,height,0,width+2.82,.24,.63);
      part(glass,0,height-.34,0,width,.44,.07);
      part(metal,0,height-.58,0,width,.085,.22);
    }
    if(span)for(const side of [-1,1]){
      const start=width/2+(masonry?6.65:1.26);
      const end=side<0?span.left:span.right;
      const length=end-start;
      if(length<=0)continue;
      const middle=side*(start+length/2),wallHeight=masonry?7.34:4.35;
      barrier(brick,middle,wallHeight/2,0,length,wallHeight,.63);
      if(brickPattern){
        const pattern=new T.CanvasTexture(brickPattern);
        pattern.colorSpace=T.SRGBColorSpace;
        pattern.wrapS=pattern.wrapT=T.RepeatWrapping;
        pattern.repeat.set(length/1.84,wallHeight/.58);
        pattern.anisotropy=4;
        textures.add(pattern);
        const veneer=material(0xffffff,.88);
        veneer.map=pattern;
        veneer.side=T.DoubleSide;
        const face=new T.PlaneGeometry(length,wallHeight);
        for(const side of [-1,1])mesh(face,veneer,at(middle,wallHeight/2,side*.318),rotation);
      }
      part(limestone,middle,.19,0,length,.38,.77);
      part(limestone,middle,wallHeight,0,length,.21,.83);
      part(limestone,middle,wallHeight-.84,0,length,.085,.69);
      const bays=Math.max(1,Math.ceil(length/4.5));
      for(let i=0;i<=bays;i++)part(brick,side*(start+length*i/bays),wallHeight/2,0,.39,wallHeight,.81);
    }
    const signY=height-(masonry?.57:.86);
    part(metal,0,signY,0,width*.86,.68,.32);
    for(const side of [-1,1])part(metal,side*width*.28,(signY+height)/2,0,.075,height-signY,.095);
    for(const side of [0,Math.PI]){
      const turn=rotation.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),side));
      signs.sign(at(0,signY,side?-.17:.17),width*.83,.60,turn,place.id,place.name,'#17404e','#f7f2df');
    }
    return pier;
  }
  function batchStatic(interactive:Set<T.Mesh>){
    const cells=new Map<string,T.Mesh[]>();
    for(const part of opaqueBoxes){
      if(interactive.has(part))continue;
      const {x,y,z}=part.position;
      const material=part.material as T.Material;
      const key=[material.uuid,Math.floor(x/24),Math.floor(y/8),Math.floor(z/24)].join(':');
      if(!cells.has(key))cells.set(key,[]);
      cells.get(key)!.push(part);
    }
    for(const batch of cells.values()){
      if(batch.length<3)continue;
      const instances=new T.InstancedMesh(sharedBox,batch[0].material,batch.length);
      instances.castShadow=true;instances.receiveShadow=true;
      batch.forEach((part,i)=>{part.updateMatrix();instances.setMatrixAt(i,part.matrix);parent.remove(part);});
      instances.computeBoundingSphere();
      parent.add(instances);
    }
    opaqueBoxes.length=0;
  }
  return {retail,ticketOffice,balustrade,gateway,canopy,batchStatic,dispose(){sharedBox.dispose();textures.forEach(texture=>texture.dispose());materials.forEach(material=>material.dispose());}};
}
