// Run against an isolated service with RuneModule enabled (including main).
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');

async function main(){
  const runtime=settings();assert.ok(runtime.dbFile.replaceAll('\\','/').includes('/runtime-verification/'));
  const {Db}=await import('../src/db/db.ts'),{Repo}=await import('../src/db/repo.ts');
  const {Player}=await import('../src/game/player.ts'),{createHero}=await import('../src/game/modules/hero.ts');
  const {decode,ByteReader}=await import('../src/net/codec.ts');
  const stamp=Date.now(),output=path.join(runtime.outputRoot,'rune-handbook-browser-'+stamp);
  await fs.mkdir(output,{recursive:true});
  const db=new Db(runtime.dbFile),repo=new Repo(db),account='rune_book_native_'+stamp;
  const a=repo.findOrCreateAccount({account,zoneId:1});
  const player=new Player(repo,repo.createRole({accountId:a.id,zoneId:1,name:'兵符'+String(stamp).slice(-5),lev:220,career:0,sex:1,realm:0,gold:0}));
  player.set('hero',{heroes:[createHero(105010,1,100,1)],next_id:2,max_num:100,buy_count:0});
  player.set('formation',{pos:{'1':1}});player.set('rune',{runes:[9003001,9003002],books:[]});
  assert.equal(player.flush(true),true);db.close();
  const recv=JSON.parse(await fs.readFile(path.join(__dirname,'../data/protocol/recv.json')));
  const report={account,rid:player.rid,origin:runtime.origin,isolatedFixture:true,checks:[],packets:[],requests:[],errors:[],failedRequests:[]};
  const browser=await chromium.launch({headless:true});let page;
  function listen(p){
    p.on('pageerror',e=>report.errors.push(e.stack||e.message));
    p.on('requestfailed',r=>report.failedRequests.push({url:r.url(),error:r.failure()?.errorText}));
    p.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
    p.on('websocket',ws=>{
      report.ws=ws.url();
      ws.on('framesent',f=>{if(typeof f.payload!=='string'){const b=Buffer.from(f.payload);if(b.length>=6)report.requests.push(b.readUInt16LE(4));}});
      ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);
        if([20000,20901,20902,20910].includes(cmd))report.packets.push({cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});
      });
    });
  }
  const waitPacket=async(start,cmd)=>{for(let n=0;n<400;n++){const p=report.packets.slice(start).find(p=>p.cmd===cmd);if(p)return p.data;await page.waitForTimeout(50);}throw Error('Missing packet '+cmd);};
  const heroStats=p=>{const h=p.list.find(h=>h.id===1),attr=key=>h.attr_list.find(a=>a.key===key)?.value;return {hp:attr(11),atk:attr(13),fc:h.fc};};
  const login=async()=>{
    page=await browser.newPage({viewport:{width:900,height:1000}});listen(page);
    await page.goto(runtime.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account=>LoginCtrl.gInst().startLogin(account),account);
    await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(()=>LoginCtrl.gInst().connectServer());
    await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0);
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});HeroCtrl.gInst().opHSysUi(0);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi)?.visible);
    const start=report.packets.length;
    await page.evaluate(()=>{const h=HeroCtrl.gInst();h.send20000();h.sd20901();h.sd20902();});
    const heroes=await waitPacket(start,20000);await waitPacket(start,20901);const books=await waitPacket(start,20902);
    await page.waitForFunction(({fc,active})=>{const h=HeroCtrl.gInst();return h.gRuneJhStatus(9003001)&&h.gRuneJhStatus(9003002)&&
      h.heroScmdDt[1]?.fc===fc&&active.every(id=>h._nRuneHb?.[id]!==undefined);},{fc:heroes.list.find(h=>h.id===1).fc,active:books.book_list.map(b=>b.base_id)});
    return {stats:heroStats(heroes),books:books.book_list};
  };
  try{
    report.before=await login();assert.deepEqual(report.before.books,[]);
    assert.equal(new URL(report.ws).port,process.env.WS_PORT||'19011');
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});HeroCtrl.gInst().opRuneHb();});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi)?.lsColl?.source?.some(r=>+r.id===1&&r.status===2));
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi)?.cp3?.getVirtualElementAt(0)?.data?.id==1);
    const waitDecorations=()=>page.waitForFunction(()=>{
      const view=ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi);let gold=0;
      for(let i=0;i<view.lsColl.source.length;i++){
        const row=view.cp3.getVirtualElementAt(i);if(!row||row.data?.id!=view.lsColl.source[i].id)continue;
        for(const slot of row.itLs||[])if(slot.m_itemBaseData?.treasure_effect==1000349){
          gold++;if(!slot.treasureEffect||slot.treasureEffect.m_curDataPath||slot.treasureEffect.m_movieClip)return false;
        }
      }
      return gold>0&&!Object.values(McMgr.gInst().m_loadMcInfo).some(v=>v.resUrls.dataUrl.includes('/ui/1000349.json'));
    });
    await page.waitForTimeout(500);await waitDecorations();await page.screenshot({path:path.join(output,'01-ready.png')});
    const decorationState=()=>page.evaluate(()=>{
      const view=ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi),manager=McMgr.gInst(),items=[];
      for(let i=0;i<view.lsColl.source.length;i++){
        const row=view.cp3.getVirtualElementAt(i);if(!row||row.data?.id!=view.lsColl.source[i].id)continue;
        for(const slot of row.itLs||[]){
          const base=slot.m_itemBaseData,animation=slot.treasureEffect;
          if(!base||!slot.m_itemView?.visible)continue;
          items.push({book:row.data.id,id:base.base_id,effect:base.treasure_effect,loaded:!!animation?.m_movieClip,path:animation?.m_curDataPath||null});
        }
      }
      return {items,invalidCached:Object.keys(manager.m_mcFactoryCache).filter(k=>k.includes('/ui/1000349.json')),
        invalidPending:Object.values(manager.m_loadMcInfo).filter(v=>v.resUrls.dataUrl.includes('/ui/1000349.json')).length};
    });
    report.decorationsBefore=await decorationState();
    let start=report.packets.length;
    await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi).cp3.getVirtualElementAt(0).cp1.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
    const activated=await waitPacket(start,20910);assert.equal(activated.res,1);assert.equal(activated.base_id,1);
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi)?.lsColl?.source?.some(r=>+r.id===1&&r.status===0));
    start=report.packets.length;await page.evaluate(()=>HeroCtrl.gInst().send20000());report.after=heroStats(await waitPacket(start,20000));
    assert.equal(report.after.hp-report.before.stats.hp,20000);assert.equal(report.after.atk-report.before.stats.atk,2000);assert.equal(report.after.fc-report.before.stats.fc,21000);
    await page.waitForFunction(fc=>HeroCtrl.gInst().heroScmdDt[1]?.fc===fc,report.after.fc);
    report.clientFc=await page.evaluate(()=>HeroCtrl.gInst().heroScmdDt[1].fc);assert.equal(report.clientFc,report.after.fc);
    await page.screenshot({path:path.join(output,'02-activated.png')});report.checks.push('Native book button activates once and real hero HP/ATK/FC rise');
    await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi);v.cp2.viewport.scrollV=Math.max(0,v.cp2.viewport.contentHeight-v.cp2.viewport.height);v.cp3.validateNow();});
    await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi),i=v.lsColl.source.findIndex(r=>+r.id===1);const row=v.cp3.getVirtualElementAt(i);return row?.data?.id==1&&row.cp4.visible;});
    await page.waitForTimeout(300);await waitDecorations();await page.screenshot({path:path.join(output,'03-activated-book-visible.png')});
    report.checks.push('Activated status is visible on the actual native book renderer');
    report.decorationsAfter=await decorationState();
    const gold=[...report.decorationsBefore.items,...report.decorationsAfter.items].filter(i=>i.effect==1000349);
    assert.ok(gold.length>0,'Gold decoration must be exercised by actual visible native renderers');
    assert.ok(gold.every(i=>!i.loaded&&i.path===null),'Invalid gold atlas must be released without a movie clip');
    for(const state of [report.decorationsBefore,report.decorationsAfter]){
      assert.deepEqual(state.invalidCached,[]);assert.equal(state.invalidPending,0);
    }
    const purple=[...report.decorationsBefore.items,...report.decorationsAfter.items].filter(i=>i.effect==1000348);
    assert.ok(purple.some(i=>i.loaded),'Existing valid purple decoration must still play');
    report.checks.push('Corrupt gold decoration is released after virtual-list reuse while valid purple decoration still plays');
    start=report.packets.length;await page.evaluate(()=>HeroCtrl.gInst().sd20910(1));assert.equal((await waitPacket(start,20910)).res,1);
    start=report.packets.length;await page.evaluate(()=>HeroCtrl.gInst().send20000());assert.deepEqual(heroStats(await waitPacket(start,20000)),report.after);
    report.checks.push('Replay activation is idempotent');
    let saved;
    for(let n=0;n<100;n++){const d=new Db(runtime.dbFile),r=new Repo(d),p=new Player(r,r.getRole(player.rid));saved=p.get('rune',()=>({}));d.close();if(saved.books?.includes(1))break;await page.waitForTimeout(100);}
    assert.deepEqual(saved.books,[1]);report.saved=saved;
    await page.close();report.cold=await login();assert.deepEqual(report.cold.stats,report.after);assert.deepEqual(report.cold.books,[{base_id:1}]);
    report.checks.push('Saved book and unchanged boosted attributes survive a cold page login');
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  }catch(e){report.passed=false;report.error=e.stack||e.message;if(page){report.debug=await page.evaluate(()=>({books:HeroCtrl.gInst()._nRuneHb,runes:HeroCtrl.gInst()._nRuneAct,view:ViewMgr.gInst().getViewByName(ViewConst.hRuneHbUi)?.lsColl?.source?.map(r=>({id:r.id,status:r.status})),role:RoleCtrl.gInst().getRoleInfo()?.fc})).catch(()=>null);await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}}
  finally{await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,null,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,error:report.error}));if(!report.passed)process.exitCode=1;
}
main().catch(e=>{console.error(e);process.exitCode=1;});
