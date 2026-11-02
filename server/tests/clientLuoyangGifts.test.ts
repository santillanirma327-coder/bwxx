import assert from 'node:assert/strict';
import fs from 'node:fs';
import {test} from 'node:test';
import {createRequire} from 'node:module';
const source=fs.readFileSync('../client/js/main.min_e2686cb9.js','utf8'),{apply}=createRequire(import.meta.url)('../../tools/patch_luoyang_gifts_client.cjs');
function method(name:string,method:string,next:string){const a=source.indexOf('var '+name+'='),b=source.indexOf('__reflect(',a),body=source.slice(a,b),start=body.indexOf('e.prototype.'+method+'=')+('e.prototype.'+method+'=').length,end=body.indexOf(',e.prototype.'+next+'=',start);assert.ok(start>0&&end>start);return body.slice(start,end);}
test('native31601 gift panel keeps the real title component and displays ten gold per yuan from its exact configuration',()=>{
  const row=structuredClone(Object.values<any>(JSON.parse(fs.readFileSync('data/config/config/luoyang_data.json','utf8')).luoyang_basic)[0]),title={text:''};
  const f:any={m_curCtrl:{gGifList:{gift_id:1,expire:1793600000,buy_times:0}},m_curModel:{getListById:()=>row},cpt:title,cpb:{label:''},cpl1:{},cpt1:{},cpdes:{},itemLs:Object.keys(row.award).map(()=>({updateData(){}})),cpg:{},timer:{reset(){},start(){}},timeLab:{}};
  const fn=new Function('ProductGoldPayment','PropsCtrl','NetMgr','CommonUtils','return ('+method('SongliGifUi','initGif','onBtnClick')+');')({label:(n:number)=>n*10+'元宝'},{gInst:()=>({getItemDataConfigByBaseId:()=>({})})},{gInst:()=>({getTime:()=>1793592000})},{getTimeFormat2:()=> '2:13:20'});
  fn.call(f);assert.equal(f.cpt,title);assert.equal(title.text,row.name);assert.equal(f.cpb.label,'60元宝');assert.equal(f.rechargeId,1702);assert.equal(row.price,6);
});
test('native caravan controller clears the previous role offer without changing other gift families',()=>{
  const f:any={gift_list:{gift_id:1},delayOpen:true,isWatchFight:true,oneGift:{keep:1},RfmGift:[{keep:2}]};
  new Function('return ('+method('SongliGifCtrl','clearCtrlState','on31601')+');')().call(f);
  assert.deepEqual(f.gift_list,{});assert.equal(f.delayOpen,false);assert.equal(f.isWatchFight,false);assert.deepEqual(f.oneGift,{keep:1});assert.deepEqual(f.RfmGift,[{keep:2}]);
});
test('caravan patch compiles, is repeatable and retains the distinct19074 controller',()=>{
  assert.equal(apply(source),source);assert.doesNotThrow(()=>new Function(source));assert.ok(source.includes('e.prototype.send19074='));
});
