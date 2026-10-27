/** Clear exact consumed hero choices only after a durable successful soul upgrade. */
import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const before='var i=e.hero_id;return void this.soulUpdateList(e.res,i)',after='var i=e.hero_id;this.clearSaveStarUpChoiceData(HeroConst.starUpDataType.all);return void this.soulUpdateList(e.res,i)';
for(const rel of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,rel);let src=fs.readFileSync(file,'utf8'),a=src.indexOf('e.prototype.on20091='),b=src.indexOf(',e.prototype.soulUpdateList=',a);if(a<0||b<a)throw Error('Missing original soul acknowledgement');let part=src.slice(a,b);
 if(!part.includes(after)){if(part.split(before).length!==2)throw Error('Unexpected original soul acknowledgement');src=src.slice(0,a)+part.replace(before,after)+src.slice(b);}
 {const a=src.indexOf('var HeroMainUi='),b=src.indexOf('__reflect(HeroMainUi.prototype',a),before='r.clearSaveStarUpChoiceData(HeroConst.starUpDataType.all),"infoui"==t?',after='ViewMgr.gInst().viewIsVisible(ViewConst.soulStUI)||r.clearSaveStarUpChoiceData(HeroConst.starUpDataType.all),"infoui"==t?';if(a<0||b<a)throw Error('Missing original hero main');let part=src.slice(a,b);if(!part.includes(after)){if(part.split(before).length!==2)throw Error('Unexpected original hero tab refresh');src=src.slice(0,a)+part.replace(before,after)+src.slice(b);}}
 src=src.split('\n').map(line=>(line.includes('var HeroCtrl=')||line.includes('e.prototype.on20091=')||line.includes('var HeroMainUi=')||line.includes('viewIsVisible(ViewConst.soulStUI)||r.clearSaveStarUpChoiceData'))?line.trimEnd():line).join('\n');fs.writeFileSync(file,src);console.log('Native consumed soul material choices and modal refresh protection: '+rel);
}
