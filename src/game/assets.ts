import * as T from 'three';
import type { Place } from '../model';
import type { Live } from '../live';

type Block=(point:T.Vector3,size:T.Vector3,color:number,rotation?:T.Quaternion,collide?:boolean)=>T.Mesh;
export type FacadeStyle='coffee'|'restaurant'|'grocery'|'news'|'fashion'|'pharmacy'|'general';
export type Frontage={center:[number,number],width:number,depth:number,bearing:number,style:FacadeStyle,accent?:string};

const schemes:Record<FacadeStyle,{fascia:string,shell:number,trims:number,lit:number}>={
  coffee:{fascia:'#78343a',shell:0xc99575,trims:0x643b37,lit:0xf1c47f},
  restaurant:{fascia:'#263e35',shell:0xbab78b,trims:0x435745,lit:0xe8b76c},
  grocery:{fascia:'#315241',shell:0xc3bca3,trims:0x435a4f,lit:0xd8d89c},
  news:{fascia:'#233a68',shell:0x9da9bd,trims:0x3e526b,lit:0xe7c892},
  fashion:{fascia:'#503b49',shell:0xc5aba4,trims:0x5a4856,lit:0xe5bda4},
  pharmacy:{fascia:'#244c61',shell:0xb2c8c5,trims:0x4a727e,lit:0xb7ddd5},
  general:{fascia:'#214956',shell:0x9faead,trims:0x50696d,lit:0xe5c890}
};
const time=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/London'});

export function createAssetFactory(parent:T.Group,block:Block){
  const textures=new Set<T.Texture>(),materials=new Set<T.Material>(),signs=new Map<string,T.Material>();
  function canvasTexture(width:number,height:number,paint:(ctx:CanvasRenderingContext2D)=>void){
    if(typeof document==='undefined')return undefined;
    const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d');if(!ctx)return undefined;
    paint(ctx);
    const texture=new T.CanvasTexture(canvas);texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=4;
    textures.add(texture);
    return {texture,ctx};
  }
  function signMaterial(key:string,label:string,background:string,foreground:string,aspect:number){
    const height=Math.max(64,Math.min(224,Math.floor(4096/aspect)));
    const width=Math.max(1,Math.round(height*aspect));
    const cacheKey=key+':'+width+'x'+height;
    const cached=signs.get(cacheKey);if(cached)return cached;
    const surface=canvasTexture(width,height,ctx=>{
      ctx.fillStyle=background;ctx.fillRect(0,0,width,height);
      ctx.fillStyle=foreground;
      ctx.textAlign='center';ctx.textBaseline='alphabetic';
      const available=width*.88, large=height*.82;
      ctx.font='bold '+large+'px system-ui';
      const fit=(line:string)=>large*available/Math.max(ctx.measureText(line).width,1);
      let lines=[label];
      if(fit(label)<height*.36&&label.includes(' ')){
        const words=label.replace(/ · /g,' ').split(/\s+/);
        for(let i=1;i<words.length;i++){
          const split=[words.slice(0,i).join(' '),words.slice(i).join(' ')];
          if(Math.min(...split.map(fit))>Math.min(...lines.map(fit)))lines=split;
        }
      }
      const size=Math.min(lines.length===1?large:height*.42,...lines.map(fit));
      ctx.font='bold '+size+'px system-ui';
      lines.forEach((line,i)=>{
        const metrics=ctx.measureText(line);
        const baseline=height/2+(i-(lines.length-1)/2)*size*1.1+(metrics.actualBoundingBoxAscent-metrics.actualBoundingBoxDescent)/2;
        ctx.fillText(line,width/2,baseline);
      });
    });
    const material=new T.MeshBasicMaterial({map:surface?.texture??null,color:surface?0xffffff:background,toneMapped:false});
    materials.add(material);signs.set(cacheKey,material);return material;
  }
  function plate(point:T.Vector3,width:number,height:number,rotation:T.Quaternion,material:T.Material){
    const object=new T.Mesh(new T.PlaneGeometry(width,height),material);
    object.position.copy(point);object.quaternion.copy(rotation);parent.add(object);
    return object;
  }
  function sign(point:T.Vector3,width:number,height:number,rotation:T.Quaternion,key:string,label:string,background:string,foreground:string){
    return plate(point,width,height,rotation,signMaterial(key,label,background,foreground,width/height));
  }
  const transform=(anchor:T.Vector3,bearing:number)=>{
    const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),bearing);
    return {rotation,p:(x:number,y:number,z:number)=>new T.Vector3(x,y,z).applyQuaternion(rotation).add(anchor)};
  };
  function retail(place:Place,access:T.Vector3,frontage?:Frontage){
    const style=frontage?.style??(place.category?.toLowerCase().includes('coffee')?'coffee':'general');
    const base=schemes[style];
    const tone=frontage?.accent?new T.Color(frontage.accent):undefined;
    const theme=tone&&frontage?.accent?{...base,fascia:frontage.accent,
      trims:tone.clone().lerp(new T.Color(0x525454),.21).getHex(),
      shell:tone.clone().lerp(new T.Color(base.shell),.72).getHex()}:base;
    const width=frontage?.width??1.85,depth=frontage?.depth??1.2;
    const height=style==='grocery'||style==='pharmacy'?1.52:1.76;
    const center=frontage?new T.Vector3(frontage.center[0],access.y,frontage.center[1]):access.clone().add(new T.Vector3(0,0,-depth/2-.86));
    const {rotation,p}=transform(center,frontage?.bearing??0),front=depth*.5;
    const box=(x:number,y:number,z:number,w:number,h:number,d:number,color:number)=>block(p(x,y,z),new T.Vector3(w,h,d),color,rotation,false);
    const shell=block(p(0,height*.49,0),new T.Vector3(width,height*.98,depth),theme.shell,rotation);
    box(0,height,0,width+.14,.13,depth+.14,theme.trims);
    box(0,.09,front+.03,width,.16,.09,theme.trims);
    box(0,height-.32,front+.055,width,.4,.14,theme.trims);
    const fascia=sign(p(0,height-.32,front+.132),width*.95,.34,rotation,place.id,place.name,theme.fascia,'#fff2dd');
    for(const side of [-1,1]){
      box(side*width*.466,height*.45,front+.07,width*.068,height*.88,.17,theme.trims);
      box(side*width*.471,height*.5,0,.08,height*.91,depth,theme.trims);
    }
    const window=canvasTexture(320,160,ctx=>{
      ctx.fillStyle='#302d32';ctx.fillRect(0,0,320,160);
      const glow=ctx.createLinearGradient(0,0,0,160);
      glow.addColorStop(0,'#ffe7b5');glow.addColorStop(.75,'#995e41');glow.addColorStop(1,'#342d38');
      ctx.fillStyle=glow;ctx.fillRect(11,9,298,145);
      ctx.fillStyle='#f8dcb0';ctx.fillRect(27,18,60,8);ctx.fillRect(230,18,59,8);
      if(style==='coffee'||style==='restaurant'){
        ctx.fillStyle='#6c4239';ctx.fillRect(14,112,292,16);ctx.fillRect(31,73,87,29);
        ctx.fillStyle='#ffe4bb';for(let i=0;i<5;i++)ctx.fillRect(145+i*25,99,13,12);
        ctx.fillStyle='#714d40';ctx.fillRect(205,67,64,5);
      }else{
        ctx.fillStyle='#694e48';
        for(let r=0;r<3;r++)ctx.fillRect(15,48+r*33,290,4);
        for(let row=0;row<3;row++)for(let col=0;col<11;col++){
          ctx.fillStyle=['#eee3c0','#dca27c','#728178','#be776e'][(row+col)%4];
          ctx.fillRect(21+col*25,34+row*33,15,13);
        }
      }
      ctx.fillStyle='rgba(215,238,242,.27)';ctx.beginPath();ctx.moveTo(10,14);ctx.lineTo(90,14);ctx.lineTo(45,153);ctx.lineTo(10,153);ctx.closePath();ctx.fill();
    });
    const glass=new T.MeshBasicMaterial({map:window?.texture??null,color:window?0xffffff:theme.lit,toneMapped:false});
    materials.add(glass);
    plate(p(0,height*.39,front+.093),width*.87,height*.58,rotation,glass);
    const interval=style==='grocery'||style==='news'?4:3;
    for(let i=1;i<interval;i++)box(width*(i/interval-.5),height*.4,front+.11,.052,height*.56,.07,theme.trims);
    box(0,height*.39,front+.13,width*.25,height*.58,.035,theme.trims);
    plate(p(0,height*.39,front+.153),width*.20,height*.49,rotation,glass);
    box(width*.065,height*.34,front+.16,.025,.10,.04,0xd8ac72);
    if(style==='coffee'||style==='restaurant'){
      box(0,height-.57,front+.18,width+.07,.08,.49,theme.trims);
      for(let i=0;i<7;i++)box((i/6-.5)*width,height-.55,front+.23,width/13,.025,.45,i%2?theme.shell:0xe3cfaf);
    }
    if(place.logo&&typeof document!=='undefined'){
      const logo=new T.Texture();
      const file=new Image();
      logo.colorSpace=T.SRGBColorSpace;textures.add(logo);
      const material=new T.MeshBasicMaterial({map:logo,transparent:true,toneMapped:false});
      materials.add(material);
      const maxWidth=Math.min(.64,width*.26),maxHeight=.23;
      const logoPlate=plate(p(0,height*.91,front+.145),1,1,rotation,material);
      logoPlate.visible=false;
      file.onload=()=>{
        if(!textures.has(logo))return;
        const ratio=file.naturalWidth/file.naturalHeight;
        const fittedHeight=Math.min(maxHeight,maxWidth/ratio);
        logoPlate.scale.set(fittedHeight*ratio,fittedHeight,1);
        logo.image=file;logo.needsUpdate=true;logoPlate.visible=true;
      };
      file.src=place.logo.path;
    }
    return {shell,fascia};
  }
  function gateway(place:Place,point:T.Vector3,bearing:number,stationName:string){
    const {rotation,p}=transform(point,bearing),exit=place.kind==='exit';
    const strip=exit?'#6f4933':'#174857',frame=exit?0x9b7857:0x48717a;
    for(const side of [-1,1]){
      block(p(side*1.11,.93,0),new T.Vector3(.22,1.86,.46),frame,rotation);
      block(p(side*1.11,.13,0),new T.Vector3(.34,.26,.58),0x887c6c,rotation,false);
      block(p(side*1.11,1.34,.24),new T.Vector3(.075,.44,.04),0xf1d8a7,rotation,false);
    }
    const beam=block(p(0,1.79,0),new T.Vector3(2.55,.45,.56),0x293f49,rotation);
    block(p(0,.027,0),new T.Vector3(2.02,.045,.53),0xc29b61,rotation,false);
    const key=stationName+' '+place.id;
    sign(p(0,1.79,.29),2.39,.38,rotation,key,place.name,strip,'#fff4d9');
    const other=transform(point,bearing+Math.PI);
    sign(other.p(0,1.79,.29),2.39,.38,other.rotation,key,place.name,strip,'#fff4d9');
    return beam;
  }
  function departureBoard(place:Place,point:T.Vector3,bearing:number){
    const {rotation,p}=transform(point,bearing);
    for(const side of [-1,1])block(p(side*.59,.76,0),new T.Vector3(.09,1.52,.12),0x465159,rotation,false);
    const shell=block(p(0,1.53,0),new T.Vector3(1.78,.66,.19),0x172b31,rotation,false);
    block(p(0,1.875,-.012),new T.Vector3(1.86,.08,.27),0x637b80,rotation,false);
    const panelWidth=1.67,panelHeight=.57,boardHeight=218,boardWidth=Math.round(boardHeight*panelWidth/panelHeight);
    const board=canvasTexture(boardWidth,boardHeight,()=>{});
    const material=new T.MeshBasicMaterial({map:board?.texture??null,color:board?0xffffff:0x222e30,toneMapped:false});
    materials.add(material);
    plate(p(0,1.53,.102),panelWidth,panelHeight,rotation,material);
    const status=(feed:Live)=>{
      if(!board)return;
      const {ctx,texture}=board;
      const write=(value:string,y:number,size:number,family:string)=>{
        ctx.font='bold '+size+'px '+family;
        const fit=Math.min(1,(boardWidth-44)/Math.max(ctx.measureText(value).width,1));
        ctx.font='bold '+size*fit+'px '+family;
        ctx.fillText(value,22,y);
      };
      ctx.fillStyle='#142529';ctx.fillRect(0,0,boardWidth,boardHeight);
      ctx.fillStyle='#254651';ctx.fillRect(0,0,boardWidth,51);
      ctx.fillStyle='#fff6de';write('PLATFORM '+(place.platform??'—'),37,37,'system-ui');
      ctx.fillStyle='#ffda8a';ctx.font='bold 30px ui-monospace, monospace';
      const services=feed.departures.filter(service=>service.platform===place.platform).slice(0,2);
      if(services.length)services.forEach((service,i)=>{
        const y=99+i*53;
        const scheduled=time.format(Date.parse(service.scheduled));
        const expected=service.cancelled?'CANCELLED':service.expected?time.format(Date.parse(service.expected)):'UNKNOWN';
        write(scheduled+'  '+service.destination+'  '+expected,y,30,'ui-monospace, monospace');
      });
      else write('Departures unavailable',110,33,'system-ui');
      ctx.fillStyle='#d1e1de';
      write(feed.mode==='demo'?'SIMULATED DATA':services.length?'SCHEDULED · DESTINATION · EXPECTED':'CHECK STATION DISPLAYS',198,23,'system-ui');
      texture.needsUpdate=true;
    };
    return {shell,status};
  }
  function ticketBarrier(point:T.Vector3,bearing:number){
    const {rotation,p}=transform(point,bearing);
    let post:T.Mesh|undefined;
    for(const x of [-1.55,-.52,.52,1.55]){
      post=block(p(x,.37,0),new T.Vector3(.19,.74,.66),0x6b7479,rotation);
      block(p(x,.75,.08),new T.Vector3(.21,.075,.48),0x2e454e,rotation,false);
      block(p(x,.63,.34),new T.Vector3(.11,.055,.05),0x5ec8a5,rotation,false);
    }
    return post;
  }
  function facility(place:Place,point:T.Vector3,bearing:number){
    if(place.kind==='barrier')return ticketBarrier(point,bearing);
    const {rotation,p}=transform(point,bearing);
    if(place.kind==='lift'||place.kind==='stair'||place.kind==='escalator'){
      const type=place.kind==='lift'?'Lift':place.kind==='stair'?'Stairs':'Escalator';
      const frame=block(p(0,.72,-.54),new T.Vector3(1.14,1.44,.19),0x435862,rotation,false);
      const inset=place.kind==='lift'?0x8c9899:0x967964;
      if(place.kind==='lift'){
        for(const side of [-1,1])block(p(side*.256,.54,-.43),new T.Vector3(.49,1.09,.07),inset,rotation,false);
        block(p(.63,.52,-.35),new T.Vector3(.12,.25,.06),0x25383d,rotation,false);
      }else{
        for(let i=0;i<5;i++)block(p(0,.08+i*.055,-.31-i*.07),new T.Vector3(1.07,.12,.19),inset,rotation,false);
        for(const side of [-1,1])block(p(side*.58,.36,-.44),new T.Vector3(.055,.11,.47),0x425860,rotation,false);
      }
      sign(p(0,1.26,-.43),1.04,.22,rotation,type,type,'#263f48','#f7ebd3');
      return frame;
    }
    if(place.kind==='seating'){
      for(const side of [-1,1])block(p(side*.47,.16,-.55),new T.Vector3(.1,.33,.4),0x53666a,rotation);
      const seat=block(p(0,.34,-.56),new T.Vector3(1.25,.09,.41),0xa87957,rotation);
      block(p(0,.58,-.73),new T.Vector3(1.23,.36,.075),0x946b4c,rotation,false);
      return seat;
    }
    const screen=place.kind==='ticket-machine'||place.kind==='help'||place.kind==='assistance';
    const booth=block(p(0,.46,-.54),new T.Vector3(screen?.48:1.06,.92,screen?.25:.39),screen?0x397382:0x647881,rotation,false);
    block(p(0,.93,-.52),new T.Vector3(screen?.54:1.14,.085,screen?.32:.47),0x203d47,rotation,false);
    sign(p(0,.73,-.327),screen?.43:1,.26,rotation,place.id,place.name,'#284d59','#f9f1df');
    return booth;
  }
  const tiles=canvasTexture(256,256,ctx=>{
    ctx.fillStyle='#b8b6ab';ctx.fillRect(0,0,256,256);
    for(let row=0;row<2;row++)for(let col=0;col<4;col++){
      const grey=204+(col*3+row*5)%5;
      ctx.fillStyle='rgb('+grey+','+(grey-2)+','+(grey-9)+')';
      ctx.fillRect(col*64+1,row*128+1,63,127);
    }
    ctx.fillStyle='rgba(109,103,90,.10)';for(let n=0;n<360;n++)ctx.fillRect((n*73)%256,(n*31)%256,1,1);
  });
  if(tiles){tiles.texture.wrapS=tiles.texture.wrapT=T.RepeatWrapping;tiles.texture.repeat.set(.46,.46);}
  const tileMaterial=new T.MeshStandardMaterial({color:0xddd8c8,map:tiles?.texture??null,roughness:.69});
  materials.add(tileMaterial);
  return {retail,gateway,departureBoard,facility,tileMaterial,sign,dispose(){
    materials.forEach(material=>material.dispose());textures.forEach(texture=>texture.dispose());textures.clear();
  }};
}
