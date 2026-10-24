const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'../..');
const route='(function(t){for(var e=[ViewConst.swingGiftMainUi,ViewConst.propitiousActivityUi],i=0;i<e.length;i++){var s=ViewMgr.gInst().getViewByName(e[i]);if(s&&s.visible&&s.m_pageGroup&&s.m_pageGroup[s.select_index] instanceof GodAnimalLottoShootUpUi)return DesenoActivityCtrl.gInst().send19072(t)}SwingGiftCtrl.gInst().send19382(t)})(this.m_goldTime)';
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,relative);let source=fs.readFileSync(file,'utf8');
 const edits=[
  ['RecruitCtrl','this.m_wayType==RecruitConst.EShowType.godAnimalShootUp?SwingGiftCtrl.gInst().send19382(this.m_goldTime)',
   'this.m_wayType==RecruitConst.EShowType.godAnimalShootUp?'+route],
  ['GodAnimalLottoShootUpUi','this.info&&this.updateInfo()','this.info&&(this.recordBtn.visible="0"!=this.info.record_id.dataStr,this.updateInfo())'],
 ];
 for(const [name,before,after] of edits){
  const a=source.indexOf('var '+name+'='),b=source.indexOf('__reflect('+name+'.prototype',a);
  if(a<0||b<0)throw Error('Missing class '+name);const block=source.slice(a,b);
  if(block.includes(after))continue;if(!block.includes(before))throw Error('Missing anchor '+name);
  source=source.slice(0,a)+block.replace(before,after)+source.slice(b);
 }
 fs.writeFileSync(file,source);console.log(relative+' artifact pavilion patched');
}
