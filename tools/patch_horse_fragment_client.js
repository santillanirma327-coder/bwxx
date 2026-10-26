/** Keep native horse fragment group counts within the actual signed-int16 S17056 contract. */
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),send=JSON.parse(fs.readFileSync(path.join(root,'server/data/protocol/send.json'),'utf8'));
if(send[17056]?.find(r=>r.name==='num')?.type!=='int16')throw Error('Horse fragment count schema changed');
const before='o=Math.floor(i.quantity/n);',after='o=Math.floor(i.quantity/n);32==s.group&&(o=Math.min(o,32767));';
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let s=fs.readFileSync(file,'utf8');const a=s.indexOf('var BagDbComUi='),b=s.indexOf('__reflect(BagDbComUi.prototype',a);if(a<0||b<a)throw Error('Missing original fragment compose UI');let part=s.slice(a,b);
 if(!part.includes(after)){if(part.split(before).length!==2)throw Error('Unexpected original fragment quantity');part=part.replace(before,after);s=s.slice(0,a)+part+s.slice(b);}
 s=s.split('\n').map(line=>line.includes('var BagDbComUi=')?line.trimEnd():line).join('\n');fs.writeFileSync(file,s);console.log('Horse fragment native quantity bound: '+rel);
}
