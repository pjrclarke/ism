import { expect,it } from 'vitest';
import { Vector3 } from 'three';
import { findInGamePath } from '../src/game/navigation';

it('selects the nearest reachable toilet when a closer one is behind a barrier',()=>{
  const start=new Vector3(0,0,0);
  const targets=[
    {id:'blocked',name:'Blocked toilet',point:new Vector3(2.6,0,0)},
    {id:'reachable',name:'Reachable toilet',point:new Vector3(0,0,5.2)}
  ];
  const clear=(p:Vector3)=>p.x<1.55&&p.x>-2&&p.z>-2&&p.z<7;
  const result=findInGamePath(start,targets,[],clear);
  expect(result?.destination.id).toBe('reachable');
  expect(result?.points[0]).toEqual(start);
});

it('ends the current-floor guide at an allowed crossing and rejects a disconnected floor',()=>{
  const start=new Vector3(0,0,0), landing=new Vector3(1.3,0,0);
  const targets=[{id:'upper',name:'Upper toilet',point:new Vector3(3.25,5,0)}];
  const clear=(p:Vector3)=>Math.abs(p.x)<5&&Math.abs(p.z)<2;
  expect(findInGamePath(start,targets,[],clear)).toBeNull();
  const result=findInGamePath(start,targets,[{from:landing,to:new Vector3(1.3,5,0),label:'lift'}],clear);
  expect(result?.crossing).toBe('lift');
  expect(result?.points.at(-1)).toEqual(landing);
});
