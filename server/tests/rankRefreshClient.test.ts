import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const views=[['RankFcViewUi',2],['RankArenaViewUi',7],['RankCampaginViewUi',3],['RankEndlessTrailViewUi',5],['RankGuildViewUi',6],['RankRunningManViewUi',4]] as const;
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){
 const source=readFileSync(new URL('../'+file,import.meta.url),'utf8');
 for(const [name,type] of views){
  const start=source.indexOf('var '+name+'='),end=source.indexOf('__reflect('+name+'.prototype',start),section=source.slice(start,end);assert.ok(start>=0&&end>start);
  const method=(name:string)=>{const at=section.indexOf('.prototype.'+name+'=');assert.ok(at>=0);const from=at+('.prototype.'+name+'=').length,end=section.indexOf(',e.prototype.',from);assert.ok(end>from);return section.slice(from,end);};
  const sandbox:any={RankConst:{RankType:{fc:2,arena:7,campagin:3,endlessTrial:5,runningMan:4,guild:6,ggzj:25,singCamp_wei:21,singCamp_shu:22,singCamp_wu:23,singCamp_qun:24}},RoleCtrl:{gInst:()=>({getRoleInfo:()=>({fc:100})})},CommonUtils:{compareUp:()=>((a:any,b:any)=>a.rank-b.rank)},ResMgr:{gInst:()=>({loadRemoteIcon(){}})},egret:{startTick(){},stopTick(){}},StringUtil:{format:(s:string,...values:any[])=>s.replace(/\[(\d+)\]/g,(_,i)=>String(values[Number(i)]))}};
  function fixture(){
   const rows:any[]=[],collection:any={addItem:(row:any)=>rows.push(row),removeAll:()=>{rows.length=0;}};
   Object.defineProperty(collection,'source',{get:()=>rows,set:(value:any[])=>{rows.splice(0,rows.length,...value);}});
   const view:any={slot:{updateData(){}},setHeroModel(){},disposeBones(){},listCol:collection,listCollection:collection};
   for(const key of ['myRankLab','myScoreLab','nameLab','scoreLab','myPowerLabel','powerLabel','myProgressLab','progressLab','myGuildNameLab','myFightLab','guildNameLab','guildLeaderLab','levelLab','personNumLab','fightLab','cp11','cp5','cp4','cp2','cp3'])view[key]={};
   const receive=vm.runInNewContext('('+method(name==='RankRunningManViewUi'?'updataView':'scmd15001Handler')+')',sandbox);
   if(name!=='RankRunningManViewUi')view.addShowDataToView=vm.runInNewContext('('+method('addShowDataToView')+')',sandbox);
   const row=(rank:number,name:string)=>({rank,name,role_id:rank,looks:[],val1:{dataNum:100},val2:2,val3:1,val4:21,desc:'实际进度'});
   const call=(list:any[],board=type)=>receive.call(view,{getDataArray:()=>[{type:board,list,self_rank:2,self_val1:{dataNum:100},desc:'本人进度'}]});
   const tick=()=>view.addShowDataToView?.call(view,0);
   const drain=()=>{for(let i=0;i<10&&view.m_waitShowData?.length;i++)tick();};
   return{rows,view,row,call,tick,drain};
  }
  const prefix=file+' '+name;
  test(prefix+': repeated same-board data replaces the visible rows without duplicates',()=>{
   const f=fixture(),list=[f.row(1,'榜首'),f.row(2,'第二名')];for(let i=0;i<3;i++){f.call(list);f.drain();assert.equal(f.rows.length,1);assert.equal(f.rows[0].name,'第二名');}
  });
  test(prefix+': newer response replaces visible rows and any unfinished old render queue',()=>{
   const f=fixture();f.call([f.row(1,'榜首'),f.row(2,'旧二'),f.row(3,'旧三'),f.row(4,'旧四'),f.row(5,'旧五')]);f.tick();assert.ok(f.rows.length>0);
   f.call([f.row(1,'新榜首'),f.row(2,'新的第二名')]);f.drain();assert.equal(f.rows.length,1);assert.equal(f.rows[0].name,'新的第二名');assert.equal(f.view.first_data.name,'新榜首');
  });
  test(prefix+': unrelated boards preserve rows while a matching empty page clears them and its queue',()=>{
   const f=fixture();f.call([f.row(1,'榜首'),f.row(2,'第二名')]);f.drain();f.call([],999 as any);assert.equal(f.rows.length,1);
   f.call([]);f.drain();assert.equal(f.rows.length,0);assert.ok(!f.view.m_waitShowData?.length);
  });
 }
}
