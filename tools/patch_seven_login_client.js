/** Force re-evaluation of the selected login day after every authoritative panel refresh. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const before='this.selectDay(e)},e.prototype.selectDay=function(t){if(this.info&&t!=this.select_day){';
const after='this.selectDay(e,!0)},e.prototype.selectDay=function(t,force){if(this.info&&(force||t!=this.select_day)){';
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let s=fs.readFileSync(file,'utf8');const a=s.indexOf('var SevenLoginUi='),b=s.indexOf('__reflect(SevenLoginUi.prototype',a);if(a<0||b<a)throw Error('Missing original seven-day view');
 let part=s.slice(a,b);if(!part.includes(after)){if(part.split(before).length!==2)throw Error('Unexpected original day selection');part=part.replace(before,after);s=s.slice(0,a)+part+s.slice(b);}
 s=s.split('\n').map(line=>line.includes('var SevenLoginUi=')?line.trimEnd():line).join('\n');fs.writeFileSync(file,s);console.log('Seven-day day-selection refresh: '+rel);
}
