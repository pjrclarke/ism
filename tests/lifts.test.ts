import { describe, expect, it } from 'vitest';
import { advanceLift, createLift, requestLift } from '../src/game/lifts';

describe('lift door and platform sequencing',()=>{
  it('holds doors open at the threshold, completes a ride, then calls and returns',()=>{
    const lift=createLift();
    expect(requestLift(lift,1,true)).toBe(true);
    advanceLift(lift,.7,false,true);
    expect(lift).toMatchObject({phase:'closing',aperture:1,dock:0});
    advanceLift(lift,.51,false,false);
    expect(lift).toMatchObject({phase:'travelling',aperture:0,dock:0});
    advanceLift(lift,3,false,false);
    expect(lift).toMatchObject({phase:'arrived',dock:1,aperture:0});
    expect(advanceLift(lift,.5,false,false)).toBe('opened');
    expect(lift).toMatchObject({phase:'doors-open',dock:1,aperture:1});
    expect(requestLift(lift,0,false)).toBe(true);
    expect(lift.phase).toBe('called');
    advanceLift(lift,.51,false,false);
    advanceLift(lift,3,false,false);
    advanceLift(lift,.5,false,false);
    expect(lift).toMatchObject({phase:'doors-open',dock:0,aperture:1});
  });
  it('prevents a new journey during an outage',()=>{
    const lift=createLift();
    advanceLift(lift,0,true,false);
    expect(lift.phase).toBe('out-of-service');
    expect(requestLift(lift,1,true)).toBe(false);
  });
});
