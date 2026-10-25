import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){
 const source=readFileSync(file,'utf8');
 function method(name:string,key:string,context:any){const start=source.indexOf('var '+name+'='),end=source.indexOf('__reflect('+name+'.prototype',start),part=source.slice(start,end);const match=part.match(new RegExp('e\\.prototype\\.'+key+'=(function\\([\\s\\S]*?)(?=,e\\.prototype\\.|,e}\\()'));assert.ok(match);return vm.runInNewContext('('+match[1]+')',context);}
 test(file+': book material changes refresh reds and open panels',()=>{const calls:any[]=[],ctx={};const fn=method('SbCtrl','goodsChange',ctx);fn.call({checkGroupRed:(v:any)=>calls.push(v),udHandler:()=>calls.push('refresh')},true);assert.deepEqual(calls,[true,'refresh']);});
 test(file+': full backpack snapshots including empty stacks refresh book; other warehouses do not',()=>{
  const calls:any[]=[],model={sendEvent:()=>calls.push('bag')},ctrl:any={allGoodsData:{},itemDic:[],godAnimalDic:[],m_curModel:model,gItemData:(v:any)=>v,updateRedTiShi(){},sendEvent(){}};
  const fn=method('BackpackCtrl','scmd17000',{BackpackConst:{storageTypeGroup:{backpack:1,godAnimal:2},EItmGp:{gp14:14},BAGUPDATE_EVT:'bag',BAGGODUD_EVT:'god'},PropsConst:{ITEM_GROUP_1:1},PropsCtrl:{gInst:()=>({getItemDataConfigByBaseId:()=>({group:37})})},CommonUtils:{compareMore:()=>()=>0,compare:()=>()=>0},CombCtrl:{gInst:()=>({upGoods(){}})},SbCtrl:{gInst:()=>({goodsChange:(v:any)=>calls.push(v)})},GACtrl:{gInst:()=>({updateGoods(){}})}});
  fn.call(ctrl,{netData:{storagetype:1,items:[{base_id:3103010,quantity:19}]}});assert.deepEqual(calls,['bag',true]);calls.length=0;
  fn.call(ctrl,{netData:{storagetype:1,items:[]}});assert.deepEqual(calls,['bag',true]);calls.length=0;
  fn.call(ctrl,{netData:{storagetype:2,items:[]}});assert.deepEqual(calls,[]);
 });
}
