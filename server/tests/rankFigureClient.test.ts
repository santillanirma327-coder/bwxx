import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){
 const source=readFileSync(new URL('../'+file,import.meta.url),'utf8'),a=source.indexOf('var RankFcViewUi='),b=source.indexOf('__reflect(RankFcViewUi.prototype',a),section=source.slice(a,b);
 const method=(name:string,next:string)=>{const m=section.match(new RegExp('\\.prototype\\.'+name+'=(function\\(t\\)\\{.*?)\\},e\\.prototype\\.'+next+'='));assert.ok(m);return m[1]+'}';};
 const figure=method('setHeroModel','disposeBones'),receive=method('scmd15001Handler','destroyTitlg');
 const ctx=(config:any)=>({SettingCtrl:{gInst:()=>({getCurlModel:()=>({getFigureConfigById:()=>config})})},GlobalCtrl:{gInst:()=>({getSkinModelRes:(id:number,base:string)=>{assert.equal(base,'105010');return{bonesDataUrl:'data',texDataUrl:'texture-data',texUrl:'texture',bonesName:'figure-'+id};}})}});
 test(file+': missing and legacy unknown figure clear old model without aborting native FC view',()=>{
  const set=vm.runInNewContext('('+figure+')',ctx(null));let cleared=0;for(const id of [0,999999])set.call({disposeBones(){cleared++;}},id);assert.equal(cleared,2);
 });
 test(file+': a real configured figure loads its exact model and scale',()=>{
  const calls:any[]=[],sandbox:any=ctx({base_id:105010});sandbox.BonesAni=class{constructor(...args:any[]){calls.push(args);}playAni(s:string){calls.push(s);}$setScaleX(n:number){calls.push(n);}$setScaleY(n:number){calls.push(n);}};
  const set=vm.runInNewContext('('+figure+')',sandbox),view:any={modelGroup:{addChild(o:any){calls.push(!!o);}}};set.call(view,10501001);
  assert.deepEqual(calls,[['data','texture-data','texture','figure-10501001'],'stand',true,1.5,1.5]);assert.ok(view.hero_bones);
 });
 test(file+': valid figure changes reuse and reload the existing native animation',()=>{
  const set=vm.runInNewContext('('+figure+')',ctx({base_id:105010})),calls:any[]=[];
  set.call({hero_bones:{loadBones:(...args:any[])=>calls.push(args),playAni:(s:string)=>calls.push(s)}},10501002);
  assert.deepEqual(calls,[['data','texture-data','texture','figure-10501002'],'stand']);
 });
 test(file+': native15001 handler with figure0 continues to render remaining real ranks',()=>{
  const sandbox:any={...ctx(null),RankConst:{RankType:{fc:2}},SettingConst:{lookType:{figure:3,title:4,vip:5}},RoleCtrl:{gInst:()=>({getRoleInfo:()=>({fc:100})})},CommonUtils:{compareUp:()=>((a:any,b:any)=>a.rank-b.rank)},ResMgr:{gInst:()=>({loadRemoteIcon(){}})},egret:{startTick(){}}};
  const set=vm.runInNewContext('('+figure+')',sandbox),handler=vm.runInNewContext('('+receive+')',sandbox);
  const view:any={myRankLab:{},myPowerLabel:{},slot:{updateData(){}},nameLab:{},powerLabel:{},setHeroModel:set,disposeBones(){},addShowDataToView(){},listCollection:{removeAll(){}}};
  handler.call(view,{getDataArray:()=>[{type:2,self_rank:2,list:[{rank:1,name:'实际榜首',val1:{dataNum:200},looks:[{key:3,val:0},{key:1,val:100002}]},{rank:2,name:'实际第二',val1:{dataNum:100},looks:[]}]}]});
  assert.equal(view.nameLab.text,'实际榜首');assert.equal(view.powerLabel.text,200);assert.equal(view.m_waitShowData.length,1);assert.equal(view.m_waitShowData[0].name,'实际第二');
 });
}
