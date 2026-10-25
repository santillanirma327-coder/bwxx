/** Advanced multi-draw is ten, so its native daily-boundary check must use the selected config. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const before='this.cjDt.cur>this.cjDt.max-15',after='this.cjDt.cur>this.cjDt.max-this.m_curCtrl.getTreCfg(this.selectType).times';
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,relative);let source=fs.readFileSync(file,'utf8'),start=source.indexOf('var XunBUi='),end=source.indexOf('__reflect(XunBUi.prototype',start);
 if(start<0||end<start)throw Error('Missing native treasure view');let part=source.slice(start,end);
 if(!part.includes(after)){if(part.split(before).length!==2)throw Error('Unexpected native treasure limit check');part=part.replace(before,after);source=source.slice(0,start)+part+source.slice(end);}
 source=source.split('\n').map(line=>line.includes('var XunBUi=')?line.trimEnd():line).join('\n');fs.writeFileSync(file,source);console.log('Treasure daily boundary fixed: '+relative);
}
