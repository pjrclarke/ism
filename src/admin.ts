import { components, placeKind, stationSchema, type Station } from './model';
import { route, defaults } from './routing';
import { unavailable } from './live';
import type { Scene } from './scene';

type Report={warnings:string[],findings:{page:number,label:string,kind:string,method:string}[],pages:{number:number,width:number,height:number,rotation:number,format:string,scale:number,vectorBounds:number[][],vectorPolygons?:number[][][],rasterPolygons?:number[][][]}[]};
type History={version:number,action:string,actor:string,created_at:string};
type Review={model:Station,report?:Report,history?:History[]};
const sources={source:'Administrator review',verification:'unverified' as const};
export function mountAdmin(root:HTMLElement) {
  let token='', loaded:Review|undefined, previewScene:Scene|undefined, documentUrl:string|undefined;
  let playableDraft:{dispose:()=>void}|undefined;
  let floorIndex=0;
  root.innerHTML=`<main class="admin"><a href="/">← Stationway</a><h1>Station administration</h1>
    <section class="panel"><h2>Sign in</h2><form id="admin-login"><label for="admin-token">Administrator token</label><input id="admin-token" type="password" required><button>Sign in</button></form><button id="admin-logout" hidden>Sign out</button></section>
    <p id="admin-status" role="status" aria-atomic="true"></p>
    <div id="admin-work" hidden>
      <section class="panel"><h2>Station models</h2><label for="admin-station">Existing station</label><select id="admin-station"></select><button id="admin-load">Load station</button>
      <form id="admin-upload"><label for="pdf">Upload station floor plan</label><input id="pdf" type="file" accept="application/pdf,.pdf" required><button class="primary">Extract draft</button></form></section>
      <div id="admin-review" hidden>
        <section class="panel"><h2 id="admin-title">Review extraction</h2><p id="admin-report"></p><ul id="admin-findings"></ul>
          <button id="view-pdf">Open original PDF in a new tab</button>
          <label for="edit-floor">Review level</label><select id="edit-floor"></select>
          <label for="edit-tool">Map editing tool</label><select id="edit-tool"><option value="node">Add a node</option><option value="walkable">Trace walkable area</option><option value="restricted">Trace restricted area</option><option value="move">Reposition selected node</option></select>
          <canvas id="overlay" aria-label="Draft floor geometry and navigation overlay"></canvas>
          <div class="actions"><button id="finish-shape">Finish polygon</button><button id="clear-shape">Clear points</button></div>
          <label for="edit-node">Navigation node</label><select id="edit-node"></select>
          <div class="actions"><button id="verify-node">Verify node and attached facilities</button><button id="remove-node">Reject node and attached facilities</button><button id="set-spawn">Set as game starting point</button></div>
          <form id="node-form"><label for="node-label">Node name</label><input id="node-label" required maxlength="120"><label for="node-x">X coordinate</label><input id="node-x" required type="number" step="any"><label for="node-z">Z coordinate</label><input id="node-z" required type="number" step="any"><button>Add node by coordinates</button></form>
          <form id="place-form"><label for="place-name">Facility name</label><input id="place-name" required maxlength="120"><label for="place-kind">Facility type</label><select id="place-kind">${placeKind.options.map(kind=>'<option>'+kind+'</option>').join('')}</select><button>Add facility at selected node</button></form>
          <form id="edge-form"><label for="edge-to">Connect selected node to</label><select id="edge-to"></select><label for="edge-kind">Connection type</label><select id="edge-kind"><option>walk</option><option>stair</option><option>ramp</option><option>bridge</option><option>underpass</option></select><button>Add connection suggestion</button></form>
          <form id="logo-form"><label for="logo-retailer">Retailer</label><select id="logo-retailer"></select><label for="retail-logo">Approved retailer logo</label><input id="retail-logo" type="file" accept="image/png,image/webp,image/svg+xml" required><label for="logo-alt">Logo text alternative</label><input id="logo-alt" required maxlength="120"><button>Upload and attach logo</button></form>
          <p>Use the model editor to confirm floor connections, access restrictions, accessibility attributes, provider identifiers and retailer details.</p>
        </section>
        <section class="panel"><h2>Station model editor</h2><label for="model-json">Versioned station JSON</label><textarea id="model-json" spellcheck="false"></textarea>
          <div class="actions"><button id="validate">Validate model</button><button id="validate-physical">Check physical routes</button><button id="preview">Preview 3D</button><button id="play-draft">Play draft level</button><button id="close-draft" hidden>Close draft game</button><button id="simulate-route">Check step-free routes with lifts unavailable</button></div>
          <details id="physical-report" hidden><summary>Physical connectivity report</summary><ul id="physical-items"></ul></details>
          <div id="admin-preview" class="stage" hidden><div id="preview-scene" class="scene"></div></div>
          <div id="draft-game" class="stage" hidden></div>
          <p id="model-errors" role="status"></p>
          <div class="actions"><button data-action="save">Save draft</button><button data-action="review">Submit for review</button><button data-action="approve">Approve reviewed version</button><button class="primary" data-action="publish">Publish approved version</button></div>
          <label for="restore">Previous version</label><input id="restore" type="number" min="1"><button data-action="restore">Restore as draft</button><h3>Audit history</h3><ul id="history"></ul>
        </section>
      </div>
    </div></main>`;
  const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
  const input=(id:string)=>$<HTMLInputElement>(id);
  const select=(id:string)=>$<HTMLSelectElement>(id);
  const json=$<HTMLTextAreaElement>('model-json');
  const overlay=$<HTMLCanvasElement>('overlay');
  const message=(value:string)=>{$('admin-status').textContent=value;};
  const validation=(value:string)=>{$('model-errors').textContent=value;};
  const points:[number,number][]=[];
  async function request(path:string,options:RequestInit={}){
    const response=await fetch('/api/admin'+path,{...options,headers:{...options.headers,Authorization:'Bearer '+token}});
    if(!response.ok){
      const body=await response.json().catch(()=>({}));
      throw Error(body.error??'Administration service unavailable.');
    }
    return response;
  }
  function run(task:()=>Promise<void>,button?:HTMLButtonElement){
    if(button)button.disabled=true;
    void task().catch(error=>message(error.message)).finally(()=>{if(button)button.disabled=false;});
  }
  async function catalogue(){
    const items=await (await request('/stations')).json() as {id:string,name:string,phase:string}[];
    select('admin-station').replaceChildren(...items.map(item=>new Option(item.name+' · '+item.phase,item.id)));
  }
  function decoded(){
    const result=stationSchema.safeParse(JSON.parse(json.value));
    if(!result.success)throw Error(result.error.issues.map(issue=>issue.path.join('.')+' '+issue.message).join('\n'));
    return result.data;
  }
  function model(){
    try{return decoded();}catch(error){validation((error as Error).message);return undefined;}
  }
  function write(value:Station){
    json.value=JSON.stringify(value,null,2);
    updateOverlay(value);
  }
  function show(value:Review){
    previewScene?.dispose();previewScene=undefined;$('admin-preview').hidden=true;
    stopDraft();
    $('physical-report').hidden=true;
    if(documentUrl){URL.revokeObjectURL(documentUrl);documentUrl=undefined;}
    loaded=value;floorIndex=0;points.length=0;
    $('admin-review').hidden=false;
    $('admin-title').textContent=value.model.name+' · '+value.model.status+' · version '+value.model.version;
    $('admin-report').textContent=[...(value.report?.pages.map(page=>'Page '+page.number+': '+page.format+' · '+Math.round(page.width)+' × '+Math.round(page.height)+' · rotation '+page.rotation+'°')??[]),...(value.report?.warnings??[])].join(' • ');
    $('admin-findings').replaceChildren(...(value.report?.findings??[]).slice(0,100).map(finding=>li(finding.label+' · '+finding.kind+' · '+finding.method+' · page '+finding.page)));
    $('history').replaceChildren(...(value.history??[]).map(entry=>li('Version '+entry.version+' · '+entry.action+' · '+entry.actor+' · '+new Date(entry.created_at).toLocaleString('en-GB'))));
    write(value.model);
    validation('');
  }
  function li(content:string){const element=document.createElement('li');element.textContent=content;return element;}
  function updateOverlay(station:Station){
    const floor=station.floors[floorIndex]??station.floors[0];
    const page=loaded?.report?.pages[floorIndex];
    const width=720,height=page?Math.max(190,Math.min(500,720*page.height/page.width)):360;
    overlay.width=width;overlay.height=height;
    const scale=page?Math.min(width/page.width,height/page.height)/page.scale:19;
    const xy=(x:number,z:number)=>[width/2+x*scale,height/2+z*scale] as const;
    const ctx=overlay.getContext('2d')!;
    ctx.fillStyle='#eef4f7';ctx.fillRect(0,0,width,height);
    if(page){
      ctx.strokeStyle='#b1bdc7';
      const evidence=[...(page.vectorPolygons??[]),...(page.rasterPolygons??[])];
      if(evidence.length){
        for(const ring of evidence){
          ctx.beginPath();
          ring.forEach(([pageX,pageY],index)=>{
            const [x,y]=xy((pageX-page.width/2)*page.scale,(pageY-page.height/2)*page.scale);
            if(index)ctx.lineTo(x,y);else ctx.moveTo(x,y);
          });
          ctx.closePath();ctx.stroke();
        }
      }else for(const [x1,y1,x2,y2] of page.vectorBounds){
        const [x,y]=xy((x1-page.width/2)*page.scale,(y1-page.height/2)*page.scale);
        ctx.strokeRect(x,y,(x2-x1)*page.scale*scale,(y2-y1)*page.scale*scale);
      }
    }
    const shape=(polygon:number[][],fill:string,close=true)=>{
      if(!polygon.length)return;
      ctx.beginPath();
      polygon.forEach(([x,z],index)=>index?ctx.lineTo(...xy(x,z)):ctx.moveTo(...xy(x,z)));
      if(close){ctx.closePath();ctx.fillStyle=fill;ctx.fill();}
      ctx.strokeStyle=fill;ctx.lineWidth=2;ctx.stroke();
    };
    floor.walkable.forEach(polygon=>shape(polygon,'#53aa9160'));
    floor.restricted.forEach(polygon=>shape(polygon,'#cc546e65'));
    const floorNodes=station.nodes.filter(node=>node.floor===floor.id);
    const byId=new Map(floorNodes.map(node=>[node.id,node]));
    station.edges.forEach(edge=>{
      const a=byId.get(edge.from),b=byId.get(edge.to);
      if(a&&b)shape([[a.x,a.z],[b.x,b.z]],'#00594f',false);
    });
    for(const node of floorNodes){
      const [x,y]=xy(node.x,node.z);
      ctx.fillStyle=node.source.verification==='verified'?'#006e62':'#994e20';
      ctx.fillRect(x-3,y-3,6,6);
      ctx.font='12px system-ui';ctx.fillText(node.label??node.id,x+5,y-5);
    }
    shape(points,'#aa4c12',false);
    overlay.dataset.scale=String(scale);
    const floorSelect=select('edit-floor'),nodeSelect=select('edit-node'),target=select('edge-to');
    const current=nodeSelect.value,previousTarget=target.value;
    floorSelect.replaceChildren(...station.floors.map((item,index)=>new Option(item.name,String(index))));
    floorSelect.value=String(floorIndex);
    nodeSelect.replaceChildren(...floorNodes.map(node=>new Option(node.label??node.id,node.id)));
    if(floorNodes.some(node=>node.id===current))nodeSelect.value=current;
    target.replaceChildren(...station.nodes.map(node=>new Option((node.label??node.id)+' · '+node.floor,node.id)));
    if(station.nodes.some(node=>node.id===previousTarget))target.value=previousTarget;
    const retailer=select('logo-retailer'),retailerId=retailer.value;
    retailer.replaceChildren(...station.places.filter(place=>place.kind==='shop').map(place=>new Option(place.name,place.id)));
    if(station.places.some(place=>place.id===retailerId&&place.kind==='shop'))retailer.value=retailerId;
  }
  $('admin-login').addEventListener('submit',event=>{
    event.preventDefault();
    const button=(event as SubmitEvent).submitter as HTMLButtonElement;
    run(async()=>{
      token=input('admin-token').value;
      await catalogue();
      input('admin-token').value='';
      $('admin-work').hidden=false;$('admin-logout').hidden=false;
      message('Signed in.');
    },button);
  });
  $('admin-logout').addEventListener('click',()=>location.reload());
  $('admin-load').addEventListener('click',event=>run(async()=>{
    const id=select('admin-station').value;
    if(id)show(await(await request('/stations/'+encodeURIComponent(id))).json());
  },event.currentTarget as HTMLButtonElement));
  $('admin-upload').addEventListener('submit',event=>{
    event.preventDefault();
    const file=input('pdf').files?.[0];
    if(!file)return;
    run(async()=>{
      if(file.size>10*1024*1024)throw Error('The PDF must be under 10 MB.');
      message('Uploading the PDF and extracting page geometry and labels…');
      const response=await request('/ingest',{method:'POST',headers:{'Content-Type':'application/pdf','X-Filename':file.name.replace(/[^\w. -]/g,'_')},body:file});
      show(await response.json());
      message('Draft extracted. Review the source and trace verified paths.');
      await catalogue();
    },(event as SubmitEvent).submitter as HTMLButtonElement);
  });
  $('view-pdf').addEventListener('click',event=>run(async()=>{
    const id=loaded?.model.source.documentId;
    if(!id)return;
    const response=await request('/document/'+encodeURIComponent(id));
    if(documentUrl)URL.revokeObjectURL(documentUrl);
    documentUrl=URL.createObjectURL(await response.blob());
    const link=document.createElement('a');link.href=documentUrl;link.target='_blank';link.rel='noopener noreferrer';link.textContent='Open extracted source PDF';
    $('view-pdf').after(link);
    link.focus();
  },event.currentTarget as HTMLButtonElement));
  select('edit-floor').addEventListener('change',()=>{const value=model();if(value){floorIndex=Number(select('edit-floor').value);points.length=0;updateOverlay(value);}});
  function addNode(value:Station,x:number,z:number,label:string){
    value.nodes.push({id:crypto.randomUUID(),floor:value.floors[floorIndex].id,x,z,label,source:sources});
    write(value);select('edit-node').value=value.nodes.at(-1)!.id;
  }
  overlay.addEventListener('click',event=>{
    const value=model();if(!value)return;
    const rect=overlay.getBoundingClientRect(),scale=Number(overlay.dataset.scale);
    const x=((event.clientX-rect.left)*overlay.width/rect.width-overlay.width/2)/scale;
    const z=((event.clientY-rect.top)*overlay.height/rect.height-overlay.height/2)/scale;
    const tool=select('edit-tool').value;
    if(tool==='node')addNode(value,x,z,'Pathway point');
    else if(tool==='move'){
      const node=value.nodes.find(item=>item.id===select('edit-node').value);
      if(node){node.x=x;node.z=z;node.source=sources;for(const edge of value.edges)if(edge.from===node.id||edge.to===node.id)edge.source=sources;write(value);}
    }else{points.push([x,z]);updateOverlay(value);}
  });
  $('finish-shape').addEventListener('click',()=>{
    const value=model(),tool=select('edit-tool').value;
    if(!value||points.length<3||(tool!=='walkable'&&tool!=='restricted')){validation('Choose an area tool and add at least three points.');return;}
    value.floors[floorIndex][tool].push(points.splice(0));write(value);
  });
  $('clear-shape').addEventListener('click',()=>{const value=model();points.length=0;if(value)updateOverlay(value);});
  $('node-form').addEventListener('submit',event=>{event.preventDefault();const value=model();if(value)addNode(value,input('node-x').valueAsNumber,input('node-z').valueAsNumber,input('node-label').value);});
  $('place-form').addEventListener('submit',event=>{
    event.preventDefault();const value=model(),node=select('edit-node').value;
    if(value&&node){value.places.push({id:crypto.randomUUID(),node,kind:placeKind.parse(select('place-kind').value),name:input('place-name').value,description:'',stepFree:null,source:sources});write(value);}
  });
  $('edge-form').addEventListener('submit',event=>{
    event.preventDefault();const value=model(),from=select('edit-node').value,to=select('edge-to').value;
    if(!value||!from||!to||from===to)return;
    const kind=select('edge-kind').value as Station['edges'][number]['kind'];
    const candidate={...value,edges:[...value.edges,{id:crypto.randomUUID(),from,to,kind,direction:'both',public:null,ticketed:null,stepFree:null,wheelchair:null,metres:null,seconds:null,source:sources}]};
    const parsed=stationSchema.safeParse(candidate);
    if(parsed.success)write(parsed.data);else validation(parsed.error.issues[0].message);
  });
  $('logo-form').addEventListener('submit',event=>{
    event.preventDefault();
    const station=model(),placeId=select('logo-retailer').value,file=input('retail-logo').files?.[0],alt=input('logo-alt').value.trim();
    if(!station||!placeId||!file||!alt)return;
    const before=json.value;
    run(async()=>{
      const response=await request('/stations/'+encodeURIComponent(station.id)+'/logo',{method:'POST',headers:{'Content-Type':file.type},body:file});
      const {path}=await response.json();
      if(json.value!==before)throw Error('The model changed while the logo was uploading. Reload the draft and attach it again.');
      const place=station.places.find(item=>item.id===placeId)!;
      place.logo={path,alt};
      write(station);
      message('Logo attached to the draft. Save the model to keep the reference.');
    },(event as SubmitEvent).submitter as HTMLButtonElement);
  });
  $('verify-node').addEventListener('click',()=>{
    const value=model(),id=select('edit-node').value;if(!value)return;
    for(const item of [...value.nodes.filter(node=>node.id===id),...value.places.filter(place=>place.node===id)])item.source={source:'Administrator review',verification:'verified'};
    write(value);
  });
  $('remove-node').addEventListener('click',()=>{
    const value=model(),id=select('edit-node').value;if(!value||value.nodes.length<=1)return;
    value.nodes=value.nodes.filter(node=>node.id!==id);value.edges=value.edges.filter(edge=>edge.from!==id&&edge.to!==id);value.places=value.places.filter(place=>place.node!==id);
    if(value.game){
      const places=new Set(value.places.map(place=>place.id)),edges=new Set(value.edges.map(edge=>edge.id));
      if(value.game.spawns)value.game.spawns=value.game.spawns.filter(node=>node!==id);
      if(value.game.frontages)value.game.frontages=value.game.frontages.filter(item=>places.has(item.place));
      if(value.game.signage)value.game.signage=value.game.signage.filter(item=>places.has(item.place));
      if(value.game.previewLinks)value.game.previewLinks=value.game.previewLinks.filter(edge=>edges.has(edge));
    }
    if(value.architecture)value.architecture.retail=value.architecture.retail.filter(unit=>value.places.some(place=>place.id===unit.place));
    write(value);
  });
  $('set-spawn').addEventListener('click',()=>{
    const value=model(),node=select('edit-node').value;
    if(!value||!node)return;
    value.game={...value.game,spawns:[node]};
    write(value);validation('Draft starting point updated.');
  });
  $('validate').addEventListener('click',()=>{
    const value=model();if(!value)return;
    const count=components(value).length, uncertain=[...value.nodes,...value.edges,...value.places,...value.assets].filter(item=>item.source.verification!=='verified').length;
    validation('Schema valid. '+count+' disconnected graph group(s). '+uncertain+' item(s) require verification.');
    updateOverlay(value);
  });
  $('validate-physical').addEventListener('click',event=>run(async()=>{
    const value=decoded();
    validation('Checking floors, marble clearance, entrances and physical connections…');
    const {validatePhysicalLevel}=await import('./game/validation');
    const report=await validatePhysicalLevel(value);
    const panel=$<HTMLDetailsElement>('physical-report');
    panel.hidden=false;panel.open=report.findings.length>0;
    $('physical-items').replaceChildren(...report.findings.map(item=>li(item.id+' · '+item.message)));
    validation(report.probes+' collision probes, '+report.entrances+' entrances and '+report.locations+' locations. '+report.findings.length+' findings.');
  },event.currentTarget as HTMLButtonElement));
  $('preview').addEventListener('click',event=>run(async()=>{
    const value=decoded();
    const {createScene}=await import('./scene');
    previewScene?.dispose();$('admin-preview').hidden=false;
    try{previewScene=createScene($('preview-scene'),value,id=>validation(value.places.find(p=>p.id===id)?.name??id));}
    catch{$('admin-preview').hidden=true;throw Error('WebGL preview unavailable. Use the floor overlay.');}
  },event.currentTarget as HTMLButtonElement));
  function stopDraft(){
    playableDraft?.dispose();playableDraft=undefined;
    $('draft-game').hidden=true;$('draft-game').replaceChildren();$('close-draft').hidden=true;
  }
  $('close-draft').addEventListener('click',stopDraft);
  $('play-draft').addEventListener('click',event=>run(async()=>{
    const value=decoded();
    const {mountGame}=await import('./game/app');
    stopDraft();$('draft-game').hidden=false;$('close-draft').hidden=false;
    playableDraft=mountGame($('draft-game'),value,true);
    $('draft-game').scrollIntoView({block:'nearest'});
  },event.currentTarget as HTMLButtonElement));
  $('simulate-route').addEventListener('click',()=>{
    const value=model();if(!value)return;
    const entrance=value.places.find(place=>place.kind==='entrance'&&place.source.verification==='verified'&&place.stepFree);
    if(!entrance){validation('Verify a step-free entrance to simulate routes.');return;}
    const result=value.places.filter(place=>place.kind==='platform').map(place=>place.name+': '+(place.stepFree&&place.source.verification==='verified'&&route({...value,status:'published'},entrance.node,place.node,defaults,unavailable())?'route available':'no verified step-free route'));
    validation(result.join(' · ')||'Add platforms to simulate routes.');
  });
  root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button=>button.addEventListener('click',()=>run(async()=>{
    if(!loaded)return;
    const action=button.dataset.action,id=loaded.model.id;
    const payload={action,expectedVersion:loaded.model.version,model:action==='save'||action==='review'?decoded():undefined,restoreVersion:input('restore').valueAsNumber};
    await request('/stations/'+encodeURIComponent(id),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    show(await(await request('/stations/'+encodeURIComponent(id))).json());
    message('Version '+loaded.model.version+' saved.');
    await catalogue();
  },button)));
}
