// Original illusion shop row and confirmation mouse flow; real same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:21070'); assert.equal(process.env.WS_PORT, '21071'); assert.equal(process.env.OPEN_TIME, '0');
  assert.ok(rt.dbFile.split(path.sep).includes('elr-shop-authority'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const {getElr}=await import('../src/game/modules/activity/kingdom.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { legacyDrawPeriod } = await import('../src/game/services/legacyDrawSchedule.ts');
  const { RES_ATTR, resourceLabelOfItem, labelToAttr } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = legacyDrawPeriod(world,'point'); assert.ok(term);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'elr-shop-authority-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'point_draw_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '点将保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = kind==='legacy'?{}:{term_start:term.start,term_id:term.id,wish:0,had:{},remain:1,first_red:0,free_at:world.now()+86400,gold_date:new Date((world.now()+28800)*1000).toISOString().slice(0,10),gold_used:0,metadata:{keep:kind}};
      p.set('activity',{pjsets:state,untouched:{keep:7},charger:{marker:'kept'},jade:{marker:'kept'},consume:{total:1000,claimed:[1],metadata:{keep:kind}},up_level:[],...(kind==='legacy'?{}:{weekend:{date:kind==='gold'?'2099-12-31':new Date((world.now()+28800)*1000).toISOString().slice(0,10),ids:kind==='gold'?[1,1,3]:[],metadata:{keep:kind}}})});p.set('wallet',{res:{[RES_ATTR.gold]:10000,[RES_ATTR.call_score_max]:1000}});
      if(kind==='legacy')p.set('elr',{layer:3,money:1000,metadata:{keep:kind}});else{const elr=getElr({world},p);elr.layer=3;elr.money=1000;elr.shop=kind==='gold'?{'999999':2}:{};elr.metadata={keep:kind};p.markDirty('elr');}
      p.set('bag', { items: kind !== 'legacy' ? [] : [{ id: 1000, base_id: 1000400, num: 30, bind: 0 }], next_id: 1001 }); assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'activity', 'artifact', 'elr', 'hangup', 'recharge', 'dailyTask'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'elr'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'elr'));
  const tokens = snapshot => snapshot.bag.items.filter(i => i.base_id === 1000400).reduce((n, i) => n + i.num, 0);
  const report = { cold, term: { start: term.start, id: term.id }, passed: false, checks: [], errors: [], resources: [], nativeErrors: [], packets: [], requests: [] };
  const browser = await chromium.launch({ headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] }); let page, candidate, injected;
  async function until(fn, message) { const end = Date.now() + 120000; while (Date.now() < end) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); } throw Error(message); }
  async function wait(start, cmd) { let packet; await until(() => !!(packet = report.packets.slice(start).find(p => p.cmd === cmd)), 'Missing response ' + cmd); return packet.data; }
  async function ask(cmd, args = {}) { const start = report.packets.length; await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args }); return wait(start, cmd); }
  async function makePage() {
    const p = await browser.newPage({ viewport: { width: 900, height: 1000 } }); p.setDefaultTimeout(120000);
    p.on('pageerror', e => report.errors.push(String(e))); p.on('requestfailed', r => report.resources.push(r.url()));
    p.on('response', r => { if (r.status() >= 400) report.resources.push(r.url()); });
    p.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '21071');
      for (const [event, schemas, target] of [['framereceived', recv, report.packets], ['framesent', send, report.requests]]) ws.on(event, f => {
        if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
        if (schemas[cmd]) target.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
      });
    });
    return p;
  }
  async function enter(p, role, expected) {
    await p.goto(rt.origin + '/index.html'); await p.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await p.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await p.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    const start = report.packets.length; await p.evaluate(() => LoginCtrl.gInst().connectServer()); const reply = await wait(start, 10006);
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /幻境商店存档异常/); return; }
    await p.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await p.evaluate(() => { globalThis.__recruitErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent;
      n.dispatchEvent = function () { try { return dispatch.apply(this, arguments); } catch (e) { __recruitErrors.push(e.stack || String(e)); throw e; } }; });
    await p.waitForTimeout(2500);
  }
  async function disconnect() {
    if (!page) return; report.nativeErrors.push(...await page.evaluate(() => globalThis.__recruitErrors ?? []).catch(() => []));
    await page.close(); page = undefined; await until(async () => !(await (await fetch(rt.origin + '/health')).json()).online, 'Socket cleanup');
  }
  async function login(role, expected = 1) { await disconnect(); page = await makePage(); await enter(page, role, expected);
    if (expected) await ask(11102, { content: JSON.stringify({ music: true, sound: true, rfScale: 1 }) }); }
  async function shot(name){await page.screenshot({path:path.join(output,name+'.png')});}
  const count=(snap,id)=>snap.bag.items.filter(i=>i.base_id===id).reduce((n,i)=>n+i.num,0);
  async function clickButton(view,child){
    const point=await page.evaluate(({view,child})=>{const root=ViewMgr.gInst().getViewByName(ViewConst[view]);const button=child.split('.').reduce((v,k)=>v?.[k],root);if(!button?.stage||!button.visible)throw Error('Original button missing '+view+'/'+child);const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Original button obscured '+view+'/'+child);return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};},{view,child});await page.mouse.click(point.x,point.y);
  }
  async function openShop(){
    await ask(20601);await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ElrCtrl.gInst().openShop();});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.elrShop)?.cp8?.numChildren>0);await ask(20612);await page.waitForTimeout(900);
  }
  async function openBuy(id){
    const point=await page.evaluate(id=>{const list=ViewMgr.gInst().getViewByName(ViewConst.elrShop).cp8,renderer=Array.from({length:list.numChildren},(_,i)=>list.getChildAt(i)).find(r=>r.data?.id===id),button=renderer?.priceGroup;if(!button?.stage||!button.visible||!button.touchEnabled)throw Error('Original shop row unavailable '+id);const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Original shop price obscured '+id);return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};},id);await page.mouse.click(point.x,point.y);await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.elrShopBuy)?.okBtn?.stage);await page.waitForTimeout(800);
  }
  async function buy(expected,name){const start=report.packets.length,sent=report.requests.length;await clickButton('elrShopBuy','okBtn');const reply=await wait(start,20613);assert.equal(reply.res,expected);const request=report.requests.slice(sent).find(p=>p.cmd===20613);assert.ok(request);assert.equal(request.data.num,1);await page.waitForTimeout(1100);if(name)await shot(name);if(!expected)assert.ok(!report.packets.slice(start).some(p=>[17021,17001,20602,20606].includes(p.cmd)));return{reply,start,id:request.data.shop_id};}
  async function nativeBuy(role,id,name){await openShop();await openBuy(id);const before=state(role),result=await buy(1,name),after=state(role);assert.equal(result.id,id);const cost=id===1?100:id===2?200:500,bid=id===1?1000050:id===2?1000420:2000065,gain=id===1?10:id===2?20:2;assert.equal(after.elr.money,before.elr.money-cost);assert.equal(after.elr.shop[id],(before.elr.shop?.[id]??0)+1);assert.equal(count(after,bid)-count(before,bid),gain);assert.deepEqual(after.wallet,before.wallet);assert.deepEqual(after.hero,before.hero);assert.deepEqual(after.activity,before.activity);for(const [key,value] of Object.entries(before.elr))if(!['money','shop'].includes(key))assert.deepEqual(after.elr[key],value);assert.equal(after.elr.shop['999999'],before.elr.shop?.['999999']);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.elrShop).cp11.text),String(after.elr.money));const popup=report.packets.slice(result.start).find(p=>p.cmd===17021)?.data;assert.equal(popup.notice_type,5);assert.deepEqual(popup.list.map(i=>[i.base_id,i.num]),[[bid,gain]]);return{before,after};}
  try {
    const normal=roles[0],legacy=roles[1],history=roles[2];
    if(cold){
      injected={role:normal,original:saved.original};assert.equal(row(normal).data,saved.damaged);await login(normal,0);assert.equal(row(normal).data,saved.damaged);await shot('cold-elr-money-login-refused');write(normal,saved.original);injected=undefined;await login(normal);assert.deepEqual(state(normal),saved.states[normal.rid]);
      const next=await nativeBuy(normal,2,'cold-native-shop2-exact20-dragon-soul');assert.equal(next.after.elr.money,next.before.elr.money-200);assert.equal(count(next.after,1000420)-count(next.before,1000420),20);await login(normal);assert.deepEqual(state(normal).elr,next.after.elr);assert.equal(count(state(normal),1000420),count(next.after,1000420));
      await login(legacy);assert.deepEqual(state(legacy),saved.states[legacy.rid]);await login(history);assert.deepEqual(state(history),saved.states[history.rid]);await openShop();await shot('cold-retired-elr-shop-marker-preserved');
      report.checks.push('Actual stopped-server same-DB restart refuses malformed elr money before binding;repair restores exact resources/history;original shop2 row+confirmation mouse durably costs200coins and grants20dragon soul,second relogin and legacy/retired histories survive');
    }else{
      await login(normal);await openShop();await openBuy(1);const before=state(normal),original=row(normal),stale=JSON.stringify({...before.elr,shop:{'1':5}});injected={role:normal,original};write(normal,{...original,data:stale});await buy(0,'warm-elr-durable-limit-refused');assert.deepEqual(state(normal),{...before,elr:JSON.parse(stale)});assert.equal((await ask(20612)).status,0);assert.equal(row(normal).data,stale);
      candidate=await makePage();await enter(candidate,normal,0);await candidate.close();candidate=undefined;assert.equal((await(await fetch(rt.origin+'/health')).json()).online,1);assert.equal((await ask(11102,{content:JSON.stringify({music:false,sound:true,rfScale:1})})).res,1);assert.equal(row(normal).data,stale);await disconnect();assert.equal(row(normal).data,stale);write(normal,original);injected=undefined;
      report.checks.push('Actual original shop1 row and confirmation mouse cannot erase durable purchased5 hidden behind old cache;closed20612,real takeover/settings/disconnect preserve exact shop limit and grant nothing');
      await login(normal);const first=await nativeBuy(normal,1,'native-shop1-exact100coins-10pills');assert.equal(first.after.elr.money,900);assert.equal(count(first.after,1000050)-count(first.before,1000050),10);await login(normal);assert.deepEqual(state(normal).elr,first.after.elr);assert.equal(count(state(normal),1000050),count(first.after,1000050));
      report.checks.push('Repair permits original shop1 price group and batch confirmation mouse,exact100coins/10pills/history1 already durable before success and survives relogin');
      await login(legacy);const oldRow=row(legacy);assert.equal((await ask(20612)).status,1);assert.deepEqual(row(legacy),oldRow);assert.deepEqual(state(legacy).elr.shop,{});const old=await nativeBuy(legacy,1,'legacy-missing-shop-native-exact10pills');assert.equal(old.after.elr.shop['1'],1);assert.equal(old.after.elr.metadata.keep,'legacy');
      report.checks.push('Native20601 login initializes original empty shop defaults for legacy fields;20612 stays read-only and successful confirmation adds only its real purchased count with exact reward/metadata');
      await login(history);const retired=await nativeBuy(history,3,'native-retired-shop3-exact2-coin-packs');assert.equal(retired.after.elr.shop['999999'],2);assert.equal(retired.after.elr.shop['3'],1);assert.equal(retired.after.elr.money,500);
      report.checks.push('Original third shelf keeps500coin price/two original2000065 coin packs and retired shop999999 count2 without normalization or loss');
      await login(normal);await openShop();await openBuy(1);const goodFinal=row(normal),damaged=JSON.stringify({...state(normal).elr,money:'bad'});injected={role:normal,original:goodFinal};write(normal,{...goodFinal,data:damaged});const final=state(normal);await buy(0,'bad-elr-money-refused-before-cold');assert.equal((await ask(20612)).status,0);assert.deepEqual(state(normal),final);await disconnect();assert.equal(row(normal).data,damaged);
      await fs.writeFile(fixtureFile,JSON.stringify({roles,states:{[normal.rid]:{...final,elr:JSON.parse(goodFinal.data)},[legacy.rid]:state(legacy),[history.rid]:state(history)},original:goodFinal,damaged}));report.checks.push('Malformed elr money survives final actual confirmation refusal and disconnect for genuine same-DB cold restart');
    }
    await disconnect();assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
  }catch(error){report.failure=error.stack;process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await candidate?.close().catch(()=>{});await disconnect().catch(()=>{});if(!report.passed&&injected)write(injected.role,injected.original);await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?String(value):value,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
