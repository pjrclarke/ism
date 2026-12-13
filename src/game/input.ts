export const bindings={forward:'KeyW',back:'KeyS',left:'KeyA',right:'KeyD',interact:'KeyE',pause:'Escape',reset:'KeyR',camera:'KeyC',precision:'ShiftLeft',brake:'Space'};
export type Action=keyof typeof bindings;
export type Keys=typeof bindings;
const arrow:Partial<Record<string,Action>>={ArrowUp:'forward',ArrowDown:'back',ArrowLeft:'left',ArrowRight:'right'};
const movement=new Set<Action>(['forward','back','left','right','precision','brake']);

export function createInput(host:HTMLElement,stick:HTMLElement,onAction:(action:Action)=>void,onLook:(azimuth:number,elevation:number)=>void,onZoom:(delta:number)=>void,keys:()=>Keys,enabled:()=>boolean){
  const controller=new AbortController(),options={signal:controller.signal};
  const pressed=new Set<string>();
  let touchX=0,touchY=0,stickPointer=-1,lookPointer=-1,lastX=0,lastY=0;
  let pauseOnRelease=false;
  let gamepadLatch:boolean[]=[];
  const clear=()=>{pressed.clear();pauseOnRelease=false;touchX=touchY=0;stick.style.setProperty('--stick-x','0px');stick.style.setProperty('--stick-y','0px');};
  window.addEventListener('keydown',event=>{
    if(event.altKey||event.ctrlKey||event.metaKey||!enabled())return;
    const target=event.target as HTMLElement|null;
    if(target?.closest('input,select,textarea,dialog'))return;
    const action=Object.keys(bindings).find(key=>keys()[key as Action]===event.code) as Action|undefined ?? arrow[event.code] ?? (event.code==='ShiftRight'&&keys().precision==='ShiftLeft'?'precision':undefined);
    if(!action)return;
    if(target?.closest('button,a')&&(event.code==='Space'||event.code==='Enter'))return;
    event.preventDefault();
    if(action==='pause'&&event.code==='Escape'){pauseOnRelease=true;return;}
    if(movement.has(action))pressed.add(event.code);
    else if(!event.repeat)onAction(action);
  },options);
  window.addEventListener('keyup',event=>{
    pressed.delete(event.code);
    if(event.code==='Escape'&&pauseOnRelease){
      pauseOnRelease=false;event.preventDefault();
      if(enabled())onAction('pause');
    }
  },options);
  window.addEventListener('blur',clear,options);
  host.addEventListener('pointerdown',event=>{
    if(event.button!==0||!enabled())return;
    host.focus({preventScroll:true});
    lookPointer=event.pointerId;lastX=event.clientX;lastY=event.clientY;host.setPointerCapture(lookPointer);
  },options);
  host.addEventListener('pointermove',event=>{
    if(event.pointerId===lookPointer&&enabled()){
      onLook(lastX-event.clientX,lastY-event.clientY);
      lastX=event.clientX;lastY=event.clientY;
    }
  },options);
  for(const event of ['pointerup','pointercancel','lostpointercapture'])host.addEventListener(event,()=>lookPointer=-1,options);
  host.addEventListener('wheel',event=>{if(enabled()){event.preventDefault();onZoom(event.deltaY);}}, {...options,passive:false});
  function updateStick(event:PointerEvent){
    const rect=stick.getBoundingClientRect(),half=rect.width*.36;
    const dx=(event.clientX-rect.left-rect.width/2)/half,dy=(event.clientY-rect.top-rect.height/2)/half;
    const length=Math.max(1,Math.hypot(dx,dy));
    touchX=dx/length;touchY=dy/length;
    stick.style.setProperty('--stick-x',touchX*half+'px');stick.style.setProperty('--stick-y',touchY*half+'px');
  }
  stick.addEventListener('pointerdown',event=>{
    if(!enabled())return;
    stickPointer=event.pointerId;stick.setPointerCapture(stickPointer);updateStick(event);
  },options);
  stick.addEventListener('pointermove',event=>{if(event.pointerId===stickPointer)updateStick(event);},options);
  for(const event of ['pointerup','pointercancel','lostpointercapture'])stick.addEventListener(event,()=>{stickPointer=-1;clear();},options);
  return {clear,dispose:()=>controller.abort(),read(){
    const active=enabled();
    const down=(action:Action)=>pressed.has(keys()[action])||[...pressed].some(code=>arrow[code]===action);
    let x=Number(down('right'))-Number(down('left'))+touchX;
    let z=Number(down('back'))-Number(down('forward'))+touchY;
    const pad=navigator.getGamepads?.().find(Boolean);
    if(pad){
      const axis=(i:number)=>Math.abs(pad.axes[i]??0)>.17?pad.axes[i]:0;
      if(active){x+=axis(0);z+=axis(1);onLook(-axis(2)*12,-axis(3)*12);}
      const actions:Action[]=['interact','pause','reset','camera'];
      for(const [i,button] of [0,9,2,3].entries()){
        const down=pad.buttons[button]?.pressed??false;
        if(down&&!gamepadLatch[i]&&(active||actions[i]==='pause'))onAction(actions[i]);
        gamepadLatch[i]=down;
      }
    }else gamepadLatch=[];
    const length=Math.max(1,Math.hypot(x,z));
    return {x:active?x/length:0,z:active?z/length:0,precision:active&&(down('precision')||keys().precision==='ShiftLeft'&&pressed.has('ShiftRight')),brake:active&&down('brake')};
  }};
}

