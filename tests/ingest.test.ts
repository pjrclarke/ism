import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { stationSchema } from '../src/model';
import { buildLevel, radius } from '../src/game/level';
import R from '@dimforge/rapier3d-compat';
import { Scene } from 'three';
import { traceScan } from '../server/raster-outlines.mjs';

function samplePdf(stream='0.3 w 20 60 155 95 re S BT /F1 10 Tf 45 115 Td (Concourse) Tj ET BT /F1 10 Tf 50 95 Td (Platform 1) Tj ET BT /F1 10 Tf 110 80 Td (East Entrance) Tj ET') {
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream'
  ];
  let bytes='%PDF-1.4\n';
  const offsets=[];
  for (const [index,object] of objects.entries()){
    offsets.push(bytes.length);
    bytes+=(index+1)+' 0 obj\n'+object+'\nendobj\n';
  }
  const table=bytes.length;
  bytes+='xref\n0 6\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('');
  return bytes+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+table+'\n%%EOF\n';
}
it('extracts a vector PDF into a schema-checked, unverified draft',()=>{
  const process=spawnSync('node',['server/ingest.mjs'],{input:samplePdf(),encoding:'utf8',timeout:30000});
  expect(process.stderr,process.stderr).not.toMatch(/Error:/);
  expect(process.status).toBe(0);
  const extracted=JSON.parse(process.stdout);
  const draft=stationSchema.parse(extracted.draft);
  expect(draft.status).toBe('draft');
  expect(extracted.pages[0]).toMatchObject({width:200,height:200,format:'vector'});
  expect(extracted.pages[0].vectorBounds).toHaveLength(1);
  expect(draft.floors[0].walkable).toHaveLength(1);
  expect(draft.edges).toHaveLength(1);
  expect(draft.edges[0]).toMatchObject({stepFree:null,metres:null,source:{verification:'unverified'}});
  expect(draft.places.map(place=>place.kind)).toEqual(['platform','entrance']);
},40000);
it('rejects a corrupt PDF',()=>{
  const process=spawnSync('node',['server/ingest.mjs'],{input:'%PDF-1.4\nBroken',encoding:'utf8',timeout:30000});
  expect(process.status).not.toBe(0);
  expect(process.stdout).toBe('');
},40000);
it('identifies a scanned page without inventing navigation data when OCR is unavailable',()=>{
  const pdf=samplePdf('q 160 0 0 160 20 20 cm BI /W 2 /H 2 /BPC 8 /CS /RGB /F /AHx ID ff000000ff000000ffffff00> EI Q');
  const process=spawnSync('node',['server/ingest.mjs'],{input:pdf,encoding:'utf8',timeout:30000,env:{...globalThis.process.env,OCR_COMMAND:''}});
  expect(process.status,process.stderr).toBe(0);
  const extraction=JSON.parse(process.stdout);
  expect(extraction.pages[0].format).toBe('raster');
  expect(extraction.warnings).toContain('Page 1 requires OCR or manual review.');
  expect(stationSchema.parse(extraction.draft).edges).toEqual([]);
},40000);

it('turns differently shaped vector PDFs into different physical levels',async()=>{
  await R.init();
  const plans=[
    samplePdf(),
    samplePdf('0.3 w 25 60 m 180 60 l 180 108 l 100 108 l 100 160 l 25 160 l h S BT /F1 10 Tf 48 115 Td (Concourse) Tj ET BT /F1 10 Tf 57 95 Td (East Entrance) Tj ET BT /F1 10 Tf 90 81 Td (Coffee shop) Tj ET')
  ];
  const drafts=plans.map(input=>{
    const process=spawnSync('node',['server/ingest.mjs'],{input,encoding:'utf8',timeout:30000});
    expect(process.status,process.error?.message??process.stderr).toBe(0);
    return stationSchema.parse(JSON.parse(process.stdout).draft);
  });
  expect(drafts[0].floors[0].walkable[0]).toHaveLength(4);
  expect(drafts[1].floors[0].walkable[0]).toHaveLength(6);
  expect(drafts[1].places.map(place=>place.kind)).toContain('shop');
  for(const station of drafts){
    const world=new R.World({x:0,y:-9.81,z:0});
    const level=buildLevel(station,world,new Scene());
    try{
      const body=world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(level.spawn.x,level.spawn.y,level.spawn.z));
      world.createCollider(R.ColliderDesc.ball(radius),body);
      for(let i=0;i<80;i++)world.step();
      expect(body.translation().y).toBeCloseTo(radius,1);
      expect(level.links).toHaveLength(0);
    }finally{level.dispose();world.free();}
  }
},70_000);

it('traces an enclosed raster area with a circulation anchor and rejects open white space',()=>{
  const width=80,height=80,data=new Uint8ClampedArray(width*height*4).fill(255);
  function dark(x:number,y:number){const i=(y*width+x)*4;data[i]=data[i+1]=data[i+2]=0;}
  for(let n=15;n<=63;n++){
    dark(n,15);dark(n,63);dark(15,n);dark(63,n);
  }
  expect(traceScan({width,height,data},[{x:32,y:32}])).toEqual([[[16,16],[63,16],[63,63],[16,63]]]);
  expect(traceScan({width,height,data},[{x:5,y:7}])).toEqual([]);
});
