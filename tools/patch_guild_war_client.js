/** Hydrate cached box data when its response arrived before the skin listener. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const before='this.scAward.verticalScrollBar.autoVisibility=!1},e.prototype.onDestroy';
const after='this.scAward.verticalScrollBar.autoVisibility=!1;var i=GldWrCtrl.gInst().awardInfo;i&&Array.isArray(i.boxLs)&&this.updateView({getDataArray:function(){return[i]}})},e.prototype.onDestroy';
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let source=fs.readFileSync(file,'utf8');const a=source.indexOf('var GldWrAward='),b=source.indexOf('__reflect(GldWrAward.prototype',a);if(a<0||b<a)throw Error('Missing guild war award view');
 let part=source.slice(a,b);if(!part.includes(after)){if(part.split(before).length!==2)throw Error('Unexpected guild war award initialization');part=part.replace(before,after);source=source.slice(0,a)+part+source.slice(b);}
 source=source.split('\n').map(line=>line.includes('var GldWrAward=')?line.trimEnd():line).join('\n');fs.writeFileSync(file,source);console.log('Guild war award hydration: '+rel);
}
