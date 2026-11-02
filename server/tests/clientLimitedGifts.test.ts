import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {test} from 'node:test';
const source=fs.readFileSync('../client/js/main.min_e2686cb9.js','utf8');
const {apply}=createRequire(import.meta.url)('../../tools/patch_limited_gifts_client.cjs');
function client(){const requests:any[]=[],errors:string[]=[],cleared:number[]=[];
  const context:any={NetMgr:{gInst:()=>({sendMsg:(cmd:number)=>requests.push(cmd)})},GlobalCtrl:{gInst:()=>({showErrorMsg:(msg:string)=>errors.push(msg)})},clearInterval:(id:number)=>cleared.push(id)};
  vm.createContext(context);vm.runInContext(source.slice(0,source.indexOf('/* gold-products-v1 */')),context);return {helper:context.LimitedGiftClient,context,requests,errors,cleared};
}
test('native limited list consumes server deadlines and remaining count without inventing local activations',()=>{
  const f=client(),list=[{gift_id:1,left_num:1,expire_time:1793599200}];f.helper.receive({netData:{gift_list:list}});assert.deepEqual(f.helper.list,list);assert.equal(f.requests.length,0);
});
test('a corrupt query error shows its message once without an automatic12305 retry loop',()=>{
  const f=client();f.helper.purchased({netData:{res:0,msg:'限时礼包存档异常'}});assert.deepEqual(f.errors,['限时礼包存档异常']);assert.deepEqual(f.requests,[]);
  f.helper.purchased({netData:{res:1}});assert.deepEqual(f.requests,[12305]);
});
test('native recharge state clearing also closes the limited panel timer and discards the previous role list',()=>{
  const f=client();f.helper.timer=17;f.helper.list=[{gift_id:1}];let removed=0;f.helper.panel={parent:{removeChild:()=>removed++}};
  const a=source.indexOf('var RechargeCtrl='),b=source.indexOf('__reflect(',a),ctrl=source.slice(a,b),start=ctrl.indexOf('e.prototype.clearCtrlState=')+'e.prototype.clearCtrlState='.length,end=ctrl.indexOf(',e.prototype.regNetLit=',start);
  assert.ok(start>0&&end>start);vm.runInContext('('+ctrl.slice(start,end)+')',f.context).call({m_curModel:{}});
  assert.equal(f.helper.list.length,0);assert.equal(f.helper.panel,null);assert.deepEqual(f.cleared,[17]);assert.equal(removed,1);
});
test('native limited patch compiles, is repeatable and retains the original double-charge controller',()=>{
  assert.equal(apply(source),source);assert.doesNotThrow(()=>new vm.Script(source));assert.ok(source.includes('e.prototype.sd12310=function(){this.snMsg(NProtoNum.S12310)}'));
});
