import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import patch from '../../tools/patch_guild_member_client.js';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){
 const source=readFileSync(file,'utf8'),a=source.indexOf('var GdInfoRndr='),b=source.indexOf('__reflect(GdInfoRndr.prototype',a),s=source.slice(a,b),token='e.prototype.dataChanged=',start=s.indexOf(token)+token.length,end=s.indexOf(',e.prototype.iconLoadFinish2=',start);
 assert.ok(a>=0&&b>a&&start>=token.length&&end>start);
 const render=vm.runInNewContext('('+s.slice(start,end)+')',{
  StringUtil:{format:(s:string,v:any)=>s.replace('[0]',v)},SettingConst:{lookType:{vip:1}},ResMgr:{gInst:()=>({loadRemoteIcon(){}})},
  NetMgr:{gInst:()=>({getTime:()=>100})},CommonUtils:{getTimeFormat3:()=>''},GuildConst:{Positions:{Leader:100,ScoutLeader:80,Elder:60,Member:10}},RES:{getRes:()=>({})},eui:{Label:class{}}
 });
 test(file+': authoritative member posts render correct text even when all image resources resolve to the same fallback',()=>{
  const labels:any[]=[],v:any={data:{name:'成员',looks:[],status:1,last_login:1,postDiff:0},cp0:{},cp1:{},cp2:{},cp3:{},cp4:{},cp6:{},cp7:{x:100,y:20,parent:{addChild:(label:any)=>labels.push(label)}},headSlot:{updateData(){}}};
  for(const [post,text]of [[100,'团长'],[80,'副团长'],[60,'长老'],[10,'成员']]){v.data.post=post;render.call(v);assert.equal(labels.length,1);assert.equal(v._guildPostLabel.text,text);assert.equal(v.cp7.visible,false);assert.equal(v.cp6.visible,true);}
  v.data.postDiff=2;render.call(v);assert.equal(v.cp6.visible,false);assert.equal(v._guildPostLabel.x,100);
 });
 test(file+': identity-only refresh closes a stale management window while a real selected-member payload still renders',()=>{
  const a=source.indexOf('var GdMgerSetUi='),b=source.indexOf('__reflect(GdMgerSetUi.prototype',a),section=source.slice(a,b),token='e.prototype.setData=',start=section.indexOf(token)+token.length,end=section.indexOf(',e}',start);
  assert.ok(start>=token.length&&end>start);
  const set=vm.runInNewContext('('+section.slice(start,end)+')',{StringUtil:{format:(s:string,v:any)=>s.replace('[0]',v)},GuildConst:{Positions:{Leader:100,ScoutLeader:80,Elder:60,Member:10}}});
  let closed=0;const v:any={onHide(){closed++;},cp8:{},cp2:{},cp3:{},cp4:{},cp5:{},cp6:{},cp7:{},gLang:()=> '操作[0]'};
  set.call(v,{getDataArray:()=>[{post:10}]});assert.equal(closed,1);
  const target={post:10,name:'成员'};set.call(v,{getDataArray:()=>[{post:100},target]});assert.equal(closed,1);assert.equal(v._roleDat,target);assert.equal(v.cp5.visible,true);
 });
 test(file+': first asynchronous management skin creation recovers the selected member before any further user action',()=>{
  const info={post:100},target={post:10,name:'成员'},ctrl:any={_gdInfo:info};let captured:any,shown=false;
  const a=source.indexOf('var GuildCtrl='),b=source.indexOf('__reflect(GuildCtrl.prototype',a),part=source.slice(a,b),token='e.prototype.openGuildManagerSettingUi=',start=part.indexOf(token)+token.length,end=part.indexOf(',e.prototype.openGuildChangeNoticeUi=',start);
  const open=vm.runInNewContext('('+part.slice(start,end)+')',{RoleCtrl:{gInst:()=>({getRoleInfo:()=>({lev:160,guild_id:{isEqualNum:()=>false}})})},ViewConst:{gdMgerSetUi:1},GuildConst:{EVT5:5}});
  ctrl.showView=()=>{shown=true;assert.equal(ctrl._guildSelectedMember,target);};ctrl.sendEvent=()=>{};open.call(ctrl,target);assert.equal(shown,true);
  const c=source.indexOf('var GdMgerSetUi='),d=source.indexOf('__reflect(GdMgerSetUi.prototype',c),section=source.slice(c,d),key='e.prototype.childrenCreated=',x=section.indexOf(key)+key.length,y=section.indexOf(',e.prototype.btnClick=',x);
  const created=vm.runInNewContext('('+section.slice(x,y)+')',{t:{prototype:{childrenCreated(){}}},GuildConst:{EVT5:5}});
  created.call({m_curCtrl:ctrl,vRegUiClkEft(){},addVTapLit(){},aDEvtLit(){},setData(e:any){captured=e.getDataArray();}});
  assert.equal(captured[0],info);assert.equal(captured[1],target);
 });
}
test('guild post patch is bounded, idempotent and rejects missing or modified renderer shapes',()=>{
 const source=readFileSync('../client/js/main.min_e2686cb9.js','utf8');assert.equal(patch.apply(source),source);assert.throws(()=>patch.apply(''),/Missing original/);
 assert.throws(()=>patch.apply(source.replace('h.text=(100===t.post?','h.text=(101===t.post?')),/Unexpected original/);
});
