import { bindings, type Keys } from './input';
import { defaults, type Preferences } from '../routing';

export type Settings={requirements:Preferences,keys:Keys, motion:boolean,contrast:boolean,large:boolean,speech:boolean,spatial:boolean,shopPreviews:boolean,quality:'low'|'high',speed:number,sensitivity:number};
export function loadSettings():Settings{
  const fresh:Settings={requirements:{...defaults,stepFree:false},keys:{...bindings},motion:matchMedia('(prefers-reduced-motion: reduce)').matches,contrast:false,large:false,speech:false,spatial:false,shopPreviews:true,quality:matchMedia('(pointer: coarse)').matches?'low':'high',speed:1,sensitivity:1};
  try{
    const saved=JSON.parse(localStorage.getItem('stationway-game')??'{}');
    for(const key of ['motion','contrast','large','speech','spatial','shopPreviews'] as const)if(typeof saved[key]==='boolean')fresh[key]=saved[key];
    for(const key of ['speed','sensitivity'] as const)if(typeof saved[key]==='number')fresh[key]=Math.max(.4,Math.min(1.6,saved[key]));
    if(saved.quality==='low'||saved.quality==='high')fresh.quality=saved.quality;
    for(const key of Object.keys(fresh.requirements) as (keyof Preferences)[])if(typeof saved.requirements?.[key]==='boolean')fresh.requirements[key]=saved.requirements[key];
    for(const key of Object.keys(bindings) as (keyof Keys)[])if(typeof saved.keys?.[key]==='string')fresh.keys[key]=saved.keys[key];
  }catch{ /* Optional storage. */ }
  return fresh;
}
export function saveSettings(settings:Settings){
  try{localStorage.setItem('stationway-game',JSON.stringify(settings));}catch{ /* Optional storage. */ }
}

