/** Bound random work while keeping complete original fixed gifts at their owned quantity. */
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export function completeFixedGiftIds(items,gifts){
 return Object.entries(gifts).filter(([id,row])=>{const item=items[id],rules=Object.values(row.rule??{});return item?.group===2&&item.type===1&&rules.length>0&&row.num===rules.length&&row.cond===''&&row.loss===''&&rules.every(r=>items[r.base_id]);}).map(([id])=>Number(id)).sort((a,b)=>a-b);
}
export function patchBagBatchClient(source,limit,fixedIds){
 if(!Number.isSafeInteger(limit)||limit<1||limit>32767||!Array.isArray(fixedIds)||fixedIds.some(id=>!Number.isSafeInteger(id)||id<1))throw Error('Invalid native gift batch policy');
 const before='this.maxNum=this.itemData.quantity,this.numberBar.setMaxNum(this.itemData.quantity),this.numberBar.setCurNum(this.itemData.quantity)',after='this.maxNum=2==i.group&&1==i.type&&'+JSON.stringify(fixedIds)+'.indexOf(this.itemData.base_id)<0?Math.min(this.itemData.quantity,'+limit+'):this.itemData.quantity,this.numberBar.setMaxNum(this.maxNum),this.numberBar.setCurNum(this.maxNum)';
 const a=source.indexOf('var BagBUseUi='),b=source.indexOf('__reflect(BagBUseUi.prototype',a);if(a<0||b<a)throw Error('Missing original batch view');let part=source.slice(a,b);
 if(!part.includes(after)){
  if(part.split(before).length===2)part=part.replace(before,after);
  else{const old=/this\.maxNum=2==i\.group&&1==i\.type(?:&&\[[\d,]*\]\.indexOf\(this\.itemData\.base_id\)<0)?\?Math\.min\(this\.itemData\.quantity,\d+\):this\.itemData\.quantity,this\.numberBar\.setMaxNum\(this\.maxNum\),this\.numberBar\.setCurNum\(this\.maxNum\)/g;const hits=part.match(old);if(hits?.length!==1)throw Error('Unexpected original batch controls');part=part.replace(old,after);}
 }
 return(source.slice(0,a)+part+source.slice(b)).split('\n').map(line=>line.includes('var BagBUseUi=')?line.trimEnd():line).join('\n');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const policy=JSON.parse(fs.readFileSync(path.join(root,'server/data/local-gameplay/random-gifts.json'),'utf8').replace(/^\uFEFF/,'')),items=JSON.parse(fs.readFileSync(path.join(root,'server/data/config/config/item_data.json'),'utf8')).get_data,gifts=JSON.parse(fs.readFileSync(path.join(root,'server/data/config/config/item_gift_data.json'),'utf8'))['@1'],fixedIds=completeFixedGiftIds(items,gifts);
 for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){const file=path.join(root,rel);fs.writeFileSync(file,patchBagBatchClient(fs.readFileSync(file,'utf8'),policy.maxRandomDrawsPerUse,fixedIds));console.log('Native random gift budget and complete fixed gifts: '+rel);}
}
