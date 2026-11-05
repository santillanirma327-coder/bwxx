// Real credential reward and activation controls, warm SQL evidence and same-role cold restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:21150'); assert.equal(process.env.WS_PORT, '21151');
  assert.ok(rt.dbFile.split(path.sep).includes('mingzhao-order-authority'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { getMingzhaoSave } = await import('../src/game/services/mingzhaoState.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts');
  const { ByteReader, decode } = await import('../src/net/codec.ts');
  const output = path.join(rt.outputRoot, 'order-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db)); } finally { db.close(); } };
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : dbCall(repo => ({ roles: ['normal','high','expired','broken'].map(kind => {
    const broken=kind==='broken', stamp = Date.now(), account = 'order_native_' + stamp + '_' + kind, a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: broken ? '凭证坏档' : '凭证验收', lev: 330, career: 0, sex: 1, realm: 0, gold: 0 }));
    p.set('wallet', { res: { '-3': 1280 } }); p.set('bag', { items: [], next_id: 1 });
    p.set('hero', { heroes: [createHero(105010, 1, 160, 10)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { 1: 1 } });
    const save=getMingzhaoSave(p);Object.assign(save, { zlExp: 3, metadata: { keep: 7 } });
    if(['high','expired'].includes(kind)){const now=Math.floor(stamp/1000),duration=35*86400,end=kind==='expired'?now-10:now+duration-10;
      Object.assign(save,{zlExp:90,zlAdv:1,zlTermId:1,zlStart:end-duration,zlEnd:end,zlClaimed:Array.from({length:21},(_,i)=>i*3),zlAdvClaimed:Array.from({length:21},(_,i)=>i*3)});}
    p.markDirty('mingzhao'); assert.ok(p.flush(true));return { account, rid: p.rid, broken, kind };
  }) }));
  const raw = role => dbCall(repo => repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?', role.rid, 'mingzhao').data);
  const write = (role, data) => dbCall(repo => repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', data, role.rid, 'mingzhao'));
  const state = role => dbCall(repo => Object.fromEntries(['wallet','bag','mingzhao','recharge'].map(k => [k,repo.loadModule(role.rid,k,null)])));
  const item = (s, id) => s.bag.items.filter(i => i.base_id === id).reduce((n,i) => n + i.num, 0);
  const fruit = s => Number(s.wallet.res[String(RES_ATTR.nether_fruit)] ?? 0);
  const report = { passed: false, cold, checks: [], packets: [], requests: [], errors: [], nativeErrors: [], failedRequests: [] };
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const browser = await chromium.launch({ headless: true }); let page;
  const wait = async (start, cmd) => { for (let i=0;i<400;i++) { const p=report.packets.slice(start).find(p=>p.cmd===cmd); if(p)return p.data; await page.waitForTimeout(50); } throw Error('Missing '+cmd); };
  const ask = async (cmd, data={}) => { const start=report.packets.length; await page.evaluate(([cmd,data])=>NetMgr.gInst().sendMsg(cmd,data),[cmd,data]); return wait(start,cmd); };
  const clean = async () => { await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.symbolZlUi]:true})); await page.waitForTimeout(600); };
  const click = async (kind, value=0) => {
    // Use native scrolling to expose the requested virtual row before checking the actual hit target.
    if(kind==='claim') {await page.waitForTimeout(1500);await page.evaluate(value=>{const view=ViewMgr.gInst().getViewByName(ViewConst.symbolZlUi);
      const index=view._listDatas.source.findIndex(row=>row.num===value);view.cp3.viewport.scrollV=Math.max(0,index)*140;},value);await page.waitForTimeout(500);}
    const point = await page.evaluate(([kind,value]) => {
      const v=ViewMgr.gInst(); let button;
      if(kind==='claim') { const list=v.getViewByName(ViewConst.symbolZlUi).cp4;
        for(let i=0;i<list.numChildren;i++){const row=list.getChildAt(i);if(row.data?.num===value)button=row.cp4;}
      } else button=kind==='activate' ? v.getViewByName(ViewConst.symbolZlUi).cp2 : v.getViewByName(ViewConst.symbolZlAdvui).cp9;
      if(!button?.stage||!button.visible||!button.touchEnabled||button.enabled===false)throw Error('Original credential control unavailable '+kind+'/'+value);
      const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Original credential control obscured '+kind+'/'+value);
      return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};
    },[kind,value]); await page.mouse.click(point.x,point.y);
  };
  const claim = async (value, expected, name) => { const start=report.packets.length; await click('claim',value); const r=await wait(start,20922); assert.equal(r.res,expected); await clean();
    const visual=await page.evaluate(value=>{const view=ViewMgr.gInst().getViewByName(ViewConst.symbolZlUi),list=view.cp4,rows=[];
      for(let i=0;i<list.numChildren;i++){const row=list.getChildAt(i);if(row.data?.num===value)rows.push({data:row.data,label:row.cp4.label,enabled:row.cp4.enabled});}
      return {rows,collection:view._listDatas?.source,controller:SymbolCtrl.gInst().getZlInfo()};},value);
    (report.visuals??=[]).push({name,value,visual});await page.screenshot({path:path.join(output,name+'.png')});
    if(expected===1 && (name==='cold-both-lanes-4200-fruit'||name==='warm-advanced-catchup'||name.startsWith('high-tier-'))) {
      const row=visual.rows.find(r=>r.data.num===value);assert.ok(row);if(value<63)assert.equal(row.data.getNormal,true);assert.equal(row.data.getGrade,true);assert.equal(row.enabled,false);}
    return r; };
  const buy = async expected => { await click('activate'); await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.symbolZlAdvui)?.cp9?.stage); await page.waitForTimeout(500);
    const start=report.packets.length; await click('buy'); assert.equal((await wait(start,12302)).res,expected); await clean(); };
  try {
    for(const role of fixture.roles) {
      if(role.broken&&!cold)continue;
      if(page){report.nativeErrors.push(...await page.evaluate(()=>globalThis.__orderErrors??[]));page.__closing=true;await page.close();}
      page=await browser.newPage({viewport:{width:900,height:1100}}); const owner=page;
      page.on('pageerror',e=>report.errors.push(e.stack||e.message));
      page.on('requestfailed',r=>{const f={url:r.url(),error:r.failure()?.errorText};if(owner.__closing&&f.error==='net::ERR_ABORTED')(report.navigationCancellations??=[]).push(f);else report.failedRequests.push(f);});
      page.on('response',r=>{if(r.status()>=400)report.failedRequests.push({url:r.url(),status:r.status()});});
      page.on('websocket',ws=>{assert.equal(new URL(ws.url()).port,process.env.WS_PORT);
        ws.on('framesent',f=>{if(typeof f.payload!=='string'){const cmd=Buffer.from(f.payload).readUInt16LE(4);if([12302,20922].includes(cmd))report.requests.push({account:role.account,cmd});}});
        ws.on('framereceived',f=>{if(typeof f.payload==='string')return;const b=Buffer.from(f.payload),cmd=b.readUInt16LE(4);if([10006,12302,16000,16002,16004,20920,20921,20922,17021].includes(cmd))report.packets.push({account:role.account,cmd,data:decode(recv[cmd],new ByteReader(b.subarray(6)))});});});
      await page.goto(rt.origin+'/index.html');await page.waitForFunction(()=>globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(a=>LoginCtrl.gInst().startLogin(a),role.account);await page.waitForFunction(()=>!!LoginCtrl.gInst().m_curSelectServerData);
      const loginStart=report.packets.length;await page.evaluate(()=>LoginCtrl.gInst().connectServer());
      if(role.broken){const r=await wait(loginStart,10006);assert.equal(r.code,0);assert.match(r.msg,/冥沼凭证存档异常/);assert.equal(raw(role),role.badRaw);await page.waitForTimeout(800);await page.screenshot({path:path.join(output,'cold-bad-credential-login-refused.png')});report.checks.push('Actual same-DB stopped-server restart refuses corrupt credential before binding and retains exact SQL bytes');continue;}
      await page.waitForFunction(()=>!!RoleCtrl.gInst().getRoleInfo()&&HangupCtrl.gInst().m_curStageId>0,null,{timeout:120000});
      await page.waitForTimeout(1200);await page.evaluate(()=>{globalThis.__orderErrors=[];const net=NetMgr.gInst(),dispatch=net.dispatchEvent;net.dispatchEvent=function(){try{return dispatch.apply(this,arguments);}catch(e){__orderErrors.push(e.stack||String(e));throw e;}};ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});SymbolCtrl.gInst().openSymbolUI();});
      await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.symbolui)?.cp21?.stage);await page.waitForTimeout(700);
      await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.symbolui).cp21.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
      await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.symbolZlUi)?.cp4?.numChildren>0);await clean();
      if(role.kind==='expired'){
        const mails=dbCall(repo=>repo.listMails(role.rid).filter(m=>m.title.startsWith('冥沼凭证到期补领')));assert.equal(mails.length,1);
        assert.equal(state(role).mingzhao.zlExp,0);assert.equal(state(role).mingzhao.zlAdv,0);
        assert.equal(JSON.parse(mails[0].items).items.filter(i=>i.base_id===88).reduce((n,i)=>n+i.quantity,0),13200);
        if(!cold){await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});EmailCtrl.gInst().openElUi();});
          await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren>0);await page.waitForTimeout(700);
          const mailClick=async detail=>{const pt=await page.evaluate(({detail,title})=>{let button;if(detail)button=ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi).cp18;
            else{const list=ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;for(let i=0;i<list.numChildren;i++)if(list.getChildAt(i).data.sub===title)button=list.getChildAt(i).cp0;}
            if(!button?.stage||!button.visible)throw Error('Original expiry mail control missing');const b=button.getTransformedBounds(button.stage),c=document.querySelector('canvas').getBoundingClientRect();
            return{x:c.left+(b.x+b.width/2)*c.width/button.stage.stageWidth,y:c.top+(b.y+b.height/2)*c.height/button.stage.stageHeight};},{detail,title:mails[0].title});await page.mouse.click(pt.x,pt.y);};
          let start=report.packets.length;await mailClick(false);assert.equal((await wait(start,16002)).code,1);await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);
          await page.waitForTimeout(600);start=report.packets.length;await mailClick(true);assert.equal((await wait(start,16004)).code,1);await page.waitForTimeout(700);await page.screenshot({path:path.join(output,'high-expiry-mail-claimed.png')});
        }
        assert.equal(fruit(state(role)),13200);assert.equal(item(state(role),2000175),4);assert.equal(dbCall(repo=>repo.listMails(role.rid).filter(m=>m.title.startsWith('冥沼凭证到期补领'))).length,1);
        report.checks.push('Paid90-exp expiry skips ten absent ordinary lanes, mails exactly13200 fruit/4 bags once, native mail claim and same-role cold restart preserve one settlement');continue;
      }
      if(role.kind==='high'){
        if(!cold){let total=0;for(const [value,amount] of [[63,600],[66,600],[69,1800],[72,600],[75,600],[78,3000],[81,600],[84,600],[87,1800],[90,3000]]){
          await claim(value,1,'high-tier-'+value);total+=amount;assert.equal(fruit(state(role)),total);assert.ok(!state(role).mingzhao.zlClaimed.includes(value));}}
        assert.equal(fruit(state(role)),13200);assert.equal(item(state(role),2000175),4);const before=state(role);
        for(let value=63;value<=90;value+=3)assert.equal((await ask(20922,{exp:value})).res,0);assert.deepEqual(state(role),before);
        report.checks.push('All ten actual63..90 advanced-only reward buttons grant exact13200 fruit/4 bags, no invented normal claims, rendered disabled states and cold duplicate protection');continue;
      }
      if(!cold) {
        for(const bad of [{zlClaimed:{}},{zlClaimed:[0]},{zlStart:'bad'},{zlExp:'3'}]) {
          const original=raw(role),corrupt=JSON.stringify({...JSON.parse(original),...bad});write(role,corrupt);const before=state(role),start=report.packets.length;
          await claim(0,0,'warm-refused-'+Object.keys(bad)[0]+(Array.isArray(bad.zlClaimed)?'-already-claimed':''));
          assert.deepEqual(state(role),before);assert.equal(raw(role),corrupt);assert.ok(!report.packets.slice(start).some(p=>[17021,20921].includes(p.cmd)));write(role,original);
        }
        await claim(0,1,'warm-normal300');assert.equal(fruit(state(role)),300);
        const original=raw(role),paid=JSON.stringify({...JSON.parse(original),zlAdv:1});write(role,paid);const before=state(role);await buy(0);assert.deepEqual(state(role),before);write(role,original);
        await buy(1);assert.equal(state(role).mingzhao.zlAdv,1);assert.equal(state(role).wallet.res['-3'],1280);assert.equal(item(state(role),20000039),1);assert.equal(item(state(role),90),10);
        await claim(0,1,'warm-advanced-catchup');assert.equal(fruit(state(role)),3300);assert.equal(item(state(role),2000175),4);
        assert.deepEqual(state(role).mingzhao.zlClaimed,[0]);assert.deepEqual(state(role).mingzhao.zlAdvClaimed,[0]);
        report.checks.push('Actual reward mouse rejects corrupt SQL and newer claim evidence without grant or overwrite; restored ordinary0 grants300 fruit; native activation rejects newer paid right, then1280-gold payment/refund grants one gift and advanced0 catches up3000 fruit/4 bags once');
      } else {
        const before=state(role);assert.equal(fruit(before),3300);assert.equal(before.mingzhao.zlAdv,1);assert.deepEqual(before.mingzhao.zlClaimed,[0]);assert.deepEqual(before.mingzhao.zlAdvClaimed,[0]);
        await claim(3,1,'cold-both-lanes-4200-fruit');assert.equal(fruit(state(role)),4200);assert.deepEqual(state(role).mingzhao.zlClaimed,[0,3]);assert.deepEqual(state(role).mingzhao.zlAdvClaimed,[0,3]);
        const final=state(role);assert.equal((await ask(20922,{exp:0})).res,0);assert.equal((await ask(20922,{exp:3})).res,0);assert.equal((await ask(12302,{type:0,reward_id:1306})).res,0);assert.deepEqual(state(role),final);
        assert.equal(item(final,20000039),1);assert.equal(item(final,90),10);assert.deepEqual(final.mingzhao.metadata,{keep:7});
        report.checks.push('Same persisted role cold start retains both0 claims/paid gift/3300 fruit; native3 row grants both lanes exactly900 more, duplicate0/3 and repurchase preserve4200 fruit and exact gifts');
      }
    }
    if(!cold){for(const role of fixture.roles.filter(r=>r.broken)){role.badRaw=JSON.stringify({...JSON.parse(raw(role)),zlClaimed:{}});write(role,role.badRaw);}await fs.writeFile(fixtureFile,JSON.stringify(fixture,null,2));}
    report.nativeErrors.push(...await page.evaluate(()=>globalThis.__orderErrors??[]));
    const failures=[];for(const f of report.failedRequests){if(f.error==='net::ERR_ABORTED'&&/\.(m4a|mp3|ogg)$/i.test(new URL(f.url).pathname)){const r=await fetch(f.url);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/^audio\//);const bytes=(await r.arrayBuffer()).byteLength;assert.ok(bytes>0);(report.verifiedAudioCancellations??=[]).push({...f,bytes});}else failures.push(f);}report.failedRequests=failures;
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.nativeErrors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;
  } catch(e) {report.fatal=e.stack||String(e);if(page)await page.screenshot({path:path.join(output,'failure.png')});throw e;} finally {await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?value.toString():value,2));await browser.close();}
  console.log(JSON.stringify({passed:true,cold,output,checks:report.checks},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
