// Current-natural-date point-draw mouse flow and genuine same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:21030'); assert.equal(process.env.WS_PORT, '21031'); assert.equal(process.env.OPEN_TIME, '0');
  assert.ok(rt.dbFile.split(path.sep).includes('charge-authority'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const {gainDisplay} = await import('../src/game/modules/activity/util.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { legacyDrawPeriod } = await import('../src/game/services/legacyDrawSchedule.ts');
  const { RES_ATTR, resourceLabelOfItem, labelToAttr } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = legacyDrawPeriod(world,'point'); assert.ok(term);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'charge-authority-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'point_draw_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '点将保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = kind==='legacy'?{}:{term_start:term.start,term_id:term.id,wish:0,had:{},remain:1,first_red:0,free_at:world.now()+86400,gold_date:new Date((world.now()+28800)*1000).toISOString().slice(0,10),gold_used:0,metadata:{keep:kind}};
      p.set('activity',{pjsets:state,untouched:{keep:7},charger:{marker:'kept'},jade:{marker:'kept'},consume:{total:1000,claimed:[1],metadata:{keep:kind}},up_level:[],...(kind==='legacy'?{login:{days:3,last:new Date((world.now()+28800)*1000).toISOString().slice(0,10),his:[999999]}}:{charge:{cycle:kind==='gold'?2:1,days:1,last:kind==='gold'?'2099-12-31':new Date((world.now()+28800)*1000).toISOString().slice(0,10),his:kind==='gold'?[999999,999999]:[],metadata:{keep:kind}}})});p.set('wallet',{res:{[RES_ATTR.gold]:10000,[RES_ATTR.call_score_max]:1000}});
      p.set('bag', { items: kind !== 'legacy' ? [] : [{ id: 1000, base_id: 1000400, num: 30, bind: 0 }], next_id: 1001 }); assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'activity', 'artifact', 'recharge', 'welfare'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'activity'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'activity'));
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
      assert.equal(new URL(ws.url()).port, '21031');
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
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /累计充值天数存档异常/); return; }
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
  async function openCharge(){
    await ask(19101);await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DesenoActivityCtrl.gInst().openDesenoActivityUi(6);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[6]?.shopList?.numChildren>0);await ask(19101);await page.waitForTimeout(900);
  }
  async function clickCharge(id){
    const point=await page.evaluate(id=>{
      const list=ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[6].shopList;
      const renderer=Array.from({length:list.numChildren},(_,i)=>list.getChildAt(i)).find(r=>r.data?.id===id),button=renderer?.buyBtn;
      if(!button?.stage||!button.visible||!button.enabled)throw Error('Original charge reward unavailable: '+id);
      const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Original charge button obscured: '+id);
      return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};
    },id);await page.mouse.click(point.x,point.y);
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
  async function claim(expected,id,name){const start=report.packets.length,sent=report.requests.length;await clickCharge(id);const reply=await wait(start,19103);assert.equal(reply.res,expected);assert.deepEqual(report.requests.slice(sent).find(p=>p.cmd===19103)?.data,{id});if(expected)await reward(name);else assert.ok(!report.packets.slice(start).some(p=>[17021,12011,17001,19102].includes(p.cmd)));}
  const count=(snap,id)=>snap.bag.items.filter(i=>i.base_id===id).reduce((n,i)=>n+i.num,0);
  async function nativeClaim(role,id,name){
    await openCharge();const before=state(role),start=report.packets.length;await claim(1,id,name);const after=state(role);
    assert.deepEqual(after.activity.charge,{...before.activity.charge,his:[...before.activity.charge.his,id]});for(const k of ['consume','charger','jade','pjsets','untouched','up_level'])assert.deepEqual(after.activity[k],before.activity[k]);assert.deepEqual(after.hero,before.hero);assert.deepEqual(after.recharge,before.recharge);
    const configured=data.records('acc_day_charge_data','1').find(r=>Number(r.id)===id&&r.cycle_start<=before.activity.charge.cycle&&r.cycle_end>=before.activity.charge.cycle);assert.ok(configured);const pairs=gainDisplay(configured.award),popup=report.packets.slice(start).find(p=>p.cmd===17021)?.data;assert.ok(popup);assert.equal(popup.notice_type,1);
    assert.deepEqual(popup.list.map(i=>[i.base_id,i.num]).sort((a,b)=>a[0]-b[0]),pairs.map(i=>[i.base_id,i.num]).sort((a,b)=>a[0]-b[0]));
    for(const item of pairs){const label=resourceLabelOfItem(item.base_id),attr=label&&labelToAttr(label);if(attr!==undefined&&attr!==false)assert.equal((after.wallet.res[attr]??0)-(before.wallet.res[attr]??0),item.num);else assert.equal(count(after,item.base_id)-count(before,item.base_id),item.num);}
    return{before,after};
  }
  async function pay(role,expected,name){
    const before=state(role),start=report.packets.length,sent=report.requests.length;await page.evaluate(()=>RechargeCtrl.gInst().rechargeMoney(2));const reply=await wait(start,12302);assert.equal(reply.res,expected);assert.ok(report.requests.slice(sent).some(p=>p.cmd===10110&&p.data.cmd==='模拟后台充值 2'||p.cmd===12302&&p.data.reward_id===2));
    if(expected){await reward(name);const after=state(role);assert.equal(after.wallet.res[RES_ATTR.gold]-before.wallet.res[RES_ATTR.gold],358);assert.equal(after.recharge.total_yuan-before.recharge.total_yuan,30);return{before,after,start};}
    assert.deepEqual(state(role),before);assert.ok(!report.packets.slice(start).some(p=>[17021,12011,17001,19102].includes(p.cmd)));return{before,after:state(role),start};
  }
  try {
    const normal=roles[0],legacy=roles[1],history=roles[2];
    if(cold){
      injected={role:normal,original:saved.original};assert.equal(row(normal).data,saved.damaged);await login(normal,0);assert.equal(row(normal).data,saved.damaged);await shot('cold-charge-login-refused');write(normal,saved.original);injected=undefined;await login(normal);assert.deepEqual(state(normal),saved.states[normal.rid]);
      const stable=state(normal);assert.equal((await ask(19103,{id:100001})).res,0);assert.deepEqual(state(normal),stable);const next=await pay(normal,1,'cold-native-product2-same-day');assert.equal(next.after.activity.charge.days,1);assert.deepEqual(next.after.activity.charge.his,[100001]);assert.ok(!report.packets.slice(next.start).some(p=>p.cmd===19102));
      await login(legacy);assert.deepEqual(state(legacy),saved.states[legacy.rid]);const old=state(legacy);assert.equal((await ask(19103,{id:100001})).res,0);assert.deepEqual(state(legacy),old);await login(history);assert.deepEqual(state(history),saved.states[history.rid]);await openCharge();await shot('cold-future-cycle2-history-retained');
      report.checks.push('Actual stopped-server same-DB restart rejects malformed charge days before binding;repair restores exact cycle/day/history/resources/receipt;claimed tier cannot repeat,same-day product2 adds358gold/30yuan without another day,and future cycle2 history survives');
    }else{
      await login(normal);await openCharge();const before=state(normal),original=row(normal),stale=JSON.stringify({...before.activity,charge:{...before.activity.charge,his:[100001]}});injected={role:normal,original};write(normal,{...original,data:stale});await claim(0,100001,'warm-already-claimed100001-refused');assert.deepEqual(state(normal),{...before,activity:JSON.parse(stale)});await shot('warm-durable-charge-history-refused');assert.equal((await ask(19101)).days,0);assert.equal(row(normal).data,stale);
      candidate=await makePage();await enter(candidate,normal,0);await candidate.close();candidate=undefined;assert.equal((await(await fetch(rt.origin+'/health')).json()).online,1);assert.equal((await ask(11102,{content:JSON.stringify({music:false,sound:true,rfScale:1})})).res,1);assert.equal(row(normal).data,stale);await disconnect();assert.equal(row(normal).data,stale);write(normal,original);injected=undefined;
      report.checks.push('Original charge tier100001 mouse refuses durable already-claimed history behind old UI;19101 returns safe zero,actual takeover keeps owner and settings/disconnect cannot erase evidence');
      await login(normal);const paid=await pay(normal,1,'native-product2-same-day-no-extra-day');assert.equal(paid.after.activity.charge.days,1);assert.deepEqual(paid.after.activity.charge.his,[]);assert.ok(!report.packets.slice(paid.start).some(p=>p.cmd===19102));const first=await nativeClaim(normal,100001,'native-charge-day1-exact250-pills');assert.equal(count(first.after,1000050)-count(first.before,1000050),250);const stable=state(normal);assert.equal((await ask(19103,{id:100001})).res,0);assert.deepEqual(state(normal),stable);
      report.checks.push('Repair permits original local recharge controller product2 for exact358gold/30yuan without a second qualifying day;original day1 button grants configured250pills/200000coin/100000experience exactly once');
      await login(legacy);const oldRow=row(legacy),info=await ask(19101);assert.equal(info.days,0);assert.equal(state(legacy).activity.charge,undefined);assert.deepEqual(row(legacy),oldRow);const qualify=await pay(legacy,1,'legacy-real-product2-qualifies-one-day');assert.equal(qualify.after.activity.charge.days,1);assert.equal(qualify.after.activity.charge.cycle,1);assert.deepEqual(qualify.after.activity.charge.his,[999999]);assert.equal(report.packets.slice(qualify.start).find(p=>p.cmd===19102)?.data.days,1);const legacyClaim=await nativeClaim(legacy,100001,'legacy-charge-day1-exact250');assert.deepEqual(legacyClaim.after.activity.charge.his,[999999,100001]);
      report.checks.push('Missing legacy charge remains read-only on query;real qualifying30yuan initializes day1 and pushes19102 once,retains old login history999999 and actual day1 claim grants original rewards');
      await login(history);const retired=await nativeClaim(history,100001,'native-cycle2-future-duplicate-history');assert.equal(retired.after.activity.charge.cycle,2);assert.equal(retired.after.activity.charge.last,'2099-12-31');assert.deepEqual(retired.after.activity.charge.his,[999999,999999,100001]);
      report.checks.push('Actual cycle2 day1 reward retains future qualifying date and duplicate retired history without reverting cycle or normalizing old records');
      await login(normal);const cycleGood=row(normal),cycleBefore=state(normal),advanced=JSON.stringify({...cycleBefore.activity,charge:{cycle:2,days:0,last:cycleBefore.activity.charge.last,his:[]}});injected={role:normal,original:cycleGood};write(normal,{...cycleGood,data:advanced});await pay(normal,0,'advanced-cycle-paid-refused');assert.deepEqual(state(normal),{...cycleBefore,activity:JSON.parse(advanced)});await shot('native-advanced-cycle2-paid-refused');await disconnect();assert.equal(row(normal).data,advanced);write(normal,cycleGood);injected=undefined;
      report.checks.push('Real product2 request refuses higher durable cycle2 behind cycle1 cache and rolls back all gold/product/receipt/day writes;disconnect preserves advanced cycle');
      await login(normal);const goodFinal=row(normal),damaged=JSON.stringify({...state(normal).activity,charge:{...state(normal).activity.charge,days:'1'}});injected={role:normal,original:goodFinal};write(normal,{...goodFinal,data:damaged});const final=state(normal);await pay(normal,0,'bad-days-product2-refused-before-cold');assert.deepEqual(state(normal),final);await disconnect();assert.equal(row(normal).data,damaged);
      await fs.writeFile(fixtureFile,JSON.stringify({roles,states:{[normal.rid]:{...final,activity:JSON.parse(goodFinal.data)},[legacy.rid]:state(legacy),[history.rid]:state(history)},original:goodFinal,damaged}));report.checks.push('Malformed charge days survive final actual product request and socket cleanup for real same-DB cold restart');
    }
    await disconnect();assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
  }catch(error){report.failure=error.stack;process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await candidate?.close().catch(()=>{});await disconnect().catch(()=>{});if(!report.passed&&injected)write(injected.role,injected.original);await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?String(value):value,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
