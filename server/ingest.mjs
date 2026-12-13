import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createCanvas, DOMMatrix, ImageData, Path2D } from '@napi-rs/canvas';
import { recognisePage } from './recognition.mjs';
import { vectorEvidence } from './vector-evidence.mjs';
import { stationResearch } from './station-research.mjs';
import { traceScan } from './raster-outlines.mjs';
Object.assign(globalThis,{DOMMatrix,ImageData,Path2D});
const {getDocument,OPS,Util}=await import('pdfjs-dist/legacy/build/pdf.mjs');
const chunks=[];
for await(const chunk of process.stdin) chunks.push(chunk);
const bytes=new Uint8Array(Buffer.concat(chunks));
const pdfRoot=new URL('./',import.meta.resolve('pdfjs-dist/package.json'));
const assetPath=name=>fileURLToPath(new URL(name+'/',pdfRoot)).replaceAll('\\','/');
const document=await getDocument({
  data:bytes,isEvalSupported:false,disableFontFace:true,useSystemFonts:true,maxImageSize:12_000_000,stopAtErrors:true,
  standardFontDataUrl:assetPath('standard_fonts'),
  cMapUrl:assetPath('cmaps'),cMapPacked:true,wasmUrl:assetPath('wasm'),
  verbosity:0
}).promise;
if(document.numPages>24) throw Error('A document may contain up to 24 pages.');
const source={source:'PDF extraction',verification:'unverified',confidence:.45};
const floors=[],nodes=[],edges=[],places=[],pages=[],findings=[];
const warnings=['Confirm floor names and alignment.','Trace walkways and restricted areas, then verify each routing connection and accessibility attribute.'];
function classify(value){
  if(/\bplatform\s*\d+[a-z]?\b/i.test(value))return 'platform';
  if(/\b(accessible toilet|disabled toilet|accessible wc)\b/i.test(value))return 'accessible-toilet';
  if(/\b(coffee shop|caf[eé]|newsagent|pharmacy|restaurant|convenience store)\b/i.test(value))return 'shop';
  if(/\b(escalators?|stairs?|lifts?)\b/i.test(value))return /escalator/i.test(value)?'escalator':/stair/i.test(value)?'stair':'lift';
  if(/\b(passenger assistance|assisted travel)\b/i.test(value))return 'assistance';
  if(/\b(entrance|exit)\b/i.test(value))return /entrance/i.test(value)?'entrance':'exit';
  if(/\b(ticket office|taxi rank|baby changing|changing places|toilets?)\b/i.test(value))return /ticket office/i.test(value)?'ticket-office':/taxi rank/i.test(value)?'taxi':/baby changing/i.test(value)?'baby-changing':/changing places/i.test(value)?'changing-places':'toilet';
}
try{
  for(let number=1;number<=document.numPages;number++){
    const page=await document.getPage(number);
    const viewport=page.getViewport({scale:1});
    const {width,height}=viewport;
    if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1||width>20000||height>20000)throw Error('Invalid page dimensions.');
    const [content,list]=await Promise.all([page.getTextContent(),page.getOperatorList()]);
    const imageOps=new Set([OPS.paintImageXObject,OPS.paintInlineImageXObject,OPS.paintImageMaskXObject,OPS.paintInlineImageXObjectGroup,OPS.paintImageXObjectRepeat]);
    const imageCount=list.fnArray.filter(op=>imageOps.has(op)).length;
    const {vectorBounds,records}=vectorEvidence(list,viewport,OPS,Util,{maxPoints:3200});
    const vectorPolygons=records.flatMap(item=>item.rings),rasterPolygons=[];
    const labels=content.items.filter(item=>'str' in item&&item.str.trim()).slice(0,3000).map(item=>{
      const [a,b,c,d,ox,oy]=item.transform;
      const [x,y]=viewport.convertToViewportPoint(ox,oy);
      const along=item.width/(Math.hypot(a,b)||1),up=item.height/(Math.hypot(c,d)||1);
      const corners=[[ox,oy],[ox+a*along,oy+b*along],[ox+c*up,oy+d*up],[ox+a*along+c*up,oy+b*along+d*up]]
        .map(([px,py])=>viewport.convertToViewportPoint(px,py));
      const xs=corners.map(point=>point[0]),ys=corners.map(point=>point[1]);
      return {text:item.str.trim().slice(0,120),x,y,bounds:[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)],method:'vector'};
    });
    const format=imageCount?(vectorBounds.length||labels.length?'mixed':'raster'):(vectorBounds.length||labels.length?'vector':'empty');
    if(process.env.OCR_COMMAND&&imageCount&&(format==='raster'||labels.length<10)){
      const scale=Math.min(2,1800/Math.max(width,height));
      const raster=page.getViewport({scale});
      const canvas=createCanvas(Math.ceil(raster.width),Math.ceil(raster.height));
      await page.render({canvas,canvasContext:canvas.getContext('2d'),viewport:raster}).promise;
      const result=spawnSync(process.env.OCR_COMMAND,['stdin','stdout','--psm','11','tsv'],{input:canvas.toBuffer('image/png'),timeout:12000,maxBuffer:2_000_000,encoding:'utf8',windowsHide:true});
      if(result.status===0){
        const lines=new Map();
        for(const line of result.stdout.split(/\r?\n/).slice(1,3000)){
          const f=line.split('\t');
          if(f[0]!=='5'||!f[11]?.trim()||Number(f[10])<35)continue;
          const key=f.slice(1,5).join(':');
          const item=lines.get(key)??{text:'',x:Number(f[6])/scale,y:Number(f[7])/scale,method:'ocr'};
          item.text=(item.text+' '+f[11]).trim().slice(0,120);
          lines.set(key,item);
        }
        labels.push(...lines.values());
        if(format==='raster'&&!vectorPolygons.length){
          const anchors=[...lines.values()].filter(label=>/\b(concourse|walkway|corridor|passage|circulation)\b/i.test(label.text));
          if(anchors.length){
            const image=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
            const traced=traceScan(image,anchors.map(anchor=>({x:anchor.x*scale,y:anchor.y*scale})));
            rasterPolygons.push(...traced.map(polygon=>polygon.map(([x,y])=>[x/scale,y/scale])));
          }
        }
      }else warnings.push('OCR was unavailable on page '+number+'.');
    }else if(format==='raster') warnings.push('Page '+number+' requires OCR or manual review.');
    const floorId='page-'+number;
    const floorTitle=labels.find(label=>/^(ground floor|basement|concourse|mezzanine|(?:floor|level)\s+[\w -]+)$/i.test(label.text))?.text;
    const floor={id:floorId,name:floorTitle??'PDF page '+number,elevation:(number-1)*3.5,walkable:[],restricted:[]};
    floors.push(floor);
    for(const label of labels){
      const kind=classify(label.text), connector=/\b(lift|stairs?|escalator|ramp)\b/i.test(label.text);
      if(!kind&&!connector) continue;
      findings.push({page:number,label:label.text,kind:kind??'vertical connection candidate',method:label.method});
      if(!kind)continue;
      const id='suggestion-'+(nodes.length+1);
      const scale=24/Math.max(width,height);
      nodes.push({id,floor:floorId,x:(label.x-width/2)*scale,z:(label.y-height/2)*scale,label:label.text,source});
      places.push({id,node:id,kind,name:label.text,description:'Extracted label. Confirm the access point and details.',stepFree:null,source,...(kind==='platform'?{platform:label.text.match(/\bplatform\s*(\d+[a-z]?)/i)?.[1]}:{})});
    }
    const scale=24/Math.max(width,height);
    nodes.push({id:floorId+'-reference',floor:floorId,x:0,z:0,label:'Page centre reference',source});
    const paint=records.map(({rings,...record})=>({...record,rings:rings.length}));
    const evidence={number,width,height,rotation:page.rotate,format,imageCount,vectorBounds,vectorPolygons,rasterPolygons,labels,scale,paint};
    pages.push(evidence);
    const suggestions=await recognisePage(evidence,nodes.filter(node=>node.floor===floorId&&node.id!==floorId+'-reference'));
    floor.walkable=suggestions.areas;
    const edgeSource={source:rasterPolygons.length?'Scanned PDF ink boundaries and OCR heuristic':'PDF closed polygons and circulation label heuristic',verification:'unverified',confidence:rasterPolygons.length?.22:.35};
    for(const [from,to] of suggestions.connections)edges.push({id:'path-'+(edges.length+1),from,to,kind:'walk',direction:'both',public:null,ticketed:null,stepFree:null,wheelchair:null,metres:null,seconds:null,source:edgeSource});
    if(suggestions.areas.length)warnings.push('Page '+number+' has circulation suggestions from '+(rasterPolygons.length?'scanned ink boundaries and OCR':'closed drawing paths and corridor labels')+'. Check these against the original.');
    page.cleanup();
  }
}finally{await document.destroy();}
const title=pages[0].labels.find(label=>/\bstation\b/i.test(label.text)&&!/station (map|entrance|exit)/i.test(label.text))?.text;
const research=stationResearch.identify(pages[0].labels.filter(label=>label.y<pages[0].height*.20).map(label=>label.text));
if(research)warnings.push('Matched reviewed station '+research.station.name+' ('+research.station.crs+'). Research does not verify site-specific geometry.');
else warnings.push('Confirm the station name and CRS code before attaching authoritative research.');
if(!floors.some(floor=>floor.walkable.length))warnings.push('No supported walkable outlines were recognised. Trace a public area before playing this draft.');
process.stdout.write(JSON.stringify({pages,findings,warnings,research,draft:{
  schemaVersion:1,version:1,id:'pending',name:research?.station.name??title??'Untitled station',crs:research?.station.crs??null,demonstration:false,status:'draft',
  source:{name:'Uploaded station plan'},coordinates:{unit:'schematic',metresPerUnit:null},floors,nodes,edges,places,assets:[],
  assistance:{description:'Passenger Assistance details require verification.'}
}}));
