const signedArea=ring=>ring.reduce((sum,[x,y],i)=>{
  const [xx,yy]=ring[(i+1)%ring.length];
  return sum+x*yy-y*xx;
},0)/2;

function contour(cells,columns,rows){
  const filled=new Set(cells),vertices=new Map();
  const stride=columns+1;
  function edge(a,b){
    if(vertices.has(a))return false;
    vertices.set(a,b);return true;
  }
  for(const cell of cells){
    const x=cell%columns,y=Math.floor(cell/columns);
    const a=y*stride+x,b=a+1,c=b+stride,d=a+stride;
    if((y===0||!filled.has(cell-columns))&&!edge(a,b))return [];
    if((x===columns-1||!filled.has(cell+1))&&!edge(b,c))return [];
    if((y===rows-1||!filled.has(cell+columns))&&!edge(c,d))return [];
    if((x===0||!filled.has(cell-1))&&!edge(d,a))return [];
  }
  const rings=[];
  while(vertices.size){
    const start=vertices.keys().next().value;
    const ring=[];
    let current=start;
    do{
      ring.push([current%stride,Math.floor(current/stride)]);
      const next=vertices.get(current);
      vertices.delete(current);
      if(next===undefined)return [];
      current=next;
    }while(current!==start);
    const corners=ring.filter(([x,y],i)=>{
      const before=ring.at(i-1),after=ring[(i+1)%ring.length];
      return !((before[0]===x&&x===after[0])||(before[1]===y&&y===after[1]));
    });
    if(corners.length>=3)rings.push(corners);
  }
  return rings.sort((a,b)=>Math.abs(signedArea(b))-Math.abs(signedArea(a)));
}

export function traceScan(image,anchors){
  const {width,height,data}=image;
  const stride=Math.max(1,Math.ceil(Math.max(width,height)/450));
  const columns=Math.floor(width/stride),rows=Math.floor(height/stride);
  if(columns<15||rows<15)return [];
  const size=columns*rows,blocked=new Uint8Array(size),visited=new Uint8Array(size);
  for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
    let dark=0;
    for(let y=0;y<stride;y++)for(let x=0;x<stride;x++){
      const offset=((row*stride+y)*width+column*stride+x)*4;
      if(data[offset+3]>150&&data[offset]*.2126+data[offset+1]*.7152+data[offset+2]*.0722<115)dark++;
    }
    if(dark>=Math.max(1,stride*stride*.19))blocked[row*columns+column]=1;
  }
  const outlines=[];
  for(const {x,y} of anchors.slice(0,24)){
    const j=Math.floor(x/stride),i=Math.floor(y/stride);
    if(j<1||j>=columns-1||i<1||i>=rows-1)continue;
    const start=[i*columns+j,(i+1)*columns+j,(i-1)*columns+j,i*columns+j-1,i*columns+j+1].find(cell=>!blocked[cell]);
    if(start===undefined||visited[start])continue;
    const cells=[start];
    visited[start]=1;
    let touchesBorder=false;
    for(const cell of cells){
      const col=cell%columns,row=Math.floor(cell/columns);
      if(col===0||col===columns-1||row===0||row===rows-1)touchesBorder=true;
      for(const next of [col>0?cell-1:-1,col<columns-1?cell+1:-1,row>0?cell-columns:-1,row<rows-1?cell+columns:-1]){
        if(next<0||blocked[next]||visited[next])continue;
        visited[next]=1;cells.push(next);
      }
    }
    if(touchesBorder||cells.length<size*.008||cells.length>size*.64)continue;
    const [outer,...inner]=contour(cells,columns,rows);
    if(!outer||outer.length>220)continue;
    if(inner.some(hole=>Math.abs(signedArea(hole))>Math.abs(signedArea(outer))*.015))continue;
    outlines.push(outer.map(([x,y])=>[x*stride,y*stride]));
  }
  return outlines;
}
