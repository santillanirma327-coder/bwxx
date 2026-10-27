import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const views=[['RankArenaViewUi',7],['RankCampaginViewUi',3],['RankEndlessTrailViewUi',5],['RankRunningManViewUi',4],['RankGuildViewUi',6]] as const;
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){
 const source=readFileSync(new URL('../'+file,import.meta.url),'utf8');
 for(const [name,type] of views){
  const start=source.indexOf('var '+name+'='),end=source.indexOf('__reflect('+name+'.prototype',start);assert.ok(start>=0&&end>start);const section=source.slice(start,end);
  const method=(name:string)=>{const at=section.indexOf('.prototype.'+name+'=');assert.ok(at>=0);const from=at+('.prototype.'+name+'=').length,end=section.indexOf(',e.prototype.',from);assert.ok(end>from);return section.slice(from,end);};
  const figure=method('setHeroModel'),handler=method(name==='RankRunningManViewUi'?'updataView':'scmd15001Handler');
  const context=(config:any)=>({SettingCtrl:{gInst:()=>({getCurlModel:()=>({getFigureConfigById:()=>config})})},GlobalCtrl:{gInst:()=>({getSkinModelRes:(id:number,base:string)=>{assert.equal(base,'105010');return{bonesDataUrl:'data',texDataUrl:'texture-data',texUrl:'texture',bonesName:'figure-'+id};}})}});
  const prefix=file+' '+name;
  test(prefix+': missing zero and unknown figure clear animation and return safely',()=>{
   const set=vm.runInNewContext('('+figure+')',context(null));let cleared=0;for(const id of [0,999999])set.call({disposeBones(){cleared++;}},id);assert.equal(cleared,2);
  });
  test(prefix+': valid figure creates exact native resources and scale',()=>{
   const calls:any[]=[],sandbox:any=context({base_id:105010});sandbox.BonesAni=class{constructor(...args:any[]){calls.push(args);}playAni(s:string){calls.push(s);}$setScaleX(n:number){calls.push(n);}$setScaleY(n:number){calls.push(n);}};
   const set=vm.runInNewContext('('+figure+')',sandbox),group={addChild(o:any){calls.push(!!o);}},view:any={modelGroup:group,cp6:group};set.call(view,10501001);
   assert.deepEqual(calls,name==='RankRunningManViewUi'?[['data','texture-data','texture','figure-10501001'],'stand',1.5,1.5,true]:[['data','texture-data','texture','figure-10501001'],'stand',true,1.5,1.5]);assert.ok(view.hero_bones);
  });
  test(prefix+': valid replacement reuses existing native animation',()=>{
   const set=vm.runInNewContext('('+figure+')',context({base_id:105010})),calls:any[]=[];
   set.call({hero_bones:{loadBones:(...args:any[])=>calls.push(args),playAni:(s:string)=>calls.push(s)}},10501002);assert.deepEqual(calls,[['data','texture-data','texture','figure-10501002'],'stand']);
  });
  test(prefix+': real rank handler with figure0 keeps first identity and remaining real row',()=>{
   const sandbox:any={...context(null),RankConst:{RankType:{arena:7,campagin:3,endlessTrial:5,runningMan:4,guild:6,ggzj:25,singCamp_wei:21,singCamp_shu:22,singCamp_wu:23,singCamp_qun:24}},SettingConst:{lookType:{figure:3,title:4,vip:5}},RoleCtrl:{gInst:()=>({getRoleInfo:()=>({fc:100})})},CommonUtils:{compareUp:()=>((a:any,b:any)=>a.rank-b.rank)},ResMgr:{gInst:()=>({loadRemoteIcon(){}})},egret:{startTick(){}},StringUtil:{format:(s:string,...values:any[])=>s.replace(/\[(\d+)\]/g,(_,i)=>String(values[Number(i)]))}};
   const set=vm.runInNewContext('('+figure+')',sandbox),receive=vm.runInNewContext('('+handler+')',sandbox),view:any={slot:{updateData(){}},setHeroModel:set,disposeBones(){},addShowDataToView(){},listCol:{},listCollection:{removeAll(){}}};
   for(const key of ['myRankLab','myScoreLab','nameLab','scoreLab','myProgressLab','progressLab','myGuildNameLab','myFightLab','guildNameLab','guildLeaderLab','levelLab','personNumLab','fightLab','cp11','cp5','cp4','cp2','cp3'])view[key]={};
   const first={rank:1,role_id:123,name:'真实榜首',desc:'实际军团',val1:{dataNum:200},val2:2,val3:1,val4:21,looks:[{key:3,val:0},{key:1,val:100002}]};
   receive.call(view,{getDataArray:()=>[{type,self_rank:2,self_val1:{dataNum:100},desc:'自己的进度',list:[first,{rank:2,name:'真实第二',val1:{dataNum:100},looks:[]}]}]});
   assert.equal(view.first_data.name,'真实榜首');const rows=name==='RankRunningManViewUi'?view.listCol.source:view.m_waitShowData;assert.equal(rows.length,1);assert.equal(rows[0].name,'真实第二');
  });
 }
}
