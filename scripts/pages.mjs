import { copyFile, mkdir } from 'node:fs/promises';

for(const page of ['planner','admin']){
  const directory=new URL('../dist-pages/'+page+'/',import.meta.url);
  await mkdir(directory,{recursive:true});
  await copyFile(new URL('../dist-pages/index.html',import.meta.url),new URL('index.html',directory));
}
