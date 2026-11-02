import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
const source=fs.readFileSync('../client/js/main.min_e2686cb9.js','utf8'),{apply}=createRequire(import.meta.url)('../../tools/patch_maze_order_client.cjs');
function method(name:string,next:string){const a=source.indexOf('var MzCtrl='),body=source.slice(a,source.indexOf('__reflect(MzCtrl.prototype',a)),start=body.indexOf('e.prototype.'+name+'=')+('e.prototype.'+name+'=').length,end=body.indexOf(',e.prototype.'+next+'=',start);assert.ok(end>start);return body.slice(start,end);}
test('maze role switch clears pass rights, term preview and red-dot flags',()=>{
  const state:any={zlInfo:{isAdv:1},advUiDt:{chargeId:1304},zlRed:true,_isZlOpen:true,_isAcTop:true};new Function('return ('+method('clearCtrlState','finishAutoConnect')+')')().call(state);
  assert.equal(state.zlInfo,null);assert.equal(state.advUiDt,null);assert.equal(state.zlRed,false);assert.equal(state._isZlOpen,false);assert.equal(state._isAcTop,false);
});
test('maze order response before exploration base remains safe and closes its own activation view',()=>{
  const state:any={zlInfo:{id:1},baseDt:null,gZLRwardLs:()=>[],sendEvent(){},rsRed:false};
  new Function('MzConst','return ('+method('cZlRed','getZlInfo')+')')({EVT17:'red'}).call(state);assert.equal(state.zlRed,false);
  let closed;new Function('ViewConst','return ('+method('cActiveUi','cMzAdvBuy')+')')({mazeZlAdvUi:'maze'}).call({closeView:(v:any)=>{closed=v;}});assert.equal(closed,'maze');
});
test('maze price conversion remains independent and late-period confirmation explicitly buys with gold',()=>{
  assert.ok(source.includes('this.cp9.labelDisplay.text=ProductGoldPayment.label(i.money)'));assert.ok(method('cMzAdvBuy','opZlUi').includes('是否确认使用元宝购买？'));assert.equal(apply(source),source);assert.doesNotThrow(()=>new Function(source));
});

test('maze activation describes its actual gift and earned lanes without unrelated progress or combat bonuses',()=>{
  const start=source.indexOf('var MzCtrl='),body=source.slice(start,source.indexOf('__reflect(MzCtrl.prototype',start));
  assert.ok(body.includes('e.desc="解锁秘境战令进阶奖励，立即获得1980元宝和限定气泡；达到对应经验后领取本期进阶奖励。"'));
  assert.ok(!body.includes('e.desc=this.gLang("7722")'));
});
