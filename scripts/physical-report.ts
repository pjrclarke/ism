import { writeFile } from 'node:fs/promises';
import source from '../data/kings-cross-preview.json';
import demo from '../data/riverside-game.json';
import { stationSchema } from '../src/model';
import { validatePhysicalLevel } from '../src/game/validation';

const results=[];
for(const raw of [source,demo])results.push(await validatePhysicalLevel(stationSchema.parse(raw)));
await writeFile(new URL('../data/physical-connectivity.json',import.meta.url),JSON.stringify(results,null,2)+'\n');
for(const report of results){
  console.log(report.station, report.entrances, 'entrances,',report.probes, 'collision probes,',report.findings.length,'findings');
  console.log(report.findings.filter(item=>item.type==='access'&&item.id.includes('platform')));
}
