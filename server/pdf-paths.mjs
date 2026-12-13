// PDF.js constructPath payload for pdfjs-dist 5.4. Each curve is sampled in page coordinates.
export function closedPaths(packed,transform,implicitClose=false){
  if(!packed||packed.length>14000)return [];
  const areas=[];
  let ring=[],cursor=[0,0];
  const add=(x,y)=>{
    cursor=[x,y];
    ring.push(transform(x,y));
  };
  function finish(){
    const first=ring[0],last=ring.at(-1);
    if(first&&last&&Math.hypot(first[0]-last[0],first[1]-last[1])<1e-6)ring.pop();
    if(ring.length>=3&&ring.length<=320&&ring.flat().every(Number.isFinite))areas.push(ring);
    ring=[];
  }
  for(let i=0;i<packed.length;){
    const op=packed[i++];
    if(op===0){if(implicitClose)finish();else ring=[];add(packed[i++],packed[i++]);}
    else if(op===1)add(packed[i++],packed[i++]);
    else if(op===2||op===3){
      const [x0,y0]=cursor;
      const x1=packed[i++],y1=packed[i++],x2=packed[i++],y2=packed[i++];
      const x3=op===2?packed[i++]:x2,y3=op===2?packed[i++]:y2;
      for(let j=1;j<=8;j++){
        const t=j/8,s=1-t;
        const x=op===2?s*s*s*x0+3*s*s*t*x1+3*s*t*t*x2+t*t*t*x3:s*s*x0+2*s*t*x1+t*t*x2;
        const y=op===2?s*s*s*y0+3*s*s*t*y1+3*s*t*t*y2+t*t*t*y3:s*s*y0+2*s*t*y1+t*t*y2;
        add(x,y);
      }
    }else if(op===4){
      finish();
    }else return [];
  }
  if(implicitClose)finish();
  return areas;
}
