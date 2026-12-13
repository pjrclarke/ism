import { closedPaths } from './pdf-paths.mjs';

export function vectorEvidence(list,viewport,OPS,Util,{maxPaths=1500,maxPoints=5000,recordCommands=false}={}){
  const fillOps=new Set([OPS.fill,OPS.eoFill,OPS.fillStroke,OPS.eoFillStroke,OPS.closeFillStroke,OPS.closeEOFillStroke]);
  const records=[],vectorBounds=[],stack=[];
  let state={matrix:[1,0,0,1,0,0],fill:null,stroke:null,lineWidth:1,clipped:false};
  let pointCount=0;
  for(let i=0;i<list.fnArray.length;i++){
    const op=list.fnArray[i],args=list.argsArray[i]??[];
    if(op===OPS.save||op===OPS.paintFormXObjectBegin)stack.push({...state});
    if(op===OPS.restore||op===OPS.paintFormXObjectEnd)state=stack.pop()??state;
    if(op===OPS.transform)state.matrix=Util.transform(state.matrix,args);
    if(op===OPS.paintFormXObjectBegin&&args[0]?.length===6)state.matrix=Util.transform(state.matrix,args[0]);
    if(op===OPS.setFillRGBColor)state.fill=args[0];
    if(op===OPS.setStrokeRGBColor)state.stroke=args[0];
    if(op===OPS.setLineWidth)state.lineWidth=args[0];
    if(op===OPS.clip||op===OPS.eoClip)state.clipped=true;
    if(op!==OPS.constructPath||vectorBounds.length>=maxPaths)continue;
    const bounds=args[2];
    if(bounds?.length!==4||!Array.from(bounds).every(Number.isFinite))continue;
    const matrix=Util.transform(viewport.transform,state.matrix);
    const project=(x,y)=>{const point=[x,y];Util.applyTransform(point,matrix);return point;};
    const box=[[bounds[0],bounds[1]],[bounds[0],bounds[3]],[bounds[2],bounds[1]],[bounds[2],bounds[3]]].map(([x,y])=>project(x,y));
    const projected=[Math.min(...box.map(p=>p[0])),Math.min(...box.map(p=>p[1])),Math.max(...box.map(p=>p[0])),Math.max(...box.map(p=>p[1]))];
    vectorBounds.push(projected);
    if(pointCount>=maxPoints)continue;
    const commands=args[1]?.[0];
    const filled=fillOps.has(args[0]);
    const rings=closedPaths(commands,project,filled);
    const points=rings.reduce((sum,ring)=>sum+ring.length,0);
    if(!points||pointCount+points>maxPoints)continue;
    pointCount+=points;
    records.push({operator:i,paint:filled?'fill':'stroke',fill:state.fill,stroke:state.stroke,lineWidth:state.lineWidth,clipped:state.clipped,
      matrix,bounds:projected,rings,...(recordCommands&&commands?{commands:Array.from(commands)}:{})});
  }
  return {records,vectorBounds};
}

