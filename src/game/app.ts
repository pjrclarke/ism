import './game.css';
import kingsCross from '../../data/kings-cross-preview.json';
import riverside from '../../data/riverside-game.json';
import { stationSchema, type Station } from '../model';
import { current, demoLive, liveSchema, unavailable, type Live } from '../live';
import { explorationLegs } from '../explore';
import { connectionRestriction, createGame, type Game } from './engine';
import type { Entity } from './level';
import { bindings, type Action } from './input';
import { loadSettings, saveSettings } from './settings';
import { kingsCrossAccess } from '../kings-cross-access';
import { sitePath, staticSite } from '../site';

const known=[{id:kingsCross.id,name:kingsCross.name},{id:riverside.id,name:riverside.name}];
export async function loadGameStation(requested:string|null){
  if(!requested||requested===kingsCross.id)return stationSchema.parse(kingsCross);
  if(requested===riverside.id)return stationSchema.parse(riverside);
  if(staticSite)throw Error('Station unavailable.');
  const response=await fetch('/api/stations/'+encodeURIComponent(requested),{signal:AbortSignal.timeout(6000)});
  if(!response.ok)throw Error('Station unavailable.');
  const station=stationSchema.parse(await response.json());
  if(station.status!=='published')throw Error('Station unavailable.');
  return station;
}

const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit'});
const hint:Record<Action,string>={forward:'Forward',back:'Back',left:'Left',right:'Right',interact:'Interact',pause:'Pause',reset:'Reset',camera:'Change camera',precision:'Precision movement',brake:'Brake'};
const escape=(text:unknown)=>String(text??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
const keyName=(value:string)=>value.replace(/^Key|^Digit/,'').replace('Escape','Esc');
const checkbox=(id:string,title:string,value:boolean)=>'<label class="game-check"><input type="checkbox" id="'+id+'" '+(value?'checked':'')+'>'+title+'</label>';
function gameDemo(failed:boolean):Live{
  const data=demoLive(failed);
  data.assets.push({id:'east-escalator',state:'operational',message:'Travelling up · Simulated',observedAt:data.updatedAt});
  return data;
}

export function mountGame(root:HTMLElement,station:Station,embedded=false){
  const settings=loadSettings();
  const prefix=embedded?'draft-game-':'game-';
  const $=<E extends HTMLElement=HTMLElement>(id:string)=>root.querySelector<E>('#'+prefix+id)!;
  const controls=['stepFree','wheelchair','avoidStairs','avoidEscalators','avoidLifts','luggage'] as const;
  const labels=['Step-free exploration','Wheelchair-accessible exploration','Avoid stairs','Avoid escalators','Avoid lifts','Reduced mobility pace'];
  const modeLabel=station.demonstration?'Fictional level':station.status==='draft'?(station.game?.tracks?.some(track=>track.platform)?'Preview · Simulated trains':'Floor-plan preview'):'Station level';
  const entranceStarts=(station.game?.spawns??[]).filter(node=>node.endsWith('-start'));
  const sourceLink=!embedded&&station.id===kingsCross.id?new URL('../../data/pdfs/Kings-Cross-Station-Map.pdf',import.meta.url).href:undefined;
  let game:Game|undefined,feed=station.demonstration?gameDemo(false):unavailable(),failed=false,disposed=false,showing='',selected:Entity|undefined;
  let timedMessage=0,liveTimer=0,remapping:Action|undefined;
  let dismissedLift:string|undefined;
  let audio:AudioContext|undefined,followedService:string|undefined,guidedPlatform:string|undefined;
  const life=new AbortController();
  const listen={signal:life.signal};
  const nodeMap=new Map(station.nodes.map(node=>[node.id,node]));
  const floorMap=new Map(station.floors.map(floor=>[floor.id,floor]));
  let nonvisual=station.places.find(place=>place.kind==='entrance')?.node??station.nodes[0].id;
  let loading=true;
  const id=(name:string)=>prefix+name;
  root.innerHTML=`
  <main class="game-shell ${embedded?'game-embedded':''}" aria-label="Station exploration game">
    <div id="${id('world')}" class="game-world" tabindex="-1" aria-label="3D station"></div>
    <header class="game-hud" inert>
      <div class="game-station"><span class="game-logo" aria-hidden="true">◉</span><div><h1>${escape(station.name)}</h1><div class="game-location"><span id="${id('floor')}"></span>${station.architecture?.concourseCanopy?'<span id="'+id('floor-code')+'"></span>':''}<span>${modeLabel}</span>${station.architecture?.concourseCanopy?'<span id="'+id('distance')+'" title="Approximate distance rolled in the model">≈ 0 m rolled</span>':''}</div></div></div>
      <div class="game-actions"><button type="button" data-game="navigation" aria-label="Open navigation">Navigate</button><button type="button" data-game="camera" aria-label="Change camera" title="Change camera">◈</button><button type="button" data-game="pause" aria-label="Pause game"><span aria-hidden="true">Ⅱ</span> Pause</button></div>
    </header>
    <div class="game-message" id="${id('message')}" hidden></div>
    <div class="game-route-status" id="${id('route-status')}" role="status" hidden></div>
    ${entranceStarts.length>1?'<section class="game-start-picker" id="'+id('start-picker')+'" hidden aria-label="Choose a station entrance"><h2>Choose an entrance</h2>'+entranceStarts.map(node=>'<button type="button" data-start-spawn="'+escape(node)+'">'+escape(nodeMap.get(node)?.label?.replace(/^Outside /,''))+'</button>').join('')+'</section>':''}
    <section class="game-shop-preview" id="${id('shop-preview')}" aria-label="Nearby shop" hidden><strong id="${id('shop-name')}"></strong><p id="${id('shop-status')}"></p></section>
    <div id="${id('announcement')}" class="sr" role="status" aria-atomic="true"></div>
    <div class="game-zoom" aria-label="Camera zoom" inert><button data-game="zoom-in" aria-label="Zoom in">+</button><button data-game="zoom-out" aria-label="Zoom out">−</button></div>
    <div class="game-controls" inert>
      <div class="game-hints"><span><kbd id="${id('movement')}">W A S D</kbd> Move</span><span><kbd>Shift</kbd> Precision</span><span><kbd>Space</kbd> Brake</span><span><kbd id="${id('reset-key')}">R</kbd> Reset</span></div>
      <div id="${id('stick')}" class="game-joystick" aria-hidden="true"><span>✦</span></div>
      <button class="game-prompt" id="${id('prompt')}" type="button" data-game="interact" hidden><kbd id="${id('interact-key')}">E</kbd><span><span id="${id('prompt-title')}"></span><small class="game-prompt-warning" id="${id('prompt-warning')}" hidden></small></span></button>
    </div>
    <section class="game-info" id="${id('info')}" aria-label="Nearby station information" hidden>
      <div class="game-panel-heading"><h2 id="${id('info-title')}"></h2><button data-game="close-info" aria-label="Close information">×</button></div>
      <div id="${id('info-content')}"></div>
    </section>
    <div class="game-loading" id="${id('loading')}">
      <div class="game-load-card"><span class="game-load-marble" aria-hidden="true"></span><p class="game-brand">Stationway</p><h2>Loading ${escape(station.name)}</h2><p id="${id('load-status')}" role="status">Preparing the station model…</p><progress id="${id('progress')}" max="100" value="25" aria-label="Loading station"></progress>
      <button data-game="nonvisual" id="${id('fallback')}" hidden>Open accessible exploration</button></div>
    </div>
    <dialog class="game-menu" id="${id('menu')}" aria-labelledby="${id('menu-title')}"><div class="game-panel-heading"><h2 id="${id('menu-title')}">Exploration paused</h2><button data-game="resume" aria-label="Resume exploration">×</button></div>
      <div id="${id('pause-view')}">
        <div class="game-menu-actions"><button class="game-primary" data-game="resume">Resume exploration</button><button data-game="reset">Reset to safe position</button><button data-game="fullscreen">Toggle fullscreen</button></div>
        <details><summary>Accessibility and graphics</summary><div class="game-options">
          ${controls.map((key,i)=>checkbox(id(key),labels[i],settings.requirements[key])).join('')}
          ${checkbox(id('motion'),'Reduce camera motion',settings.motion)} ${checkbox(id('contrast'),'High contrast',settings.contrast)} ${checkbox(id('large'),'Larger text',settings.large)} ${checkbox(id('shopPreviews'),'Show nearby shop previews',settings.shopPreviews)}
          <label for="${id('speed')}">Movement speed</label><input id="${id('speed')}" type="range" min=".4" max="1.6" step=".1" value="${settings.speed}">
          <label for="${id('sensitivity')}">Camera sensitivity</label><input id="${id('sensitivity')}" type="range" min=".4" max="1.6" step=".1" value="${settings.sensitivity}">
          <label for="${id('quality')}">Graphics</label><select id="${id('quality')}"><option value="auto">Automatic · Balanced</option><option value="low">Low · Battery saving</option><option value="high">High · Detailed shadows</option></select>
        </div></details>
        <details><summary>Audio</summary><div class="game-options">${checkbox(id('speech'),'Spoken interaction prompts',settings.speech)}${checkbox(id('spatial'),'Directional sound near landmarks',settings.spatial)}</div></details>
        <details><summary>Controls</summary><p>Arrow keys also move the marble. Drag to look, or turn and zoom with the buttons. On a gamepad use the sticks, A to interact and Start to pause.</p>
          <div class="game-key-grid" id="${id('keys')}"></div><p id="${id('key-status')}" role="status"></p>
          <div class="game-menu-actions"><button data-game="turn-left">Turn left</button><button data-game="turn-right">Turn right</button><button data-game="reset-camera">Reset camera</button><button data-game="restore-controls">Restore controls</button></div>
        </details>
        ${station.id===kingsCross.id?'<details><summary>Station access and Passenger Assist</summary>'+kingsCrossAccess+'</details>':''}
        <details><summary>Change station</summary><div class="game-options"><label for="${id('station-select')}">Playable station</label><select id="${id('station-select')}">${known.map(item=>'<option value="'+item.id+'">'+escape(item.name)+'</option>').join('')}</select><button data-game="change">Load station</button>
          ${(station.game?.spawns?.length??0)>1?'<label for="'+id('spawn')+'">Start from a mapped location</label><select id="'+id('spawn')+'">'+station.game!.spawns!.map(node=>'<option value="'+escape(node)+'">'+escape(nodeMap.get(node)?.label)+'</option>').join('')+'</select><button data-game="spawn">Start at this location</button>':''}
        </div></details>
        <div class="game-menu-actions"><button data-game="nonvisual">Accessible non-visual exploration</button>${embedded?'':'<a href="'+sitePath('planner/?station='+encodeURIComponent(station.id))+'">Open route planner</a>'}</div>
        ${station.demonstration?'<button type="button" data-game="outage" id="'+id('outage')+'">Simulate west lift outage</button>':''}
        ${sourceLink?'<p>King’s Cross uses approximate dimensions from the station plans and architectural references. Floor connections are simulated. <a target="_blank" rel="noopener" href="'+escape(sourceLink)+'">Network Rail floor plan</a> · <a target="_blank" rel="noopener" href="https://studio.prod.goodmaps.io/web/UK/72eea9f0-c82b-4e03-83b3-45e2de9c2b2c?theme=light">GoodMaps floor directory</a></p>':''}
      </div>
      <div id="${id('nav-view')}" class="game-options" hidden>
        ${station.status==='draft'?'<p>Routes use the game model. Check the official station map and Passenger Assist for travel.</p>':''}
        <label for="${id('target')}">Destination</label><select id="${id('target')}">
          <option value="">Choose a destination</option>
          <option value="@toilets">Nearest toilets</option>
          <option value="@accessible-toilets">Nearest accessible toilet</option>
          ${station.places.map(place=>'<option value="'+escape(place.id)+'">'+escape(place.name)+'</option>').join('')}
        </select>
        <fieldset><legend>Route preferences</legend>
          ${controls.slice(0,5).map((key,i)=>checkbox(id('nav-'+key),labels[i],settings.requirements[key])).join('')}
        </fieldset>
        <div class="game-menu-actions"><button class="game-primary" data-game="guide">Show route</button>${station.status==='draft'?'':'<button data-game="assist">Assist movement</button>'}<button data-game="clear-guide">Clear route</button></div>
      </div>
      <div id="${id('text-view')}" hidden><p id="${id('text-location')}" role="status"></p><div class="game-options" id="${id('text-options')}"></div><button data-game="pause-view">Back to pause menu</button></div>
    </dialog>
  </main>`;
  const shell=root.querySelector<HTMLElement>('.game-shell')!;
  const menu=$<HTMLDialogElement>('menu'),info=$('info');
  const progress=$<HTMLProgressElement>('progress');
  const status=$('load-status'),fallback=$('fallback');
  $<HTMLSelectElement>('quality').value=settings.quality;
  const stationSelect=$<HTMLSelectElement>('station-select');
  stationSelect.value=station.id;
  const levelStatus=station.status==='draft'?'Floor-plan preview. Connections and accessibility are unverified.':'';
  function configure(){
    shell.classList.toggle('game-contrast',settings.contrast);
    shell.classList.toggle('game-large',settings.large);
    shell.classList.toggle('game-motion',settings.motion);
    for(const key of controls.slice(0,5)){
      $<HTMLInputElement>(key).checked=settings.requirements[key];
      $<HTMLInputElement>('nav-'+key).checked=settings.requirements[key];
    }
    saveSettings(settings);
    game?.refresh();
  }
  configure();
  function speak(title:string){
    if(!settings.speech||!('speechSynthesis' in window))return;
    const voice=speechSynthesis.getVoices().find(voice=>voice.localService&&voice.lang.startsWith('en'));
    if(!voice)return;
    const utterance=new SpeechSynthesisUtterance(title);utterance.voice=voice;
    speechSynthesis.cancel();speechSynthesis.speak(utterance);
  }
  function sound(entity:Entity){
    if(!settings.spatial||!audio||audio.state!=='running')return;
    const envelope=audio.createGain(),position=audio.createStereoPanner(),tone=audio.createOscillator();
    const now=audio.currentTime;
    tone.type='sine';tone.frequency.setValueAtTime(520,now);tone.frequency.exponentialRampToValueAtTime(720,now+.11);
    envelope.gain.setValueAtTime(.0001,now);envelope.gain.exponentialRampToValueAtTime(.075,now+.025);envelope.gain.exponentialRampToValueAtTime(.0001,now+.18);
    position.pan.value=game?.pan(entity)??0;
    tone.connect(envelope).connect(position).connect(audio.destination);
    tone.start();tone.stop(now+.19);
    tone.onended=()=>{tone.disconnect();envelope.disconnect();position.disconnect();};
  }
  function notify(text:string){
    clearTimeout(timedMessage);
    const message=$('message');message.textContent=text;message.hidden=false;
    $('announcement').textContent=text;
    timedMessage=window.setTimeout(()=>{message.hidden=true;},4200);
  }
  function closeInfo(){info.hidden=true;showing='';selected=undefined;}
  function updateNearby(entity?:Entity){
    const prompt=$('prompt');
    prompt.hidden=!entity;
    if(showing&&showing!==entity?.id)closeInfo();
    if(dismissedLift!==entity?.id)dismissedLift=undefined;
    const shop=$('shop-preview');
    shop.hidden=!(entity?.place?.kind==='shop'&&settings.shopPreviews&&!showing);
    if(!entity)return;
    if(!shop.hidden){
      $('shop-name').textContent=entity.title;
      $('shop-status').textContent=entity.place?.hours??'Opening hours unavailable';
    }
    $('prompt-title').textContent=entity.title;
    const warning=$('prompt-warning');
    const link=entity.link,index=entity.landing;
    const oneWay=link&&(link.edge.direction==='forward'&&index===1||link.edge.direction==='reverse'&&index===0);
    const reason=link?.disabled||(oneWay?'Opposite direction only.':'');
    warning.textContent=reason;
    warning.hidden=!reason;
    const lift=link?.lift;
    const inCabin=Boolean(lift&&lift.dock===index&&lift.aperture>.94&&!link?.disabled&&game?.inLift(entity));
    if(inCabin&&!showing&&dismissedLift!==entity.id&&!menu.open)showInfo(entity);
    if(showing===entity.id&&selected&&!info.contains(document.activeElement))showInfo(entity);
    else if(!showing){
      const announcement=entity.title+(reason?' · '+reason:' · '+keyName(settings.keys.interact)+' to inspect');
      $('announcement').textContent=announcement;speak(announcement);sound(entity);
    }
  }
  const detail=(title:string,value:string)=>'<dt>'+escape(title)+'</dt><dd>'+escape(value)+'</dd>';
  function showInfo(entity:Entity){
    selected=entity;showing=entity.id;
    $('shop-preview').hidden=true;
    $('info-title').textContent=entity.title;
    const place=entity.place,link=entity.link;
    let content='';
    if(place){
      content='<p>'+escape(place.description)+'</p>';
      if(place.logo)content='<img src="'+escape(place.logo.path)+'" alt="'+escape(place.logo.alt)+'">'+content;
      if(place.kind==='shop'){
        content+='<dl>'+detail('Opening hours',place.hours??'Unavailable')+detail('Phone',place.phone??'Unavailable')+detail('Step-free entrance',place.stepFree===null?'Unconfirmed':place.stepFree?'Yes':'No')+detail('Wheelchair access',place.wheelchair==null?'Unconfirmed':place.wheelchair?'Yes':'No')+'</dl>';
        if(place.website&&/^https:\/\//.test(place.website))content+='<a target="_blank" rel="noopener noreferrer" href="'+escape(place.website)+'">Retailer website</a>';
        else content+='<p>Website unavailable.</p>';
      }
      if(place.asset)content+='<p>'+escape(current(feed).assets.find(asset=>asset.id===place.asset)?.message??'Live availability unknown.')+'</p>';
      if(station.architecture&&!link&&['lift','stair','escalator'].includes(place.kind)){
        content+='<p>Landings are awaiting confirmation. Travel is unavailable in this preview.</p>';
      }
      if(place.kind==='platform'){
        const services=current(feed).departures.filter(service=>place.platform&&place.platform===service.platform);
        content+='<p>'+escape(current(feed).message)+'</p>';
        if(services.length)content+='<ul>'+services.map(service=>'<li><strong>'+escape(service.destination)+'</strong><br>'+escape(clock.format(Date.parse(service.scheduled)))+' scheduled · '+escape(service.cancelled?'Cancelled':service.expected?clock.format(Date.parse(service.expected))+' expected':'Expected time unavailable')+(station.status==='published'&&!service.cancelled?'<br><button type="button" data-train="'+escape(service.id)+'">Guide to this train</button>':'')+'</li>').join('')+'</ul>';
        else content+='<p>Departures unavailable.</p>';
        content+='<p>Step-free boarding: '+escape(place.boarding??'Unconfirmed')+'</p>';
      }
    }
    if(link&&entity.landing!==undefined){
      const landing=entity.landing,other=landing===0?1:0;
      const floor=floorMap.get(link.floors[other])!.name;
      const direction=link.points[other].y>link.points[landing].y?'Up to ':'Down to ';
      const blocked=connectionRestriction(link,station,settings,feed);
      const permitted=!(link.edge.direction==='forward'&&landing===1||link.edge.direction==='reverse'&&landing===0);
      const asset=current(feed).assets.find(asset=>asset.id===link.edge.asset);
      content='<p>'+escape(blocked||asset?.message||(permitted?direction+floor:'Travel in the opposite direction only.'))+'</p>';
      if(station.status==='draft'&&station.game?.previewLinks?.includes(link.edge.id)){
        content+='<p>Simulated connection. Landing positions and operating status are unconfirmed.</p>';
      }
      if(asset)content+='<p>Updated '+escape(clock.format(Date.parse(asset.observedAt)))+' · '+(station.demonstration?'Simulated':'Provider report')+'</p>';
      if(link.edge.kind==='lift'&&!blocked&&permitted){
        const lift=link.lift!;
        const busy=lift.target!==undefined||lift.phase==='arrived'||lift.phase==='opening';
        const aboard=game?.inLift(entity);
        if(busy)content+='<p>Lift '+escape(lift.phase.replaceAll('-',' '))+'.</p>';
        else if(lift.dock!==landing)content+='<button type="button" class="game-primary" data-game="lift">Call lift</button>';
        else if(aboard)content+='<button type="button" class="game-primary" data-game="lift">'+escape('Travel '+direction.toLowerCase()+floor)+'</button><p>Doors open. Select your destination or roll out onto the landing.</p>';
        else content+='<p>Doors open. Roll into the cabin to select a floor.</p>';
      }else if(!blocked&&permitted)content+='<p>'+escape(direction+floor)+'. Roll onto the connection to continue.</p>';
    }
    $('info-content').innerHTML=content;
    info.hidden=false;
  }
  function openPause(){
    game?.clearInput();closeInfo();
    if(!menu.open)menu.showModal();
  }
  function keyLabels(){
    const parent=$('keys');parent.replaceChildren();
    for(const action of Object.keys(bindings) as Action[]){
      const label=document.createElement('span');label.textContent=hint[action];
      const button=document.createElement('button');button.type='button';button.dataset.remap=action;
      button.textContent=keyName(settings.keys[action]);button.setAttribute('aria-label','Remap '+hint[action]);
      parent.append(label,button);
    }
    $('movement').textContent=['forward','left','back','right'].map(key=>keyName(settings.keys[key as Action])).join(' ');
    $('interact-key').textContent=keyName(settings.keys.interact);$('reset-key').textContent=keyName(settings.keys.reset);
  }
  keyLabels();
  function textExplore(){
    $('pause-view').hidden=true;$('text-view').hidden=false;$('menu-title').textContent='Accessible exploration';
    const node=nodeMap.get(nonvisual)!;
    const place=station.places.find(place=>place.node===node.id);
    const floor=floorMap.get(node.floor)!;
    const data=current(feed);
    const service=place?.platform?data.departures.find(service=>service.platform===place.platform&&!service.cancelled):undefined;
    const liveText=place?.platform?(service?'Next train '+service.destination+', scheduled '+clock.format(Date.parse(service.scheduled))+'.':'Departure information unavailable.'):place?.asset?data.assets.find(asset=>asset.id===place.asset)?.message??'Live availability unknown.':'';
    $('text-location').textContent=[node.label??node.id,floor.name,place?.description,place?.hours,liveText,levelStatus].filter(Boolean).join(' · ');
    const area=$('text-options');
    area.replaceChildren();
    for(const leg of explorationLegs(station,node.id,station.status==='draft')){
      const target=nodeMap.get(leg.to)!;
      const connected=node.floor!==target.floor;
      const blocked=connected||station.status==='published'?connectionRestriction({edge:leg.edge},station,settings,feed):'';
      const button=document.createElement('button');button.type='button';
      button.textContent=(target.label??target.id)+(connected?' · '+floorMap.get(target.floor)!.name:'')+(blocked?' · '+blocked:'');
      if(blocked)button.setAttribute('aria-disabled','true');
      button.addEventListener('click',()=>{if(!blocked){nonvisual=target.id;textExplore();area.querySelector('button')?.focus();}},listen);
      area.append(button);
    }
    if(!area.childElementCount)area.textContent='No connected locations were identified at this point.';
  }
  function pauseView(){
    $('pause-view').hidden=false;$('text-view').hidden=true;$('nav-view').hidden=true;$('menu-title').textContent='Exploration paused';
  }
  function gameAction(action:Action){
    if(action==='pause'){if(menu.open)menu.close();else openPause();}
    if(action==='reset'){closeInfo();game?.reset();}
    if(action==='camera')game?.camera();
    if(action==='interact'){
      const entity=game?.nearby();
      if(!entity)return;
      if(showing===entity.id){
        if(entity.link?.lift){$('info-content').querySelector<HTMLButtonElement>('button')?.focus();return;}
        closeInfo();return;
      }
      showInfo(entity);
    }
  }
  function trackService(id:string,initial=false){
    const train=current(feed).departures.find(train=>train.id===id);
    const platform=station.places.find(place=>place.kind==='platform'&&train?.platform&&place.platform===train.platform);
    if(!train||train.cancelled||!platform){
      game?.guide();
      if(guidedPlatform||initial)notify(train?.cancelled?'The selected train was cancelled.':'The selected train has no confirmed platform.');
      guidedPlatform=undefined;
      return;
    }
    if(platform.id!==guidedPlatform){
      game?.guide(platform.node);
      if(guidedPlatform)notify('Platform changed to '+platform.name+'. Directions recalculated.');
      guidedPlatform=platform.id;
    }
  }
  root.addEventListener('click',event=>{
    if(settings.spatial&&window.AudioContext){audio??=new AudioContext();if(audio.state==='suspended')void audio.resume().catch(()=>{});}
    const button=(event.target as HTMLElement).closest<HTMLButtonElement>('button');
    if(!button)return;
    if(button.dataset.startSpawn){
      game?.reset(true,button.dataset.startSpawn);
      $<HTMLElement>('start-picker').hidden=true;
      $('world').focus({preventScroll:true});
      return;
    }
    const action=button.dataset.game;
    if(button.dataset.train){
      followedService=button.dataset.train;guidedPlatform=undefined;
      trackService(followedService,true);closeInfo();return;
    }
    if(button.dataset.remap){
      remapping=button.dataset.remap as Action;
      $('key-status').textContent='Press a key for '+hint[remapping]+'. Press Escape to cancel.';
      return;
    }
    switch(action){
      case 'pause':case 'reset':case 'camera':case 'interact':gameAction(action);break;
      case 'navigation':
        openPause();$('pause-view').hidden=true;$('text-view').hidden=true;$('nav-view').hidden=false;
        $('menu-title').textContent='Navigation';$('target').focus();break;
      case 'resume':menu.close();break;
      case 'close-info':if(selected?.link?.lift)dismissedLift=selected.id;closeInfo();$('prompt').focus();break;
      case 'zoom-in':game?.zoom(-1.4);break;
      case 'zoom-out':game?.zoom(1.4);break;
      case 'turn-left':game?.look(.38);break;
      case 'turn-right':game?.look(-.38);break;
      case 'reset-camera':game?.resetCamera();break;
      case 'lift':if(selected){game?.lift(selected);showInfo(selected);}break;
      case 'nonvisual':openPause();textExplore();$('text-options').querySelector('button')?.focus();break;
      case 'pause-view':pauseView();menu.querySelector<HTMLButtonElement>('button[data-game=resume]')?.focus();break;
      case 'fullscreen':
        void (document.fullscreenElement?document.exitFullscreen():shell.requestFullscreen?.())?.catch(()=>notify('Fullscreen unavailable.'));
        break;
      case 'restore-controls':Object.assign(settings.keys,bindings);keyLabels();configure();break;
      case 'change':if(stationSelect.value)location.href=sitePath('?station='+encodeURIComponent(stationSelect.value));break;
      case 'spawn':
        nonvisual=$<HTMLSelectElement>('spawn').value;
        game?.reset(true,nonvisual);menu.close();break;
      case 'guide':case 'assist':{
        const target=$<HTMLSelectElement>('target').value;
        if(!target){$('target').focus();break;}
        const ends=station.places.filter(place=>target==='@toilets'?['toilet','accessible-toilet'].includes(place.kind):
          target==='@accessible-toilets'?place.kind==='accessible-toilet':place.id===target).map(place=>place.node);
        followedService=guidedPlatform=undefined;game?.guide(ends,undefined,action==='assist');menu.close();
        break;
      }
      case 'clear-guide':followedService=guidedPlatform=undefined;game?.guide();menu.close();break;
      case 'outage':
        failed=!failed;feed=gameDemo(failed);button.textContent=failed?'Restore west lift':'Simulate west lift outage';
        game?.refresh();notify(failed?'West lift is out of service in this simulation.':'West lift restored in this simulation.');
        break;
    }
  },listen);
  root.addEventListener('input',event=>{
    const input=event.target as HTMLInputElement;
    if(!input.id.startsWith(prefix))return;
    const field=input.id.slice(prefix.length).replace(/^nav-/,'');
    if(controls.includes(field as typeof controls[number]))settings.requirements[field as typeof controls[number]]=input.checked;
    else if(field==='motion'||field==='contrast'||field==='large'||field==='speech'||field==='spatial'||field==='shopPreviews'){
      settings[field]=input.checked;
      if(field==='spatial'&&input.checked&&window.AudioContext){audio??=new AudioContext();void audio.resume().catch(()=>{});}
    }
    else if(field==='speed'||field==='sensitivity')settings[field]=input.valueAsNumber;
    else if(field==='quality')settings.quality=input.value==='low'||input.value==='high'?input.value:'auto';
    else return;
    configure();
  },listen);
  menu.addEventListener('keydown',event=>{
    if(!remapping){
      if(settings.keys.pause!=='Escape'&&event.code===settings.keys.pause){event.preventDefault();menu.close();}
      return;
    }
    event.preventDefault();event.stopPropagation();
    const action=remapping;
    if(event.code==='Escape'||event.code==='Tab'){remapping=undefined;$('key-status').textContent='Remapping cancelled.';return;}
    if(event.code.startsWith('Arrow')||Object.values(settings.keys).includes(event.code)&&settings.keys[action]!==event.code){
      $('key-status').textContent='That key already has a control. Choose a different key.';
      return;
    }
    settings.keys[action]=event.code;remapping=undefined;
    keyLabels();configure();$('key-status').textContent=hint[action]+' is now '+keyName(event.code)+'.';
    $('keys').querySelector<HTMLButtonElement>('[data-remap='+action+']')?.focus();
  },listen);
  menu.addEventListener('close',()=>{remapping=undefined;pauseView();},listen);
  window.addEventListener('keydown',event=>{
    if(menu.open||loading)return;
    const picker=$<HTMLElement>('start-picker');
    if(picker&&[settings.keys.forward,settings.keys.back,settings.keys.left,settings.keys.right,'ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.code))picker.hidden=true;
  },listen);
  const ready=(async()=>{
    try{
      status.textContent='Building floors and collision boundaries…';progress.value=51;
      game=await createGame({station,canvas:$('world'),stick:$('stick'),settings,
        live:()=>feed,paused:()=>menu.open||loading||document.hidden,onAction:gameAction,onNear:updateNearby,
        onFloor:name=>{
          $('floor').textContent=name;
          if(station.architecture?.concourseCanopy)$('floor-code').textContent=name==='Mezzanine'?'L1':name==='Ground level'?'L0':'';
        },
        onDistance:station.architecture?.concourseCanopy?metres=>{$('distance').textContent='≈ '+metres+' m rolled';}:undefined,
        onMessage:notify,onNavigation:text=>{
          const notice=$('route-status');notice.textContent=text;notice.hidden=!text;
        }});
      if(disposed){game.dispose();return;}
      status.textContent='Preparing controls and station information…';progress.value=100;
      game.refresh();loading=false;$('loading').hidden=true;
      shell.querySelectorAll<HTMLElement>('[inert]').forEach(element=>element.inert=false);
      if(entranceStarts.length>1)$('start-picker').hidden=false;
      $('announcement').textContent=station.name+'. '+levelStatus+' Use WASD or arrow keys to move.';
    }catch(error){
      if(disposed)return;
      progress.hidden=true;fallback.hidden=false;
      status.textContent=error instanceof Error&&error.message.includes('spawn')?'The PDF draft needs a walkable area and a spawn point before play.':'3D gameplay is unavailable on this device.';
    }
  })();
  if(!staticSite&&!embedded&&!station.demonstration&&(station.status==='published'||station.id===kingsCross.id)){
    let pending=false;
    const poll=async()=>{
      if(document.hidden||disposed||pending)return;
      pending=true;
      const wasUnavailable=feed.mode==='unavailable';
      try{
        const response=await fetch('/api/stations/'+encodeURIComponent(station.id)+'/live',{signal:AbortSignal.any([life.signal,AbortSignal.timeout(5000)])});
        feed=liveSchema.parse(await response.json());
      }catch{feed=unavailable();}finally{pending=false;}
      if(!disposed&&(!wasUnavailable||feed.mode!=='unavailable')){
        game?.refresh();
        if(followedService)trackService(followedService);
        if(selected&&!info.contains(document.activeElement))showInfo(selected);
      }
    };
    document.addEventListener('visibilitychange',poll,listen);
    void poll();liveTimer=window.setInterval(poll,30_000);
  }else if(station.demonstration){
    liveTimer=window.setInterval(()=>{
      if(document.hidden)return;
      const stamp=new Date().toISOString();
      feed={...feed,updatedAt:stamp,expiresAt:new Date(Date.now()+120_000).toISOString(),assets:feed.assets.map(asset=>({...asset,observedAt:stamp}))};
      game?.refresh();
    },45_000);
  }
  if(!staticSite&&!embedded)void fetch('/api/stations',{signal:AbortSignal.timeout(4000)}).then(response=>response.json()).then(items=>{
    if(disposed||!Array.isArray(items))return;
    for(const item of items)if(typeof item?.id==='string'&&typeof item?.name==='string'&&!known.some(known=>known.id===item.id))
      stationSelect.append(new Option(item.name,item.id));
    stationSelect.value=station.id;
  }).catch(()=>{});
  return {ready,dispose(){disposed=true;game?.dispose();life.abort();void audio?.close();window.clearInterval(liveTimer);window.clearTimeout(timedMessage);if(menu.open)menu.close();}};
}
