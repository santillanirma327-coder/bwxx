// Disposable fixtures only: isolated 19000/19001 and runtime-verification/game.db.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification');
  const dbFile = path.join(root, 'game.db'), output = path.join(root, 'travel-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const report = { account: 'travel_'  + stamp, dbFile, isolatedFixture: true, checks: [], tiers: [], errors: [], failedRequests: [] };
  const data = new GameData(path.resolve(__dirname, '../data/config'));
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const json = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  const withRepo = action => { const db = new Db(dbFile); try { return action(new Repo(db)); } finally { db.close(); } };
  const rid = withRepo(repo => {
    const account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: account.id, zoneId: 1, name: '游历' + String(stamp).slice(-6), lev: 100, career: 0, sex: 1, realm: 0, gold: 0 }));
    const bases = [105010,205010,305010,405010], heroes = bases.map((base, i) => createHero(base, i + 1, 100, 6));
    for (const h of heroes) assert.ok(h.star <= Number(data.record('hero_data','heroBase',h.base_id).max_star));
    p.set('hero', { heroes, next_id: 5, max_num: 100, buy_count: 0 });
    p.set('formation', { pos: { '3': 1 } });
    p.set('wallet', { res: { '-3': 1000, '-50': 0, [RES_ATTR.travel]: 22000 } });
    p.set('bag', { next_id: 1001, items: [{ id: 1000, base_id: 1000160, num: 1, bind: 1 }] });
    p.set('travel', { day: '2026-10-23', freeUsed: 0, lastRefresh: 0, seq: 7, finished: [], events:
      [1,2,3,4,5,6].map(id => ({ id, base_id: 100013, rare_id: 3, cond_ids: [2,6,7], hero_ids: [], accept_time: 0, finish_time: 0, done: false })) });
    assert.equal(p.flush(true), true); return p.rid;
  });
  report.rid = rid;
  const durable = () => withRepo(repo => ({ travel: repo.loadModule(rid, 'travel', {}), wallet: repo.loadModule(rid, 'wallet', {}), bag: repo.loadModule(rid, 'bag', {}), daily: repo.loadModule(rid,'dailyTask',{}) }));
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  const packets = []; let clockChanged = false;
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  page.on('websocket', ws => ws.on('framereceived', frame => {
    if (typeof frame.payload === 'string') return;
    const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
    if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
  }));
  const waitPacket = async (start, cmd) => {
    const end = Date.now() + 20000;
    while (Date.now() < end) { const got = packets.slice(start).find(p => p.cmd === cmd); if (got) return got.data; await page.waitForTimeout(50); }
    throw Error('Missing response ' + cmd);
  };
  const ask = async (cmd, payload = {}) => { const start = packets.length;
    await page.evaluate(({ cmd, payload }) => NetMgr.gInst().sendMsg(cmd, payload), { cmd, payload }); return waitPacket(start, cmd); };
  const login = async () => {
    await page.goto('http://127.0.0.1:19000/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
  };
  const native = async (cmd, fn, args) => { const start = packets.length; await page.evaluate(fn, args); return waitPacket(start, cmd); };
  const open = async () => {
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); TravelCtrl.gInst().openTravelViewWithOut(); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.travelUi)?.travelInfo?.event_list?.length === 6);
    await page.waitForTimeout(900);
  };
  const res = state => ({ gold: Number(state.wallet.res['-3'] ?? 0), travel: Number(state.wallet.res[RES_ATTR.travel] ?? 0), exp: Number(state.wallet.res['-50'] ?? 0), voucher: state.bag.items.filter(i => i.base_id === 1000160).reduce((s,i) => s+i.num,0) });
  try {
    await login();
    clockChanged = true; await ask(10110, { cmd: '设服务器时间 2026-10-23 10:00:00' });
    await open();
    const before = durable();
    assert.equal((await ask(30201)).left_ref_times, 2); assert.equal((await ask(30201)).is_activity_open, 0);
    await page.screenshot({ path: path.join(output, 'travel-before.png') });
    // Exercise actual Egret UI buttons, including one-key team selection and dispatch.
    await page.evaluate(() => {
      const v=ViewMgr.gInst().getViewByName(ViewConst.travelUi), row=v.travelList.getVirtualElementAt(0).m_itemSlotGroup[0];
      globalThis.__travelEvent = row.info.id; row.excuteGroup.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);
    });
    await page.waitForFunction(() => !!ViewMgr.gInst().getViewByName(ViewConst.travelDispatchUi)?.info);
    await page.evaluate(() => {const v=ViewMgr.gInst().getViewByName(ViewConst.travelDispatchUi);v.oneKeyBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);});
    const selected = await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.travelDispatchUi).select_item_list.map(h=>h.id));
    assert.equal(selected.length,3); assert.equal(new Set(selected).size,3);
    const dispatched = await native(30202, () => {const v=ViewMgr.gInst().getViewByName(ViewConst.travelDispatchUi);v.excuteBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);});
    assert.equal(dispatched.res,1);
    const accepted = durable(), event=accepted.travel.events.find(e=>e.id===dispatched.id);
    assert.equal(res(accepted).travel,res(before).travel-2000); assert.equal(event.finish_time-event.accept_time,360*60);
    assert.deepEqual([...event.hero_ids].sort(),[...selected].sort());
    report.checks.push('Native event click, one-key team, execute: exact 2000 travel, valid team, six-hour durable finish');
    for (let i=0;i<4;i++) {
      const got=await native(30204,()=>ViewMgr.gInst().getViewByName(ViewConst.travelUi).refresh()); assert.equal(got.res,1);
      await page.waitForTimeout(200);
      const state=durable(); assert.deepEqual(state.travel.events.find(e=>e.id===event.id),event);
      assert.equal(res(state).travel,res(accepted).travel); assert.equal(res(state).voucher,i<2?1:0); assert.equal(res(state).gold,i===3?970:1000);
      assert.equal(got.left_ref_times,Math.max(0,1-i));
    }
    report.checks.push('Native refresh: two free, voucher then 30 gold; dispatched event and travel unchanged');
    await login(); await open(); const afterRelog=durable();
    assert.equal(res(afterRelog).gold,970); assert.deepEqual(afterRelog.travel.events.find(e=>e.id===event.id),event);
    // Put the busy row first in the viewport by scrolling the native list to its index.
    const idx=await page.evaluate(id=>TravelCtrl.gInst().travelInfo.event_list.findIndex(e=>e.id===id),event.id);
    await page.evaluate(index=>{const v=ViewMgr.gInst().getViewByName(ViewConst.travelUi);v.content.viewport.scrollV=index*180;v.travelList.validateNow();},idx);
    await page.waitForTimeout(700);
    const clockBefore = Number((await ask(10110,{cmd:'当前服务器时间'})).msg.match(/\((\d+)\)/)[1]);
    const accelerate=await native(30203,id=>{
      const v=ViewMgr.gInst().getViewByName(ViewConst.travelUi);
      const row=v.travelList.getVirtualElementAt(v.travelInfo.event_list.findIndex(e=>e.id===id))?.m_itemSlotGroup[0];
      if(!row || row.info.id!==id || !row.speedBtn.visible) throw Error('Busy native travel renderer unavailable');
      row.speedBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true);
    },event.id);
    assert.equal(accelerate.res,1); const completed=durable();
    assert.equal(res(completed).gold,930); assert.equal(res(completed).exp,res(afterRelog).exp);
    const clockAfter = Number((await ask(10110,{cmd:'当前服务器时间'})).msg.match(/\((\d+)\)/)[1]);
    const finishedAt=completed.travel.events.find(e=>e.id===event.id).finish_time;
    assert.ok(finishedAt>=clockBefore && finishedAt<=clockAfter);
    assert.ok(finishedAt>=event.accept_time && finishedAt<event.finish_time);
    report.checks.push('Native visible acceleration button completes for exact 40 gold without claiming');
    const claim=await native(30205,()=>ViewMgr.gInst().getViewByName(ViewConst.travelUi).getBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP,true));
    assert.equal(claim.res,1); assert.deepEqual(claim.finish_list,[{id:event.id}]);
    const claimed=durable(); assert.equal(res(claimed).exp,res(completed).exp+15000); assert.equal(res(claimed).travel,res(completed).travel);
    assert.equal(claimed.travel.events.some(e=>e.id===event.id),false); assert.equal(claimed.travel.events.length,6);
    assert.equal((await ask(30203,{id:event.id})).res,0); assert.equal(JSON.stringify(durable()),JSON.stringify(claimed));
    await page.waitForTimeout(1800); await page.screenshot({path:path.join(output,'travel-reward.png')});
    await page.mouse.click(800,900);
    await page.evaluate(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.travelUi);v.content.viewport.scrollV=0;v.travelList.validateNow();});
    await page.waitForTimeout(500); await page.screenshot({path:path.join(output,'travel-claimed.png')});
    await login(); await ask(30201); assert.equal(JSON.stringify(durable()),JSON.stringify(claimed));
    report.checks.push('Native claim-all grants exact displayed rewards once; six tasks and resources survive relogin');
    assert.deepEqual(report.errors,[]); assert.deepEqual(report.failedRequests,[]);report.passed=true;
  } catch(error) { report.failure=error.stack||String(error);process.exitCode=1;
    report.ui=await page.evaluate(()=>{const v=globalThis.ViewMgr?.gInst().getViewByName(ViewConst.travelUi);return v?{info:v.travelInfo,children:v.travelList?.numChildren}:null;}).catch(()=>null);
    await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  } finally {
    if(clockChanged)try{await ask(10110,{cmd:'恢复服务器时间'});report.clockRestored=true;}catch(error){report.clockFailure=String(error);report.passed=false;process.exitCode=1;}
    await fs.writeFile(path.join(output,'report.json'),json(report));await fs.writeFile(path.join(output,'packets.json'),json(packets));
    await browser.close();console.log(json({output,...report}));
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
