import patch from '../../tools/patch_vip_preview_client.js';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){
 const source=readFileSync(file,'utf8'),a=source.indexOf('var VipUi='),b=source.indexOf('__reflect(VipUi.prototype',a),section=source.slice(a,b);
 const method=(name:string,next:string)=>{const marker='.prototype.'+name+'=',start=section.indexOf(marker)+marker.length,end=section.indexOf(',e.prototype.'+next+'=',start);assert.ok(a>=0&&b>a&&start>=marker.length&&end>start);return section.slice(start,end);};
 function fixture(){
  const node=()=>({visible:true,text:'',textFlow:'',$setVisible(v:boolean){this.visible=v;}}),loads:string[]=[],textures:string[]=[],list:any[]=[],progress:any=node();progress.labelDisplay=node();progress.$setValue=(value:number)=>progress.value=value;
  const groups=Array.from({length:3},()=>{const g:any=node();g.content=node();g.newFlag=node();g.getChildByName=(key:string)=>g[key];return g;});
  const view:any={first_request:true,select_vip_lev:0,tween_ing:false,textGroupList:groups,officeDescLab:node(),vipLevBm:node(),vipDescImg:{$setTexture(v:string){textures.push(v);}},officeImg:{},leftBtn:node(),rightBtn:node(),activationBtn:node(),content:node(),bestLevImg:node(),curProgress:progress,group:{addChild(){}},m_chanllageEffect:{setMovieVisible(){},playAni(){}},
   listCollection:{get length(){return list.length;},replaceItemAt(v:any,i:number){list[i]=v;},addItem(v:any){list.push(v);}},
   m_curCtrl:{getLevelConfigByLev:(lev:number)=>lev>=0&&lev<=13?{lev}:undefined,getTeQuanListByLev:(lev:number)=>[{remark:'office-'+lev},{remark:'hp-'+lev,logo:0},{remark:'attack-'+lev,logo:0}],send12405(){}},
   loadVIcon(p:string){loads.push(p);},tweenTextGroup(){this.tweens=(this.tweens??0)+1;}};
  const context={RES:{getRes:(name:string)=>name},HtmlUtil:{parser:(text:string)=>text},Schedule:{gInst:()=>({onceCall(){return 0;}})},StringUtil:{format:(s:string,n:number)=>s.replace('[0]',String(n))}};
  const handler=vm.runInNewContext('('+method('scmd12401Handler','timeFunc')+')',context),click=vm.runInNewContext('('+method('btnClick','tweenTextGroup')+')',context);
  return {view,loads,textures,groups,refresh(lev:number,num=0){handler.call(view,{getDataArray:()=>[{vip_lv:lev,next_level:Math.min(lev+1,13),task_num:lev===13?0:4,num,task_list:[]}]});},right(){click.call(view,{currentTarget:view.rightBtn});},left(){click.call(view,{currentTarget:view.leftBtn});}};
 }
 function coherent(f:ReturnType<typeof fixture>,tier:number){assert.equal(f.view.select_vip_lev,tier);assert.equal(f.view.vipLevBm.text,String(tier));assert.equal(f.view.officeDescLab.textFlow,'office-'+tier);assert.equal(f.textures.at(-1),'vip_artf_tq'+tier);assert.equal(f.loads.at(-1),'office/'+tier+'.png');assert.equal(f.groups[0].content.textFlow,'hp-'+tier);assert.equal(f.groups[1].content.textFlow,'attack-'+tier);}
 test(file+': initial response renders a coherent next-tier preview',()=>{const f=fixture();f.refresh(0);coherent(f,1);});
 test(file+': automatic authority increase refreshes the original promotional image and office along with all text',()=>{const f=fixture();f.refresh(0);f.refresh(1);coherent(f,2);assert.equal(f.view.first_request,false);});
 test(file+': same-level repeated info does not replay the promotional animation or reload icons',()=>{const f=fixture();f.refresh(1);const before=[f.loads.length,f.textures.length,f.view.tweens];f.refresh(1,1);coherent(f,2);assert.deepEqual([f.loads.length,f.textures.length,f.view.tweens],before);assert.equal(f.view.curProgress.value,1);});
 test(file+': manual right and left buttons keep the tier heading, image, office and descriptions aligned',()=>{const f=fixture();f.refresh(0);f.right();coherent(f,2);f.right();coherent(f,3);f.left();coherent(f,2);});
 test(file+': same-authority task responses retain a manually browsed tier without changing its resources',()=>{const f=fixture();f.refresh(0);f.right();f.right();const loads=f.loads.length,images=f.textures.length;f.refresh(0,3);coherent(f,3);assert.equal(f.loads.length,loads);assert.equal(f.textures.length,images);assert.equal(f.view.curProgress.value,3);});
 test(file+': a real level change while browsing returns to the new next tier and redraws every promotional component',()=>{const f=fixture();f.refresh(0);for(let i=0;i<5;i++)f.right();f.refresh(2);coherent(f,3);});
 test(file+': maximum level uses13 without a nonexistent tier14 resource and keeps original completed UI',()=>{const f=fixture();f.refresh(1);f.refresh(13);coherent(f,13);assert.equal(f.view.rightBtn.visible,false);assert.equal(f.view.bestLevImg.visible,true);assert.equal(f.loads.some(x=>x==='office/14.png'),false);assert.equal(f.textures.includes('vip_artf_tq14'),false);});
 test(file+': maximum-level completion finishes initialization so later same-level info preserves manual tier12',()=>{const f=fixture();f.refresh(13);f.left();coherent(f,12);f.refresh(13);coherent(f,12);assert.equal(f.view.first_request,false);assert.equal(f.view.rightBtn.visible,true);});
 test(file+': explicit activation refresh and a recreated view still render the original next tier',()=>{const f=fixture();f.refresh(0);f.view.first_request=true;f.refresh(1);coherent(f,2);const cold=fixture();cold.refresh(1);coherent(cold,2);});
}

test('VIP preview patch rejects missing, unexpected and mixed handler shapes',()=>{
 assert.throws(()=>patch.apply('no class'),/Missing original/);
 assert.throws(()=>patch.apply('var VipUi=function(){};__reflect(VipUi.prototype)'),/Unexpected original/);
 const source=readFileSync('../client/js/main.min_e2686cb9.js','utf8');assert.throws(()=>patch.apply(source.replace('keepSelectedVip=!this.first_request','changedVipFlag=!this.first_request')),/Unexpected original/);
});
test('VIP preview patch is byte-idempotent on both actual native clients',()=>{
 for(const file of ['../client/js/main.min_e2686cb9.js','data/acceptance-client/js/main.min_e2686cb9.js']){const source=readFileSync(file,'utf8');assert.equal(patch.apply(source),source);assert.equal(patch.apply(patch.apply(source)),source);}
});
