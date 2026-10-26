import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js'])test(file+': the actual repeated panel handler refreshes locked eligible and claimed selection',()=>{
 const source=readFileSync(file,'utf8'),a=source.indexOf('var SevenLoginUi='),b=source.indexOf('__reflect(SevenLoginUi.prototype',a),part=source.slice(a,b);
 const extract=(name:string,next:string)=>{const match=part.match(new RegExp('e\\.prototype\\.'+name+'=(function[\\s\\S]*?)(?=,e\\.prototype\\.'+next+'=)'));assert.ok(match);return match[1]};
 const ctx={CommonUtils:{setComponentGray(){}},RES:{getRes:()=>null},PropsCtrl:{gInst:()=>({getItemDataConfigByBaseId:()=>({})})},BagGAwItem:class{showName(){}destroy(){}}};
 const select=vm.runInNewContext('('+extract('selectDay','btnClick')+')',ctx),refresh=vm.runInNewContext('('+extract('scmd30801Handler','selectDay')+')',ctx);
 const noop=()=>{},child={getChildByName:()=>({$setVisible:noop})},group={getChildByName:(name:string)=>name==='gp'?child:{$setVisible:noop}};
 const view:any={select_day:2,selectDay:select,getBtn:{enabled:false,$setEnabled(v:boolean){this.enabled=v}},bg:{$setTexture:noop},theDayImg:{$setTexture:noop},goodsGroup:{numChildren:0},itemList:[]};for(let n=1;n<=7;n++)view['dayGroup'+n]=group;
 for(const [day,status,expected]of [[1,0,false],[2,1,true],[2,2,false]]){
  const info={day,day_list:Array.from({length:7},(_,i)=>({day:i+1,status:i===1?status:i===0?2:0,award:[]}))};refresh.call(view,{getDataArray:()=>[info,2]});assert.equal(view.getBtn.enabled,expected);assert.equal(view.select_day,2);
 }
});
