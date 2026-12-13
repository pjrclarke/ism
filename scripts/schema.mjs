import { writeFile } from 'node:fs/promises';
import { toJSONSchema } from 'zod';
import { modelSchema } from '../src/model.ts';
const schema = toJSONSchema(modelSchema,{target:'draft-2020-12'});
schema.$id='urn:stationway:station:1';
await writeFile(new URL('../data/station.v1.schema.json',import.meta.url),JSON.stringify(schema,null,2)+'\n');
