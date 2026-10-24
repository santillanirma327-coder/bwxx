const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'../..');
for(const relative of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 const file=path.join(root,relative);let source=fs.readFileSync(file,'utf8');
 const edits=[
  ['SwingGiftMainUi','a=r.getCurlModel().getActivityStatus(1101),a!=ComCt.activityStatus.close2',
   'a=r.getCurlModel().getActivityStatus(4401),a==ComCt.activityStatus.close2&&(a=r.getCurlModel().getActivityStatus(1101)),a!=ComCt.activityStatus.close2'],
  ['SwingGiftMainUi','new SwingGiftHeroRecruitUi(1101)',
   '(DesenoActivityCtrl.gInst().getCurlModel().getActivityStatus(4401)!=ComCt.activityStatus.close2?new XjRecruitUi(4401):new SwingGiftHeroRecruitUi(1101))'],
  ['XjRecruitUi','if(i){this.assetLab.text=',
   'if(i){this.recordBtn.visible=e.up_list.some(function(r){return 1==r.status&&"0"!=r.record_id.dataStr});this.assetLab.text='],
  ['XjRecruitUi','e.prototype.sd19342Hdr=function(t){this.disposeBones();',
   'e.prototype.sd19342Hdr=function(t){this.sd19340Hdr();this.disposeBones();'],
  ['SwingGiftEffectNewUi','(!s||s&&0==s.unique_id)&&(s=this.m_curModel.scmd19340Data,i=RecruitConst.EShowType.xjRecruit,e=PropsCtrl.gInst().findGoodsNum(PropsConst.BASE_ID_MJL))',
   '(this._bwxxHeroChoice||!s||s&&0==s.unique_id)&&(s=this.m_curModel.scmd19340Data,i=RecruitConst.EShowType.xjRecruit,e=PropsCtrl.gInst().findGoodsNum(PropsConst.BASE_ID_RAIN_WINE))'],
  ['SwingGiftEffectNewUi','var e=t.getDataArray()[0],i=PropsCtrl.gInst()',
   'this._bwxxHeroChoice=t.type===SwingGiftConst.EVT27;var e=t.getDataArray()[0],i=PropsCtrl.gInst()'],
  ['SwingGiftEffectNewUi','(!r||r&&0==r.unique_id)&&(r=this.m_curModel.scmd19340Data,i=PropsCtrl.gInst().findGoodsNum(PropsConst.BASE_ID_MJL),s="tubiao_63")',
   '(this._bwxxHeroChoice||!r||r&&0==r.unique_id)&&(r=this.m_curModel.scmd19340Data,i=PropsCtrl.gInst().findGoodsNum(PropsConst.BASE_ID_RAIN_WINE),s="tubiao_37")']
 ];
 for(const [name,before,after] of edits){const a=source.indexOf('var '+name+'='),b=source.indexOf('__reflect('+name+'.prototype',a);if(a<0||b<0)throw Error('Missing class '+name);
  const block=source.slice(a,b);if(block.includes(after))continue;if(!block.includes(before))throw Error('Missing anchor '+name+' '+before);
  source=source.slice(0,a)+block.replace(before,after)+source.slice(b);
 }
 const marker='/* BWXX_HERO_CHOICE_COLD_ENTRY */';
 if(!source.includes(marker))source+='\n'+marker+[
 '(function(){',
 'var created=SwingGiftMainUi.prototype.childrenCreated;',
 'function ready(){var data=SwingGiftCtrl.gInst().getCurlModel().scmd19340Data;',
 'if(!data||data.status!==1||data.entrance!==1||this.select_index!==2)return;',
 'var old=this.m_pageGroup[2];if(old instanceof XjRecruitUi)return;',
 'if(old){old.onHide();old.onDestroy();if(old.parent)old.parent.removeChild(old);delete this.m_pageGroup[2];}',
 'this.select_index=999;this.tabClick(2);}',
 'SwingGiftMainUi.prototype.childrenCreated=function(){created.apply(this,arguments);this.aDEvtLit(SwingGiftConst.EVT26,ready,this);ready.call(this);};',
 '})();'
 ].join('\n');
 fs.writeFileSync(file,source);console.log(relative+' hero choice patched');
}
