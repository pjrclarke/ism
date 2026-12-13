import express from 'express';
import pg from 'pg';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { components, stationSchema } from '../src/model.ts';
import { canTraverse } from '../src/geometry.ts';
import { unavailable } from '../src/live.ts';
import { createProvider } from './provider.mjs';
import kingsCross from '../data/kings-cross-preview.json' with {type:'json'};

const app=express();
const db=process.env.DATABASE_URL?new pg.Pool({connectionString:process.env.DATABASE_URL,max:10,statement_timeout:8000}):null;
const provider=createProvider();
const dist=fileURLToPath(new URL('../dist',import.meta.url));
const worker=fileURLToPath(new URL('./ingest.mjs',import.meta.url));
const toHash=value=>createHash('sha256').update(value).digest();
const tokens=[['publisher',process.env.ADMIN_PUBLISHER_TOKEN],['editor',process.env.ADMIN_EDITOR_TOKEN]].filter(([,value])=>value&&value.length>=32).map(([role,value])=>[role,toHash(value)]);
const rate=new Map();
const logError=error=>console.error(new Date().toISOString(),error.code??error.name);
app.disable('x-powered-by');
app.use((req,res,next)=>{
  res.set({'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'SAMEORIGIN'});
  next();
});
app.use('/api',(req,res,next)=>{
  const window=Math.floor(Date.now()/60_000),key=req.ip??'local';
  if(rate.size>=5000&&!rate.has(key))rate.delete(rate.keys().next().value);
  const entry=rate.get(key);
  const count=entry?.window===window?entry.count+1:1;
  rate.set(key,{window,count});
  if(count>100)return res.set('Retry-After','60').status(429).json({error:'Too many requests. Try again in a minute.'});
  res.set('Cache-Control','no-store');
  next();
});
app.use('/api/admin',(req,res,next)=>{
  const digest=toHash(req.get('authorization')?.replace(/^Bearer /,'')??'');
  const role=tokens.find(([,hash])=>timingSafeEqual(digest,hash))?.[0];
  if(!role)return res.status(401).json({error:'Administrator authorization required.'});
  if(!db)return res.status(503).json({error:'Configure the database before using administration.'});
  req.role=role;
  next();
});
app.use(express.json({limit:'2mb'}));
const publishedSql='SELECT v.model FROM stations s JOIN station_versions v ON v.station_id=s.id AND v.version=s.published_version';
app.get('/api/stations',async(req,res)=>{
  if(!db)return res.json([]);
  const {rows}=await db.query(publishedSql+' ORDER BY v.model->>\'name\'');
  res.json(rows.map(({model})=>({id:model.id,name:model.name,crs:model.crs})));
});
async function published(id){
  if(!db)return null;
  const {rows}=await db.query(publishedSql+' WHERE s.id=$1',[id]);
  return rows[0]?.model??null;
}
app.get('/api/stations/:id',async(req,res)=>{
  const model=await published(req.params.id);
  return model?res.json(model):res.status(404).json({error:'Station unavailable.'});
});
app.get('/api/stations/:id/live',async(req,res)=>{
  const model=req.params.id===kingsCross.id?kingsCross:await published(req.params.id);
  res.json(model?await provider.read(model):unavailable());
});
let jobs=0;
function extract(buffer){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--max-old-space-size=256',worker],{
      windowsHide:true,stdio:['pipe','pipe','ignore'],
      env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,
        TMP:process.env.TMP,OCR_COMMAND:process.env.OCR_COMMAND,TESSDATA_PREFIX:process.env.TESSDATA_PREFIX}
    });
    const output=[];
    let size=0;
    const timer=setTimeout(()=>child.kill(),75_000);
    child.stdout.on('data',chunk=>{
      size+=chunk.length;
      if(size>10_000_000)child.kill();
      else output.push(chunk);
    });
    child.stdin.on('error',()=>{});
    child.once('error',error=>{clearTimeout(timer);reject(error);});
    child.once('close',code=>{
      clearTimeout(timer);
      if(code!==0)return reject(Error('PDF extraction failed or reached a processing limit.'));
      try{resolve(JSON.parse(Buffer.concat(output).toString()));}catch(error){reject(error);}
    });
    child.stdin.end(buffer);
  });
}
async function transaction(write){
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    const result=await write(client);
    await client.query('COMMIT');
    return result;
  }catch(error){await client.query('ROLLBACK');throw error;}
  finally{client.release();}
}
async function save(client,model,action,role,documentId){
  await client.query('INSERT INTO station_versions (station_id,version,phase,model,document_id) VALUES ($1,$2,$3,$4,$5)',[model.id,model.version,model.status,model,documentId]);
  await client.query('INSERT INTO station_audit(station_id,version,action,actor) VALUES($1,$2,$3,$4)',[model.id,model.version,action,role]);
}
app.post('/api/admin/ingest',express.raw({type:'application/pdf',limit:'10mb'}),async(req,res)=>{
  if(!Buffer.isBuffer(req.body)||req.body.subarray(0,5).toString()!=='%PDF-')return res.status(400).json({error:'Choose a valid PDF under 10 MB.'});
  if(jobs>=2)return res.status(429).json({error:'PDF processors are busy. Try again shortly.'});
  jobs++;
  let extraction;
  try{extraction=await extract(req.body);}catch{return res.status(422).json({error:'The PDF could not be processed within the document limits.'});}finally{jobs--;}
  const fileId=randomUUID(),id=randomUUID();
  const filename=(req.get('x-filename')??'station.pdf').replace(/[^\w. -]/g,'_').slice(0,120)||'station.pdf';
  const {draft,...report}=extraction;
  const model=stationSchema.parse({...draft,id,source:{name:filename,documentId:fileId}});
  await transaction(async client=>{
    await client.query('INSERT INTO station_documents (id,filename,pdf,extraction) VALUES ($1,$2,$3,$4)',[fileId,filename,req.body,report]);
    await client.query('INSERT INTO stations (id) VALUES ($1)',[id]);
    await save(client,model,'ingest',req.role,fileId);
  });
  res.status(201).json({model,report});
});
app.get('/api/admin/stations',async(req,res)=>{
  const {rows}=await db.query('SELECT DISTINCT ON (station_id) station_id AS id,version,phase,model->>\'name\' AS name FROM station_versions ORDER BY station_id,version DESC');
  res.json(rows);
});
app.get('/api/admin/stations/:id',async(req,res)=>{
  const {rows}=await db.query('SELECT v.model,d.extraction AS report FROM station_versions v LEFT JOIN station_documents d ON d.id=v.document_id WHERE station_id=$1 ORDER BY version DESC LIMIT 1',[req.params.id]);
  if(!rows.length)return res.status(404).json({error:'Station not found.'});
  const history=await db.query('SELECT version,action,actor,created_at FROM station_audit WHERE station_id=$1 ORDER BY version DESC',[req.params.id]);
  res.json({...rows[0],history:history.rows});
});
app.get('/api/admin/document/:id',async(req,res)=>{
  if(!/^[\da-f-]{36}$/i.test(req.params.id))return res.status(400).end();
  const {rows}=await db.query('SELECT pdf FROM station_documents WHERE id=$1',[req.params.id]);
  return rows.length?res.type('application/pdf').send(rows[0].pdf):res.status(404).end();
});
const mediaTypes={'image/png':'png','image/webp':'webp','image/svg+xml':'svg'};
function isLogo(bytes,type){
  if(!Buffer.isBuffer(bytes))return false;
  if(type==='png')return bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if(type==='webp')return bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  const xml=bytes.toString('utf8');
  return /^\s*(?:<\?xml [^?]*\?>\s*)?<svg[\s>]/i.test(xml)&&!/<\s*!(?:doctype|entity)/i.test(xml);
}
app.post('/api/admin/stations/:id/logo',express.raw({type:Object.keys(mediaTypes),limit:'512kb'}),async(req,res)=>{
  const extension=mediaTypes[req.get('content-type')?.split(';')[0]];
  if(!extension||!isLogo(req.body,extension))return res.status(400).json({error:'Choose a valid SVG, PNG or WebP under 512 KB.'});
  const id=randomUUID();
  const result=await db.query('INSERT INTO station_media (id,station_id,extension,bytes) SELECT $1,id,$2,$3 FROM stations WHERE id=$4',[id,extension,req.body,req.params.id]);
  if(!result.rowCount)return res.status(404).json({error:'Station not found.'});
  res.status(201).json({path:'/media/'+id+'.'+extension});
});
app.get('/media/:file',async(req,res)=>{
  const match=/^([a-f\d-]{36})\.(svg|png|webp)$/.exec(req.params.file);
  if(!db||!match)return res.status(404).end();
  const [,id,extension]=match;
  const {rows}=await db.query(`SELECT m.bytes FROM station_media m
    JOIN stations s ON s.id=m.station_id
    JOIN station_versions v ON v.station_id=s.id AND v.version=s.published_version
    WHERE m.id=$1 AND m.extension=$2 AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(v.model->'places') AS place WHERE place->'logo'->>'path'=$3
    )`,[id,extension,'/media/'+req.params.file]);
  if(!rows.length)return res.status(404).end();
  res.set('Content-Security-Policy',"sandbox; default-src 'none'; style-src 'unsafe-inline'");
  res.set('Cache-Control','no-store').type(extension).send(rows[0].bytes);
});
function publicationErrors(model){
  const errors=[];
  if(model.demonstration||!model.crs)errors.push('A real station requires a confirmed CRS code.');
  if(!model.places.some(place=>place.kind==='entrance')||!model.places.some(place=>place.kind==='platform'))errors.push('Verify an entrance and at least one platform.');
  if(!model.edges.length||components(model).length!==1)errors.push('The navigation graph has disconnected locations or missing edges.');
  for(const key of ['nodes','places','edges','assets'])if(model[key].some(item=>item.source.verification!=='verified'))errors.push('Verify or remove all unverified '+key+'.');
  if(model.edges.some(edge=>edge.public===null||edge.ticketed===null))errors.push('Confirm public and ticket restrictions.');
  if(model.floors.some(floor=>!floor.walkable.length))errors.push('Trace walkable areas for every floor.');
  const floors=new Map(model.floors.map(floor=>[floor.id,floor]));
  const nodes=new Map(model.nodes.map(node=>[node.id,node]));
  const point=node=>[node.x,node.z];
  const traversable=(a,b)=>{
    const floor=floors.get(a.floor);
    return canTraverse(point(a),point(b),floor.walkable,floor.restricted);
  };
  for(const node of model.nodes)if(!traversable(node,node))errors.push('Node outside walkable areas: '+node.id);
  for(const edge of model.edges){
    const a=nodes.get(edge.from),b=nodes.get(edge.to);
    if(a.floor===b.floor&&!traversable(a,b))errors.push('Connection crosses a restricted or non-walkable area: '+edge.id);
  }
  return errors;
}
app.post('/api/admin/stations/:id',async(req,res)=>{
  const {action,expectedVersion,restoreVersion}=req.body??{};
  if(!['save','review','approve','publish','restore'].includes(action)||!Number.isSafeInteger(expectedVersion))return res.status(400).json({error:'Invalid version request.'});
  if(['approve','publish','restore'].includes(action)&&req.role!=='publisher')return res.status(403).json({error:'Publisher authorization required.'});
  let result;
  result=await transaction(async client=>{
    const order=await client.query('SELECT id FROM stations WHERE id=$1 FOR UPDATE',[req.params.id]);
    if(!order.rowCount)return {status:404,error:'Station not found.'};
    const {rows:[latest]}=await client.query('SELECT * FROM station_versions WHERE station_id=$1 ORDER BY version DESC LIMIT 1',[req.params.id]);
    if(latest.version!==expectedVersion)return {status:409,error:'Another version was saved. Reload the station before editing.'};
    const next={save:'draft',review:'review',approve:'approved',publish:'published',restore:'draft'}[action];
    if((action==='approve'&&latest.phase!=='review')||(action==='publish'&&latest.phase!=='approved'))return {status:409,error:'Complete the previous review step first.'};
    let payload=latest.model;
    if(action==='save'||action==='review')payload=req.body.model;
    if(action==='restore'){
      if(!Number.isSafeInteger(restoreVersion))return {status:400,error:'Enter a valid previous version.'};
      const old=await client.query('SELECT model FROM station_versions WHERE station_id=$1 AND version=$2',[req.params.id,restoreVersion]);
      if(!old.rowCount)return {status:404,error:'Version not found.'};
      payload=old.rows[0].model;
    }
    const parsed=stationSchema.safeParse({...payload,id:req.params.id,version:latest.version+1,status:next,source:latest.model.source,demonstration:false});
    if(!parsed.success)return {status:422,error:parsed.error.issues.map(issue=>issue.path.join('.')+' '+issue.message).join('\n')};
    if(action==='approve'||action==='publish'){
      const errors=publicationErrors(parsed.data);
      if(errors.length)return {status:422,error:errors.join('\n')};
      try{
        const {validatePhysicalLevel}=await import('../src/game/validation.ts');
        const report=await validatePhysicalLevel({...parsed.data,status:'published'});
        if(!report.entrances)return {status:422,error:'No physically usable entrance passed validation.'};
        if(report.findings.length)return {status:422,error:report.findings.length+' physical connectivity findings. Open the admin report to review. '+report.findings.slice(0,4).map(item=>item.id+' — '+item.message).join(' ')};
      }catch(error){
        return {status:422,error:'Physical validation could not build this level. Check the traced geometry and starting point.'};
      }
    }
    await save(client,parsed.data,action,req.role,latest.document_id);
    if(action==='publish')await client.query('UPDATE stations SET published_version=$2 WHERE id=$1',[req.params.id,parsed.data.version]);
    return {model:parsed.data};
  });
  if(result.error)return res.status(result.status).json({error:result.error});
  res.json(result);
});
app.use('/api',(req,res)=>res.status(404).json({error:'Endpoint unavailable.'}));
app.use(express.static(dist));
app.get(['/','/admin','/planner'],(req,res)=>res.sendFile(resolve(dist,'index.html')));
app.use((error,req,res,next)=>{
  logError(error);
  const status=error.status===413?413:error.status===400?400:500;
  res.status(status).json({error:status===413?'Upload is too large.':status===400?'Invalid request body.':'The request could not be completed.'});
});
app.listen(Number(process.env.PORT??3001),()=>console.info('Stationway listening on port '+(process.env.PORT??3001)));
