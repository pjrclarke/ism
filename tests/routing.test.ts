import { describe, expect, it } from 'vitest';
import fixture from '../data/riverside.json';
import { components, stationSchema } from '../src/model';
import { alternatives, defaults, route } from '../src/routing';
import { demoLive, unavailable } from '../src/live';
import { canTraverse } from '../src/geometry';

const station=stationSchema.parse(fixture);
describe('verified station routing',()=>{
  it('finds a step-free wheelchair route across levels',()=>{
    const result=route(station,'entry','p1',{...defaults,wheelchair:true},demoLive());
    expect(result?.levels).toBe(1);
    expect(result?.lifts).toEqual(['west-lift']);
    expect(result?.legs.every(leg=>leg.edge.wheelchair===true)).toBe(true);
  });
  it('offers an alternative across a different lift',()=>{
    const result=alternatives(station,'entry','p1',defaults,demoLive());
    expect(result[1].lifts).toEqual(['east-lift']);
  });
  it('reroutes around a failed lift and rejects unknown availability',()=>{
    expect(route(station,'entry','p1',defaults,demoLive(true))?.lifts).toEqual(['east-lift']);
    expect(route(station,'entry','p1',defaults,unavailable())).toBeNull();
    expect(route(station,'entry','p1',defaults,{...demoLive(),expiresAt:'2000-01-01T00:00:00Z'})).toBeNull();
  });
  it('honours multiple mandatory restrictions',()=>{
    expect(route(station,'entry','p1',{...defaults,avoidLifts:true,avoidStairs:true,avoidEscalators:true},demoLive())).toBeNull();
    expect(route(station,'entry','p1',{...defaults,stepFree:false,avoidLifts:true},demoLive())?.legs.some(leg=>leg.edge.kind==='stair')).toBe(true);
  });
  it('rejects draft publication and ambiguous references',()=>{
    expect(route({...station,demonstration:false,status:'draft'},'entry','p1',defaults,demoLive())).toBeNull();
    expect(stationSchema.safeParse({...station,edges:[{...station.edges[0],to:'ambiguous'}]}).success).toBe(false);
    expect(components({...station,edges:[]})).toHaveLength(station.nodes.length);
  });
  it('rejects a route segment through restricted areas or a gap',()=>{
    const room=[[0,0],[10,0],[10,10],[0,10]] as const;
    const barrier=[[4,4],[6,4],[6,6],[4,6]] as const;
    expect(canTraverse([1,5],[9,5],[room],[barrier])).toBe(false);
    expect(canTraverse([1,2],[9,2],[room],[barrier])).toBe(true);
    expect(canTraverse([1,5],[9,5],[room.slice(0,3),[[0,4],[2,4],[2,6],[0,6]]],[])).toBe(false);
  });
});
