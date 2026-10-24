import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';

const source=fs.readFileSync('../client/js/main.min_e2686cb9.js','utf8');
function method(name:string,next:string){
 const block=source.slice(source.indexOf('var SwingGiftEffectNewUi='));
 const prefix='e.prototype.'+name+'=',start=block.indexOf(prefix)+prefix.length,end=block.indexOf(',e.prototype.'+next+'=',start);
 assert.ok(start>=prefix.length&&end>start);return block.slice(start,end);
}
test('shared native reveal routes again to selected activity despite both query caches being populated',()=>{
 const calls:any[]=[],model={scmd19078Data:{unique_id:2801},scmd19340Data:{unique_id:4401},
  getNewHeroRecruitConfigById:(id:number)=>id===2801?config:undefined,getXjRecruitCfg:()=>config};
 const config={single_item_loss:[{quantity:1}],single_gold_loss:[{}],multi_item_loss:[{quantity:10}],multi_gold_loss:[{}]};
 let tickets=1;
 const props={findGoodsNum:(id:number)=>{assert.equal(id,1000290);return tickets;},getRewardVo:(v:any)=>v};
 const callback=new Function('PropsCtrl','PropsConst','RecruitConst','RecruitCtrl','return ('+method('againBtnClick','udTimes')+');')(
  {gInst:()=>props},{BASE_ID_RAIN_WINE:1000290},{EShowType:{heroRecruitNew:8,xjRecruit:14}},
  {gInst:()=>({showTips:(...args:any[])=>calls.push(['tips',...args])})});
 const view={_bwxxHeroChoice:true,m_curModel:model,m_times:1,m_curCtrl:{send19079:(n:number)=>calls.push([19079,n]),send19341:(n:number)=>calls.push([19341,n])}};
 callback.call(view);assert.deepEqual(calls.pop(),[19341,1]);
 view._bwxxHeroChoice=false;callback.call(view);assert.deepEqual(calls.pop(),[19079,1]);
 view._bwxxHeroChoice=true;view.m_times=10;tickets=10;callback.call(view);assert.deepEqual(calls.pop(),[19341,10]);
 tickets=0;callback.call(view);assert.deepEqual(calls.pop(),['tips',10,14]);assert.deepEqual(calls,[]);
});
test('cold catalogue arrival replaces stale limited recruitment only on the active selected tab',()=>{
 const marker='/* BWXX_HERO_CHOICE_COLD_ENTRY */',start=source.indexOf(marker);assert.ok(start>0);
 class Selected{}
 const events:any[]=[],destroyed:string[]=[],tabCalls:number[]=[];
 const model:any={scmd19340Data:undefined};
 function Main(){}
 Main.prototype.childrenCreated=function(){destroyed.push('created');};
 new Function('SwingGiftMainUi','SwingGiftCtrl','SwingGiftConst','XjRecruitUi',source.slice(start))(
  Main,{gInst:()=>({getCurlModel:()=>model})},{EVT26:'query4401'},Selected);
 const old={onHide:()=>destroyed.push('hide'),onDestroy:()=>destroyed.push('destroy'),parent:{removeChild:()=>destroyed.push('remove')}};
 const view:any={select_index:2,m_pageGroup:{2:old},aDEvtLit:(type:any,fn:any)=>events.push([type,fn]),tabClick:(n:number)=>tabCalls.push(n)};
 Main.prototype.childrenCreated.call(view);assert.deepEqual(tabCalls,[]);
 model.scmd19340Data={status:1,entrance:1};events[0][1].call(view);
 assert.deepEqual(tabCalls,[2]);assert.deepEqual(destroyed,['created','hide','destroy','remove']);assert.equal(view.m_pageGroup[2],undefined);
 view.select_index=2;view.m_pageGroup[2]=new Selected();events[0][1].call(view);assert.deepEqual(tabCalls,[2]);
 view.m_pageGroup[2]=old;view.select_index=4;events[0][1].call(view);assert.deepEqual(tabCalls,[2]);
});
