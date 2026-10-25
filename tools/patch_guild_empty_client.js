/** R18000 uses lev0 for an unguilded character; there is deliberately no level0 reward row. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const before='var i=this.gGdCfg4(e.lev),s={};',after='var i=this.gGdCfg4(e.lev)||(0===e.lev?{exp:0}:null),s={};';
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,relative);let text=fs.readFileSync(file,'utf8'),start=text.indexOf('e.prototype.sd18000Hdr=function'),end=text.indexOf('e.prototype.send18001Msg=',start);
 if(start<0||end<start)throw Error('Missing guild handler');const part=text.slice(start,end);
 if(!part.includes(after)){if(part.split(before).length!==2)throw Error('Unexpected empty guild handler');text=text.slice(0,start)+part.replace(before,after)+text.slice(end);fs.writeFileSync(file,text);}
 text=text.split('\n').map(line=>line.includes('e.prototype.sd18000Hdr=function')?line.trimEnd():line).join('\n');fs.writeFileSync(file,text);
 console.log('Guild empty level fixed: '+relative);
}
