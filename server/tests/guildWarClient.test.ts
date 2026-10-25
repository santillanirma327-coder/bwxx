import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {test} from 'node:test';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js'])test(file+': the real award skin displays both early and late box responses',()=>{
 const source=readFileSync(file,'utf8'),a=source.indexOf('var GldWrAward='),b=source.indexOf('__reflect(GldWrAward.prototype',a),part=source.slice(a,b);
 const match=part.match(/e\.prototype\.childrenCreated=(function\([\s\S]*?)(?=,e\.prototype\.onDestroy=)/);assert.ok(match);
 const info={nums:1,bType:1,boxLs:[{posId:0,isDone:true,awardId:1}]},ctrl:any={awardInfo:info},events=new Map(),received:any[]=[];
 const fn=vm.runInNewContext('('+match[1]+')',{t:{prototype:{childrenCreated(){}}},GldWrCtrl:{gInst:()=>ctrl},CommonUtils:{rUiClkEft(){}},GldWrConst:{AWARD_EVT:'award',ADTIME_EVT:'time'},eui:{ArrayCollection:class{}},GldWrAwdRndr:function(){}});
 const view:any={group:{},btClose:{},btHelp:{},lsAward:{},scAward:{verticalScrollBar:{}},setTweenObject(){},showMask(){},setMaskClickFunc(){},addVTapLit(){},aDEvtLit:(name:string,handler:any)=>events.set(name,handler),updateView:(event:any)=>received.push(event.getDataArray()[0])};
 fn.call(view);assert.deepEqual(received,[info]);assert.ok(events.has('award'));received.length=0;ctrl.awardInfo={};
 fn.call(view);assert.deepEqual(received,[]);events.get('award')({getDataArray:()=>[info]});assert.deepEqual(received,[info]);
});
