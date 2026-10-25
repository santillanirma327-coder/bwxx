import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../../client/js/main.min_e2686cb9.js',import.meta.url),'utf8');
const cls=source.indexOf('var XunBUi='),start=source.indexOf('e.prototype.onBtnClick=function',cls),end=source.indexOf(',e.prototype.itemClick=',start);
const method=source.slice(start+'e.prototype.onBtnClick='.length,end);
for(const [type,count] of [[1,15],[2,10]])test(`actual native page${type} multi-draw permits its last ${count} draws and rejects one over`,()=>{
 let draws=0,tips=0;const handler=vm.runInNewContext('('+method+')',{ViewMgr:{gInst:()=>({showTips(){tips++}})}});
 const v:any={gLang:(key:string)=>key,selectType:type,_selIndex:type-1,cjDt:{cur:1000-count,max:1000},cp6:{},cp7:{touchEnabled:true},_tweenning:false,_refreshing:false,m_curCtrl:{getTreCfg:()=>({times:count}),startTreasure(){draws++}}};
 handler.call(v,{currentTarget:v.cp7});assert.equal(draws,1);assert.equal(tips,0);v.cjDt.cur++;v.cp7.touchEnabled=true;
 handler.call(v,{currentTarget:v.cp7});assert.equal(draws,1);assert.equal(tips,1);
});
