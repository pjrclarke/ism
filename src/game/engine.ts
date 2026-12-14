import * as T from 'three';
import R from '@dimforge/rapier3d-compat';
import type { Station } from '../model';
import { current, type Live } from '../live';
import { route, type Leg } from '../routing';
import { buildLevel, radius, type Entity, type Link } from './level';
import { advanceLift, requestLift } from './lifts';
import { createInput, type Action } from './input';
import type { Settings } from './settings';
import { findInGamePath, type Crossing } from './navigation';

export function connectionRestriction(link:Pick<Link,'edge'>,station:Station,settings:Settings,feed:Live){
  const edge=link.edge,prefs=settings.requirements;
  const simulated=station.status==='draft'&&station.architecture?.concourseCanopy&&station.game?.previewLinks?.includes(edge.id);
  const asset=current(feed).assets.find(item=>item.id===edge.asset);
  if(asset?.state==='out-of-service'||asset?.state==='maintenance')return asset.message;
  if(!simulated&&edge.asset&&(!asset||asset.state!=='operational'||Date.now()-Date.parse(asset.observedAt)>120_000))return 'Live availability is unconfirmed.';
  if(edge.kind==='escalator'&&edge.direction==='both')return 'Escalator direction is unconfirmed.';
  if(!simulated&&edge.ticketed!==false&&!(edge.ticketed===true&&prefs.ticket))return 'Ticket access is unconfirmed.';
  if((prefs.wheelchair&&edge.wheelchair!==true)||((prefs.stepFree||prefs.wheelchair||prefs.luggage)&&edge.stepFree!==true)||
    (prefs.avoidStairs&&edge.kind==='stair')||(prefs.avoidEscalators&&edge.kind==='escalator')||(prefs.avoidLifts&&edge.kind==='lift'))return 'This connection does not meet your accessibility settings.';
  if(!simulated&&station.status!=='published')return 'This connection is awaiting review.';
  return '';
}

const DT=1/60;
export async function createGame(options:{
  station:Station,canvas:HTMLElement,stick:HTMLElement,settings:Settings,
  live:()=>Live,paused:()=>boolean,onAction:(action:Action)=>void,onDistance?:(metres:number)=>void,
  onNear:(entity?:Entity)=>void,onFloor:(name:string)=>void,onMessage:(text:string)=>void,onNavigation?:(text:string)=>void
}){
  const {station,settings}=options;
  await R.init();
  const renderer=new T.WebGLRenderer({antialias:false,alpha:false,powerPreference:settings.quality==='high'?'default':'low-power'});
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.22;
  renderer.shadowMap.enabled=settings.quality==='high';
  renderer.shadowMap.autoUpdate=false;
  renderer.shadowMap.needsUpdate=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  renderer.domElement.setAttribute('aria-hidden','true');
  options.canvas.append(renderer.domElement);
  const scene=new T.Scene();
  scene.background=new T.Color(0xc3c6bb);
  scene.fog=new T.FogExp2(0xc3c6bb,station.architecture?.concourseCanopy?.0036:.010);
  const expanded=station.architecture?.concourseCanopy;
  const camera=new T.PerspectiveCamera(expanded?60:51,1,.13,expanded?650:220);
  scene.add(new T.HemisphereLight(0xebf2e9,0x918272,1.84));
  const sun=new T.DirectionalLight(0xffead0,2.35);
  sun.position.set(-16,29,13);sun.castShadow=true;
  sun.shadow.mapSize.set(1024,1024);
  sun.shadow.camera.left=-29;sun.shadow.camera.right=29;sun.shadow.camera.top=29;sun.shadow.camera.bottom=-29;
  sun.shadow.normalBias=.035;sun.shadow.bias=-.0004;sun.shadow.radius=2;
  scene.add(sun,sun.target);
  const world=new R.World({x:0,y:-9.81,z:0});
  world.timestep=DT;
  let level:ReturnType<typeof buildLevel>;
  try{level=buildLevel(station,world,scene);}catch(error){
    world.free();renderer.dispose();renderer.domElement.remove();
    throw error;
  }
  const center=level.bounds.getCenter(new T.Vector3());
  const stationSize=level.bounds.getSize(new T.Vector3());
  sun.target.position.copy(center);sun.position.add(center);
  const backdrop=new T.Mesh(new T.PlaneGeometry(540,540),new T.MeshStandardMaterial({color:0xa9aca2,roughness:.92}));
  backdrop.rotation.x=-Math.PI/2;backdrop.position.y=level.bounds.min.y-.43;backdrop.receiveShadow=true;scene.add(backdrop);
  const spawn=level.spawn;
  const ball=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(spawn.x,spawn.y,spawn.z).setCcdEnabled(true).setCanSleep(false).setLinearDamping(.44).setAngularDamping(.63));
  const marbleCollider=world.createCollider(R.ColliderDesc.ball(radius).setFriction(1.12).setRestitution(.08),ball);
  const marble=new T.Group();
  const shell=new T.Mesh(new T.SphereGeometry(radius,40,26),new T.MeshPhysicalMaterial({color:0xffbc49,roughness:.23,metalness:.16,clearcoat:.6}));
  shell.receiveShadow=true;marble.add(shell);
  const band=new T.Mesh(new T.TorusGeometry(radius*.981,.023,12,48),new T.MeshStandardMaterial({color:0xfff3bf,roughness:.44}));
  band.rotation.x=.54;marble.add(band);
  const seam=new T.Mesh(new T.TorusGeometry(radius*.96,.014,8,48),new T.MeshStandardMaterial({color:0xc16e39,roughness:.62}));
  seam.rotation.set(1.18,.73,.3);marble.add(seam);scene.add(marble);
  const contact=new T.Mesh(new T.CircleGeometry(.55,32),new T.MeshBasicMaterial({color:0x142a36,opacity:.17,transparent:true,depthWrite:false}));
  contact.rotation.x=-Math.PI/2;scene.add(contact);
  const halo=new T.Mesh(new T.RingGeometry(.72,.82,32),new T.MeshBasicMaterial({color:0xffdc83,transparent:true,opacity:.8,side:T.DoubleSide,depthWrite:false}));
  halo.rotation.x=-Math.PI/2;halo.visible=false;scene.add(halo);
  const guide=new T.Group();scene.add(guide);
  const guideMaterial=new T.MeshBasicMaterial({color:0x00bcff,toneMapped:false});
  const guideBorder=new T.MeshBasicMaterial({color:0x052f6b,toneMapped:false});
  const guideGlow=new T.MeshBasicMaterial({color:0x007dff,opacity:.30,transparent:true,depthWrite:false,toneMapped:false});
  const deepBlue=new T.Color(0x00a4ff),brightBlue=new T.Color(0x67edff);
  const previous=new T.Vector3().copy(spawn),present=new T.Vector3().copy(spawn),shown=new T.Vector3();
  const previousRotation=new T.Quaternion(),rotation=new T.Quaternion();
  const focus=new T.Vector3().copy(spawn),safe=new T.Vector3().copy(spawn);
  const defaultZoom=expanded?10.5:5.6,defaultPitch=expanded?.23:.55;
  let yaw=0,pitch=defaultPitch,zoom=defaultZoom,mode=0,frame=0,disposed=false,contextLost=false,last=performance.now(),accumulator=0,visualTime=0;
  let lastRender=0,idleTimer=0,dirty=true,settleUntil=0,lastActive=false;
  let slowFrames=0,scale=1,bufferWidth=0,bufferHeight=0,pixelRatio=0,lastQuality=settings.quality,ready=false;
  for(const link of level.links){
    if(link.deck)link.deck.castShadow=false;
    if(link.steps)link.steps.castShadow=false;
    for(const door of link.doors?.flat()??[])door.castShadow=false;
  }
  let nearby:Entity|undefined,floorId='',floorLabel='',riding:Link|undefined,groundY=spawn.y-radius,grounded=false,checkpoint=0;
  let distanceRolled=0;
  let cabinEntity:string|undefined;
  let highlight:{mesh:T.Mesh,original:T.Material,material:T.MeshStandardMaterial}|undefined;
  let guidance:{start?:string,ends:string[],assisted:boolean}|undefined;
  let reroute=false;
  let previewTrace:{points:T.Vector3[],destination:string,crossing?:string}|undefined;
  let assistedLegs:Leg[]=[];
  const floors=new Map(station.floors.map(floor=>[floor.id,floor]));
  const nodes=new Map(station.nodes.map(node=>[node.id,node]));
  const input=createInput(options.canvas,options.stick,options.onAction,
    (horizontal,vertical)=>{if(horizontal||vertical){yaw+=horizontal*.0042*settings.sensitivity;pitch=T.MathUtils.clamp(pitch+vertical*.004*settings.sensitivity,.11,1.32);dirty=true;}},
    delta=>{zoom=T.MathUtils.clamp(zoom*Math.exp(delta*.0012),3.2,28);dirty=true;},
    ()=>settings.keys,()=>!options.paused());
  renderer.domElement.addEventListener('webglcontextlost',event=>{
    event.preventDefault();contextLost=true;stopLoop();input.clear();
    options.onMessage('Graphics paused. The non-visual mode is available in the pause menu.');
  });
  renderer.domElement.addEventListener('webglcontextrestored',()=>{
    contextLost=false;renderer.shadowMap.needsUpdate=true;wake();options.onMessage('Graphics restored.');
  });
  const queryFlags=R.QueryFilterFlags.EXCLUDE_SENSORS;
  const keyDirection=(value:{x:number,z:number})=>{
    const angle=mode===3?Math.PI*.25:yaw;
    return new T.Vector3(value.x*Math.cos(angle)+value.z*Math.sin(angle),0,-value.x*Math.sin(angle)+value.z*Math.cos(angle));
  };
  function resize(){
    const width=options.canvas.clientWidth||1,height=options.canvas.clientHeight||1;
    const budget=settings.quality==='high'?2_000_000:settings.quality==='low'?650_000:1_100_000;
    const limit=settings.quality==='high'?1.5:settings.quality==='low'?.8:1.15;
    const ratio=Math.min(devicePixelRatio,limit,Math.sqrt(budget/(width*height)))*scale;
    if(bufferWidth===width&&bufferHeight===height&&pixelRatio===ratio)return;
    bufferWidth=width;bufferHeight=height;pixelRatio=ratio;
    renderer.setDrawingBufferSize(width,height,ratio);
    camera.aspect=width/height;camera.updateProjectionMatrix();dirty=true;
  }
  const observer=new ResizeObserver(resize);observer.observe(options.canvas);resize();
  function findFloor(y:number){
    return station.floors.reduce((nearest,floor)=>Math.abs(floor.elevation-y)<Math.abs(nearest.elevation-y)?floor:nearest);
  }
  const sensors=level.entities.flatMap(entity=>entity.sensors.map(sensor=>({entity,sensor,center:sensor.translation()})));
  function scan(){
    let next:Entity|undefined,nearest=Infinity;
    for(const {entity,sensor,center} of sensors){
      const separation=(present.x-center.x)**2+(present.y-center.y)**2+(present.z-center.z)**2;
      if(separation>1.56**2||!world.intersectionPair(marbleCollider,sensor))continue;
      const distance=separation-(entity.link?.lift?1.24:0);
      if(distance<nearest){nearest=distance;next=entity;}
    }
    if(nearby!==next){
      clearHighlight();
      nearby=next;
      halo.visible=Boolean(next);
      if(next)halo.position.copy(next.point).add(new T.Vector3(0,.08,0));
      if(next?.mesh&&next.mesh.material instanceof T.MeshStandardMaterial){
        const original=next.mesh.material,material=original.clone();
        material.emissive.setHex(0xf6be71);material.emissiveIntensity=.25;
        next.mesh.material=material;
        highlight={mesh:next.mesh,original,material};
      }
      options.onNear(next);
    }
    const docked=next?.link?.lift;
    const cabin=next&&docked&&docked.dock===next.landing&&docked.aperture>.94&&inLift(next)?next.id:undefined;
    if(cabin!==cabinEntity){
      cabinEntity=cabin;
      if(next)options.onNear(next);
    }
    const elevation=grounded?groundY:present.y-radius;
    const floor=findFloor(elevation);
    const atFloor=Math.abs(floor.elevation-elevation)<.16;
    if(atFloor&&floor.id!==floorId){floorId=floor.id;reroute=Boolean(guidance);}
    const label=atFloor?floor.name:'Between levels';
    if(label!==floorLabel){floorLabel=label;options.onFloor(label);}
  }
  function clearHighlight(){
    if(!highlight)return;
    highlight.mesh.material=highlight.original;highlight.material.dispose();highlight=undefined;
  }
  function inLift(entity:Entity){
    if(!entity.link?.lift||entity.landing===undefined)return false;
    const point=entity.link.points[entity.landing];
    return Math.max(Math.abs(present.x-point.x),Math.abs(present.z-point.z))<=.53&&Math.abs(present.y-point.y-radius)<.6;
  }
  function reset(toStart=false,node?:string){
    const point=(node?level.spawnPoints.get(node):undefined)??(toStart?spawn:safe);
    if(node&&(node.endsWith('-start')||expanded&&node.endsWith('-approach'))){
      const edge=station.edges.find(item=>item.kind==='walk'&&(item.from===node||item.to===node));
      if(edge){
        const other=level.at(edge.from===node?edge.to:edge.from);
        if(Math.hypot(point.x-other.x,point.z-other.z)>.09)yaw=Math.atan2(point.x-other.x,point.z-other.z);
      }
    }
    if(riding){if(riding.lift)riding.lift.carrying=false;riding=undefined;}
    ball.setTranslation(point,true);ball.setLinvel({x:0,y:0,z:0},true);ball.setAngvel({x:0,y:0,z:0},true);
    grounded=false;dirty=true;
    previous.copy(point);present.copy(point);focus.copy(point);
    if(toStart||node){distanceRolled=0;options.onDistance?.(0);}
    safe.copy(point);assistedLegs=[];
    reroute=Boolean(guidance);
    if(guidance)guidance.assisted=false;
    input.clear();options.onMessage(node?'Started at '+(nodes.get(node)?.label??'the selected location')+'.':toStart?'Returned to the starting point.':'Returned to the last safe position.');
  }
  let lastRestrictionCheck=-Infinity;
  function updateLinks(delta:number){
    const now=performance.now();
    const feed=delta===0||now-lastRestrictionCheck>=500?options.live():undefined;
    if(feed)lastRestrictionCheck=now;
    for(const link of level.links){
      const previousMessage=link.disabled;
      if(feed)link.disabled=connectionRestriction(link,station,settings,feed);
      if(previousMessage!==link.disabled&&nearby?.link===link)options.onNear(nearby);
      const [a,b]=link.points;
      const deltaXZ=new T.Vector3(b.x-a.x,0,b.z-a.z);
      const rideAxis=deltaXZ.clone().normalize();
      const offset=present.clone().sub(a);
      const progress=deltaXZ.lengthSq()?offset.dot(deltaXZ)/deltaXZ.lengthSq():0;
      const across=Math.abs(offset.x*rideAxis.z-offset.z*rideAxis.x);
      const elevationDelta=Math.abs(present.y-radius-T.MathUtils.lerp(a.y,b.y,T.MathUtils.clamp(progress,0,1)));
      const onSlope=progress>=0&&progress<=1&&elevationDelta<.52&&across<.87;
      if(link.lift){
        const lift=link.lift;
        const deck=link.deck!,body=link.body!;
        deck.material=link.disabled?liftClosed:liftOpen;
        const dockPoint=link.points[lift.dock];
        const z=Math.abs(present.z-dockPoint.z),x=Math.abs(present.x-dockPoint.x);
        const atDock=Math.abs(present.y-dockPoint.y-radius)<.72;
        const threshold=atDock&&x<1.04&&z>.55&&z<1.22;
        const oldPhase=lift.phase;
        const signal=advanceLift(lift,delta,Boolean(link.disabled),threshold);
        const inside=atDock&&x<.85&&z<1.12;
        const moving=lift.phase==='travelling';
        for(const [gateIndex,gate] of link.gates.entries()){
          const atLanding=Math.floor(gateIndex/2)===lift.dock&&!moving;
          const aperture=atLanding?lift.aperture:0;
          gate.setEnabled(!atLanding||aperture<.81||Boolean(link.disabled)&&!inside);
          const doors=link.doors?.[gateIndex]??[];
          for(const [index,door] of doors.entries())door.position.x=link.points[Math.floor(gateIndex/2)].x+(index===0?-1:1)*(.35+aperture*.69);
        }
        link.cabinStops?.forEach(stop=>stop.setEnabled(moving||lift.aperture<.77));
        const phase=lift.progress*lift.progress*(3-2*lift.progress);
        const position=link.points[lift.dock].clone();
        if(lift.target!==undefined&&moving)position.lerp(link.points[lift.target],phase);
        position.y-=.08;
        body.setNextKinematicTranslation(position);
        deck.parent!.position.copy(position);
        if(signal==='opened'){
          if(riding===link){
            riding=undefined;lift.carrying=false;safe.copy(link.points[lift.dock]).add(new T.Vector3(0,radius+.12,0));
            reroute=Boolean(guidance);
          }
          options.onMessage('Lift arrived at '+floors.get(link.floors[lift.dock])!.name+'.');
        }else if(link.disabled&&!moving&&riding===link){
          riding=undefined;
        }
        if(oldPhase!==lift.phase&&nearby?.link===link)options.onNear(nearby);
        continue;
      }
      const sign=link.edge.direction==='reverse'?-1:1;
      if(link.edge.kind==='escalator'){
        if(link.disabled||across>.94||elevationDelta>.69||progress<-.10||progress>1.10)link.conveying=false;
        else if(onSlope&&(sign===1?progress<.28:progress>.72))link.conveying=true;
      }
      for(const [index,gate] of link.gates.entries()){
        const reverse=link.edge.direction==='forward'&&index===1||link.edge.direction==='reverse'&&index===0;
        const velocity=ball.linvel();
        const along=velocity.x*rideAxis.x+velocity.z*rideAxis.z;
        const arriving=link.edge.kind==='escalator'?link.conveying:onSlope&&(index===1?along>.05:along<-.05);
        gate.setEnabled(Boolean(link.disabled)||reverse&&!arriving);
      }
      if(link.edge.kind==='escalator'&&!link.disabled){
        if(link.conveying&&grounded){
          const velocity=ball.linvel();
          const along=(velocity.x*rideAxis.x+velocity.z*rideAxis.z)*sign;
          const impulse=rideAxis.multiplyScalar(sign*Math.max(0,2.65-along)*ball.mass()*delta*15);
          ball.applyImpulse(impulse,true);
        }
      }
    }
  }
  const liftClosed=new T.MeshStandardMaterial({color:0xa67768,roughness:.73});
  const liftOpen=new T.MeshStandardMaterial({color:0xbcae92,roughness:.55,metalness:.17});
  function step(direction:T.Vector3,precision:boolean,brake:boolean){
    previous.copy(present);previousRotation.copy(rotation);
    if(!riding||riding.lift?.phase==='travelling'){
      const velocity=ball.linvel();
      const horizontal=new T.Vector3(velocity.x,0,velocity.z);
      const liftPrecision=precision&&nearby?.link?.lift;
      const speed=(riding||liftPrecision)?.65:precision?1.55:settings.requirements.luggage?2.6:4.3;
      const target=direction.clone().multiplyScalar(brake?0:settings.speed*speed);
      const stoppingInCabin=Boolean(nearby?.link?.lift&&inLift(nearby));
      const gain=brake?16:direction.lengthSq()>0?6.5:stoppingInCabin?14:3.15;
      const impulse=target.sub(horizontal).multiplyScalar(gain*DT*ball.mass());
      if(!grounded)impulse.multiplyScalar(.16);
      ball.applyImpulse(impulse,true);
    }
    updateLinks(DT);
    world.step();
    present.copy(ball.translation());rotation.copy(ball.rotation());
    const travel=Math.hypot(present.x-previous.x,present.z-previous.z);
    if(options.onDistance&&travel>.002&&travel<.5){
      const last=Math.floor(distanceRolled);
      distanceRolled+=travel;
      if(Math.floor(distanceRolled)>last)options.onDistance(Math.floor(distanceRolled));
    }
    const hit=world.castRay(new R.Ray(present,{x:0,y:-1,z:0}),radius+.32,true,queryFlags,undefined,marbleCollider,ball);
    grounded=Boolean(hit&&hit.timeOfImpact<radius+.12);
    groundY=hit?present.y-hit.timeOfImpact:present.y-radius;
    if(present.y<level.bounds.min.y-5)reset();
    if(++checkpoint%12===0&&grounded&&!riding&&Math.abs(ball.linvel().y)<.17){
      const floor=findFloor(groundY);
      if(Math.abs(groundY-floor.elevation)<.07) safe.copy(present);
    }
    scan();
  }
  function follow(alpha:number){
    shown.copy(previous).lerp(present,settings.motion?1:alpha);
    marble.position.copy(shown);marble.quaternion.copy(previousRotation).slerp(rotation,settings.motion?1:alpha);
    contact.visible=grounded;contact.position.set(shown.x,groundY+.016,shown.z);
    focus.lerp(shown,settings.motion?1:.18);
    level.canopy.visible=mode<2;
    const target=mode===2?center.clone():focus.clone().add(new T.Vector3(0,riding?.27:mode===1?.42:expanded?1.25:.44,0));
    const fit=Math.max(stationSize.z,stationSize.x/camera.aspect)*.57/Math.tan(T.MathUtils.degToRad(camera.fov/2));
    const distance=mode===2?Math.max(8,fit*zoom/defaultZoom):riding?Math.min(zoom,3.7):mode===1?zoom*.61:mode===3?Math.max(zoom,13):zoom;
    const theta=mode===2?0:mode===3?Math.PI*.25:yaw;
    const angle=mode===2?1.52:mode===3?.73:pitch;
    function cameraOffset(heading:number,elevation:number){
      const direction=new T.Vector3(Math.sin(heading)*Math.cos(elevation),Math.sin(elevation),Math.cos(heading)*Math.cos(elevation));
      const obstruction=mode<2?world.castRay(new R.Ray(target,direction),distance,true,queryFlags,undefined,marbleCollider,ball):null;
      return direction.multiplyScalar(obstruction?Math.max(.54,obstruction.timeOfImpact-.18):distance);
    }
    let offset=cameraOffset(theta,angle);
    if(offset.length()<distance*.56&&mode<2&&!riding){
      const alternatives=[[theta,Math.max(angle,.83)],[theta,1.15],[theta-.65,.83],[theta+.65,.83]];
      let longest=offset.length();
      for(const [heading,elevation] of alternatives){
        const candidate=cameraOffset(heading,elevation);
        const score=candidate.length()-Math.abs(heading-theta)*.35;
        if(score>longest){offset=candidate;longest=score;}
        if(longest>=distance*.94)break;
      }
    }
    camera.position.copy(target).add(offset);camera.lookAt(target);camera.updateMatrixWorld();
  }
  function stopLoop(){
    cancelAnimationFrame(frame);window.clearTimeout(idleTimer);
    frame=idleTimer=0;accumulator=0;lastActive=false;slowFrames=0;
  }
  function wake(){
    if(!ready||disposed||contextLost||document.hidden)return;
    stopLoop();dirty=true;last=performance.now();frame=requestAnimationFrame(tick);
  }
  function visibility(){
    if(document.hidden){stopLoop();input.clear();}
    else wake();
  }
  function tick(now:number){
    frame=idleTimer=0;
    if(disposed||contextLost||document.hidden)return;
    const delta=Math.min(lastActive?.20:.05,(now-last)/1000);last=now;
    const movement=input.read();
    const paused=options.paused();
    const speed=paused?null:ball.linvel();
    const active=!!speed&&(movement.x!==0||movement.z!==0||!grounded||Math.hypot(speed.x,speed.y,speed.z)>.018||
      assistedLegs.length>0||level.links.some(link=>link.conveying||link.lift?.target!==undefined||
        link.lift?.phase==='arrived'||link.lift?.phase==='opening'));
    if(active){
      settleUntil=now+(settings.motion?0:450);
      accumulator+=delta;visualTime+=delta;
      const direction=keyDirection(movement);
      if(direction.lengthSq()>0&&assistedLegs.length){assistedLegs=[];if(guidance)guidance.assisted=false;}
      else if(assistedLegs.length){
        const leg=assistedLegs[0];
        const from=level.at(leg.from),to=level.at(leg.to);
        const cross=from.y!==to.y;
        const target=(cross?from:to).sub(present);
        target.y=0;
        if(target.lengthSq()<.23){
          if(cross){assistedLegs=[];if(guidance)guidance.assisted=false;options.onMessage('Assist stopped at the level change. Continue using the movement or lift controls.');}
          else{
            assistedLegs.shift();
            if(!assistedLegs.length){if(guidance)guidance.assisted=false;options.onMessage('You reached the destination.');}
          }
        }else direction.copy(target.normalize().multiplyScalar(.62));
      }
      while(accumulator>=DT){step(direction,movement.precision,movement.brake);accumulator-=DT;}
      if(previewTrace&&grounded&&checkpoint%20===0&&Math.abs(groundY-floors.get(floorId)!.elevation)<.16){
        const {points,crossing,destination}=previewTrace;
        const here=new T.Vector3(present.x,groundY,present.z);
        const distance=points.at(-1)?.distanceTo(here)??Infinity;
        if(!crossing&&distance<.9){
          guidance=undefined;clearGuide();options.onNavigation?.('Arrived at '+destination+'.');
        }else if(points.length>1&&points.every((point,i)=>i===0||
          new T.Line3(points[i-1],point).closestPointToPoint(here,true,new T.Vector3()).distanceTo(here)>2.6)){
          reroute=true;
        }
      }
      if(reroute&&grounded&&!riding){reroute=false;drawGuide();}
    }else accumulator=0;
    const settling=!paused&&now<settleUntil;
    const pulsing=!paused&&!settings.motion&&guide.children.length>0;
    const interval=pulsing&&!active&&!settling&&!dirty?1000/12:settings.quality==='high'?1000/45:1000/30;
    if((dirty||active||settling||pulsing)&&now-lastRender>=interval-1){
      if(settings.quality==='auto'&&active&&lastActive&&now-lastRender>48){
        if(++slowFrames>=12&&scale>.58){scale=Math.max(.58,scale*.85);resize();slowFrames=0;}
      }else slowFrames=0;
      if(active&&!settings.motion)for(const link of level.links){
        if(link.edge.kind!=='escalator'||link.disabled||!link.steps)continue;
        const phase=(visualTime*2.7)%1;
        link.steps.userData.animate(link.edge.direction==='reverse'?1-phase:phase);
      }
      follow(active?accumulator/DT:1);
      const pulse=settings.motion?.64:(1+Math.sin(now*Math.PI/1700))/2;
      guideMaterial.color.copy(deepBlue).lerp(brightBlue,pulse*.60);
      guideGlow.opacity=.24+pulse*.18;
      renderer.render(scene,camera);
      lastRender=now;dirty=false;
    }
    lastActive=active;
    if(active||dirty||settling)frame=requestAnimationFrame(tick);
    else idleTimer=window.setTimeout(()=>{frame=requestAnimationFrame(tick);},paused?90:pulsing?60:35);
  }
  function clearGuide(){
    dirty=true;
    previewTrace=undefined;
    for(const child of guide.children)if(child instanceof T.Mesh)child.geometry.dispose();
    guide.clear();
  }
  function drawGuide(){
    if(riding&&guidance){reroute=true;return;}
    clearGuide();
    assistedLegs=[];
    if(!guidance)return;
    const floor=floors.get(floorId)!;
    const origin=new T.Vector3(present.x,floor.elevation,present.z);
    function report(message:string){
      options.onNavigation?.(message);options.onMessage(message);
    }
    function line(points:T.Vector3[]){
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],delta=b.clone().sub(a);
        if(delta.lengthSq()<.0001)continue;
        for(const [width,height,material] of [[.91,.037,guideGlow],[.51,.048,guideBorder],[.30,.065,guideMaterial]] as const){
          const marking=new T.Mesh(new T.PlaneGeometry(width,delta.length()+width*.55),material);
          marking.geometry.rotateX(-Math.PI/2);
          marking.position.copy(a).lerp(b,.5).add(new T.Vector3(0,height,0));
          marking.rotation.y=Math.atan2(delta.x,delta.z);
          guide.add(marking);
        }
      }
    }
    const orientation=new T.Quaternion(), shape=new R.Ball(radius-.025);
    const above=new T.Vector3(),down={x:0,y:-1,z:0};
    const clear=(point:T.Vector3)=>{
      above.copy(point);above.y+=radius+.065;
      const contact=world.castRay(new R.Ray(above,down),radius+.19,true,queryFlags,undefined,marbleCollider,ball);
      return !!contact&&Math.abs(contact.timeOfImpact-radius-.065)<.09&&
        !world.intersectionWithShape(above,orientation,shape,queryFlags,undefined,marbleCollider,ball);
    };
    const cabin=level.links.find(link=>{
      if(!link.lift||link.floors[link.lift.dock]!==floorId||link.lift.aperture<.94)return false;
      const dock=link.points[link.lift.dock];
      return Math.abs(present.x-dock.x)<.95&&Math.abs(present.z-dock.z)<1.15;
    });
    if(cabin?.lift){
      const dock=cabin.points[cabin.lift.dock];
      const landing=[1.60,-1.60].map(offset=>dock.clone().add(new T.Vector3(0,0,offset))).find(clear);
      if(landing)origin.copy(landing);
      else{reroute=true;return;}
    }
    if(station.status==='draft'){
      if(Math.abs(groundY-floor.elevation)>.24){report('Finish changing floors before planning a route.');return;}
      const crossings:Crossing[]=level.links.flatMap(link=>{
        if(connectionRestriction(link,station,settings,options.live()))return [];
        const [a,b]=link.points;
        const axis=b.clone().sub(a).setY(0).normalize();
        const first=link.lift?a.clone().add(new T.Vector3(0,0,1.60)):a.clone().addScaledVector(axis,-.85);
        const second=link.lift?b.clone().add(new T.Vector3(0,0,1.60)):b.clone().addScaledVector(axis,.85);
        const kind=link.edge.kind==='stair'?'stairs':link.edge.kind;
        return [
          ...(link.edge.direction!=='reverse'?[{from:first,to:second,label:kind}]:[]),
          ...(link.edge.direction!=='forward'?[{from:second,to:first,label:kind}]:[])
        ];
      });
      const targets=station.places.filter(place=>guidance!.ends.includes(place.node)).map(place=>({
        id:place.id,name:place.name,point:level.entities.find(entity=>entity.place?.id===place.id)?.point??level.at(place.node)
      }));
      const result=findInGamePath(origin,targets,crossings,clear);
      if(!result){report('No route found that meets your settings in this preview.');return;}
      if(result.points.length===1&&!result.crossing){report('You are near '+result.destination.name+'.');return;}
      line(result.points);
      previewTrace={points:result.points,destination:result.destination.name,crossing:result.crossing};
      report('Preview route to '+result.destination.name+(result.crossing?'. Follow the line to the '+result.crossing+'.':'. Follow the blue line.'));
      return;
    }
    const connectorIds=new Set(level.links.map(link=>link.edge.id));
    const graph={...station,edges:station.edges.filter(edge=>nodes.get(edge.from)!.floor===nodes.get(edge.to)!.floor||connectorIds.has(edge.id))};
    const starts=guidance.start?[guidance.start]:station.nodes.filter(node=>node.floor===floorId)
      .sort((a,b)=>level.at(a.id).distanceToSquared(origin)-level.at(b.id).distanceToSquared(origin)).slice(0,12)
      .filter(node=>{
        const end=level.at(node.id),steps=Math.max(1,Math.ceil(origin.distanceTo(end)/.25));
        return Array.from({length:steps},(_,i)=>origin.clone().lerp(end,(i+1)/steps)).every(clear);
      }).map(node=>node.id);
    const result=starts.flatMap(start=>guidance!.ends.map(end=>route(graph,start,end,settings.requirements,options.live())))
      .filter(result=>result!==null).sort((a,b)=>{
        const length=(result:typeof a)=>origin.distanceTo(level.at(result.nodes[0]))+
          result.legs.reduce((sum,leg)=>sum+level.at(leg.from).distanceTo(level.at(leg.to)),0);
        return length(a)-length(b);
      })[0];
    if(!result){report('No verified route meets your settings.');return;}
    if(guidance.assisted)assistedLegs=[...result.legs];
    line([origin,level.at(result.nodes[0])]);
    for(const leg of result.legs){
      const a=level.at(leg.from),b=level.at(leg.to);
      if(a.y!==b.y)continue;
      if(a.y===floor.elevation)line([a,b]);
    }
    const destination=station.places.find(place=>place.node===result.nodes.at(-1))?.name??'your destination';
    report('Follow the blue line to '+destination+'.');
  }
  const startingFloor=findFloor(spawn.y-radius);
  floorId=startingFloor.id;
  floorLabel=startingFloor.name;
  options.onFloor(startingFloor.name);
  follow(1);
  const engine={
    nearby:()=>nearby,
    reset,
    clearInput:input.clear,
    camera(){mode=(mode+1)%4;dirty=true;options.onMessage(['Third-person camera','Close-follow camera','Overhead camera','Isometric camera'][mode]);},
    resetCamera(){yaw=0;pitch=defaultPitch;zoom=defaultZoom;mode=0;dirty=true;},
    zoom(delta:number){zoom=T.MathUtils.clamp(zoom+delta,3.2,28);dirty=true;},
    look(amount:number){yaw+=amount;dirty=true;},
    refresh(){
      if(lastQuality!==settings.quality){
        lastQuality=settings.quality;scale=1;
        renderer.shadowMap.enabled=settings.quality==='high';renderer.shadowMap.needsUpdate=true;
      }
      dirty=true;resize();
      updateLinks(0);drawGuide();
      const feed=current(options.live());
      for(const entity of level.entities)entity.board?.(feed);
    },
    guide(end?:string|string[],start?:string,assisted=false){
      guidance=end?{start,ends:typeof end==='string'?[end]:end,assisted}:undefined;
      if(!guidance)options.onNavigation?.('');
      drawGuide();
    },
    pan(entity:Entity){return T.MathUtils.clamp(entity.point.clone().project(camera).x,-1,1);},
    lift(entity:Entity){
      const link=entity.link,index=entity.landing;
      if(!link?.lift||index===undefined)return;
      const lift=link.lift;
      const denied=connectionRestriction(link,station,settings,options.live());
      if(denied){options.onMessage(denied);return;}
      if(lift.target!==undefined||lift.phase==='opening'||lift.phase==='arrived'){options.onMessage('Lift is moving or opening its doors.');return;}
      if(lift.dock!==index){requestLift(lift,index,false);options.onMessage('Calling the lift.');return;}
      const other=index===0?1:0;
      if((index===0&&link.edge.direction==='reverse')||(index===1&&link.edge.direction==='forward')){options.onMessage('This direction is unavailable.');return;}
      if(!inLift(entity)){options.onMessage('Roll onto the centre of the lift before travelling.');return;}
      ball.setLinvel({x:0,y:0,z:0},true);
      input.clear();
      if(requestLift(lift,other,true)){
        riding=link;
        options.onMessage('Floor selected. Lift doors closing for '+floors.get(link.floors[other])!.name+'.');
      }
    },
    inLift,
    dispose(){
      disposed=true;stopLoop();document.removeEventListener('visibilitychange',visibility);observer.disconnect();input.dispose();
      clearHighlight();clearGuide();guideMaterial.dispose();guideBorder.dispose();guideGlow.dispose();level.dispose();world.free();
      scene.traverse(object=>{if(object instanceof T.Mesh){object.geometry.dispose();if(object.material instanceof T.Material)object.material.dispose();}});
      liftClosed.dispose();liftOpen.dispose();renderer.dispose();renderer.domElement.remove();
    }
  };
  try{await renderer.compileAsync(scene,camera);}catch(error){engine.dispose();throw error;}
  ready=true;document.addEventListener('visibilitychange',visibility);wake();
  return engine;
}
export type Game=Awaited<ReturnType<typeof createGame>>;
