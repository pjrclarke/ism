import { current, type Live } from './live';
import type { Place, Station } from './model';
import type { Leg, Preferences } from './routing';
import type { Scene } from './scene';

const connectors = new Set(['lift','stair','escalator','ramp']);
const connectorName:Record<string,string>={lift:'Lift',stair:'Stairs',escalator:'Escalator',ramp:'Ramp'};

export function explorationLegs(station:Station,node:string,preview:boolean):Leg[]{
  if(station.status!=='published'&&!preview)return [];
  const neighbors:Leg[]=[];
  for(const edge of station.edges){
    if(!preview&&(edge.public!==true||edge.source.verification!=='verified'))continue;
    if(edge.from===node&&edge.direction!=='reverse')neighbors.push({edge,from:node,to:edge.to});
    if(edge.to===node&&edge.direction!=='forward')neighbors.push({edge,from:node,to:edge.from});
  }
  return neighbors;
}

type Options={
  station:Station, preview:boolean, controls:HTMLElement, card:HTMLElement,
  scene:()=>Scene|undefined, live:()=>Live, preferences:()=>Preferences, initialNode:()=>string, proximity:()=>boolean,
  showAll:()=>void, select:(id:string)=>void, announce:(message:string)=>void, changed:(active:boolean)=>void
};
export function setupExplorer(options:Options){
  const {station,controls,card,preview}=options;
  const nodes=new Map(station.nodes.map(node=>[node.id,node]));
  const floors=new Map(station.floors.map(floor=>[floor.id,floor]));
  const places=new Map(station.places.map(place=>[place.node,place]));
  const cardTitle=card.querySelector<HTMLElement>('h3')!;
  const cardText=card.querySelector<HTMLElement>('[data-explore-text]')!;
  const cardActions=card.querySelector<HTMLElement>('[data-explore-actions]')!;
  const location=controls.querySelector<HTMLElement>('[data-explore-location]')!;
  const choices=controls.querySelector<HTMLElement>('[data-explore-choices]')!;
  const stopButton=controls.querySelector<HTMLButtonElement>('[data-explore-stop]')!;
  let node:string|undefined;
  let busy=false;
  let selectedLeg:Leg|undefined;
  let shownPlace:Place|undefined;

  function available(leg:Leg){
    const state=current(options.live()).assets.find(asset=>asset.id===leg.edge.asset)?.state;
    if(state==='out-of-service'||state==='maintenance')return 'This connection is unavailable.';
    if(preview)return '';
    const p=options.preferences(),edge=leg.edge;
    if(edge.asset&&state!=='operational')return 'Live availability is unconfirmed.';
    if(edge.ticketed!==false&&!(edge.ticketed===true&&p.ticket))return 'Ticket access is unconfirmed.';
    if((p.wheelchair&&edge.wheelchair!==true)||((p.stepFree||p.wheelchair||p.luggage)&&edge.stepFree!==true)||
      (p.avoidStairs&&edge.kind==='stair')||(p.avoidEscalators&&edge.kind==='escalator')||(p.avoidLifts&&edge.kind==='lift'))return 'This connection does not meet your route requirements.';
    return '';
  }
  function button(label:string,action:()=>void){
    const element=document.createElement('button');
    element.type='button';element.textContent=label;
    element.addEventListener('click',action);
    return element;
  }
  function assetMessage(id?:string){
    if(!id)return '';
    return current(options.live()).assets.find(asset=>asset.id===id)?.message??'Live availability unknown.';
  }
  function direction(leg:Leg){
    const from=floors.get(nodes.get(leg.from)!.floor)!,to=floors.get(nodes.get(leg.to)!.floor)!;
    if(from.id===to.id)return to.name;
    return (to.elevation>from.elevation?'Up to ':'Down to ')+to.name;
  }
  function show(place?:Place,leg?:Leg){
    if(place?.kind==='shop'&&!options.proximity())place=undefined;
    shownPlace=place;selectedLeg=leg;
    if(!place&&!leg){card.hidden=true;return;}
    const name=place?.name??station.assets.find(asset=>asset.id===leg?.edge.asset)?.name??connectorName[leg!.edge.kind];
    cardTitle.textContent=name;
    const messages=[place?.description,assetMessage(leg?.edge.asset??place?.asset)];
    if(leg){
      messages.push((preview?'Preview movement: ':'')+direction(leg)+'.');
      if(preview&&leg.edge.kind==='escalator')messages.push('Check the direction in use at the station.');
      messages.push(available(leg));
    }else if(place&&connectors.has(place.kind)){
      messages.push(floors.get(nodes.get(place.node)!.floor)?.name+'.');
      messages.push('Other landing and travel direction are unconfirmed.');
    }
    cardText.textContent=messages.filter(Boolean).join(' ');
    const actions:HTMLElement[]=[];
    if(leg&&!available(leg))actions.push(button(direction(leg),()=>travel(leg)));
    if(place)actions.push(button('More information',()=>options.select(place.id)));
    actions.push(button('Dismiss',()=>{
      show();
      const first=choices.querySelector<HTMLButtonElement>('button');
      (first??stopButton).focus();
    }));
    cardActions.replaceChildren(...actions);
    card.hidden=false;
  }
  function render(){
    if(!node)return;
    const position=nodes.get(node)!;
    location.textContent=(position.label??node)+' · '+floors.get(position.floor)!.name;
    const next=explorationLegs(station,node,preview);
    const choose=(leg:Leg)=>{
      if(connectors.has(leg.edge.kind)){
        show(places.get(leg.from)??places.get(leg.to),leg);
        cardActions.querySelector('button')?.focus();
      }else travel(leg);
    };
    choices.replaceChildren(...next.map(leg=>{
      const connector=connectors.has(leg.edge.kind);
      const label=nodes.get(leg.to)?.label??leg.to;
      const element=button(connector?'Inspect '+connectorName[leg.edge.kind].toLowerCase():label,()=>choose(leg));
      element.disabled=busy;
      return element;
    }));
    options.scene()?.choices(busy?[]:next,choose);
  }
  function travel(leg:Leg){
    if(busy||leg.from!==node)return;
    const blocked=available(leg);
    if(blocked){show(shownPlace,leg);options.announce(blocked);cardActions.querySelector('button')?.focus();return;}
    const scene=options.scene();
    if(!scene)return;
    busy=true;show();stopButton.focus();render();
    scene.move(leg,()=>{
      busy=false;node=leg.to;
      render();
      const place=places.get(leg.to);
      const connection=explorationLegs(station,leg.to,preview).find(item=>connectors.has(item.edge.kind));
      if(place||connection)show(place,connection);
      options.announce('Preview marker at '+(nodes.get(leg.to)?.label??leg.to)+'.'+(!card.hidden?' '+cardText.textContent:''));
      if(document.activeElement===stopButton)choices.querySelector<HTMLButtonElement>('button')?.focus();
    });
  }
  stopButton.addEventListener('click',()=>stop());
  function stop(){
    if(!node)return;
    node=undefined;busy=false;controls.hidden=true;show();
    options.scene()?.park();
    options.scene()?.choices([],()=>{});
    options.changed(false);
  }
  return {
    start(){
      const scene=options.scene(),start=options.initialNode();
      if(!scene||!nodes.has(start))return;
      options.showAll();
      node=start;controls.hidden=false;options.changed(true);
      scene.pause();scene.park(start);
      const place=places.get(start);
      render();
      if(place?.kind==='shop'||(place&&connectors.has(place.kind)))show(place);
      options.announce('Exploration started at '+(nodes.get(start)?.label??start)+'.');
      (choices.querySelector<HTMLButtonElement>('button')??stopButton).focus();
    },
    active:()=>Boolean(node),
    stop,
    refresh(){if(node&&!busy&&(shownPlace||selectedLeg)&&!card.contains(document.activeElement))show(shownPlace,selectedLeg);}
  };
}
