/** Native countdowns can lag the server by a second. Keep their quote in range. */
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const before='prototype.gTimeConfig=function(t){var e=this.gConfData("dragon_vein_data_json","cdLoss");if(e)for(var i in e){var s=e[i];if(t>=s.left_low&&t<=s.left_up)return s}}';
const after='prototype.gTimeConfig=function(t){var e=this.gConfData("dragon_vein_data_json","cdLoss"),i=this.gConfData("dragon_vein_data_json","base"),s=Number(i&&i.cancel_cd&&i.cancel_cd.val);if(!isFinite(t)||t<=0||!isFinite(s)||s<=0)return;t=Math.min(Math.ceil(t),s);if(e)for(var r in e){var n=e[r];if(t>=n.left_low&&t<=n.left_up)return n}}';
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let source=fs.readFileSync(file,'utf8');
 if(!source.includes(after)){if(source.split(before).length!==2)throw Error('Unexpected DgnModel cooldown quote');source=source.replace(before,after);}
 source=source.split('\n').map(line=>line.includes('var DgnModel=')?line.trimEnd():line).join('\n');fs.writeFileSync(file,source);
 console.log('Dragon cooldown quote: '+rel);
}
