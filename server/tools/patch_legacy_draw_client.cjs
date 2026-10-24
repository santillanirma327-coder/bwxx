const fs=require('node:fs'),path=require('node:path'),root=path.resolve(__dirname,'../..');
for(const file of ['client/js/main.min_e2686cb9.js','server/data/acceptance-client/js/main.min_e2686cb9.js']){
 let s=fs.readFileSync(path.join(root,file),'utf8');
 for(const [name,guard] of [['PjSetsUi','!this.m_curModel.scmd30607Data||this.m_curModel.scmd30607Data.end_time<=NetMgr.gInst().getTime()'],['TgysActUi','!this.m_curModel.scmd19305Data||1!=this.m_curModel.scmd19305Data.status']]){
  const a=s.indexOf('var '+name+'='),b=s.indexOf('__reflect('+name+'.prototype',a);if(a<0||b<0)throw Error('Missing '+name);
  let block=s.slice(a,b);
  const start='e.prototype.btnClick=function(t){';
  if(!block.includes(start+'if('+guard+')')){
   const old=name==='PjSetsUi'?'if(!this.m_curModel.scmd30607Data)return void ViewMgr.gInst().showTips("活动未开启");':'';
   if(old&&!block.includes(start+old))throw Error('Missing point button guard');
   block=block.replace(start+old,start+'if('+guard+')return void ViewMgr.gInst().showTips("活动未开启或已结束");');
  }
  s=s.slice(0,a)+block+s.slice(b);
 }
 fs.writeFileSync(path.join(root,file),s);console.log(file+' legacy event guards patched');
}
