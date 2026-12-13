import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {createCanvas,DOMMatrix,ImageData,Path2D} from '@napi-rs/canvas';
import clipping from 'polygon-clipping';
import {vectorEvidence} from '../server/vector-evidence.mjs';

Object.assign(globalThis,{DOMMatrix,ImageData,Path2D});
const {getDocument,OPS,Util}=await import('pdfjs-dist/legacy/build/pdf.mjs');
const configFile=process.argv.slice(2).find(arg=>!arg.startsWith('--'))??'data/kings-cross-registration.json';
const config=JSON.parse(await readFile(configFile,'utf8'));
const source=await readFile(config.files.pdf);
const digest=createHash('sha256').update(source).digest('hex');
if(config.sourceHash&&digest!==config.sourceHash)throw Error('The PDF fingerprint differs from this reviewed registration.');
const station=JSON.parse(await readFile(config.files.station,'utf8'));
const document=await getDocument({data:new Uint8Array(source),verbosity:0}).promise;
try{
  const page=await document.getPage(config.page),viewport=page.getViewport({scale:config.viewportScale});
  const vector=vectorEvidence(await page.getOperatorList(),viewport,OPS,Util,{maxPaths:9000,maxPoints:50000,recordCommands:true});
  const labels=(await page.getTextContent()).items.filter(item=>'str' in item).map(item=>({text:item.str.trim(),point:viewport.convertToViewportPoint(item.transform[4],item.transform[5])}));
  const boxContains=([x,y],[l,t,r,b])=>x>=l&&x<=r&&y>=t&&y<=b;
  const area=ring=>Math.abs(ring.reduce((sum,[x,y],i)=>{const [a,b]=ring[(i+1)%ring.length];return sum+x*b-y*a;},0))/2;
  const chosen=new Map();
  function outline(operator){
    const drawing=vector.records.find(record=>record.operator===operator&&record.paint==='fill');
    if(!drawing)throw Error('Reviewed fill operator '+operator+' was missing. Review this revision of the PDF.');
    const ring=[...drawing.rings].sort((a,b)=>area(b)-area(a))[0];
    return {drawing,ring};
  }
  for(const item of config.units)chosen.set(item.unit,outline(item.operator));
  const world=(floor,[x,y])=>{
    const frame=config.registration.floors[floor];
    if(frame){x+=frame.xOffset;y=frame.groundY+(y-frame.yOrigin)*frame.yScale;}
    return [(x-config.worldOrigin[0])*config.worldUnitsPerPixel,(y-config.worldOrigin[1])*config.worldUnitsPerPixel].map(n=>Number(n.toFixed(5)));
  };
  const plate=(ring)=>{const a=ring[0],b=ring.at(-1);return a[0]===b[0]&&a[1]===b[1]?ring.slice(0,-1):ring;};
  const zones=config.zones.map(({extent, ...zone})=>({
    ...zone,outline:worldRing(zone.floor,outline(zone.operator).ring),
    ...(extent?{extent:worldRing(zone.floor,[[extent[0],extent[1]],[extent[2],extent[1]],[extent[2],extent[3]],[extent[0],extent[3]]])}:{})
  }));
  function worldRing(floor,ring){return plate(ring).map(point=>world(floor,point));}
  const canvas=createCanvas(Math.ceil(viewport.width)*2,Math.ceil(viewport.height)*2);
  const ctx=canvas.getContext('2d');
  await page.render({canvas,canvasContext:ctx,viewport,transform:[2,0,0,2,0,0]}).promise;
  ctx.scale(2,2);
  for(const [name,[x,y,r,b]] of Object.entries(config.regions)){
    ctx.strokeStyle='#326677';ctx.lineWidth=1;ctx.setLineDash([5,3]);ctx.strokeRect(x,y,r-x,b-y);
    ctx.fillStyle='#174354';ctx.font='bold 11px sans-serif';ctx.fillText(name,x+3,y+13);
  }
  ctx.setLineDash([]);
  const proof=[];
  const retail=[];
  for(const item of config.units){
    const {floor,zone}=item;
    const region=config.regions[item.region];
    const {drawing,ring}=chosen.get(item.unit);
    if(!ring.every(point=>boxContains(point,region)))throw Error('Footprint outside map region for '+item.unit);
    const nearby=labels.filter(label=>label.text.toUpperCase()===item.unit&&boxContains(label.point,region));
    const [l,t,r,bottom]=drawing.bounds;
    const separation=label=>Math.hypot(label.point[0]-(l+r)/2,label.point[1]-(t+bottom)/2);
    const marker=nearby.sort((a,b)=>separation(a)-separation(b))[0];
    if(!marker||!boxContains(marker.point,[l-18,t-18,r+18,bottom+18]))throw Error('No matching map-region ID for '+item.unit);
    const parts=(item.subtract?.length?clipping.difference([ring],...item.subtract.map(unit=>[chosen.get(unit).ring])):[[ring]]).filter(part=>area(part[0])>3);
    const polygon=parts.sort((a,b)=>area(b[0])-area(a[0]))[0];
    if(!polygon||polygon.length!==1||parts.length!==1)throw Error('Compound unit needs review '+item.unit);
    const boundary=plate(polygon[0]);
    ctx.beginPath();boundary.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
    ctx.closePath();ctx.fillStyle='#1585bc45';ctx.fill();ctx.strokeStyle='#003d65';ctx.lineWidth=1.7;ctx.stroke();
    proof.push({unit:item.unit,place:item.place,operator:item.operator,sourceBounds:drawing.bounds,marker:marker.point,ring:boundary,
      fill:drawing.fill,stroke:drawing.stroke,lineWidth:drawing.lineWidth,clipped:drawing.clipped,matrix:drawing.matrix,commands:drawing.commands});
    retail.push({unit:item.unit,place:item.place,zone,footprint:worldRing(floor,boundary),source:{source:'May 2025 floor plan, filled vector footprint',verification:'unverified',confidence:.89}});
  }
  await mkdir(config.files.reportDirectory,{recursive:true});
  await writeFile(config.files.overlay,canvas.toBuffer('image/png'));
  await writeFile(config.files.evidence,JSON.stringify({sha256:digest,page:config.page,regionMasks:config.regions,registration:config.registration,retail:proof},null,2)+'\n');
  const visualZones=station.architecture?.zones?.filter(zone=>zone.kind==='bridge')??[];
  station.architecture={...station.architecture,zones:[...zones.map(({operator,...zone})=>zone),...visualZones],retail};
  if(config.ticketOffice){
    const {operator,place,floor}=config.ticketOffice;
    station.architecture.ticketOffice={place,footprint:worldRing(floor,outline(operator).ring)};
  }
  if(!process.argv.includes('--evidence-only'))await writeFile(config.files.station,JSON.stringify(station,null,2)+'\n');
  console.log('Registered '+retail.length+' retail footprints against the vector PDF.');
}finally{await document.destroy();}

