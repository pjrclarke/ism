import { current, liveSchema, unavailable } from '../src/live.ts';
import { readDarwin } from './darwin.mjs';

export function createProvider(env=process.env) {
  const cache=new Map();
  const inFlight=new Map();
  async function retrieve(station){
    if(station.status==='draft'||!env.RAIL_ADAPTER_URL||!env.RAIL_ADAPTER_TOKEN){
      try{return await readDarwin(station.crs,env)??unavailable();}catch{return unavailable();}
    }
    const url=new URL(env.RAIL_ADAPTER_URL);
    if(url.protocol!=='https:')return unavailable();
    url.searchParams.set('station',station.crs??station.id);
    for(let attempt=0;attempt<2;attempt++){
      try{
        const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(2500),headers:{Authorization:'Bearer '+env.RAIL_ADAPTER_TOKEN}});
        if(!response.ok)throw Error('Rail adapter unavailable');
        const data=liveSchema.parse(await response.json());
        if(data.mode!=='live')return unavailable();
        const now=Date.now(),updated=Date.parse(data.updatedAt);
        if(updated>now+10_000||now-updated>120_000)return unavailable();
        data.expiresAt=new Date(Math.min(Date.parse(data.expiresAt),updated+120_000)).toISOString();
        const mappings=new Map(station.assets.filter(a=>a.kind==='lift'&&a.provider===env.RAIL_ADAPTER_ID&&a.externalId&&a.source.verification==='verified').map(a=>[a.externalId,a.id]));
        data.assets=env.RAIL_LIFTS_APPROVED==='true'?data.assets.flatMap(asset=>{
          const id=mappings.get(asset.id), observed=Date.parse(asset.observedAt);
          return id&&observed<=now+10_000&&now-observed<=120_000?[{...asset,id}]:[];
        }):[];
        return current(data);
      }catch{
        if(attempt===0)await new Promise(resolve=>setTimeout(resolve,200));
      }
    }
    return unavailable();
  }
  return {
    async read(station){
      const key=station.id+':'+station.version;
      const saved=cache.get(key);
      if(saved&&saved.until>Date.now())return saved.data.mode==='live'?current(saved.data):saved.data;
      if(inFlight.has(key))return inFlight.get(key);
      const task=retrieve(station).then(data=>{
        if(cache.size>=400)cache.delete(cache.keys().next().value);
        cache.set(key,{data,until:Date.now()+15_000});
        return data;
      }).finally(()=>inFlight.delete(key));
      inFlight.set(key,task);
      return task;
    }
  };
}
