/** A choice box is group 2 AND type 3/4; other type-4 items include real gold packs. */
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const before='return e&&(2==e.group&&3==e.type||4==e.type)?!0:!1}',after='return e&&2==e.group&&(3==e.type||4==e.type)?!0:!1}';
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let s=fs.readFileSync(file,'utf8');const a=s.indexOf('e.prototype.getIsChoiceGift=function'),b=s.indexOf(',e.prototype.getIsHongbao=',a);if(a<0||b<a)throw Error('Missing original choice predicate');let part=s.slice(a,b);
 if(!part.includes(after)){if(part.split(before).length!==2)throw Error('Unexpected original choice predicate');part=part.replace(before,after);s=s.slice(0,a)+part+s.slice(b);}
 s=s.split('\n').map(line=>line.includes('e.prototype.getIsChoiceGift=function')?line.trimEnd():line).join('\n');fs.writeFileSync(file,s);console.log('Choice gift group predicate: '+rel);
}
