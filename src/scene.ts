import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Station } from './model';
import type { Leg, Route } from './routing';
import type { Live } from './live';

const palette = [0xd5dff0,0xc2e4e1,0xe9decf];
export function createScene(host:HTMLElement, station:Station, select:(id:string)=>void) {
  const renderer=new T.WebGLRenderer({antialias:false,alpha:true,powerPreference:'low-power'});
  renderer.setClearColor(0,0);
  renderer.domElement.setAttribute('aria-hidden','true');
  host.prepend(renderer.domElement);
  const scene=new T.Scene(), world=new T.Group();
  scene.add(world,new T.HemisphereLight(0xffffff,0x7896ae,2.4));
  const light=new T.DirectionalLight(0xffffff,2.3);
  light.position.set(-8,20,12);
  scene.add(light);
  const camera=new T.OrthographicCamera();
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=false;
  controls.maxPolarAngle=Math.PI/2.05;
  const materials=new Map<number,T.MeshStandardMaterial>();
  function material(color:number) {
    if (!materials.has(color)) materials.set(color,new T.MeshStandardMaterial({color,roughness:.65}));
    return materials.get(color)!;
  }
  const floorGroups=new Map<string,T.Group>();
  const floorSurfaces=new Map<string,T.MeshStandardMaterial>();
  const nodes=new Map(station.nodes.map(n=>[n.id,n]));
  const elevations=new Map(station.floors.map(f=>[f.id,f.elevation]));
  const labels=new Map<HTMLElement,{position:()=>T.Vector3,floor:string}>();
  const movementLabels:HTMLButtonElement[]=[];
  const platformLabels=new Map<string,{button:HTMLButtonElement,name:string}>();
  const assetLabels=new Map<string,HTMLElement>();
  const routeGroup=new T.Group(), connectorGroup=new T.Group();
  world.add(routeGroup,connectorGroup);
  function mesh(parent:T.Object3D,geometry:T.BufferGeometry,color:number,position:T.Vector3) {
    const object=new T.Mesh(geometry,material(color));
    object.position.copy(position);
    parent.add(object);
    return object;
  }
  function track(parent:T.Group,a:T.Vector3,b:T.Vector3,width:number,color:number) {
    const diff=b.clone().sub(a);
    if (diff.lengthSq()<1e-8) return;
    const bar=mesh(parent,new T.CapsuleGeometry(width,diff.length(),6,12),color,a.clone().lerp(b,.5));
    bar.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),diff.normalize());
  }
  function position(id:string, offset=.1) {
    const n=nodes.get(id)!;
    return new T.Vector3(n.x,(elevations.get(n.floor) ?? 0)+offset,n.z);
  }
  for (const [i,floor] of station.floors.entries()) {
    const group=new T.Group();
    const surface=material(palette[i%palette.length]).clone();
    floorSurfaces.set(floor.id,surface);
    group.position.y=floor.elevation;
    floorGroups.set(floor.id,group);
    world.add(group);
    for (const polygon of floor.walkable) {
      const shape=new T.Shape(polygon.map(([x,z])=>new T.Vector2(x,-z)));
      const slab=mesh(group,new T.ExtrudeGeometry(shape,{depth:.22,bevelEnabled:true,bevelSize:.15,bevelThickness:.13,bevelSegments:2,steps:1}),palette[i%palette.length],new T.Vector3(0,-.35,0));
      slab.rotation.x=-Math.PI/2;
      slab.material=surface;
    }
    for (const area of floor.restricted) {
      const shape=new T.Shape(area.map(([x,z])=>new T.Vector2(x,-z)));
      const slab=mesh(group,new T.ShapeGeometry(shape),0xa93852,new T.Vector3(0,.015,0));
      slab.rotation.x=-Math.PI/2;
    }
  }
  for (const place of station.places) {
    const node=nodes.get(place.node)!;
    const group=floorGroups.get(node.floor)!;
    const platform=place.kind==='platform';
    const color=platform?0x294e6c:place.kind==='shop'?0xd77632:place.kind==='entrance'?0x046a60:place.kind==='lift'||place.kind==='escalator'||place.kind==='stair'?0x43637b:0x5d5888;
    mesh(group,new T.BoxGeometry(platform?2.5:1.03,platform?.34:.62,platform?.92:.78),color,new T.Vector3(node.x,.34,node.z));
    const label=document.createElement('button');
    label.type='button';
    label.className='map-label';
    label.dataset.kind=place.kind;
    label.textContent=place.name;
    label.addEventListener('click',()=>select(place.id));
    host.append(label);
    labels.set(label,{position:()=>position(place.node,.83),floor:node.floor});
    if(place.platform)platformLabels.set(place.platform,{button:label,name:place.name});
  }
  for(const asset of station.assets.filter(item=>item.kind==='lift')){
    const edge=station.edges.find(item=>item.asset===asset.id);
    if(!edge)continue;
    const label=document.createElement('span');
    label.className='map-asset';
    label.textContent=asset.name+' · Status unavailable';
    host.append(label);
    assetLabels.set(asset.id,label);
    labels.set(label,{position:()=>position(edge.from,.9).lerp(position(edge.to,.9),.5),floor:nodes.get(edge.from)!.floor});
  }
  let floor='', expanded=true, active:Route|undefined, progress=0, playing=false, follow=false, reduced=false;
  let previewId:string|undefined;
  const marble=mesh(world,new T.SphereGeometry(.32,24,16),0xffb64a,new T.Vector3());
  mesh(marble,new T.TorusGeometry(.314,.016,8,40),0xfff0cb,new T.Vector3());
  marble.visible=false;
  const resize=new ResizeObserver(updateSize);
  resize.observe(host);
  const bounds=new T.Box3().setFromObject(world);
  const centre=bounds.getCenter(new T.Vector3());
  const size=bounds.getSize(new T.Vector3());
  let top=false;
  function updateSize() {
    const width=host.clientWidth||1,height=host.clientHeight||1;
    const aspect=width/height;
    const span=Math.max(size.x*.83,size.x*1.23/aspect,size.z*1.3,size.y*1.5,8);
    camera.left=-span*aspect/2;camera.right=span*aspect/2;
    camera.top=span/2;camera.bottom=-span/2;
    camera.near=.1;camera.far=10000;
    camera.updateProjectionMatrix();
    renderer.setDrawingBufferSize(width,height,Math.min(devicePixelRatio,1.15,Math.sqrt(1_100_000/(width*height))));
    draw();
  }
  function clear(group:T.Group) {
    group.traverse(object=>{if(object instanceof T.Mesh) object.geometry.dispose();});
    group.clear();
  }
  function rebuild() {
    clear(connectorGroup);
    clear(routeGroup);
    for (const f of station.floors) {
      elevations.set(f.id,f.elevation*(expanded?1.56:.65));
      const group=floorGroups.get(f.id)!;
      group.position.y=elevations.get(f.id)!;
      group.visible=!floor || f.id===floor;
      const surface=floorSurfaces.get(f.id)!;
      const upper=!floor&&station.floors.some(other=>other.elevation<f.elevation);
      surface.transparent=upper;
      surface.depthWrite=!upper;
      surface.opacity=upper?.50:1;
    }
    for (const edge of station.edges) {
      const a=nodes.get(edge.from)!,b=nodes.get(edge.to)!;
      if (floor && a.floor!==floor && b.floor!==floor) continue;
      const from=position(edge.from),to=position(edge.to);
      if(edge.kind==='lift'){
        for(const x of [-.34,.34]) for(const z of [-.34,.34]) {
          const offset=new T.Vector3(x,0,z);
          track(connectorGroup,from.clone().add(offset),to.clone().add(offset),.069,0x43637b);
        }
      } else if(edge.kind==='stair'||edge.kind==='escalator') {
        for(let i=0;i<8;i++){
          const step=from.clone().lerp(to,i/7);
          step.x+=(i/7-.5)*.75;
          mesh(connectorGroup,new T.BoxGeometry(.65,.12,.75),0x75889f,step);
        }
      } else track(connectorGroup,from,to,.22,edge.source.verification==='verified'?0x829ab2:0xbb8968);
    }
    for (const leg of active?.legs ?? []) {
      if(floor&&nodes.get(leg.from)!.floor!==floor&&nodes.get(leg.to)!.floor!==floor)continue;
      const a=position(leg.from,.29),b=position(leg.to,.29);
      track(routeGroup,a,b,.28,0x006b64);
      track(routeGroup,a.clone().add(new T.Vector3(0,.18,0)),b.clone().add(new T.Vector3(0,.18,0)),.10,0xffde78);
    }
    draw();
  }
  function draw() {
    if(document.hidden||host.hidden)return;
    renderer.render(scene,camera);
    for(const [label,entry] of labels){
      const point=entry.position().project(camera);
      label.hidden=Boolean(floor && entry.floor!==floor) || Math.abs(point.x)>1 || Math.abs(point.y)>1;
      label.style.left=((point.x+1)*50)+'%';
      label.style.top=((1-point.y)*50)+'%';
    }
  }
  controls.addEventListener('change',draw);
  function reset() {
    controls.target.copy(centre);
    camera.position.copy(centre).add(top?new T.Vector3(0,38,.001):new T.Vector3(20,23,24));
    camera.zoom=1;
    camera.updateProjectionMatrix();
    controls.update();
    draw();
  }
  let frame=0,last=0;
  let moveFrame=0;
  let settle:(()=>void)|undefined;
  function stopMove(){
    cancelAnimationFrame(moveFrame);
    settle=undefined;
  }
  function showMarble(point:T.Vector3){
    marble.visible=true;
    if(follow){
      camera.position.add(point.clone().sub(controls.target));
      controls.target.copy(point);
      controls.update();
    }
    marble.position.copy(point);
    draw();
  }
  function animate(now:number) {
    if(!playing || !active || reduced || !active.legs.length) return;
    progress=Math.min(active.legs.length,progress+(last?Math.min(50,now-last)/1450:0));
    last=now;
    const index=Math.min(Math.floor(progress),active.legs.length-1);
    const leg=active.legs[index];
    marble.visible=true;
    marble.position.copy(position(leg.from,.65)).lerp(position(leg.to,.65),progress-index);
    if(follow){
      camera.position.add(marble.position.clone().sub(controls.target));
      controls.target.copy(marble.position);
      controls.update();
    }
    const nearest=progress-index>.83?leg.to:progress-index<.17?leg.from:undefined;
    const shop=station.places.find(place=>place.node===nearest && place.kind==='shop')?.id;
    if(shop!==previewId){
      previewId=shop;
      host.dispatchEvent(new CustomEvent('shopnearby',{detail:shop}));
    }
    draw();
    if(progress<active.legs.length) frame=requestAnimationFrame(animate);
    else playing=false;
  }
  updateSize();rebuild();reset();
  return {
    view(mode:'3d'|'2d'){top=mode==='2d';reset();},
    floor(id:string){floor=id;rebuild();},
    expand(value:boolean){expanded=value;rebuild();},
    route(value?:Route){if(active===value)return;active=value;playing=false;progress=0;marble.visible=false;rebuild();},
    live(feed:Live){
      for(const [id,label] of assetLabels){
        const item=feed.assets.find(asset=>asset.id===id);
        const title=station.assets.find(asset=>asset.id===id)!.name;
        label.textContent=title+' · '+(item?.message??'Status unavailable');
        label.classList.toggle('disrupted',item?.state==='out-of-service'||item?.state==='maintenance');
      }
      const departureTime=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'});
      for(const [platform,{button,name}] of platformLabels){
        const next=feed.departures.filter(train=>!train.cancelled&&train.platform===platform&&Date.parse(train.expected??train.scheduled)>Date.now()).sort((a,b)=>Date.parse(a.expected??a.scheduled)-Date.parse(b.expected??b.scheduled))[0];
        button.textContent=name;
        if(next){
          const board=document.createElement('small');
          board.textContent=departureTime.format(new Date(next.expected??next.scheduled))+' · '+next.destination;
          button.append(board);
        }
      }
      draw();
    },
    follow(value:boolean){follow=value;},
    reduce(value:boolean){
      reduced=value;
      if(value){
        if(playing){playing=false;marble.visible=false;draw();}
        const arrive=settle;
        if(arrive){stopMove();arrive();}
      }
    },
    play(){if(reduced||!active||playing)return;if(progress>=active.legs.length)progress=0;playing=true;last=0;cancelAnimationFrame(frame);frame=requestAnimationFrame(animate);},
    pause(){playing=false;},
    restart(){playing=false;progress=0;marble.visible=false;draw();},
    park(node?:string){
      stopMove();
      playing=false;
      marble.visible=Boolean(node);
      if(node)showMarble(position(node,.65));
      else draw();
    },
    choices(legs:Leg[],selectLeg:(leg:Leg)=>void){
      for(const label of movementLabels){labels.delete(label);label.remove();}
      movementLabels.length=0;
      for(const leg of legs){
        const target=nodes.get(leg.to)!;
        if(target.floor!==nodes.get(leg.from)!.floor)continue;
        const label=document.createElement('button');
        label.type='button';
        label.className='movement-label';
        label.textContent='→';
        label.setAttribute('aria-label','Roll towards '+(target.label??target.id));
        label.addEventListener('click',()=>selectLeg(leg));
        host.append(label);
        labels.set(label,{position:()=>position(target.id,.58),floor:target.floor});
        movementLabels.push(label);
      }
      draw();
    },
    move(leg:Leg,onArrival:()=>void){
      stopMove();
      playing=false;
      const from=position(leg.from,.65),to=position(leg.to,.65);
      if(reduced){showMarble(to);onArrival();return;}
      const duration=T.MathUtils.clamp(from.distanceTo(to)*155,280,1450);
      const begin=performance.now();
      settle=()=>{showMarble(position(leg.to,.65));onArrival();};
      const roll=(now:number)=>{
        const fraction=T.MathUtils.clamp((now-begin)/duration,0,1);
        const point=position(leg.from,.65).lerp(position(leg.to,.65),fraction);
        const axis=new T.Vector3(to.z-from.z,0,from.x-to.x);
        if(axis.lengthSq()>0)marble.rotateOnWorldAxis(axis.normalize(),.10);
        showMarble(point);
        if(fraction<1)moveFrame=requestAnimationFrame(roll);
        else {const arrive=settle;stopMove();arrive?.();}
      };
      moveFrame=requestAnimationFrame(roll);
    },
    reset,
    zoom(amount:number){camera.zoom=T.MathUtils.clamp(camera.zoom*amount,.5,5);camera.updateProjectionMatrix();draw();},
    rotate(amount:number){const offset=camera.position.clone().sub(controls.target);offset.applyAxisAngle(new T.Vector3(0,1,0),amount);camera.position.copy(controls.target).add(offset);controls.update();draw();},
    pan(x:number,y:number){const movement=new T.Vector3(x,y,0).applyQuaternion(camera.quaternion);camera.position.add(movement);controls.target.add(movement);controls.update();draw();},
    dispose(){playing=false;stopMove();cancelAnimationFrame(frame);resize.disconnect();controls.dispose();world.traverse(object=>{if(object instanceof T.Mesh)object.geometry.dispose();});materials.forEach(m=>m.dispose());floorSurfaces.forEach(m=>m.dispose());renderer.dispose();renderer.domElement.remove();labels.forEach((_,label)=>label.remove());}
  };
}
export type Scene = ReturnType<typeof createScene>;
