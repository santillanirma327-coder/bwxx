/** Resource deltas can arrive before the initial BFa list (including before level 185). */
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const before='e.prototype.gScmdDt=function(t){return this._scmdDic[t]}',after='e.prototype.gScmdDt=function(t){return this._scmdDic?this._scmdDic[t]:void 0}';
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let source=fs.readFileSync(file,'utf8');if(!source.includes(after)){if(source.split(before).length!==2)throw Error('Unexpected original BFa method lookup');source=source.replace(before,after);}source=source.split('\n').map(line=>line.includes(after)?line.trimEnd():line).join('\n');fs.writeFileSync(file,source);console.log('Native initial method lookup guard: '+rel);
}
