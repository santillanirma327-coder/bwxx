/** Original native podium must consume a reply that arrives before its skin finishes loading. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {test} from 'node:test';

const source=fs.readFileSync('../client/js/main.min_e2686cb9.js','utf8');
const start=source.indexOf('var WarlTopUi='),end=source.indexOf('__reflect(WarlTopUi',start),block=source.slice(start,end);
function method(name:string,next:string,context:Record<string,unknown>={}){
 const tag='e.prototype.'+name+'=',a=block.indexOf(tag)+tag.length,b=block.indexOf(',e.prototype.'+next+'=',a);
 assert.ok(a>=tag.length&&b>a);
 return new Function(...Object.keys(context),'return ('+block.slice(a,b)+');')(...Object.values(context));
}
function fixture(cached:any){
 const events=new Map<string,()=>void>(),baseCalls:string[]=[],model={scmd14246Data:cached};
 const labels:Record<string,any>={};for(let i=1;i<=4;i++)labels[i]={name:{text:''},title:{},noRank:{visible:true},noRankImg:{visible:true}};
 const view:any={cp2:{},cp3:{textFlow:null},cp4:{textFlow:null},cp5:{textFlow:null},cp6:{text:'10'},cp7:{},m_curModel:model,
  iLoadFin(){},loadVIcon(){},vRegUiClkEft(){},addVTapLit(){},s14247Hdr(){},aDEvtLit(id:string,fn:()=>void){events.set(id,fn.bind(this));}};
 for(let i=1;i<=4;i++){view['cp1'+i]={getChildByName:(name:string)=>labels[i][name]};view['cp2'+i]={numChildren:0};view['cp3'+i]={visible:false,touchEnabled:true};view['cp4'+i]={text:''};}
 view.s14246Hdlr=method('s14246Hdlr','setTimeTxt',{HtmlUtil:{parser:(s:string)=>s},StringUtil:{format:(s:string,...args:any[])=>s.replace(/\[(\d+)\]/g,(_m,n)=>String(args[Number(n)]))},CommonUtils:{setComponentGray(){}},NetMgr:{gInst:()=>({getTheServerDay:()=>1})}});
 const init=method('childrenCreated','onBtnClick',{t:{prototype:{childrenCreated(){baseCalls.push('base');}}},GameWorld:{isEqualHeight:true},ResMgr:{gInst:()=>({getUIDefaultRes:()=>null})},WarlordsConst:{S14246_EVT:'panel',S14247_EVT:'worship'}});
 return{view,model,labels,events,baseCalls,init:()=>init.call(view)};
}
const panel={rank:1,max_rank:2,worship:2,top_list:[{pos:1,name:'真实冠军',worship:2,is_worship:1,looks:[]},{pos:2,name:'真实亚军',worship:0,is_worship:0,looks:[]}]};

test('original podium patch is repeatable and both tracked clients remain valid JavaScript',()=>{
 const {apply}=createRequire(import.meta.url)('../../tools/patch_warlords_client.cjs');
 for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){const client=fs.readFileSync(file,'utf8');assert.equal(apply(client),client);assert.doesNotThrow(()=>new vm.Script(client));}
});

test('cold native skin renders the actual cached two-person podium instead of shipped placeholder labels',()=>{
 const f=fixture(structuredClone(panel)),before=structuredClone(f.model);f.init();
 assert.equal(f.view.cp6.text,2);assert.equal(f.labels[1].name.text,'真实冠军');assert.equal(f.labels[2].name.text,'真实亚军');
 assert.equal(f.labels[1].noRank.visible,false);assert.equal(f.labels[3].noRank.visible,true);assert.equal(f.view.cp31.touchEnabled,false);assert.equal(f.view.cp32.touchEnabled,true);
 assert.match(f.view.cp3.textFlow,/当前排名：1/);assert.deepEqual(f.model,before);assert.deepEqual(f.baseCalls,['base']);
});
test('native skin without an early reply remains safe and consumes the later original event',()=>{
 const f=fixture(undefined);assert.doesNotThrow(f.init);assert.equal(f.view.cp6.text,'10');f.model.scmd14246Data=structuredClone(panel);f.events.get('panel')!();
 assert.equal(f.labels[1].name.text,'真实冠军');assert.equal(f.view.cp6.text,2);assert.equal(f.events.size,2);
});
