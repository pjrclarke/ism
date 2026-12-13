import { liveSchema } from '../src/live.ts';

const london=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function nearestTime(clock,reference){
  if(typeof clock!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clock))return null;
  const [hours,minutes]=clock.split(':').map(Number);
  const day=Math.floor(reference/86_400_000)*86_400_000;
  const candidates=[-1,0,1].flatMap(offset=>[0,60].map(bst=>day+offset*86_400_000+(hours*60+minutes-bst)*60_000))
    .filter(time=>london.format(time)===clock);
  candidates.sort((a,b)=>Math.abs(a-reference)-Math.abs(b-reference));
  return candidates.length?new Date(candidates[0]).toISOString():null;
}

export async function readDarwin(crs,env){
  if(!/^[A-Z]{3}$/.test(crs??'')||!env.DARWIN_USERNAME||!env.DARWIN_PASSWORD)return null;
  const url=new URL('https://realtime.nationalrail.co.uk/LDBWS/api/20220120/GetDepartureBoard/'+crs);
  url.searchParams.set('numRows','20');
  url.searchParams.set('timeWindow','90');
  const auth=Buffer.from(env.DARWIN_USERNAME+':'+env.DARWIN_PASSWORD).toString('base64');
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(3500),headers:{Authorization:'Basic '+auth,Accept:'application/json'}});
  if(!response.ok)throw Error('Darwin unavailable');
  const board=await response.json();
  const stamp=Date.parse(board.generatedAt),now=Date.now();
  if(board.crs!==crs||!Number.isFinite(stamp)||stamp>now+10_000||now-stamp>=120_000||
    board.areServicesAvailable===false||(board.trainServices!=null&&!Array.isArray(board.trainServices)))throw Error('Darwin board unavailable');
  const departures=(board.trainServices??[]).flatMap(service=>{
    if(!service||typeof service.serviceID!=='string'||!service.serviceID)return [];
    const scheduled=nearestTime(service.std,stamp);
    if(!scheduled)return [];
    const status=typeof service.etd==='string'?service.etd.trim():'';
    const cancelled=service.isCancelled===true||status.toLowerCase()==='cancelled';
    const expected=cancelled?null:status.toLowerCase()==='on time'?scheduled:nearestTime(status,Date.parse(scheduled));
    const destination=Array.isArray(service.destination)?service.destination.map(item=>item?.locationName).filter(name=>typeof name==='string'&&name):[];
    const platform=typeof service.platform==='string'?service.platform.trim().replace(/^0+(?=\d)/,''):'';
    return [{id:service.serviceID,platform:board.platformAvailable===false||!platform?null:platform,
      destination:destination.join(' / ')||'Destination unconfirmed',operator:typeof service.operator==='string'?service.operator:'',
      scheduled,expected,cancelled,...(status&&!expected?{message:status}:{})}];
  });
  return liveSchema.parse({mode:'live',updatedAt:new Date(stamp).toISOString(),expiresAt:new Date(stamp+120_000).toISOString(),
    assets:[],departures,message:'Live departures from National Rail Darwin'});
}
