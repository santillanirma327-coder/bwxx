import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){
 const source=readFileSync(new URL('../'+file,import.meta.url),'utf8');
 for(const name of ['sc11302Hdr','sc11306Hdr'])for(const hard of [0,1,undefined])test(`${file} ${name} refusal retains mode ${String(hard)} cached UI without false preview or quota event`,()=>{
  const calls:any[]=[],sandbox={NNetConst:{errorCode:{fail:0}},GlobalCtrl:{gInst:()=>({showErrorMsg:(msg:string)=>calls.push(['error',msg])})}};
  const start=source.indexOf('e.prototype.'+name+'=function('),end=source.indexOf('},e.prototype.',start);
  assert.ok(start>0&&end>start);const handler=vm.runInNewContext('('+source.slice(source.indexOf('function(',start),end+1)+')',sandbox);
  const controller:any={sendEvent:(...args:any[])=>calls.push(['event',...args]),cs11301:()=>calls.push(['query'])};
  if(hard!==undefined)controller[hard?'_ggzjInfo':'_cmGgzjInfo']={fTime:1,bTime:2,dTimes:3,gold:20,list:[{id:1010020,isSd:1}],metadata:{keep:7}};
  const before=structuredClone(hard===undefined?undefined:controller[hard?'_ggzjInfo':'_cmGgzjInfo']);
  handler.call(controller,{netData:{res:0,msg:'关卡不属于普通塔',is_hard:hard??0,id:1020001,enemy_index_list:[],free_complete_times:0,buy_complete_times:0,day_buy_complete_times:0,day_free_complete_times:0}});
  assert.deepEqual(calls,[['error','关卡不属于普通塔']]);assert.deepEqual(hard===undefined?undefined:controller[hard?'_ggzjInfo':'_cmGgzjInfo'],before);
 });
}
