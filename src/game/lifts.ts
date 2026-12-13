export type Landing=0|1;
export type LiftPhase='idle'|'called'|'floor-selected'|'closing'|'travelling'|'arrived'|'opening'|'doors-open'|'out-of-service';
export type LiftState={phase:LiftPhase,dock:Landing,target?:Landing,progress:number,aperture:number,carrying:boolean};
export const createLift=():LiftState=>({phase:'idle',dock:0,progress:0,aperture:1,carrying:false});

export function requestLift(lift:LiftState,target:Landing,carrying:boolean){
  if(lift.target!==undefined||lift.phase==='out-of-service'||lift.dock===target)return false;
  lift.target=target;lift.progress=0;lift.carrying=carrying;
  lift.phase=carrying?'floor-selected':'called';
  return true;
}

export function advanceLift(lift:LiftState,dt:number,blocked:boolean,thresholdOccupied:boolean){
  if(lift.phase==='arrived')lift.phase='opening';
  if(lift.phase==='opening'){
    lift.aperture=Math.min(1,lift.aperture+dt*2.4);
    if(lift.aperture===1){lift.phase=blocked?'out-of-service':'doors-open';return 'opened';}
    return;
  }
  if(lift.phase==='travelling'){
    lift.progress=Math.min(1,lift.progress+dt/3);
    if(lift.progress===1){lift.dock=lift.target!;lift.target=undefined;lift.phase='arrived';return 'arrived';}
    return;
  }
  if(blocked){
    lift.target=undefined;lift.carrying=false;lift.phase='out-of-service';
    lift.aperture=Math.min(1,lift.aperture+dt*2.4);
    return;
  }
  if(lift.phase==='out-of-service')lift.phase='idle';
  if(lift.phase==='called'||lift.phase==='floor-selected')lift.phase='closing';
  if(lift.phase!=='closing')return;
  if(thresholdOccupied){
    lift.aperture=Math.min(1,lift.aperture+dt*3.6);
    return;
  }
  lift.aperture=Math.max(0,lift.aperture-dt*2);
  if(lift.aperture===0)lift.phase='travelling';
}
