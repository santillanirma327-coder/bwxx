import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

for (const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']) {
  const source=readFileSync(new URL('../'+file,import.meta.url),'utf8');
  const calls:any[]=[],tiers:any={1:{gold:20},2:{gold:30},3:{gold:50}};
  const sandbox:any={PropsCtrl:{gInst:()=>({})},HeroCtrl:{gInst:()=>({})},DailyDungeonCtrl:{gInst:()=>({sScHelpRed(){}})},
    CommonUtils:{compareUpMore:()=>()=>0,compareUp:()=>()=>0},DailyDungeonConst:{EVT10:'panel',EVT15:'draw',EVT21:'sweep',EVT22:'buy'},
    NNetConst:{errorCode:{fail:0}},EpncCtrl:{gInst:()=>({chkEpncRed(){}})},RedCtrl:{gInst:()=>({getRedDotIsShow:()=>false})},ETConst:{EVT17:'red'},EmbattleConst:{embattleHelpType:{singCamp:1}},
    ViewMgr:{gInst:()=>({showTips:()=>calls.push(['refused'])})},AlertConst:{alertType:{normal:1}},AlertCtrl:{gInst:()=>({showAlert:()=>calls.push(['confirm'])})},StringUtil:{format:(key:string,n:number)=>key+':'+n}};
  const method=(cls:string,name:string)=>{
    const a=source.indexOf('var '+cls+'='),b=source.indexOf('__reflect('+cls+'.prototype',a),section=source.slice(a,b),start=section.indexOf('e.prototype.'+name+'=function(');
    assert.ok(start>=0,'missing '+cls+'.'+name);const end=section.indexOf('},e.prototype.',start);assert.ok(end>start);
    return vm.runInNewContext('('+section.slice(section.indexOf('function(',start),end+1)+')',sandbox);
  };
  const controller=()=>{const c:any={getCurlModel:()=>({gGgzjMyCfg:(n:number)=>tiers[n],gConfData:()=>tiers}),sendEvent:(...args:any[])=>calls.push(args),cs11301(){throw Error('unexpected query');}};
    for(const name of ['sc11301Hdr','sc11306Hdr','sc11307Hdr'])c[name]=method('RgManCtrl',name);
    return c;
  };
  const packet=(bought:number,used:number,free=0)=>({netData:{res:1,is_hard:1,id:21,buy_type:0,free_complete_times:free,buy_complete_times:bought-used,day_buy_complete_times:bought,day_free_complete_times:2-free,list:[],draw_list:[]}});
  for(const [bought,used,next,left] of [[0,0,20,3],[1,0,30,2],[1,1,30,2],[2,0,50,1],[2,2,50,1],[3,0,0,0],[3,3,0,0]])test(file+`: next purchase follows total bought ${bought}, consumed ${used}`,()=>{
    calls.length=0;const c=controller();c.sc11301Hdr(packet(bought,used));const i=c._ggzjInfo;
    assert.equal(i.gold,next);assert.equal(i.buyLeft,left);assert.equal(i.bTime,bought-used);
    c.sc11307Hdr(packet(bought,used));assert.equal(i.gold,next);assert.equal(i.buyLeft,left);
    c.sc11306Hdr(packet(bought,used));assert.equal(i.gold,next);assert.equal(i.buyLeft,left);
  });
  test(file+': hard plus uses purchase quota and hard route even with stale normal configuration',()=>{
    calls.length=0;const click=method('RunningManUi','btnClick'),button={},p:any={_isHard:1,addGroup:button,_zjInfo:{type:1,bTime:0,buyLeft:3,gold:20},_curCfg:{dungeon_baseVo:{type:1}},showAlert:(...v:any[])=>calls.push(v)};
    click.call(p,{currentTarget:button});assert.deepEqual(calls,[[20,2]]);
    calls.length=0;p._zjInfo={type:1,bTime:3,buyLeft:0,gold:0};p.gLang=(key:string)=>key;click.call(p,{currentTarget:button});assert.deepEqual(calls,[['refused']]);
  });
  test(file+': panel displays usable sweeps and remaining purchases on query, sweep and purchase events',()=>{
    const p:any={_isHard:1,cp5:{},cp6:{},cp13:{},cp14:{},cp9:{},_knCn:{length:0,refresh(){}},showItem2(){},gLang:(v:string)=>v};
    sandbox.RgManCtrl={gInst:()=>({red2:false,diffStatus:0})};sandbox.RoleCtrl={gInst:()=>({getRoleInfo:()=>({lev:1})})};sandbox.GlobalCtrl={gInst:()=>({gConstVByK:()=>200})};
    const i={type:1,fTime:1,bTime:2,buyLeft:0};
    for(const [name,data] of [['sd11301Hdr',[i]],['uptSdCount',[21,i]],['uptSdInfo',[21,i]]] as const){method('RunningManUi',name).call(p,{getDataArray:()=>data});assert.equal(p.cp5.text,'8808:3');assert.equal(p.cp6.text,'8809:0');}
  });
  test(file+': hard paid sweep uses owned quota without a purchase, and exhausted quota prompts only if another tier exists',()=>{
    calls.length=0;const sweep={},p:any={info:{type:1,id:20},sweepGroup:sweep,_ggzjInfo:{fTime:0,bTime:1,buyLeft:0,gold:0},m_curCtrl:{cs11306:(...v:any[])=>calls.push(v)},gouMain(){},gLang:(v:string)=>v};
    const click=method('GgzjChallengeUi','btnClick');click.call(p,{currentTarget:sweep});assert.deepEqual(calls,[[1,20]]);
    calls.length=0;p._ggzjInfo={fTime:0,bTime:0,buyLeft:2,gold:30};click.call(p,{currentTarget:sweep});assert.deepEqual(calls,[['confirm']]);
    calls.length=0;p._ggzjInfo={fTime:0,bTime:0,buyLeft:0,gold:0};click.call(p,{currentTarget:sweep});assert.deepEqual(calls,[['refused']]);
  });
  for(const [free,paid,left,sweep,money] of [[1,0,3,true,false],[0,2,0,true,false],[0,0,1,true,true],[0,0,0,false,false]])test(file+`: actual hard row renders free=${free}, paid=${paid}, purchasable=${left}`,()=>{
    sandbox.RES={getRes(){}};sandbox.CommonUtils.setComponentGray=()=>{};sandbox.GameConfig={gInst:()=>({getLang:()=> 'sweep'})};
    const row:any={data:{isHard:1,id:20,curId:21,isPass:1,thePass:20,heroName:'hero',fc1:1,fc2:1,fTime:free,bTime:paid,buyLeft:left,gold:30,fAward:[]},setHeroModel(){},campImg:{$setTexture(){}},modelGroup:{}};
    for(const key of ['nameLab','layerLab','numBmLab','challengeBtn','sweepGroup','hasPassImg','shoutongGroup','fightGroup','sweepMoneyImg','sweepMoneyLab'])row[key]={visible:false};
    method('GgzjItemUi','dataChanged').call(row);assert.equal(row.sweepGroup.visible,sweep);assert.equal(row.sweepMoneyImg.visible,money);assert.equal(row.hasPassImg.visible,!sweep);
  });
  test(file+': ordinary tower retains existing label and purchase routing semantics',()=>{
    calls.length=0;const button={},p:any={_isHard:0,addGroup:button,_zjInfo:{type:0,fTime:1,bTime:2,gold:20},cp5:{},cp6:{},gLang:(v:string)=>v,showAlert:(...v:any[])=>calls.push(v)};
    method('RunningManUi','btnClick').call(p,{currentTarget:button});assert.deepEqual(calls,[[20,2]]);
    method('RunningManUi','uptSdCount').call(p,{getDataArray:()=>[21,p._zjInfo]});assert.equal(p.cp5.text,'8808:1');assert.equal(p.cp6.text,'8809:2');
  });
  for(const [paid,left,visible,money] of [[1,0,true,false],[0,2,true,true],[0,0,false,false]])test(file+`: detail keeps paid=${paid}, purchasable=${left} sweep availability and price honest`,()=>{
    const p:any={info:{id:20},_ggzjInfo:{type:1,curId:21,fTime:0,bTime:paid,buyLeft:left,gold:30},sweepGroup:{},okBtn:{},sweepMoneyImg:{visible:false},sweepMoneyLab:{},sweepBtn:{},gLang:(v:string)=>v};
    method('GgzjChallengeUi','sd11302Hdr').call(p);assert.equal(p.sweepGroup.visible,visible);assert.equal(p.sweepMoneyImg.visible,money);
  });
}
