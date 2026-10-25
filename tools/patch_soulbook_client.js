/** Full inventory replacement must refresh the open book and skill material counters. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const changes=[['SbCtrl','this.checkGroupRed(t)},e.prototype.clearCtrlState','this.checkGroupRed(t),this.udHandler()},e.prototype.clearCtrlState'],['BackpackCtrl','this.updateRedTiShi()):e.storagetype==BackpackConst.storageTypeGroup.godAnimal','this.updateRedTiShi(),SbCtrl.gInst().goodsChange(!0)):e.storagetype==BackpackConst.storageTypeGroup.godAnimal']];
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let source=fs.readFileSync(file,'utf8');
 for(const [name,before,after]of changes){const start=source.indexOf('var '+name+'='),end=source.indexOf('__reflect('+name+'.prototype',start);if(start<0||end<start)throw Error('Missing '+name);let part=source.slice(start,end);if(!part.includes(after)){if(part.split(before).length!==2)throw Error('Unexpected '+name+' refresh');part=part.replace(before,after);source=source.slice(0,start)+part+source.slice(end);}}
 source=source.split('\n').map(line=>changes.some(([name,,after])=>line.includes('var '+name+'=')||line.includes(after))?line.trimEnd():line).join('\n');fs.writeFileSync(file,source);console.log('Book inventory refresh: '+rel);
}
