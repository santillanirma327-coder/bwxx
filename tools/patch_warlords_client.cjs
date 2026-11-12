// Preserve the original native podium; recover a server reply received before its skin is ready.
'use strict';
const fs=require('node:fs'),path=require('node:path');
function apply(source){
 const start=source.indexOf('var WarlTopUi='),end=source.indexOf('__reflect(WarlTopUi',start);
 if(start<0||end<start)throw Error('Original WarlTopUi was not found');
 const original='this.addVTapLit(this.cp34,l,this),this.addVTapLit(this.cp7,l,this)},e.prototype.onBtnClick=',replacement='this.addVTapLit(this.cp34,l,this),this.addVTapLit(this.cp7,l,this),this.m_curModel.scmd14246Data&&this.s14246Hdlr(null)},e.prototype.onBtnClick=';
 const clean=value=>value.split('\n').map(line=>line.includes('this.m_curModel.scmd14246Data&&this.s14246Hdlr(null)')?line.replace(/[ \t\r]+$/,''):line).join('\n');
 const block=source.slice(start,end);if(block.includes(replacement))return clean(source);
 if(block.split(original).length!==2)throw Error('Original podium initialization changed');
 return clean(source.slice(0,start)+block.replace(original,replacement)+source.slice(end));
}
module.exports={apply};
if(require.main===module)for(const file of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const target=path.resolve(__dirname,'..',file),source=fs.readFileSync(target,'utf8');fs.writeFileSync(target,apply(source));console.log('Patched original podium:',file);
}
