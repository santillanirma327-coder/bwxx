/** Match the native reset prompt/action with travel_world_data.reset_money (6 yuan). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const begin='/* BWXX_WORLD_DICE_FIX_BEGIN */',end='/* BWXX_WORLD_DICE_FIX_END */';
const patch=`
${begin}
(function () {
  var initRole=DiceUi.prototype.initRole;
  DiceUi.prototype.initRole=function (position,direction,model) {
    // A new role may have no equipped display figure (id 0). Use BWXX's base Cao Xiu animation.
    if(!model)model=GlobalCtrl.gInst().getSkinModelRes(10101001,'101010');
    return initRole.call(this,position,direction,model);
  };
  function eligible(ctrl) {
    var role=RoleCtrl.gInst().getRoleInfo(),required=Number(ctrl.getInfoByKey('reset_money'));
    return !!role && isFinite(required) && role.every_day_charge>=required;
  }
  var received=DiceCtrl.prototype.rd20501;
  DiceCtrl.prototype.rd20501=function () {
    received.apply(this,arguments);
    if(this.infoDt){this.infoDt.isRecharge=eligible(this);this.sendEvent(DiceConst.EVT8,this.infoDt.isRecharge);}
  };
  DiceCtrl.prototype.rechargeChange=function () {
    if(this.infoDt){this.infoDt.isRecharge=eligible(this);this.sendEvent(DiceConst.EVT8,this.infoDt.isRecharge);this.getRed();}
  };
  DiceCtrl.prototype.onResetBtn=function () {
    if(!this.infoDt)return;
    this.cDGOverUi();
    if(this.infoDt.round>=this.infoDt.max_round)return;
    if(eligible(this))this.sd20503();else RechargeCtrl.gInst().sRecharge();
  };
  var red=DiceCtrl.prototype.getRed;
  DiceCtrl.prototype.getRed=function () {
    var result=red.apply(this,arguments),info=this.infoDt;
    return info && info.freeTimes<=0 ? !!result && eligible(this) : result;
  };
})();
${end}
`;
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
  const file=path.join(root,relative);if(!fs.existsSync(file))continue;
  let source=fs.readFileSync(file,'utf8'),start=source.indexOf(begin);
  if(start>=0){const finish=source.indexOf(end,start);if(finish<0)throw Error('Incomplete dice patch');source=source.slice(0,start).trimEnd()+source.slice(finish+end.length);}
  fs.writeFileSync(file,source.trimEnd()+'\n'+patch);console.log('World dice UI patched: '+relative);
}
