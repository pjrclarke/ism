export class MinQueue<T extends {cost:number}> {
  private entries:T[]=[];

  push(entry:T) {
    const entries=this.entries;
    let index=entries.length;
    entries.push(entry);
    while(index>0){
      const parent=Math.floor((index-1)/2);
      if(entries[parent].cost<=entry.cost)break;
      entries[index]=entries[parent];
      index=parent;
    }
    entries[index]=entry;
  }

  pop():T|undefined {
    const entries=this.entries;
    const first=entries[0],last=entries.pop();
    if(!last||!entries.length)return first;
    let index=0;
    while(index*2+1<entries.length){
      const left=index*2+1,right=left+1;
      const child=right<entries.length&&entries[right].cost<entries[left].cost?right:left;
      if(entries[child].cost>=last.cost)break;
      entries[index]=entries[child];
      index=child;
    }
    entries[index]=last;
    return first;
  }
}
