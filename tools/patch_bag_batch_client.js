/** Bound native ordinary-gift batch controls to the local synchronous random-work budget. */
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),policy=JSON.parse(fs.readFileSync(path.join(root,'server/data/local-gameplay/random-gifts.json'),'utf8').replace(/^\uFEFF/,'')),limit=policy.maxRandomDrawsPerUse;
if(!Number.isSafeInteger(limit)||limit<1||limit>32767)throw Error('Invalid native gift batch limit');
const before='this.maxNum=this.itemData.quantity,this.numberBar.setMaxNum(this.itemData.quantity),this.numberBar.setCurNum(this.itemData.quantity)',after='this.maxNum=2==i.group&&1==i.type?Math.min(this.itemData.quantity,'+limit+'):this.itemData.quantity,this.numberBar.setMaxNum(this.maxNum),this.numberBar.setCurNum(this.maxNum)';
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let s=fs.readFileSync(file,'utf8');const a=s.indexOf('var BagBUseUi='),b=s.indexOf('__reflect(BagBUseUi.prototype',a);if(a<0||b<a)throw Error('Missing original batch view');let part=s.slice(a,b);
 if(!part.includes(after)){if(part.split(before).length===2)part=part.replace(before,after);else{const old=/this\.maxNum=2==i\.group&&1==i\.type\?Math\.min\(this\.itemData\.quantity,\d+\):this\.itemData\.quantity,this\.numberBar\.setMaxNum\(this\.maxNum\),this\.numberBar\.setCurNum\(this\.maxNum\)/g;const hits=part.match(old);if(hits?.length!==1)throw Error('Unexpected original batch controls');part=part.replace(old,after);}s=s.slice(0,a)+part+s.slice(b);}
 s=s.split('\n').map(line=>line.includes('var BagBUseUi=')?line.trimEnd():line).join('\n');fs.writeFileSync(file,s);console.log('Native ordinary gift batch bound: '+rel);
}
