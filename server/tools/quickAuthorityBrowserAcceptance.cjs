// Natural-date original quick-battle and cumulative reward buttons; genuine same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:21060'); assert.equal(process.env.WS_PORT, '21061'); assert.equal(process.env.OPEN_TIME, '0');
  assert.ok(rt.dbFile.split(path.sep).includes('quick-authority'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const {quickTerm,quickRewards,tuples} = await import('../src/game/services/quickActivity.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { legacyDrawPeriod } = await import('../src/game/services/legacyDrawSchedule.ts');
  const { RES_ATTR, resourceLabelOfItem, labelToAttr } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = quickTerm(world); assert.ok(term);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'quick-authority-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'point_draw_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '点将保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = kind==='legacy'?{}:{term_start:term.start,term_id:term.id,wish:0,had:{},remain:1,first_red:0,free_at:world.now()+86400,gold_date:new Date((world.now()+28800)*1000).toISOString().slice(0,10),gold_used:0,metadata:{keep:kind}};
      p.set('activity',{pjsets:state,untouched:{keep:7},charger:{marker:'kept'},jade:{marker:'kept'},consume:{total:1000,claimed:[1],metadata:{keep:kind}},up_level:[],...(kind==='legacy'?{}:{weekend:{date:kind==='gold'?'2099-12-31':new Date((world.now()+28800)*1000).toISOString().slice(0,10),ids:kind==='gold'?[1,1,3]:[],metadata:{keep:kind}}})});p.set('wallet',{res:{[RES_ATTR.gold]:10000,[RES_ATTR.call_score_max]:1000}});
      if(kind!=='legacy')p.set('quickActivity',{start:term.start+(kind==='gold'?604800:0),times:kind==='gold'?4:0,claimed:kind==='gold'?[1,999999,1]:[],metadata:{keep:kind}});p.set('hangup',{cur_id:1,last_time:world.now(),reward_ids:[],free_used:0,buy_used:0,passCount:0});
      p.set('bag', { items: kind !== 'legacy' ? [] : [{ id: 1000, base_id: 1000400, num: 30, bind: 0 }], next_id: 1001 }); assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'activity', 'artifact', 'quickActivity', 'hangup', 'recharge', 'dailyTask'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'quickActivity'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'quickActivity'));
  const season=()=>dbCall(repo=>repo.getGlobal('quickActivity:season:1'));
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
      assert.equal(new URL(ws.url()).port, '21061');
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
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /速战活动存档异常/); return; }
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
  async function openQuick(){
    await ask(19043,{activity_id:1301});await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DesenoActivityCtrl.gInst().openDesenoActivityUi(7);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[7]?.list?.numChildren>0);await ask(19043,{activity_id:1301});await page.waitForTimeout(900);
  }
  async function clickQuick(times){
    const point=await page.evaluate(times=>{
      const list=ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[7].list;
      const renderer=Array.from({length:list.numChildren},(_,i)=>list.getChildAt(i)).find(r=>r.data?.times===times),button=renderer?.buyBtn;
      if(!button?.stage||!button.visible||!button.enabled)throw Error('Original quick reward button unavailable: '+times);
      const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Original quick reward button obscured: '+times);
      return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};
    },times);await page.mouse.click(point.x,point.y);
  }
  async function fast(expected,role,name){
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});HangupCtrl.gInst().openQuickView();});await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.hgQuickUi)?.quickBtnGroup?.stage);await page.waitForTimeout(800);
    const before=state(role),global=season(),start=report.packets.length;
    const point=await page.evaluate(()=>{const button=ViewMgr.gInst().getViewByName(ViewConst.hgQuickUi).quickBtnGroup,stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Original quick battle button obscured');return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};});
    await page.mouse.click(point.x,point.y);const reply=await wait(start,14105);assert.equal(reply.res,expected);await page.waitForTimeout(800);if(name)await shot(name);
    if(!expected){assert.deepEqual(state(role),before);assert.equal(season(),global);assert.ok(!report.packets.slice(start).some(p=>[14106,19044,17021,12011].includes(p.cmd)));}
    await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true}));await page.waitForTimeout(500);return{before,after:state(role),reply};
  }
  async function shot(name) { await page.screenshot({ path: path.join(output, name + '.png') }); }
  async function reward(name) {
    await until(async () => {
      const shown = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.gALtRslt), b = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
        return { whole: !!(v?.visible && v.group?.scaleY === 1 && v.hero_bones?.isFinishLoaded && v.nameLab?.text),
          items: !!(b?.visible && b.group?.scaleY === 1 && b.itemList?.length > 0 && b.index === b.itemList.length && b.itemList.every(i => i.visible && i.nameLabel?.text && i.item?.visible && i.item.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg')?.texture)) }; });
      if (shown.whole) { await page.waitForTimeout(1000); await shot(name + '-whole'); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gALtRslt).closeGetAwardUi()); return false; }
      return shown.items;
    }, 'Complete consume rewards and every item icon');
    await page.waitForTimeout(1000); await shot(name); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi()); await page.waitForTimeout(500);
  }
  async function claim(expected,times,name){const start=report.packets.length,sent=report.requests.length;await clickQuick(times);const reply=await wait(start,19045);assert.equal(reply.res,expected);assert.deepEqual(report.requests.slice(sent).find(p=>p.cmd===19045)?.data,{activity_id:1301,times});if(expected)await reward(name);else assert.ok(!report.packets.slice(start).some(p=>[17021,12011,17001,19044].includes(p.cmd)));}
  const count=(snap,id)=>snap.bag.items.filter(i=>i.base_id===id).reduce((n,i)=>n+i.num,0);
  async function nativeClaim(role,times,name){
    await openQuick();const before=state(role),start=report.packets.length;await claim(1,times,name);const after=state(role);
    assert.deepEqual(after.quickActivity,{...before.quickActivity,claimed:[...before.quickActivity.claimed,times]});assert.deepEqual(after.activity,before.activity);assert.deepEqual(after.hero,before.hero);
    const award=tuples(term.rules).find(r=>r[0]===times)?.[1];assert.ok(award);const pairs=quickRewards(world,award),popup=report.packets.slice(start).find(p=>p.cmd===17021)?.data;assert.ok(popup);
    assert.deepEqual(popup.list.map(i=>[i.base_id,i.num]).sort((a,b)=>a[0]-b[0]),pairs.map(i=>[i.base_id,i.quantity]).sort((a,b)=>a[0]-b[0]));
    for(const item of pairs){const label=resourceLabelOfItem(item.base_id),attr=label&&labelToAttr(label);if(attr!==undefined&&attr!==false)assert.equal((after.wallet.res[attr]??0)-(before.wallet.res[attr]??0),item.quantity);else assert.equal(count(after,item.base_id)-count(before,item.base_id),item.quantity);}
    return{before,after};
  }
  try {
    const normal=roles[0],legacy=roles[1],history=roles[2];
    if(cold){
      injected={role:normal,original:saved.original};assert.equal(row(normal).data,saved.damaged);await login(normal,0);assert.equal(row(normal).data,saved.damaged);await shot('cold-quick-login-refused');write(normal,saved.original);injected=undefined;await login(normal);assert.deepEqual(state(normal),saved.states[normal.rid]);
      const old=state(normal);assert.equal((await ask(19045,{activity_id:1301,times:1})).res,0);assert.equal((await ask(19045,{activity_id:1301,times:4})).res,0);assert.deepEqual(state(normal),old);
      const next=await fast(1,normal,'cold-paid110-exact-times5');assert.equal(next.after.quickActivity.times,5);assert.deepEqual(next.after.quickActivity.claimed,[1,4]);assert.equal(next.after.wallet.res[RES_ATTR.gold],next.before.wallet.res[RES_ATTR.gold]-110);assert.equal(JSON.parse(season()).scores[normal.rid],5);
      await login(legacy);assert.deepEqual(state(legacy),saved.states[legacy.rid]);const stable=state(legacy);assert.equal((await ask(19045,{activity_id:1301,times:1})).res,0);assert.deepEqual(state(legacy),stable);await login(history);assert.deepEqual(state(history),saved.states[history.rid]);await openQuick();await shot('cold-future-quick-season-retained');
      report.checks.push('Actual stopped-server same-DB restart refuses malformed quick times before binding;repair restores exact state;old1/4 cannot repeat,original next quick button costs110gold and advances times/rank to5 once;legacy/future histories remain durable');
    }else{
      await login(normal);const initial=await fast(1,normal,'native-free-quick-times1');assert.equal(initial.after.quickActivity.times,1);assert.equal(initial.after.wallet.res[RES_ATTR.gold],initial.before.wallet.res[RES_ATTR.gold]);assert.equal(JSON.parse(season()).scores[normal.rid],1);await openQuick();
      const before=state(normal),original=row(normal),stale=JSON.stringify({...before.quickActivity,claimed:[1]});injected={role:normal,original};write(normal,{...original,data:stale});await claim(0,1,'warm-quick-durable-claim-refused');assert.deepEqual(state(normal),{...before,quickActivity:JSON.parse(stale)});assert.deepEqual((await ask(19043,{activity_id:1301})).list,[]);await shot('warm-quick-history-refused');await fast(0,normal,'warm-quick-paid-refused-exact-state');
      candidate=await makePage();await enter(candidate,normal,0);await candidate.close();candidate=undefined;assert.equal((await(await fetch(rt.origin+'/health')).json()).online,1);assert.equal((await ask(11102,{content:JSON.stringify({music:false,sound:true,rfScale:1})})).res,1);assert.equal(row(normal).data,stale);await disconnect();assert.equal(row(normal).data,stale);write(normal,original);injected=undefined;
      report.checks.push('Original free quick mouse records times/rank1;stale durable already-claimed1 blocks both original reward and paid quick buttons with exact resources/usage/rank preserved;query closes and actual takeover keeps owner/settings/disconnect preserve SQL');
      await login(normal);const first=await nativeClaim(normal,1,'native-quick-tier1-exact5-fragments');assert.equal(count(first.after,105110)-count(first.before,105110),5);assert.equal(count(first.after,1000100)-count(first.before,1000100),1);const stable=state(normal);assert.equal((await ask(19045,{activity_id:1301,times:1})).res,0);assert.deepEqual(state(normal),stable);
      for(const [times,cost] of [[2,50],[3,70],[4,90]]){const step=await fast(1,normal,times===4?'native-paid-quick-times4':undefined);assert.equal(step.after.quickActivity.times,times);assert.equal(step.after.wallet.res[RES_ATTR.gold],step.before.wallet.res[RES_ATTR.gold]-cost);assert.equal(JSON.parse(season()).scores[normal.rid],times);}
      const second=await nativeClaim(normal,4,'native-quick-tier4-exact5-fragments');assert.deepEqual(second.after.quickActivity.claimed,[1,4]);assert.equal(count(second.after,105110)-count(first.before,105110),10);assert.equal(count(second.after,1000100)-count(first.before,1000100),2);
      report.checks.push('Repair permits original1/4 cumulative reward mouse buttons for exact10fragments/2maps/100000hero experience once;three original paid quick buttons cost50+70+90gold and persist real times/rank4');
      await login(legacy);const oldRow=row(legacy);assert.equal((await ask(19043,{activity_id:1301})).times,0);assert.equal(state(legacy).quickActivity,undefined);assert.equal(row(legacy),undefined);const legacyFast=await fast(1,legacy,'legacy-free-quick-initializes1');assert.equal(legacyFast.after.quickActivity.times,1);await nativeClaim(legacy,1,'legacy-quick-tier1-exact-original-award');
      report.checks.push('Missing legacy quick save stays absent on info;original free quick initializes current season/count1 and actual cumulative1 grants exact configured original reward');
      await login(history);const future=state(history),currentGlobal=season();assert.equal((await ask(19045,{activity_id:1301,times:1})).res,0);await fast(1,history,'native-future-season-free-quick-retained');assert.deepEqual(state(history).quickActivity,future.quickActivity);assert.equal(season(),currentGlobal);assert.equal(state(history).quickActivity.start,term.start+604800);assert.deepEqual(state(history).quickActivity.claimed,[1,999999,1]);
      report.checks.push('Future durable season and duplicate retired claims survive original free quick operation without lowering its future progress or adding a current-season score;old-season reward remains unavailable');
      await login(normal);await openQuick();const goodFinal=row(normal),damaged=JSON.stringify({...state(normal).quickActivity,times:'bad'});injected={role:normal,original:goodFinal};write(normal,{...goodFinal,data:damaged});const final=state(normal);await fast(0,normal,'bad-quick-paid-refused-before-cold');assert.deepEqual((await ask(19043,{activity_id:1301})).list,[]);assert.deepEqual(state(normal),final);await disconnect();assert.equal(row(normal).data,damaged);
      await fs.writeFile(fixtureFile,JSON.stringify({roles,states:{[normal.rid]:{...final,quickActivity:JSON.parse(goodFinal.data)},[legacy.rid]:state(legacy),[history.rid]:state(history)},original:goodFinal,damaged}));report.checks.push('Malformed quick times survive final original paid operation refusal and disconnect for genuine same-DB cold restart');
    }
    await disconnect();assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
  }catch(error){report.failure=error.stack;process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await candidate?.close().catch(()=>{});await disconnect().catch(()=>{});if(!report.passed&&injected)write(injected.role,injected.original);await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?String(value):value,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
