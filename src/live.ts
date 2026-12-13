import { z } from 'zod';
const timestamp = z.iso.datetime({offset:true});
export const liveSchema = z.strictObject({
  mode:z.enum(['demo','live','unavailable']), updatedAt:timestamp, expiresAt:timestamp,
  assets:z.array(z.strictObject({id:z.string(),state:z.enum(['operational','out-of-service','maintenance','unknown','unavailable']),message:z.string(), observedAt:timestamp})),
  departures:z.array(z.strictObject({id:z.string(),platform:z.string().nullable(),destination:z.string(),operator:z.string(),scheduled:timestamp,expected:timestamp.nullable(),cancelled:z.boolean(),message:z.string().optional(),boarding:z.string().optional()})),
  message:z.string()
});
export type Live = z.infer<typeof liveSchema>;
export interface LiveProvider { read(stationId: string): Promise<Live> }
export function unavailable(): Live {
  const now = new Date().toISOString();
  return {mode:'unavailable',updatedAt:now,expiresAt:now,assets:[],departures:[],message:'Live information unavailable'};
}
export function current(feed: Live) {
  return Date.parse(feed.expiresAt) > Date.now() ? feed : unavailable();
}
export function demoLive(failed = false):Live {
  const now = Date.now();
  const time = (minutes:number) => new Date(now + minutes * 60_000).toISOString();
  return {
    mode:'demo',updatedAt:time(0),expiresAt:time(10),message:'Simulated train and lift information',
    assets:[
      {id:'west-lift',state:failed?'out-of-service':'operational',message:failed?'Out of service':'Operational',observedAt:time(0)},
      {id:'east-lift',state:'operational',message:'Operational',observedAt:time(0)}
    ],
    departures:[
      {id:'oak',platform:'1',destination:'Oakfield',operator:'Demo Rail',scheduled:time(14),expected:time(14),cancelled:false},
      {id:'harbour',platform:'2',destination:'Harbour Central',operator:'Demo Rail',scheduled:time(21),expected:time(23),cancelled:false},
      {id:'north',platform:'3',destination:'North Quay',operator:'Demo Rail',scheduled:time(29),expected:null,cancelled:true}
    ]
  };
}
