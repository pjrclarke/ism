import { z } from 'zod';
const id = z.string().min(1).max(120);
const point = z.tuple([z.number(), z.number()]);
const verification = z.enum(['verified', 'unverified']);
const provenance = z.strictObject({source: id, verification, confidence: z.number().min(0).max(1).optional()});
export const placeKind = z.enum(['entrance','exit','platform','landmark','shop','lift','stair','escalator','ramp','accessible-toilet','toilet','changing-places','baby-changing','assistance','help','ticket-office','ticket-machine','barrier','waiting','seating','first-aid','water','cash','taxi','bus','underground']);
export const modelSchema = z.strictObject({
  schemaVersion: z.literal(1),
  version: z.number().int().positive(),
  id, name: id, crs: z.string().regex(/^[A-Z]{3}$/).nullable(),
  demonstration: z.boolean(), status: z.enum(['draft','review','approved','published']),
  source: z.strictObject({name:id, documentId:id.optional()}),
  coordinates: z.strictObject({unit:z.literal('schematic'), metresPerUnit:z.number().positive().nullable(), orientation:z.string().optional()}),
  externalIds:z.record(id,id).optional(),
  floors:z.array(z.strictObject({id,name:id,elevation:z.number(),walkable:z.array(z.array(point).min(3)),restricted:z.array(z.array(point).min(3))})).min(1),
  nodes:z.array(z.strictObject({id,floor:id,x:z.number(),z:z.number(),label:id.optional(),source:provenance})).min(1),
  edges:z.array(z.strictObject({id,from:id,to:id,kind:z.enum(['walk','lift','stair','escalator','ramp','bridge','underpass']),direction:z.enum(['both','forward','reverse']),public:z.boolean().nullable(),ticketed:z.boolean().nullable(),stepFree:z.boolean().nullable(),wheelchair:z.boolean().nullable(),metres:z.number().positive().nullable(),seconds:z.number().positive().nullable(),width:z.number().positive().nullable().optional(),gradient:z.number().optional(),surface:id.optional(),asset:id.optional(),source:provenance})),
  places:z.array(z.strictObject({id,node:id,kind:placeKind,name:id,description:z.string().max(2000),stepFree:z.boolean().nullable(),wheelchair:z.boolean().nullable().optional(),source:provenance,platform:id.optional(),asset:id.optional(),boarding:z.string().optional(),category:id.optional(),hours:z.string().optional(),phone:id.optional(),website:z.url().optional(),logo:z.strictObject({path:z.string().regex(/^\/media\/[a-zA-Z0-9_-]+\.(svg|png|webp)$/),alt:id}).optional()})),
  assets:z.array(z.strictObject({id,name:id,kind:z.enum(['lift','escalator']),provider:id.optional(),externalId:id.optional(),source:provenance})),
  architecture:z.strictObject({
    concourseCanopy:z.boolean().optional(),
    ticketOffice:z.strictObject({place:id,footprint:z.array(point).min(3)}).optional(),
    gatewayWalls:z.array(z.strictObject({place:id,left:z.number().positive(),right:z.number().positive()})).optional(),
    forecourts:z.array(z.strictObject({floor:id,outline:z.array(point).min(3),planters:z.array(point),benches:z.array(point)})).optional(),
    zones:z.array(z.strictObject({id,floor:id,kind:z.enum(['concourse','mezzanine','exterior','platform','bridge']),outline:z.array(point).min(3),extent:z.array(point).min(3).optional()})),
    retail:z.array(z.strictObject({unit:id,place:id,zone:id,footprint:z.array(point).min(3),source:provenance})),
    walls:z.array(z.strictObject({floor:id,from:point,to:point,height:z.number().positive(),solid:z.boolean().optional()})).optional()
  }).optional(),
  game:z.strictObject({
    spawns:z.array(id).optional(),
    tracks:z.array(z.strictObject({floor:id,from:point,to:point,platform:id.optional(),oppositePlatform:id.optional(),source:provenance})).optional(),
    frontages:z.array(z.strictObject({place:id,center:point,width:z.number().positive(),depth:z.number().positive(),bearing:z.number(),style:z.enum(['coffee','restaurant','grocery','news','fashion','pharmacy','general']),accent:z.string().regex(/^#[\da-f]{6}$/i).optional()})).optional(),
    signage:z.array(z.strictObject({place:id,bearing:z.number()})).optional(),
    platformEdges:z.array(z.strictObject({floor:id,from:point,to:point})).optional(),
    previewLinks:z.array(id).optional()
  }).optional(),
  assistance:z.strictObject({description:z.string(),phone:id.optional(),website:z.url().optional()})
});
export type Station = z.infer<typeof modelSchema>;
export type Edge = Station['edges'][number];
export type Place = Station['places'][number];
export const stationSchema = modelSchema.superRefine((station, ctx) => {
  const issue = (path: (string|number)[], message:string) => ctx.addIssue({code:'custom',path,message});
  for (const key of ['floors','nodes','edges','places','assets'] as const) {
    if (new Set(station[key].map(item => item.id)).size !== station[key].length) issue([key],'Identifiers must be unique');
  }
  const floors = new Set(station.floors.map(floor => floor.id));
  const nodes = new Map(station.nodes.map(node => [node.id,node]));
  const assets = new Map(station.assets.map(asset => [asset.id,asset]));
  station.nodes.forEach((node,i) => {if (!floors.has(node.floor)) issue(['nodes',i],'Unknown floor');});
  station.edges.forEach((edge,i) => {
    const from = nodes.get(edge.from), to = nodes.get(edge.to);
    if (!from || !to || from === to) issue(['edges',i],'Invalid endpoints');
    else if (from.floor !== to.floor && edge.kind === 'walk') issue(['edges',i],'Inter-floor edge requires a connection type');
    if ((edge.kind === 'lift' || edge.kind === 'escalator') && (!edge.asset || assets.get(edge.asset)?.kind !== edge.kind)) issue(['edges',i],'Missing matching asset');
    if ((edge.kind === 'stair' || edge.kind === 'escalator') && (edge.stepFree === true || edge.wheelchair === true)) issue(['edges',i],'Incompatible accessibility attributes');
  });
  station.places.forEach((place,i) => {
    if (!nodes.has(place.node)) issue(['places',i],'Unknown access node');
    if (place.asset && assets.get(place.asset)?.kind!==place.kind) issue(['places',i],'Missing matching asset');
  });
  station.game?.spawns?.forEach((node,i)=>{if(!nodes.has(node))issue(['game','spawns',i],'Unknown starting node');});
  station.game?.tracks?.forEach((track,i)=>{if(!floors.has(track.floor))issue(['game','tracks',i],'Unknown track floor');});
  const placeIds=new Set(station.places.map(place=>place.id));
  if(station.architecture){
    const office=station.architecture.ticketOffice;
    if(office&&!station.places.some(place=>place.id===office.place&&place.kind==='ticket-office'))issue(['architecture','ticketOffice'],'Ticket office footprint requires a ticket office place');
    station.architecture.gatewayWalls?.forEach((wall,i)=>{
      if(!station.places.some(place=>place.id===wall.place&&(place.kind==='entrance'||place.kind==='exit')))issue(['architecture','gatewayWalls',i],'Unknown entrance or exit');
    });
    station.architecture.forecourts?.forEach((court,i)=>{
      if(!floors.has(court.floor))issue(['architecture','forecourts',i],'Unknown forecourt floor');
    });
    const zones=new Map(station.architecture.zones.map(zone=>[zone.id,zone]));
    if(zones.size!==station.architecture.zones.length)issue(['architecture','zones'],'Zone identifiers must be unique');
    station.architecture.zones.forEach((zone,i)=>{if(!floors.has(zone.floor))issue(['architecture','zones',i],'Unknown zone floor');});
    station.architecture.walls?.forEach((wall,i)=>{if(!floors.has(wall.floor))issue(['architecture','walls',i],'Unknown wall floor');});
    const units=new Set<string>(),frontages=new Set<string>();
    station.architecture.retail.forEach((unit,i)=>{
      const place=station.places.find(place=>place.id===unit.place&&place.kind==='shop');
      const zone=zones.get(unit.zone);
      if(!place||!zone||nodes.get(place.node)?.floor!==zone.floor)issue(['architecture','retail',i],'Retail unit requires a shop and a zone on the same floor');
      if(units.has(unit.unit)||frontages.has(unit.place))issue(['architecture','retail',i],'Retail unit and place identifiers must be unique');
      units.add(unit.unit);frontages.add(unit.place);
    });
  }
  station.game?.frontages?.forEach((item,i)=>{if(!placeIds.has(item.place))issue(['game','frontages',i],'Unknown storefront place');});
  station.game?.signage?.forEach((item,i)=>{if(!placeIds.has(item.place))issue(['game','signage',i],'Unknown sign place');});
  station.game?.platformEdges?.forEach((item,i)=>{if(!floors.has(item.floor))issue(['game','platformEdges',i],'Unknown platform floor');});
  const edges=new Set(station.edges.map(edge=>edge.id));
  station.game?.previewLinks?.forEach((id,i)=>{if(!edges.has(id))issue(['game','previewLinks',i],'Unknown connection');});
});
export function components(station: Station) {
  const adjacent = new Map(station.nodes.map(node => [node.id,[] as string[]]));
  for (const edge of station.edges) {
    adjacent.get(edge.from)?.push(edge.to);
    adjacent.get(edge.to)?.push(edge.from);
  }
  const unseen = new Set(adjacent.keys());
  const groups:string[][] = [];
  for (const id of unseen) {
    const group = [id];
    unseen.delete(id);
    for (const node of group) for (const next of adjacent.get(node) ?? []) if (unseen.delete(next)) group.push(next);
    groups.push(group);
  }
  return groups;
}
