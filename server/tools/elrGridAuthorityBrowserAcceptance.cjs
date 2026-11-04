// Original illusion reward icon, portal and confirmation mouse flow; real same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:21100'); assert.equal(process.env.WS_PORT, '21101'); assert.equal(process.env.OPEN_TIME, '0');
  assert.equal(process.env.WORLD_LEVEL, '108');
  assert.ok(rt.dbFile.split(path.sep).includes('elr-grid-authority'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const {getElr}=await import('../src/game/modules/activity/kingdom.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { legacyDrawPeriod } = await import('../src/game/services/legacyDrawSchedule.ts');
  const { RES_ATTR, resourceLabelOfItem, labelToAttr } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = legacyDrawPeriod(world,'point'); assert.ok(term);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'elr-grid-authority-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'elr_grid_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '格子验收' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = kind==='legacy'?{}:{term_start:term.start,term_id:term.id,wish:0,had:{},remain:1,first_red:0,free_at:world.now()+86400,gold_date:new Date((world.now()+28800)*1000).toISOString().slice(0,10),gold_used:0,metadata:{keep:kind}};
      p.set('activity',{pjsets:state,untouched:{keep:7},charger:{marker:'kept'},jade:{marker:'kept'},consume:{total:1000,claimed:[1],metadata:{keep:kind}},up_level:[],...(kind==='legacy'?{}:{weekend:{date:kind==='gold'?'2099-12-31':new Date((world.now()+28800)*1000).toISOString().slice(0,10),ids:kind==='gold'?[1,1,3]:[],metadata:{keep:kind}}})});p.set('wallet',{res:{[RES_ATTR.gold]:10000,[RES_ATTR.call_score_max]:1000}});
      if(kind==='legacy')p.set('elr',{layer:3,money:1000,set_mod:1,set_award:1,award_sel:1,cells:[],metadata:{keep:kind}});else{const elr=getElr({world},p);elr.layer=3;elr.money=1000;elr.set_mod=1;elr.set_award=1;elr.award_sel=kind==='gold'?2:0;elr.shop=kind==='gold'?{'999999':2}:{};elr.metadata={keep:kind};p.markDirty('elr');}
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
      assert.equal(new URL(ws.url()).port, '21101');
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

  async function openGate(){
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ElrCtrl.gInst().opMain();});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.elrMain)?.baseDt);
    await page.waitForTimeout(2000);
    await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.elrMain]:true}));
    await page.waitForTimeout(500);
  }
  async function portal(){
    await page.waitForFunction(()=>{const l=ViewMgr.gInst().getViewByName(ViewConst.elrMain)?.cp40;return l&&Array.from({length:l.numChildren},(_,i)=>l.getChildAt(i)).some(r=>r.data?.eType===6&&r.cp20?.visible);});
    const point=await page.evaluate(()=>{const l=ViewMgr.gInst().getViewByName(ViewConst.elrMain).cp40,r=Array.from({length:l.numChildren},(_,i)=>l.getChildAt(i)).find(r=>r.data?.eType===6),b=r.cp20,stage=b.stage,box=b.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=box.x+box.width/2,y=box.y+box.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==b)hit=hit.parent;if(hit!==b)throw Error('Original portal obscured');return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};});
    await page.mouse.click(point.x,point.y);await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi)?.okBtn?.stage);await page.waitForTimeout(500);
  }
  async function advance(expected,name){
    const start=report.packets.length,sent=report.requests.length;await clickButton('aletNormalUi','okBtn');const reply=await wait(start,20605);assert.equal(reply.res,expected);
    const request=report.requests.slice(sent).find(p=>p.cmd===20605);assert.equal(request?.data.op_type,3);await page.waitForTimeout(2200);if(name)await shot(name);
    if(!expected)assert.ok(!report.packets.slice(start).some(p=>[17021,17001,20602,20606].includes(p.cmd)));return{start,reply};
  }
  async function nativeGate(role,bid,gain,name){
    await openGate();await portal();const before=state(role),result=await advance(1,name),after=state(role);
    assert.equal(after.elr.layer,Math.min(before.elr.layer+1,255));assert.equal(after.elr.total,before.elr.total+1);assert.equal(count(after,bid)-count(before,bid),gain);
    assert.deepEqual(after.elr.shop,before.elr.shop);assert.deepEqual(after.elr.metadata,before.elr.metadata);assert.deepEqual(after.wallet,before.wallet);assert.deepEqual(after.hero,before.hero);assert.deepEqual(after.activity,before.activity);
    const popup=report.packets.slice(result.start).find(p=>p.cmd===17021)?.data;assert.deepEqual(popup,{notice_type:5,list:[{base_id:bid,num:gain}]});
    assert.equal(await page.evaluate(()=>ElrCtrl.gInst().baseDt.cLyr),after.elr.layer,'Original visible layer must match committed next layer');
    return{before,after};
  }

  async function coin(expected,name){
    const point=await page.evaluate(()=>{const l=ViewMgr.gInst().getViewByName(ViewConst.elrMain).cp40,r=Array.from({length:l.numChildren},(_,i)=>l.getChildAt(i)).find(r=>r.data?.eType===4&&[1,2].includes(r.data.status)),b=r?.cp20;if(!b?.stage||!b.visible)throw Error('Original coin cell unavailable');const stage=b.stage,box=b.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=box.x+box.width/2,y=box.y+box.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==b)hit=hit.parent;if(hit!==b)throw Error('Original coin cell obscured');return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight,index:r.data.index};});
    const start=report.packets.length,sent=report.requests.length;await page.mouse.click(point.x,point.y);assert.equal((await wait(start,20605)).res,expected);const request=report.requests.slice(sent).find(p=>p.cmd===20605);assert.equal(request?.data.op_type,1);assert.equal(request.data.index,point.index);await page.waitForTimeout(1500);if(name)await shot(name);if(!expected)assert.ok(!report.packets.slice(start).some(p=>[20602,20606,17021,17001].includes(p.cmd)));return point.index;
  }
  async function nativeCoin(role,name){const before=state(role),index=await coin(1,name),after=state(role);assert.equal(after.elr.money,before.elr.money+20);for(let i=0;i<25;i++)assert.deepEqual(after.elr.cells[i],i===index-1?{...before.elr.cells[i],status:4}:before.elr.cells[i]);for(const key of ['tri','had','eyes','gualing','layer','total','shop','metadata'])assert.deepEqual(after.elr[key],before.elr[key]);for(const key of ['wallet','bag','hero','activity'])assert.deepEqual(after[key],before[key]);return{before,after};}
  function breakGate(state){const next=structuredClone(state);next.cells.find(c=>c.event_type===6).status='bad';return next;}
  try{
    const normal=roles[0],legacy=roles[1],history=roles[2];
    if(cold){
      injected={role:normal,original:saved.original};assert.equal(row(normal).data,saved.damaged);await login(normal,0);assert.equal(row(normal).data,saved.damaged);await shot('cold-bad-grid-login-refused');write(normal,saved.original);injected=undefined;await login(normal);assert.deepEqual(state(normal),saved.states[normal.rid]);
      const next=await nativeGate(normal,1000050,10,'cold-native-repaired-grid-next-layer-10pills');await login(normal);assert.deepEqual(state(normal).elr,next.after.elr);await login(legacy);assert.deepEqual(state(legacy),saved.states[legacy.rid]);await login(history);assert.deepEqual(state(history),saved.states[history.rid]);
      report.checks.push('Stopped-server same-DB restart refuses malformed gate status before binding;repair restores exact board/resources;original portal advances once with10pills and another login preserves it');
    }else{
      await login(normal);await openGate();await portal();const before=state(normal),original=row(normal),damaged=JSON.stringify(breakGate(before.elr));injected={role:normal,original};write(normal,{...original,data:damaged});await advance(0,'warm-bad-gate-status-refused');assert.deepEqual(state(normal),{...before,elr:JSON.parse(damaged)});
      candidate=await makePage();await enter(candidate,normal,0);await candidate.close();candidate=undefined;assert.equal((await(await fetch(rt.origin+'/health')).json()).online,1);assert.equal((await ask(11102,{content:JSON.stringify({music:false,sound:true,rfScale:1})})).res,1);assert.equal(row(normal).data,damaged);await disconnect();assert.equal(row(normal).data,damaged);write(normal,original);injected=undefined;
      report.checks.push('Actual portal+confirmation reject malformed durable gate behind warm cache;takeover/settings/disconnect preserve damaged evidence with no pills or progress');
      await login(normal);const next=await nativeGate(normal,1000050,10,'native-repaired-grid-next-layer-exact10pills');await login(normal);assert.deepEqual(state(normal).elr,next.after.elr);await openGate();const coins=await nativeCoin(normal,'native-original-coin-cell-exact20');assert.equal(coins.after.elr.money,1020);
      report.checks.push('Repair permits original portal for exact10pills/one layer;original coin cell adds20and marks only its one durable cell without changing other resources/history');
      const goodCell=row(normal),wrong=state(normal),idx=wrong.elr.cells.findIndex(c=>c.event_type===4&&[1,2].includes(c.status));wrong.elr.cells[idx].event_type='bad';injected={role:normal,original:goodCell};write(normal,{...goodCell,data:JSON.stringify(wrong.elr)});await coin(0,'warm-bad-event-type-refuses20coins');assert.deepEqual(state(normal),wrong);await disconnect();write(normal,goodCell);injected=undefined;
      report.checks.push('Actual covered coin mouse cannot convert malformed SQL event_type into20coins or completed state even when native cache still renders a valid coin cell');
      await login(legacy);const old=await nativeGate(legacy,1000420,50,'legacy-empty-grid-original-next-layer-50dragon');assert.equal(old.after.elr.cells.length,25);assert.equal(old.after.elr.metadata.keep,'legacy');
      report.checks.push('Legacy empty board initializes original25cells and original reward1portal still grants50dragon soul with metadata intact');
      await login(history);const retired=await nativeGate(history,2000064,5,'native-retired-history-grid-reward2');assert.equal(retired.after.elr.shop['999999'],2);
      report.checks.push('Valid original board keeps reward2five2000064and retired shop history without changing six event/four state semantics');
      await login(normal);await openGate();await portal();const finalOriginal=row(normal),finalDamaged=JSON.stringify(breakGate(state(normal).elr));injected={role:normal,original:finalOriginal};write(normal,{...finalOriginal,data:finalDamaged});const final=state(normal);await advance(0,'bad-grid-final-refusal-before-cold');assert.deepEqual(state(normal),final);await disconnect();assert.equal(row(normal).data,finalDamaged);
      await fs.writeFile(fixtureFile,JSON.stringify({roles,states:{[normal.rid]:{...final,elr:JSON.parse(finalOriginal.data)},[legacy.rid]:state(legacy),[history.rid]:state(history)},original:finalOriginal,damaged:finalDamaged}));report.checks.push('Malformed gate status survives actual portal refusal and disconnect for genuine same-DB cold restart');
    }
    await disconnect();assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
  }catch(error){report.failure=error.stack;process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await candidate?.close().catch(()=>{});await disconnect().catch(()=>{});if(!report.passed&&injected)write(injected.role,injected.original);await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?String(value):value,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
