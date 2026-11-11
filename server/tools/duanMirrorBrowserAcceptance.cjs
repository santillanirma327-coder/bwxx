// Original mirror editor mouse controls, isolated SQL, then real process stop/cold restart.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main(){
 const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:21400');assert.equal(process.env.WS_PORT,'21401');assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/duan-mirror-native/'));
 const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts'),{Player}=await import('../src/game/player.ts'),{GameData}=await import('../src/data/configLoader.ts'),{createHero}=await import('../src/game/services/heroState.ts'),{decode,ByteReader}=await import('../src/net/codec.ts');
 const output=path.join(rt.outputRoot,'mirror-browser-'+Date.now()),fixtureFile=path.join(rt.outputRoot,'fixture.json');await fs.mkdir(output,{recursive:true});
 const dbCall=fn=>{const db=new Db(rt.dbFile);try{return fn(new Repo(db));}finally{db.close();}};
 const fixture=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):dbCall(repo=>{
  const account='mirror_editor_'+Date.now(),a=repo.findOrCreateAccount({account,zoneId:1}),p=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'原生镜像参战',lev:160,career:0,sex:1,realm:0,gold:0}));
  p.set('hero',{heroes:[createHero(105010,1,100,6),createHero(105020,2,100,6)],next_id:3,max_num:100,buy_count:0});p.set('formation',{pos:{1:1}});p.set('wallet',{res:{'-3':6000}});p.set('bag',{items:[],next_id:1000});
  const data=new GameData(path.join(__dirname,'../data/config')),tiers=data.records('welfare_data','4'),now=Math.floor(Date.now()/1000);p.set('olGift',{loginTime:now,lastTick:now,onlineTime:tiers.reduce((n,r)=>n+r.ol_time,0),claimed:tiers.map(r=>r.id),version:2});assert.ok(p.flush(true));return{account,rid:p.rid};
 });
 const state=()=>dbCall(repo=>Object.fromEntries(['kfLolMirror','hero','formation','kfLol','wallet','bag'].map(key=>[key,repo.loadModule(fixture.rid,key,null)])));
 const report={passed:false,cold,checks:[],packets:[],requests:[],errors:[],nativeErrors:[],resources:[]},recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
 const browser=await chromium.launch({headless:true}),page=await browser.newPage({viewport:{width:900,height:1100}});
 const wait=async(start,cmd)=>{for(let i=0;i<600;i++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing mirror packet '+cmd);};
 const shot=async name=>{await page.waitForTimeout(500);await page.screenshot({path:path.join(output,name+'.png')});};
 const open=async()=>{await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});MainCtrl.gInst().selectMainFunc(MainConst.funcGroup.city);EmbattleCtrl.gInst().openEmbattle(39,0);});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.visible&&ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.embattleType===39);await page.waitForTimeout(700);};
 const mouse=async target=>{
  await page.waitForTimeout(300);const point=await page.evaluate(target=>{
   const v=ViewMgr.gInst().getViewByName(ViewConst.embattleUi),sel=ViewMgr.gInst().getViewByName(ViewConst.dgnSel);
   let control;if(target==='save')control=v.cp10;else if(target==='selectionConfirm')control=sel.cp10;else if(target==='selectionHero')control=Array.from({length:sel.cp9.numElements},(_,i)=>sel.cp9.getElementAt(i)).find(row=>row?.data?.id===1);
   else{const wanted=target==='empty'?0:105010,card=['mirror','cancel'].includes(target)?-1:target==='source'?undefined:-1;
    function find(o){const d=o?.data??o?.m_itemData;if(d?.base_id===wanted&&(card===undefined?!d.card_id:d.card_id===card)&&o.stage&&o.visible)return o;for(let i=0;i<(o?.numChildren||0);i++){const found=find(o.getChildAt(i));if(found)return found;}}
    control=find(v);if(target==='cancel')control=control?.getChildByName('itemGroup')?.getChildByName('delBtn');
   }
   if(!control?.stage||!control.visible)throw Error('Missing mirror control '+target);
   const stage=control.stage,b=control.getTransformedBounds(stage),canvas=document.querySelector('canvas').getBoundingClientRect();let x=b.x+b.width/2,y=b.y+b.height/2;
   function hit(x,y){let o=stage.$hitTest(x,y);while(o&&o!==control)o=o.parent;return o===control;}
   if(!hit(x,y)){let found=false;for(let dy=6;dy<b.height&&!found;dy+=6)for(let dx=6;dx<b.width;dx+=6)if(hit(b.x+dx,b.y+dy)){x=b.x+dx;y=b.y+dy;found=true;break;}if(!found)throw Error('Obscured mirror control '+target);}
   return{x:canvas.left+x*canvas.width/stage.stageWidth,y:canvas.top+y*canvas.height/stage.stageHeight};
  },target);await page.mouse.click(point.x,point.y);
 };
 try{
  page.on('pageerror',e=>report.errors.push(e.stack||e.message));page.on('requestfailed',r=>report.resources.push({url:r.url(),error:r.failure()?.errorText}));page.on('response',r=>{if(r.status()>=400)report.resources.push({url:r.url(),status:r.status()});});
  page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,'21401');ws.on('framesent',f=>{if(typeof f.payload!=='string')report.requests.push(Buffer.from(f.payload).readUInt16LE(4));});ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([14012,14326,14327,14328,14329,14331].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
  await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),fixture.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);await page.evaluate(()=>LoginCtrl.gInst().connectServer());await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});await page.waitForTimeout(1200);
  await page.evaluate(()=>{globalThis.__mirrorErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__mirrorErrors.push(e.stack||String(e));throw e;}};});
  const ordinaryBefore=state();await open();await shot(cold?'cold-original-mirror-editor':'warm-original-empty-mirror-slot');
  if(!cold){
   await mouse('empty');await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.dgnSel)?.visible);await shot('warm-original-mirror-source-selection');await mouse('selectionHero');let start=report.packets.length;await mouse('selectionConfirm');assert.equal((await wait(start,14328)).res,1);await open();await mouse('mirror');await page.waitForFunction(()=>EmbattleCtrl.gInst().m_temp_embattle_hero_list?.some(h=>h.card_id===-1));start=report.packets.length;await mouse('save');assert.equal((await wait(start,14331)).res,1);await shot('warm-original-source-and-mirror-saved');
   const saved=state();assert.equal(saved.kfLolMirror.events['isolated-editor'].source,1);assert.ok(Object.values(saved.kfLolMirror.events['isolated-editor'].positions).includes(-1));assert.ok(Object.values(saved.kfLolMirror.events['isolated-editor'].positions).includes(1));assert.deepEqual(saved.hero,ordinaryBefore.hero);assert.deepEqual(saved.formation,ordinaryBefore.formation);assert.equal(saved.kfLol,null);fixture.expected=saved;await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));report.checks.push('Actual original empty slot -> hero selection -> copy confirmation -> mirror roster click ->14331 save preserves source+mirror in six slots, without inventory hero/cursor or ordinary team changes');
  }else{
   assert.deepEqual(state(),fixture.expected);const native=await page.evaluate(()=>EmbattleCtrl.gInst().m_temp_embattle_hero_list.map(h=>({id:h.id,card_id:h.card_id??0,base_id:h.base_id})));
   assert.equal(native.filter(h=>h.id===1).length,2);assert.equal(native.filter(h=>h.card_id===-1).length,1);let start=report.packets.length;await mouse('save');assert.equal((await wait(start,14331)).res,1);await shot('cold-original-source-and-mirror-resaved');assert.equal(state().hero.next_id,3);assert.deepEqual(state().formation,fixture.expected.formation);report.checks.push('Actual process stopped/restarted with same SQL; original14012 regular+assist reconstruct distinct real/mirror IDs and actual mouse save retains both without granting a hero or changing ordinary formation');
   start=report.packets.length;await mouse('cancel');assert.equal((await wait(start,14329)).res,1);await page.waitForFunction(()=>!EmbattleCtrl.gInst().m_temp_embattle_hero_list?.some(h=>h.card_id===-1),null,{timeout:5000});
   await shot('cold-original-mirror-canceled-in-place');const canceled=state();assert.equal(canceled.kfLolMirror.events['isolated-editor'].source,0);assert.ok(!Object.values(canceled.kfLolMirror.events['isolated-editor'].positions).includes(-1));assert.deepEqual(canceled.hero,fixture.expected.hero);assert.deepEqual(canceled.formation,fixture.expected.formation);report.checks.push('Actual minus-button cancel after cold-restored on-field mirror removes the saved alias and current editor model immediately, preserving source hero and ordinary team');
  }
  report.nativeErrors=await page.evaluate(()=>__mirrorErrors);assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.resources,[]);report.passed=true;
 }catch(e){report.error=e.stack||String(e);process.exitCode=1;report.nativeErrors=await page.evaluate(()=>globalThis.__mirrorErrors??[]).catch(()=>[]);await shot('failure').catch(()=>{});report.ui=await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.embattleUi),sel=ViewMgr.gInst().getViewByName(ViewConst.dgnSel);return{editorKeys:Object.keys(v??{}),selectionKeys:Object.keys(sel??{})};}).catch(()=>null);}
 finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_k,v)=>typeof v==='bigint'?String(v):v,2));await browser.close();}
 console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
