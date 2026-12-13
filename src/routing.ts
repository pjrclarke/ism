import type { Edge, Station } from './model';
import { current, type Live } from './live';
import { MinQueue } from './queue';
export const defaults = {wheelchair:false,stepFree:true,luggage:false,avoidStairs:false,avoidEscalators:false,avoidLifts:false,shorter:false,fewerLevels:false,simple:false,ticket:false};
export type Preferences = typeof defaults;
export type Leg = {edge:Edge,from:string,to:string};
export type Route = {nodes:string[],legs:Leg[],seconds:number|null,metres:number|null,levels:number,lifts:string[]};
export function route(station:Station, start:string, end:string, preferences:Preferences, feed:Live, excluded=new Set<string>()):Route|null {
  if (station.status !== 'published' && !station.demonstration) return null;
  const live = current(feed.mode === 'demo' && !station.demonstration ? {...feed,assets:[],departures:[]} : feed);
  const nodes = new Map(station.nodes.filter(node => node.source.verification === 'verified').map(node => [node.id,node]));
  if (!nodes.has(start) || !nodes.has(end)) return null;
  const adjacency = new Map<string,Leg[]>();
  const add = (edge:Edge,from:string,to:string) => adjacency.set(from,[...(adjacency.get(from) ?? []),{edge,from,to}]);
  for (const edge of station.edges) {
    if (excluded.has(edge.id) || edge.source.verification !== 'verified' || edge.public !== true ||
      (edge.ticketed !== false && !(edge.ticketed === true && preferences.ticket)) ||
      !nodes.has(edge.from) || !nodes.has(edge.to)) continue;
    if ((preferences.wheelchair && edge.wheelchair !== true) ||
      ((preferences.stepFree || preferences.wheelchair || preferences.luggage) && edge.stepFree !== true) ||
      (preferences.avoidStairs && edge.kind === 'stair') ||
      (preferences.avoidEscalators && edge.kind === 'escalator') ||
      (preferences.avoidLifts && edge.kind === 'lift')) continue;
    const status = live.assets.find(asset => asset.id === edge.asset);
    if (status?.state === 'out-of-service' || status?.state === 'maintenance') continue;
    if (edge.asset && (status?.state !== 'operational' || Date.now()-Date.parse(status.observedAt)>120_000)) continue;
    if (edge.direction !== 'reverse') add(edge,edge.from,edge.to);
    if (edge.direction !== 'forward') add(edge,edge.to,edge.from);
  }
  type State = {node:string,key:string,cost:number,previous?:State,leg?:Leg};
  const pending=new MinQueue<State>();
  pending.push({node:start,key:start,cost:0});
  const best = new Map([[start,0]]);
  for(let state=pending.pop();state;state=pending.pop()){
    if (state.cost !== best.get(state.key)) continue;
    if (state.node === end) {
      const legs:Leg[] = [];
      for (let step:State|undefined = state; step?.leg; step=step.previous) legs.push(step.leg);
      legs.reverse();
      const total = (key:'metres'|'seconds') => legs.every(leg => leg.edge[key] !== null) ? legs.reduce((sum,leg) => sum+leg.edge[key]!,0) : null;
      return {legs,nodes:[start,...legs.map(leg=>leg.to)],seconds:total('seconds'),metres:total('metres'),
        levels:legs.filter(leg=>nodes.get(leg.from)!.floor!==nodes.get(leg.to)!.floor).length,
        lifts:[...new Set(legs.filter(leg=>leg.edge.kind==='lift').map(leg=>leg.edge.asset!))]};
    }
    for (const leg of adjacency.get(state.node) ?? []) {
      const a=nodes.get(leg.from)!, b=nodes.get(leg.to)!;
      const prior=state.leg && nodes.get(state.leg.from)!;
      const turn = prior && Math.abs((a.x-prior.x)*(b.z-a.z)-(a.z-prior.z)*(b.x-a.x)) > 0.01;
      const estimate = Math.max(1,Math.hypot(a.x-b.x,a.z-b.z)) * 3;
      const weight = (preferences.shorter ? leg.edge.metres ?? estimate : leg.edge.seconds ?? estimate)
        + (preferences.fewerLevels && a.floor!==b.floor ? 100 : 0) + (preferences.simple && turn ? 30 : 0);
      const key = preferences.simple ? JSON.stringify([leg.from,leg.to]) : leg.to;
      const cost = state.cost+weight;
      if (cost >= (best.get(key) ?? Infinity)) continue;
      best.set(key,cost);
      pending.push({node:leg.to,key,cost,previous:state,leg});
    }
  }
  return null;
}
export function alternatives(station:Station,start:string,end:string,preferences:Preferences,feed:Live) {
  const first = route(station,start,end,preferences,feed);
  if (!first) return [];
  const other = first.legs.flatMap(leg => {
    const candidate = route(station,start,end,preferences,feed,new Set([leg.edge.id]));
    return candidate ? [candidate] : [];
  }).sort((a,b)=>{
    const shared=(candidate:Route)=>candidate.lifts.filter(lift=>first.lifts.includes(lift)).length;
    return shared(a)-shared(b)||(a.seconds ?? Infinity)-(b.seconds ?? Infinity);
  });
  return other.length ? [first,other[0]] : [first];
}
