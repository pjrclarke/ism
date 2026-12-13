import { afterEach, expect, it, vi } from 'vitest';
import { createProvider } from '../server/provider.mjs';
import { demoLive } from '../src/live';
import fixture from '../data/riverside.json';

const config={RAIL_ADAPTER_URL:'https://rail.test/gateway',RAIL_ADAPTER_TOKEN:'test',RAIL_ADAPTER_ID:'provider'};
const station={...fixture,assets:fixture.assets.map(asset=>({...asset,provider:'provider',externalId:'provider-'+asset.id}))};
afterEach(()=>vi.unstubAllGlobals());

it('reads public Darwin data for the draft without exposing lift status',async()=>{
  const now=new Date();
  const london=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const fetcher=vi.fn(async()=>Response.json({crs:'KGX',generatedAt:now.toISOString(),trainServices:[
    {serviceID:'one',std:london.format(now),etd:'On time',platform:'04',destination:[{locationName:'York'}]},
    {serviceID:'two',std:london.format(now),etd:'Cancelled',destination:[{locationName:'Leeds'}]}
  ]}));
  vi.stubGlobal('fetch',fetcher);
  const feed=await createProvider({DARWIN_USERNAME:'example',DARWIN_PASSWORD:'token'}).read({...station,crs:'KGX',status:'draft'});
  expect(feed.departures).toMatchObject([{platform:'4',cancelled:false},{platform:null,cancelled:true,expected:null}]);
  expect(feed.departures[0].expected).toBe(feed.departures[0].scheduled);
  expect(feed.assets).toEqual([]);
  expect(String(fetcher.mock.calls[0][0])).toContain('GetDepartureBoard/KGX');
});

it('filters public lift data unless approved, maps verified assets and coalesces requests',async()=>{
  const demo=demoLive();
  const fetcher=vi.fn(async()=>Response.json({...demo,mode:'live',assets:demo.assets.map(asset=>({...asset,id:'provider-'+asset.id}))}));
  vi.stubGlobal('fetch',fetcher);
  const blocked=await createProvider(config).read(station);
  expect(blocked.departures).toHaveLength(3);
  expect(blocked.assets).toEqual([]);
  const approved=createProvider({...config,RAIL_LIFTS_APPROVED:'true'});
  const [one,two]=await Promise.all([approved.read(station),approved.read(station)]);
  expect(one).toEqual(two);
  expect(one.assets.map(asset=>asset.id)).toEqual(['west-lift','east-lift']);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it('makes an outage unavailable after a bounded retry and rejects stale feeds',async()=>{
  const fetcher=vi.fn(async()=>new Response('',{status:503}));
  vi.stubGlobal('fetch',fetcher);
  expect((await createProvider(config).read(station)).mode).toBe('unavailable');
  expect(fetcher).toHaveBeenCalledTimes(2);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({...demoLive(),mode:'live',updatedAt:'2000-01-01T00:00:00Z'})));
  expect((await createProvider(config).read(station)).mode).toBe('unavailable');
});
