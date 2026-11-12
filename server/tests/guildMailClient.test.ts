import assert from 'node:assert/strict';import fs from 'node:fs';import {test} from 'node:test';import {createRequire} from 'node:module';import vm from 'node:vm';
const source=fs.readFileSync('../client/js/main.min_e2686cb9.js','utf8');
function method(cls:string,name:string,next:string,context:Record<string,unknown>){const p=source.indexOf('var '+cls+'='),end=source.indexOf('__reflect('+cls,p),block=source.slice(p,end),tag='e.prototype.'+name+'=',a=block.indexOf(tag)+tag.length,b0=block.indexOf(',e.prototype.'+next+'=',a),b=b0<0?block.indexOf(',e}(ViewUiBase);',a):b0;assert.ok(a>=tag.length&&b>a);return new Function(...Object.keys(context),'return ('+block.slice(a,b)+');')(...Object.values(context));}
test('native guild skin consumes the current officer authority after the early event',()=>{
 const events=new Map(),view:any={cp12:{visible:false},m_curCtrl:{_gdInfo:{post:100}},checkRed(){},vRegUiClkEft(){},addVTapLit(){},aDEvtLit(id:string,fn:any){events.set(id,fn?.bind(this));}};
 for(const key of ['cp2','cp11'])view[key]={};const t={prototype:{childrenCreated(){}}},context={t,GameWorld:{isEqualHeight:true,reverseUiScale:1},ResMgr:{gInst:()=>({getUIDefaultRes:()=>null})},GuildConst:{EVT8:'red',EVT2:'old',EVT5:'info',Positions:{ScoutLeader:80}}};
 if(source.includes('e.prototype.mailAuthority='))view.mailAuthority=method('GuildMainUi','mailAuthority','isShEmail',context);
 method('GuildMainUi','childrenCreated','checkRed',context).call(view);assert.equal(view.cp12.visible,true);events.get('info')?.({getDataArray:()=>[{post:10}]});assert.equal(view.cp12.visible,false);
});
test('native mail editor created after the open event renders the actual shared paid count',()=>{
 const events=new Map(),view:any={cp7:{text:''},cp8:{label:''},cp11:{visible:false},m_curCtrl:{_gdInfo:{mail_count:2}},vRegUiClkEft(){},addVTapLit(){},aDEvtLit(id:string,fn:any){events.set(id,fn?.bind(this));}},context={t:{prototype:{childrenCreated(){}}},GuildConst:{EVT48:'count',EVT5:'info'}};
 view.updateView=method('GdMailUi','updateView','refreshMailInfo',context); // Patched helper follows the original handler.
 if(source.includes('e.prototype.refreshMailInfo='))view.refreshMailInfo=method('GdMailUi','refreshMailInfo','onDestroy',context);
 method('GdMailUi','childrenCreated','cliSendBtn',context).call(view);assert.equal(view._count,2);assert.ok(view.cp8.label.includes('50'));assert.match(view.cp7.text,/2\/5/);
 events.get('info')({getDataArray:()=>[{mail_count:5}]});assert.equal(view._count,5);assert.match(view.cp7.text,/5\/5/);
});
test('guild mail patch is repeatable, preserves prior podium fix and compiles both original clients',()=>{const {apply}=createRequire(import.meta.url)('../../tools/patch_guild_mail_client.cjs');for(const p of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){const s=fs.readFileSync(p,'utf8');assert.equal(apply(s),s);assert.ok(s.includes('this.m_curModel.scmd14246Data&&this.s14246Hdlr(null)'));assert.doesNotThrow(()=>new vm.Script(s));}});
