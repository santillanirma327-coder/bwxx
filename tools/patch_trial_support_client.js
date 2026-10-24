/** Restore the friend's identity and frozen support on the native trial formation screen. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,relative);if(!fs.existsSync(file))continue;
 let source=fs.readFileSync(file,'utf8');
 const old='else if(e.type==a.maze||e.type==a.xsDw){var f=e.assist_list';
 const next='else if(e.type==a.maze||e.type==a.xsDw||e.type==a.trial){var f=e.assist_list';
 if(source.includes(old))source=source.replace(old,next);else if(!source.includes(next))throw Error('Native assist handler changed');
 const before='e.type==a.xsDw&&(c.card_id=h.card_id,c.role_id=RoleCtrl.gInst().getRoleInfo().rid)),d.hero_data=c';
 const after='e.type==a.xsDw&&(c.card_id=h.card_id,c.role_id=RoleCtrl.gInst().getRoleInfo().rid),e.type==a.trial&&(c.role_id=h.role_id)),d.hero_data=c';
 if(source.includes(before))source=source.replace(before,after);else if(!source.includes(after))throw Error('Native support identity changed');
 const sameId='if(d.id==o.id){l=!0;break}';
 const sameOwner='if(d.id==o.id&&d.rId.isEqual(o.rId)){l=!0;break}';
 if(source.includes(sameId))source=source.replace(sameId,sameOwner);else if(!source.includes(sameOwner))throw Error('Native used-support comparison changed');
 const rewardMarker='/* bwxx-trial-daily-reward-ledger */';
 if(!source.includes(rewardMarker))source+='\n'+rewardMarker+`\n(function(){
  ETCtrl.prototype.gAccuRw=function(){
    var result={coin:0,exp:0},ids=this.endLsData&&this.endLsData.psIds||[],seen={};
    for(var i=0;i<ids.length;i++){
      var id=ids[i];if(seen[id])continue;seen[id]=true;
      var stage=this.m_curModel.getTriaGuanKa(id);if(!stage||!stage.award)continue;
      for(var key in stage.award){var reward=this.proCtrl.getRewardVo(stage.award[key]);if(!reward)continue;
        if(reward.base_id===PropsConst.BASE_ID_ICON)result.coin+=reward.quantity;
        else if(reward.base_id===PropsConst.BASE_ID_HERO_EXP)result.exp+=reward.quantity;
      }
    }
    return result;
  };
  var receive=ETCtrl.prototype.rv11030;
  ETCtrl.prototype.rv11030=function(){var value=receive.apply(this,arguments);this.hFightIdLs=[];this.udAccuRw();return value;};
})();\n`;
 fs.writeFileSync(file,source);console.log(relative);
}
