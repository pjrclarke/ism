import * as T from 'three';
import type { Station } from '../model';

type Track=NonNullable<NonNullable<Station['game']>['tracks']>[number];
const liveries=[0x244878,0x6b2b49,0x247465,0x9e383c];

export function buildPreviewTrains(parent:T.Group,station:Station,random=Math.random){
  if(station.status!=='draft'||!station.architecture?.concourseCanopy)return;
  const available=(station.game?.tracks??[]).filter(track=>track.platform&&Math.hypot(track.to[0]-track.from[0],track.to[1]-track.from[1])>=32);
  const chosen=available.filter(()=>random()<.42);
  if(!chosen.length&&available.length)chosen.push(available[Math.floor(random()*available.length)]);
  const box=new T.BoxGeometry(1,1,1);
  const surfaces=new Map<number,T.MeshStandardMaterial>();
  const material=(color:number)=>{
    if(!surfaces.has(color))surfaces.set(color,new T.MeshStandardMaterial({color,roughness:.48,metalness:.12}));
    return surfaces.get(color)!;
  };
  function model(track:Track){
    const floor=station.floors.find(floor=>floor.id===track.floor)!;
    const start=new T.Vector3(track.from[0],floor.elevation-.38,track.from[1]);
    const end=new T.Vector3(track.to[0],floor.elevation-.38,track.to[1]);
    const run=end.clone().sub(start),distance=run.length();
    const short=distance<57;
    const coaches=short?2:random()<.45?3:4;
    const length=short?13.6:17.3;
    const group=new T.Group();
    group.name='Simulated train · Platform '+track.platform+(track.oppositePlatform?' / '+track.oppositePlatform:'');
    group.position.copy(end).addScaledVector(run,-(short?3.8:6.8+random()*7)/distance);
    group.rotation.y=Math.atan2(run.x,run.z);
    parent.add(group);
    const stripe=material(liveries[Math.floor(random()*liveries.length)]);
    const silver=material(0xd5d6d3),glass=material(0x253d49),steel=material(0x49505a);
    const endPanel=material(0xe5b749),lamp=material(0xffefbf),red=material(0xb72632);
    const batches=new Map<T.Material,T.Matrix4[]>();
    function part(mat:T.Material,x:number,y:number,z:number,w:number,h:number,d:number){
      const matrix=new T.Matrix4().makeScale(w,h,d).setPosition(x,y,z);
      const batch=batches.get(mat);
      if(batch)batch.push(matrix);
      else batches.set(mat,[matrix]);
    }
    for(let coach=0;coach<coaches;coach++){
      const z=-(coach+.5)*(length+.23);
      part(steel,0,.47,z,1.85,.43,length-.82);
      part(silver,0,1.76,z,2.30,2.27,length);
      part(silver,0,2.94,z,2.06,.17,length-.18);
      part(stripe,0,1.10,z,2.34,.55,length);
      for(const side of [-1,1]){
        const x=side*1.159;
        for(let i=1;i<=7;i++){
          const along=z+length*(i/8-.5);
          part(glass,x,2.16,along,.024,.59,i===1||i===7?.57:1.09);
          if(i===1||i===7){
            part(stripe,x,1.11,along,.03,.73,.76);
            part(steel,x,1.70,along-.42,.023,1.77,.037);
            part(steel,x,1.70,along+.42,.023,1.77,.037);
          }
        }
      }
      if(coach<coaches-1)part(steel,0,1.5,z-length*.5-.13,1.52,1.77,.45);
      else part(endPanel,0,1.85,z-length*.5-.018,1.86,1.68,.06);
    }
    part(stripe,0,1.67,-.12,2.13,2.26,.35);
    part(endPanel,0,1.19,.063,1.86,.81,.043);
    part(glass,0,2.12,.063,1.81,.69,.044);
    for(const side of [-1,1])part(side===1?lamp:red,side*.71,1.16,.093,.16,.16,.039);
    for(const [surface,matrices] of batches){
      const mesh=new T.InstancedMesh(box,surface,matrices.length);
      matrices.forEach((matrix,i)=>mesh.setMatrixAt(i,matrix));
      group.add(mesh);
    }
  }
  for(const track of chosen)model(track);
  return {dispose:()=>surfaces.forEach(surface=>surface.dispose())};
}
