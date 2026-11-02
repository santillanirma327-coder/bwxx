'use strict';
const fs=require('node:fs'),path=require('node:path'),marker='/* maze-order-v2 */';
function apply(source){
  if(source.includes(marker))return source;
  const a=source.indexOf('var MzCtrl='),b=source.indexOf('__reflect(MzCtrl.prototype',a);if(a<0||b<a)throw Error('Missing native maze controller');
  let body=source.slice(a,b);
  for(const [from,to]of [
    ['e.prototype.clearCtrlState=function(){this.baseDt=null,','e.prototype.clearCtrlState=function(){this.zlInfo=null,this.advUiDt=null,this.zlRed=!1,this._isZlOpen=!1,this._isAcTop=!1,this.baseDt=null,'],
    ['this.baseDt.isZLR=t,','this.baseDt&&(this.baseDt.isZLR=t),'],
    ['e.prototype.cActiveUi=function(){this.closeView(ViewConst.ysEctAdvUi)}','e.prototype.cActiveUi=function(){this.closeView(ViewConst.mazeZlAdvUi)}'],
    ['e.desc=this.gLang("7722")','e.desc="解锁秘境战令进阶奖励，立即获得1980元宝和限定气泡；达到对应经验后领取本期进阶奖励。"'],
  ]){if(body.split(to).length===2&&!body.includes(from))continue;if(body.split(from).length!==2)throw Error('Unexpected native maze handler: '+from);body=body.replace(from,to);}
  body=body.replaceAll('是否确认充值？','是否确认使用元宝购买？');
  return marker+'\n'+source.slice(0,a)+body+source.slice(b);
}
if(require.main===module){const file=process.argv[2]||path.resolve(__dirname,'../client/js/main.min_e2686cb9.js');fs.writeFileSync(file,apply(fs.readFileSync(file,'utf8')));}
module.exports={apply};
