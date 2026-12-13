import './style.css';
import fixture from '../data/riverside.json';
import kingsCross from '../data/kings-cross-preview.json';
import { stationSchema, type Place, type Station } from './model';
import { alternatives, defaults, type Route } from './routing';
import { current, demoLive, liveSchema, unavailable } from './live';
import { kingsCrossAccess } from './kings-cross-access';
import type { Scene } from './scene';
import { mountAdmin } from './admin';
import { setupExplorer } from './explore';
import { pageRoute, sitePath, staticSite } from './site';

const root = document.querySelector<HTMLElement>('#app')!;

function escape(value:unknown) {
  return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
}
const icons:Record<string,string>={entrance:'↪',exit:'↗',platform:'▤',shop:'☕',lift:'↕',stair:'▟',escalator:'⇗',ramp:'↗','accessible-toilet':'♿',toilet:'WC',assistance:'i','ticket-office':'▣',taxi:'◆',seating:'▰'};
const time=(value:string)=>new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'}).format(new Date(value));
async function mount() {
  const requested=new URLSearchParams(location.search).get('station');
  const preview=!requested||requested===kingsCross.id;
  let station:Station=stationSchema.parse(preview?kingsCross:fixture);
  if(requested&&!preview&&requested!==fixture.id){
    root.textContent='Loading station map and checking route data…';
    try {
      if(staticSite)throw Error();
      const id=requested;
      const response=await fetch('/api/stations/'+encodeURIComponent(id));
      station=stationSchema.parse(await response.json());
      if(station.status!=='published') throw Error();
    } catch {
      root.innerHTML='<main class="admin"><h1>Station unavailable</h1><p>The station map could not be loaded.</p><a href="'+sitePath('?station=riverside-demo')+'">Open the demonstration station</a></main>';
      return;
    }
  }
  const nodes=new Map(station.nodes.map(node=>[node.id,node]));
  const places=new Map(station.places.map(place=>[place.id,place]));
  const floorName=(id:string)=>station.floors.find(floor=>floor.id===id)?.name??id;
  const placeFloor=(place:Place)=>floorName(nodes.get(place.node)!.floor);
  let prefs={...defaults}, high=false, proximity=true;
  let motion=matchMedia('(prefers-reduced-motion: reduce)').matches;
  try {
    const stored=JSON.parse(localStorage.getItem('stationway-preferences')??'{}');
    for(const key of Object.keys(defaults) as (keyof typeof defaults)[]) if(typeof stored[key]==='boolean') prefs[key]=stored[key];
    high=stored.high===true;
    motion=motion||stored.motion===true;
    proximity=stored.proximity!==false;
  } catch { /* Storage is optional. */ }
  let live=station.demonstration?demoLive():unavailable(), failed=false;
  let start=station.places.find(place=>place.kind==='entrance')?.id??station.places[0]?.id??'';
  let destination=station.places.find(place=>place.kind==='platform')?.id??'';
  let selected=destination, followedService:string|undefined, selectedFloor='', view='3d', expanded=true;
  let routes:Route[]=[], activeIndex=0, routeActive=Boolean(station.demonstration&&start&&destination);
  let scene:Scene|undefined;
  let filter='';
  const rendered=new WeakMap<HTMLElement,string>();
  function updateRegion(element:HTMLElement,content:string){
    if(rendered.get(element)===content)return;
    const focused=document.activeElement;
    if(focused instanceof HTMLElement&&element.contains(focused)){
      focused.addEventListener('focusout',()=>updateRegion(element,content),{once:true});
      return;
    }
    element.innerHTML=content;
    rendered.set(element,content);
  }
  const option=(place:Place)=>'<option value="'+escape(place.id)+'">'+escape(place.name)+'</option>';
  const badge=preview?'PDF map preview':station.demonstration?'Demonstration station':'Published station map';
  root.innerHTML=`
    <a href="#planner" class="skip">Skip to route planner</a>
    <header class="top"><a href="${sitePath()}" class="brand"><span class="mark" aria-hidden="true">⇄</span> station<span>way</span></a><div class="top-links"><a href="#assistance">Passenger Assistance</a><button id="prefs-open"><span aria-hidden="true">☷</span> Accessibility</button></div></header>
    <main class="shell">
      <section class="station-head"><div><p class="eyebrow">STATION NAVIGATION</p><h1>${escape(station.name)}</h1><p class="subtitle">${preview?'Roll through the ground level and mezzanine in this interactive map preview.':'Explore the station and plan an accessible route.'}</p></div><span class="demo"><span aria-hidden="true">◆</span> ${badge}</span></section>
      <div class="layout">
        <aside id="planner" class="sidebar" tabindex="-1">
          <section class="panel plan"><h2>${preview?'Explore the station':'Plan a route'}</h2>
            <form id="route-form"><label for="start">Starting point</label><div class="select-wrap start"><select id="start">${station.places.map(option).join('')}</select></div>
            <div ${preview?'hidden':''}>
            <label for="destination">Destination</label><div class="select-wrap end"><select id="destination">${station.places.map(option).join('')}</select></div>
            <button class="primary" type="submit">Find route <span aria-hidden="true">→</span></button></div></form>
            <button class="${preview?'primary':'quiet'} explore-start" type="button" id="explore-start" disabled>Explore with the ball <span aria-hidden="true">●</span></button>
            ${preview?'<p class="source-caption">Selected public areas traced from the May 2025 floor plan. Routes, accessibility and live equipment status need confirmation.</p>':''}
            <button class="quiet profile" id="profile"><span aria-hidden="true">♿</span> <span id="profile-text"></span> <span aria-hidden="true">›</span></button>
          </section>
          <p id="route-notice" class="route-notice" hidden></p>
          <section class="panel results" id="results" aria-label="Route details" tabindex="-1"></section>
        </aside>
        <section class="panel map-card" aria-label="Station map">
          <div class="map-header"><div><h2>Station map</h2><p id="feed-text"></p></div><div class="segmented" role="group" aria-label="Map view"><button data-view="3d">3D</button><button data-view="2d">2D</button><button data-view="list">List</button></div></div>
          <div id="stage" class="stage">
            <div class="floor-picker"><label for="floor">Level</label><select id="floor"><option value="">All levels</option>${station.floors.map(f=>'<option value="'+escape(f.id)+'">'+escape(f.name)+'</option>').join('')}</select></div>
            <div id="scene" class="scene"><p id="map-loading" role="status">Preparing station map…</p></div>
            <canvas id="flat" aria-hidden="true" hidden></canvas>
            <div id="map-controls" class="map-controls" role="group" aria-label="Camera controls">
              <button data-camera="in" aria-label="Zoom in">+</button><button data-camera="out" aria-label="Zoom out">−</button>
              <button data-camera="rotate" aria-label="Rotate map">↻</button><button data-camera="reset" aria-label="Fit station to viewport">⌖</button>
              <button id="more-camera" aria-label="More camera controls" aria-expanded="false">⋯</button>
              <div id="extra-camera" hidden><button data-camera="left" aria-label="Pan left">←</button><button data-camera="right" aria-label="Pan right">→</button><button data-camera="up" aria-label="Pan up">↑</button><button data-camera="down" aria-label="Pan down">↓</button><button data-camera="expand" aria-label="Expand or collapse levels">⇅</button><button data-camera="fullscreen" aria-label="Toggle fullscreen">⛶</button></div>
            </div>
            <div class="map-note" id="map-note"></div><div id="proximity"></div>
            <section id="explore-card" class="explore-card" aria-label="Nearby location" hidden><h3></h3><p data-explore-text></p><div class="explore-choices" data-explore-actions></div></section>
          </div>
          <section id="explore-controls" class="explore-controls" aria-label="Ball movement" hidden>
            <div class="explore-top"><div><strong>Preview position</strong><p data-explore-location></p></div><button type="button" data-explore-stop>Stop exploring</button></div>
            <strong>Move towards</strong><div class="explore-choices" data-explore-choices></div>
          </section>
          <div class="legend"><span><i class="line route-line"></i> Selected route</span><span><i class="line"></i> Walkway</span><span><i class="lift-key" aria-hidden="true">↕</i> Lift</span><span><i class="stair-key" aria-hidden="true">▟</i> Stairs</span></div>
          <div class="directory"><label for="search">Search destinations</label><input id="search" type="search" placeholder="Platform, facility or shop"><ul id="places" class="place-list"></ul></div>
        </section>
      </div>
      <div class="lower">
        <section class="panel" id="place-info" aria-label="Destination information"></section>
        <section class="panel" id="live-panel" aria-label="Lift status and departures"></section>
        <section class="panel" id="assistance"><h2>Passenger Assistance</h2><p>${escape(station.assistance.description)}</p>${station.crs==='KGX'?kingsCrossAccess:station.assistance.phone?'<p>'+escape(station.assistance.phone)+'</p>':''}</section>
      </div>
    </main>
    <footer><span>Stationway</span><a href="${sitePath()}">King’s Cross preview</a><a href="${sitePath('?station=riverside-demo')}">Demonstration station</a><form id="station-form"><label for="station-search">Find a station</label><input id="station-search" list="station-options" placeholder="Station name or CRS"><datalist id="station-options"></datalist><button>Open</button></form>${staticSite?'':'<a href="'+sitePath('admin')+'">Station administration</a>'}</footer>
    <details id="mobile-route" class="mobile-route" hidden><summary id="mobile-summary">Current route</summary><p id="mobile-route-info"></p><a id="show-directions" href="#results">Go to route directions</a></details>
    <p id="announce" class="sr" role="status" aria-atomic="true"></p>
    <dialog id="preferences" aria-labelledby="prefs-title"><form method="dialog"><div class="dialog-title"><h2 id="prefs-title">Accessibility preferences</h2><button aria-label="Close preferences">×</button></div></form>
      <fieldset><legend>Route requirements</legend>
      ${([['wheelchair','Wheelchair suitable'],['stepFree','Step-free access'],['luggage','Step-free with a pushchair or heavy luggage'],['avoidStairs','Avoid stairs'],['avoidEscalators','Avoid escalators'],['avoidLifts','Avoid lifts'],['ticket','Allow routes through ticket barriers']] as const).map(([key,label])=>checkbox(key,label,prefs[key])).join('')}</fieldset>
      <fieldset><legend>Route preferences</legend>${([['shorter','Shorter walking distance'],['fewerLevels','Fewer level changes'],['simple','Fewer turns']] as const).map(([key,label])=>checkbox(key,label,prefs[key])).join('')}</fieldset>
      <fieldset><legend>Display and preview</legend>${checkbox('high','High contrast',high)}${checkbox('motion','Reduce motion',motion)}${checkbox('proximity','Show nearby shops while the ball is moving',proximity)}</fieldset>
      <form method="dialog"><button class="primary">Done</button></form>
    </dialog>`;
  const $=<E extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as E;
  const stage=$('stage'), map=$('scene'), flat=$<HTMLCanvasElement>('flat');
  const startInput=$<HTMLSelectElement>('start'), destinationInput=$<HTMLSelectElement>('destination');
  startInput.value=start;destinationInput.value=destination;
  const announce=(message:string)=>{$('announce').textContent=message;};
  const explorer=setupExplorer({
    station,preview,controls:$('explore-controls'),card:$('explore-card'),
    scene:()=>scene,live:()=>live,preferences:()=>prefs,proximity:()=>proximity,
    initialNode:()=>places.get(startInput.value)?.node??station.nodes[0].id,
    showAll:()=>{selectedFloor='';$<HTMLSelectElement>('floor').value='';scene?.floor('');renderDirectory();},
    select:id=>selectPlace(id,true),announce,
    changed:active=>{
      $('explore-start').hidden=active;
      $('proximity').replaceChildren();
      if(active)scene?.route(undefined);
      else{scene?.route(routes[activeIndex]);if(view==='3d')$('explore-start').focus();}
    }
  });
  function notify(message:string){
    const notice=$('route-notice');
    notice.textContent=message;
    notice.hidden=!message;
    if(message)announce(message);
  }
  const active=()=>routes[activeIndex];
  function checkbox(key:string,label:string,value:boolean){return '<label class="check"><input id="pref-'+key+'" type="checkbox" '+(value?'checked':'')+'>'+label+'</label>';}
  function persist(){
    document.documentElement.classList.toggle('high',high);
    scene?.reduce(motion);
    try {localStorage.setItem('stationway-preferences',JSON.stringify({...prefs,high,motion,proximity}));} catch { /* Storage is optional. */ }
  }
  function selectPlace(id:string,focus=false){
    if(!places.has(id)) return;
    selected=id;
    renderPlace();
    if(focus) $('place-heading').focus();
  }
  function renderPlace(preserveFocus=false){
    const place=places.get(selected);
    if(!place){$('place-info').innerHTML='<h2>Destination information</h2><p>Select a destination to see details.</p>';return;}
    const services=current(live).departures.filter(service=>place.kind==='platform'&&service.platform===place.platform);
    const content=`<h2 id="place-heading" tabindex="-1">${escape(place.name)}</h2><p>${escape(placeFloor(place))}</p><p>${escape(place.description)}</p>
      <p>Step-free entrance: ${place.stepFree===null?'Information unavailable':place.stepFree?'Yes':'No'} · ${escape(place.source.verification)}</p>
      ${place.kind==='platform'?'<p>Step-free boarding: '+escape(place.boarding??'Information unavailable')+'</p>':''}
      ${place.kind==='shop'?'<dl><dt>Category</dt><dd>'+escape(place.category??'Unavailable')+'</dd><dt>Opening hours</dt><dd>'+escape(place.hours??'Unavailable')+'</dd><dt>Opening status</dt><dd>Unavailable</dd><dt>Phone</dt><dd>'+escape(place.phone??'Unavailable')+'</dd></dl>':''}
      ${place.logo?'<img class="logo" src="'+escape(place.logo.path)+'" alt="'+escape(place.logo.alt)+'">':''}
      ${place.website&&/^https:\/\//i.test(place.website)?'<p><a href="'+escape(place.website)+'">Visit website</a></p>':''}
      ${place.asset?'<p>'+escape(current(live).assets.find(asset=>asset.id===place.asset)?.message??'Live availability unknown.')+'</p>':''}
      ${preview?'':'<button class="primary" data-navigate="'+escape(place.id)+'">Navigate here</button>'}
      ${services.length?'<h3>Upcoming departures</h3>'+serviceList(services):''}`;
    if(preserveFocus)updateRegion($('place-info'),content);
    else{$('place-info').innerHTML=content;rendered.set($('place-info'),content);}
  }
  function serviceList(services:typeof live.departures){
    return '<ul class="service-list">'+services.map(service=>'<li><strong>'+escape(time(service.scheduled))+' · '+escape(service.destination)+'</strong><span>'+escape(service.operator)+' · '+(service.platform?'Platform '+escape(service.platform):'Platform unconfirmed')+'</span><span>'+escape(service.cancelled?'Cancelled':service.expected?'Expected '+time(service.expected):'Expected time unavailable')+'</span>'+(service.message?'<span>'+escape(service.message)+'</span>':'')+(!preview&&!service.cancelled&&service.platform?'<button data-service="'+escape(service.id)+'">Route to train</button>':'')+'</li>').join('')+'</ul>';
  }
  function renderLive(preserveFocus=false){
    const feed=current(live);
    scene?.live(feed);
    $('feed-text').textContent=feed.message;
    const content='<h2>Station information</h2><p>'+escape(feed.message)+(feed.mode!=='unavailable'?' · Updated '+time(feed.updatedAt):'')+'</p><h3>Lift status</h3><ul>'+station.assets.filter(asset=>asset.kind==='lift').map(asset=>{
      const status=feed.assets.find(item=>item.id===asset.id);
      return '<li>'+escape(asset.name)+' — '+escape(status?.message??'Live information unavailable')+'</li>';
    }).join('')+'</ul><h3>Departures</h3>'+(feed.departures.length?serviceList(feed.departures):'<p>Departure information unavailable.</p>')+(station.demonstration?'<button id="simulate">'+(failed?'Restore west lift':'Simulate west lift outage')+'</button>':'');
    if(preserveFocus)updateRegion($('live-panel'),content);
    else{$('live-panel').innerHTML=content;rendered.set($('live-panel'),content);}
  }
  function renderDirectory(){
    const list=station.places.filter(p=>(!selectedFloor||nodes.get(p.node)!.floor===selectedFloor)&&[p.name,p.kind,placeFloor(p)].join(' ').toLowerCase().includes(filter));
    $('places').innerHTML=list.length?list.map(p=>'<li><button data-place="'+escape(p.id)+'"><span aria-hidden="true">'+escape(icons[p.kind]??'•')+'</span><strong>'+escape(p.name)+'</strong><small>'+escape(placeFloor(p))+'</small></button></li>').join(''):'<li>No matching destinations.</li>';
  }
  function renderRoute(){
    const route=active();
    $('mobile-route').hidden=!route;
    $('profile-text').textContent=prefs.wheelchair?'Wheelchair suitable':(prefs.stepFree||prefs.luggage)?'Step-free routing':'Route preferences';
    if(!route){
      $('results').innerHTML=preview?'<h2>Using the preview</h2><p>Choose a starting point, then use the movement buttons to roll to the next location. Stop at a shop or connection to see its information.</p><p><a target="_blank" rel="noopener" href="'+escape(new URL('../data/pdfs/Kings-Cross-Station-Map.pdf',import.meta.url).href)+'">Open the source PDF</a></p>':routeActive?'<h2>No suitable route</h2><p>A verified route meeting your requirements is unavailable. Lift status or route access may be unknown.</p><a href="#assistance">Passenger Assistance</a>':'<h2>Route details</h2><p>Choose a starting point and destination to plan a route.</p>';
    } else {
      const minutes=route.seconds===null?'Unavailable':route.seconds===0?'0 min':Math.ceil(route.seconds/60)+' min';
      const routeLabel=prefs.wheelchair?'Wheelchair suitable':(prefs.stepFree||prefs.luggage)?'Step-free route':'Selected route';
      $('mobile-summary').textContent=places.get(destination)?.name??'Current route';
      $('mobile-route-info').textContent=routeLabel+' · '+minutes+' estimated · '+route.levels+' level '+(route.levels===1?'change':'changes');
      $('results').innerHTML=`<p class="route-tag"><span aria-hidden="true">✓</span> ${routeLabel}</p>
      <h2>${escape(places.get(destination)?.name??'Route')}</h2><p class="from">From ${escape(places.get(start)?.name)}</p>
      <div class="metrics"><div><strong>${minutes}</strong><small>Estimated time</small></div><div><strong>${route.metres===null?'Unknown':route.metres+' m'}</strong><small>Route distance</small></div></div>
      <p class="changes">${route.levels} level ${route.levels===1?'change':'changes'} · ${route.lifts.length} ${route.lifts.length===1?'lift':'lifts'}</p>
      ${routes.length>1?'<label for="alternative">Route option</label><select id="alternative"><option value="0">Recommended</option><option value="1">Alternative</option></select>':''}
      ${!motion&&view==='3d'&&scene&&route.legs.length?'<div class="playback"><button class="primary" data-preview="play"><span aria-hidden="true">▶</span> Play route preview</button><button data-preview="pause" aria-label="Pause route preview">Ⅱ</button><button data-preview="restart" aria-label="Restart route preview">↺</button></div><label class="check"><input id="follow" type="checkbox"> Follow preview marker</label>':''}
      <details open><summary>Step-by-step directions</summary><ol>${route.legs.map((leg,i)=>{
        const target=nodes.get(leg.to)!;
        const label=target.label??floorName(target.floor);
        const previous=route.legs[i-1];
        const junction=nodes.get(leg.from)!;
        const prior=previous&&nodes.get(previous.from);
        const cross=prior&&prior.floor===junction.floor&&target.floor===junction.floor?(junction.x-prior.x)*(target.z-junction.z)-(junction.z-prior.z)*(target.x-junction.x):0;
        const walk=Math.abs(cross)>.01?(cross>0?'Turn right towards ':'Turn left towards '):'Continue to ';
        const action=leg.edge.kind==='lift'?'Take '+(station.assets.find(asset=>asset.id===leg.edge.asset)?.name??'the lift')+' to ':leg.edge.kind==='stair'?'Take the stairs to ':leg.edge.kind==='escalator'?'Take the escalator to ':leg.edge.kind==='ramp'?'Follow the ramp to ':walk;
        return '<li>'+escape(action+label)+'</li>';
      }).join('')||'<li>You selected the same start and destination.</li>'}</ol></details>`;
      if(routes.length>1) $<HTMLSelectElement>('alternative').value=String(activeIndex);
    }
    if(!explorer.active())scene?.route(route);
    drawFlat();
  }
  const routeKey=(route:Route|undefined)=>route?.legs.map(leg=>leg.edge.id).join(',');
  function recalculate(message?:string, preserve=false) {
    const from=places.get(start),to=places.get(destination);
    const eligible=(place:Place|undefined)=>place?.source.verification==='verified'&&
      (!(prefs.stepFree||prefs.wheelchair||prefs.luggage)||place.stepFree===true)&&(!prefs.wheelchair||place.wheelchair===true);
    const next=routeActive&&from&&to&&eligible(from)&&eligible(to)?alternatives(station,from.node,to.node,prefs,live):[];
    if(preserve&&next.length===routes.length&&next.every((candidate,i)=>routeKey(candidate)===routeKey(routes[i])))return;
    const selected=preserve?next.findIndex(candidate=>routeKey(candidate)===routeKey(active())):-1;
    routes=next;
    activeIndex=Math.max(0,selected);
    renderRoute();
    if(message) announce(message+(routes.length?' Route updated.':' No suitable route is available.'));
  }
  function useDestination(id:string, keepService=false){
    if(!places.has(id)) return;
    if(!keepService) followedService=undefined;
    notify('');
    start=startInput.value;destination=id;destinationInput.value=id;selected=id;routeActive=true;
    renderPlace();
    recalculate('Route to '+places.get(id)!.name+'.');
  }
  function setView(value:string){
    view=value;
    if(value!=='3d')explorer.stop();
    $<HTMLButtonElement>('explore-start').disabled=value!=='3d'||!scene;
    stage.classList.toggle('list-view',value==='list');
    map.hidden=value!=='3d';
    flat.hidden=value!=='2d';
    $('map-controls').hidden=value!=='3d';
    $('map-note').hidden=value==='list';
    $('map-note').textContent=preview?'Traced from May 2025 PDF · Preview only':station.demonstration?'Fictional layout · Route preview only':'Schematic layout · Route preview only';
    root.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.view===value)));
    if(value!=='3d') scene?.pause();
    drawFlat();renderRoute();
  }
  const resize=new ResizeObserver(drawFlat);
  resize.observe(stage);
  function drawFlat(){
    if(view!=='2d') return;
    const ctx=flat.getContext('2d');
    if(!ctx) return;
    const w=stage.clientWidth||1,h=stage.clientHeight||1;
    const ratio=Math.min(devicePixelRatio,2);
    flat.width=w*ratio;flat.height=h*ratio;
    ctx.scale(ratio,ratio);
    const shown=station.floors.filter(f=>!selectedFloor||f.id===selectedFloor);
    const ordered=shown.length?shown:station.floors;
    const grid=w>500?2:1;
    const cols=Math.min(grid,ordered.length),rows=Math.ceil(ordered.length/cols);
    const blockW=w/cols,blockH=Math.max(1,(h-110)/rows);
    for(const [i,floor] of ordered.entries()){
      const list=station.nodes.filter(n=>n.floor===floor.id);
      const points=[...floor.walkable.flat(),...list.map(n=>[n.x,n.z])];
      const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]);
      const x0=Math.min(0,...xs),z0=Math.min(0,...zs);
      const scale=Math.min((blockW-36)/Math.max(1,Math.max(0,...xs)-x0),(blockH-40)/Math.max(1,Math.max(0,...zs)-z0));
      const ox=18+(i%cols)*blockW,oy=85+Math.floor(i/cols)*blockH;
      const project=(x:number,z:number)=>[ox+(x-x0)*scale,oy+(z-z0)*scale] as const;
      ctx.font='600 13px system-ui';ctx.fillStyle='#16394c';ctx.fillText(floor.name,ox,oy-12);
      for(const [areas,color] of [[floor.walkable,'#c9dfe8'],[floor.restricted,'#b96875']] as const){
        for(const area of areas){ctx.beginPath();area.forEach(([x,z],index)=>{const p=project(x,z);if(index)ctx.lineTo(...p);else ctx.moveTo(...p);});ctx.closePath();ctx.fillStyle=color;ctx.fill();}
      }
      const activeEdges=new Set(active()?.legs.map(leg=>leg.edge.id));
      for(const edge of station.edges){
        const a=nodes.get(edge.from)!,b=nodes.get(edge.to)!;
        if(a.floor!==floor.id||b.floor!==floor.id)continue;
        ctx.strokeStyle=activeEdges.has(edge.id)?'#006456':'#55768d';
        ctx.lineWidth=activeEdges.has(edge.id)?6:3;
        ctx.lineCap='round';
        ctx.beginPath();ctx.moveTo(...project(a.x,a.z));ctx.lineTo(...project(b.x,b.z));ctx.stroke();
        if(activeEdges.has(edge.id)){ctx.setLineDash([3,5]);ctx.strokeStyle='#fff0a1';ctx.lineWidth=2;ctx.stroke();ctx.setLineDash([]);}
      }
      for(const p of station.places){const n=nodes.get(p.node)!;if(n.floor!==floor.id)continue;const [x,y]=project(n.x,n.z);ctx.fillStyle='#16394c';ctx.fillRect(x-3,y-3,6,6);ctx.font='600 11px system-ui';ctx.fillText(p.kind==='platform'?'P'+p.platform:p.name,x+5,y-5);}
    }
  }
  function updateLive(next:typeof live){
    const old=routeKey(active());
    live=next;
    let notice='';
    if(followedService){
      const service=current(live).departures.find(item=>item.id===followedService);
      const place=station.places.find(p=>p.kind==='platform'&&p.platform===service?.platform);
      if(!service||service.cancelled||!place){
        routeActive=false;
        notice=service?.cancelled?'The selected service was cancelled.':'The selected platform is unconfirmed.';
      } else {
        routeActive=true;
        if(destination!==place.id){destination=place.id;destinationInput.value=place.id;selected=place.id;notice='Platform changed to '+place.name+'.';}
      }
    }
    renderLive(!station.demonstration);renderPlace(true);recalculate(undefined,true);explorer.refresh();
    if(old!==routeKey(active()) && !notice) notice=active()?'Station information changed. Your route has been updated.':'Your route is unavailable. Contact Passenger Assistance.';
    const service=current(live).departures.find(item=>item.id===followedService);
    const seconds=active()?.seconds;
    if(service&&seconds!=null&&(Date.parse(service.expected??service.scheduled)-Date.now())/1000<=seconds) notice+=' You may have insufficient time to reach the platform.';
    if(notice)notify(notice);
  }
  $('route-form').addEventListener('submit',event=>{event.preventDefault();if(!preview)useDestination(destinationInput.value);});
  $('explore-start').addEventListener('click',()=>explorer.start());
  $('show-directions').addEventListener('click',()=>{
    $<HTMLDetailsElement>('mobile-route').open=false;
    $('results').focus();
  });
  for(const id of ['profile','prefs-open']) $(id).addEventListener('click',()=>$<HTMLDialogElement>('preferences').showModal());
  $('preferences').addEventListener('change',event=>{
    const input=event.target as HTMLInputElement;
    const key=input.id.replace('pref-','');
    if(key==='high') high=input.checked;
    else if(key==='motion') motion=input.checked;
    else if(key==='proximity'){proximity=input.checked;if(!proximity)$('proximity').replaceChildren();}
    else if(Object.hasOwn(defaults,key)) prefs[key as keyof typeof defaults]=input.checked;
    persist();recalculate();explorer.refresh();
  });
  $('floor').addEventListener('change',event=>{explorer.stop();selectedFloor=(event.target as HTMLSelectElement).value;scene?.floor(selectedFloor);renderDirectory();drawFlat();});
  $('search').addEventListener('input',event=>{filter=(event.target as HTMLInputElement).value.trim().toLowerCase();renderDirectory();});
  $('results').addEventListener('change',event=>{
    const input=event.target as HTMLInputElement;
    if(input.id==='alternative'){activeIndex=Number(input.value);scene?.route(active());drawFlat();announce('Route option changed.');renderRoute();$('alternative').focus();}
    if(input.id==='follow')scene?.follow(input.checked);
  });
  map.addEventListener('shopnearby',event=>{
    const id=(event as CustomEvent<string|undefined>).detail;
    $('proximity').innerHTML=id&&proximity?'<button data-place="'+escape(id)+'">Nearby · '+escape(places.get(id)?.name)+'</button>':'';
  });
  root.addEventListener('click',event=>{
    const button=(event.target as HTMLElement).closest('button');
    if(!button)return;
    const {place,navigate,service,view:mode,camera,preview}=button.dataset;
    if(place)selectPlace(place,true);
    if(navigate)useDestination(navigate);
    if(service){
      const train=current(live).departures.find(item=>item.id===service&&!item.cancelled&&item.platform);
      const target=station.places.find(p=>p.kind==='platform'&&p.platform===train?.platform);
      if(train&&target){followedService=train.id;useDestination(target.id,true);const seconds=active()?.seconds;if(seconds!=null&&Date.parse(train.expected??train.scheduled)-Date.now()<=seconds*1000)notify('You may have insufficient time to reach the platform.');}
    }
    if(mode)setView(mode);
    if(button.id==='simulate'){failed=!failed;updateLive(demoLive(failed));$('simulate').focus();}
    if(button.id==='more-camera'){const extra=$('extra-camera');extra.hidden=!extra.hidden;button.setAttribute('aria-expanded',String(!extra.hidden));}
    if(preview==='play'){explorer.stop();scene?.play();}
    if(preview==='pause')scene?.pause();
    if(preview==='restart')scene?.restart();
    if(!camera)return;
    switch(camera){
      case 'in':scene?.zoom(1.2);break;
      case 'out':scene?.zoom(1/1.2);break;
      case 'rotate':scene?.rotate(Math.PI/8);break;
      case 'reset':scene?.reset();break;
      case 'left':scene?.pan(-2,0);break;
      case 'right':scene?.pan(2,0);break;
      case 'up':scene?.pan(0,2);break;
      case 'down':scene?.pan(0,-2);break;
      case 'expand':expanded=!expanded;scene?.expand(expanded);break;
      case 'fullscreen':void (document.fullscreenElement?document.exitFullscreen():stage.requestFullscreen?.())?.catch(()=>announce('Fullscreen unavailable.'));break;
    }
  });
  let catalogue=[{id:kingsCross.id,name:kingsCross.name,crs:kingsCross.crs as string|null},{id:fixture.id,name:fixture.name,crs:null as string|null}];
  $('station-options').innerHTML=catalogue.map(item=>'<option value="'+escape(item.name)+'"></option>').join('');
  if(!staticSite)void fetch('/api/stations').then(response=>response.json()).then(items=>{
    if(!Array.isArray(items))return;
    catalogue=[...catalogue,...items.filter(item=>item&&typeof item.id==='string'&&typeof item.name==='string')];
    $('station-options').innerHTML=catalogue.map(item=>'<option value="'+escape(item.name)+'"></option>').join('');
  }).catch(()=>{});
  $('station-form').addEventListener('submit',event=>{
    event.preventDefault();
    const query=$<HTMLInputElement>('station-search').value.trim().toLowerCase();
    const match=catalogue.find(item=>item.id.toLowerCase()===query||item.name.toLowerCase()===query||item.crs?.toLowerCase()===query);
    if(match)location.href=sitePath('planner/'+(match.id===kingsCross.id?'':'?station='+encodeURIComponent(match.id)));
    else announce('No matching published station.');
  });
  persist();renderLive();renderPlace();renderDirectory();recalculate();setView(view);
  try {
    const {createScene}=await import('./scene');
    scene=createScene(map,station,id=>selectPlace(id,true));
    map.querySelector('#map-loading')?.remove();
    scene.floor(selectedFloor);persist();renderLive();renderRoute();
    $<HTMLButtonElement>('explore-start').disabled=view!=='3d';
    map.querySelector('canvas')?.addEventListener('webglcontextlost',()=>{setView('2d');announce('3D unavailable. Showing 2D map.');});
  } catch {
    const button=root.querySelector<HTMLButtonElement>('[data-view="3d"]');
    if(button)button.disabled=true;
    if(view==='3d')setView('2d');
    announce('3D unavailable. Showing 2D map.');
  } finally {$('map-loading')?.remove();}
  if(!staticSite&&!station.demonstration&&(!preview||station.crs==='KGX')){
    let pending=false;
    async function poll(){
      if(document.hidden||pending)return;
      pending=true;
      try{
        const response=await fetch('/api/stations/'+encodeURIComponent(station.id)+'/live',{signal:AbortSignal.timeout(5000)});
        updateLive(liveSchema.parse(await response.json()));
      }catch{updateLive(unavailable());}finally{pending=false;}
    }
    document.addEventListener('visibilitychange',poll);
    void poll();setInterval(poll,30_000);
  }
}

if(pageRoute==='admin'){
  if(staticSite)root.innerHTML='<main class="admin"><h1>Station administration</h1><p>Station administration requires the Stationway server.</p><a href="'+sitePath()+'">Open King’s Cross</a></main>';
  else mountAdmin(root);
}else if(pageRoute==='planner')void mount();
else {
  root.innerHTML='<main class="admin" role="status"><h1>Loading Stationway</h1><p>Loading station data…</p></main>';
  void import('./game/app').then(async({loadGameStation,mountGame})=>{
    const station=await loadGameStation(new URLSearchParams(location.search).get('station'));
    mountGame(root,station);
  }).catch(()=>{
    root.innerHTML='<main class="admin"><h1>Station unavailable</h1><p>The station level could not be loaded.</p><a href="'+sitePath()+'">Open King’s Cross</a> · <a href="'+sitePath('planner/')+'">Open accessible station planner</a></main>';
  });
}
