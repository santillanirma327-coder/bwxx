// Current-natural-date east-han mouse flow and genuine same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20970'); assert.equal(process.env.WS_PORT, '20971'); assert.equal(process.env.OPEN_TIME, '0');
  assert.ok(rt.dbFile.split(path.sep).includes('east-han-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { eastHanTerm, eastHanShop } = await import('../src/game/services/eastHanTreasure.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = eastHanTerm(world); assert.ok(term); const shop = eastHanShop(world, term)[0]; assert.ok(shop && shop.purchase_times === 1);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'east-han-state-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'east_han_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '东汉保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = { start: term.start, unique: term.id, total: kind === 'normal' ? 30 : kind === 'legacy' ? 29 : 99, sinceRed: kind === 'legacy' ? 28 : 99, sinceOrange: 29, purchases: {},
        freeAt: kind === 'legacy' ? 0 : world.now() + 86400, claimed: [], metadata: { keep: kind } };
      if (kind !== 'legacy') Object.assign(state, { dailyDay: new Date((world.now() + 28800) * 1000).toISOString().slice(0, 10), dailyUsed: 0 });
      p.set('eastHanTreasure', state); p.set('wallet', { res: { [RES_ATTR.gold]: 10000, [RES_ATTR.attr_assets_secret]: 10000, [RES_ATTR.call_score_max]: 1000 } });
      p.set('bag', { items: kind === 'gold' ? [] : [{ id: 1000, base_id: 1000190, num: 30, bind: 0 }], next_id: 1001 }); assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'eastHanTreasure', 'artifact'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'eastHanTreasure'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'eastHanTreasure'));
  const tokens = snapshot => snapshot.bag.items.filter(i => i.base_id === 1000190).reduce((n, i) => n + i.num, 0);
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
      assert.equal(new URL(ws.url()).port, '20971');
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
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /东汉秘宝存档异常/); return; }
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
  async function open() {
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); SwingGiftCtrl.gInst().showSwingGiftMainUi(26); });
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[26]; return v?._dat?.activity_id === 2001 && v.freeBtn1?.stage && v.onceBtn2?.stage; });
    await page.waitForTimeout(1000);
  }
  async function click(name) {
    const point = await page.evaluate(name => {
      const panel = ViewMgr.gInst().getViewByName(ViewConst.swingGiftMainUi)?.m_pageGroup?.[26];
      const button = name === 'paidConfirm' ? ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi).confirmBtn : name === 'shopItem' ? ViewMgr.gInst().getViewByName(ViewConst.midAutumnActivityShopMainUi).m_pageGroup[1].shopList.getChildAt(0).m_itemSlotGroup[0].priceGroup : name === 'shopConfirm' ? ViewMgr.gInst().getViewByName(ViewConst.midAutumnActivityShopBatchBuyUi).okBtn : panel[name];
      const stage = button.stage, b = button.getTransformedBounds(stage), c = document.querySelector('canvas').getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2; let hit = stage.$hitTest(x, y);
      while (hit && hit !== button) hit = hit.parent; if (hit !== button) throw Error('Original control obscured: ' + name);
      return { x: c.left + x * c.width / stage.stageWidth, y: c.top + y * c.height / stage.stageHeight };
    }, name); await page.mouse.click(point.x, point.y);
  }
  async function shot(name) { await page.screenshot({ path: path.join(output, name + '.png') }); }
  async function reward(name) {
    await until(async () => {
      const shown = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.gALtRslt), b = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
        return { whole: !!(v?.visible && v.group?.scaleY === 1 && v.hero_bones?.isFinishLoaded && v.nameLab?.text),
          items: !!(b?.visible && b.group?.scaleY === 1 && b.itemList?.length > 0 && b.index === b.itemList.length && b.itemList.every(i => i.visible && i.nameLabel?.text && i.item?.visible && i.item.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg')?.texture)) }; });
      if (shown.whole) { await page.waitForTimeout(1000); await shot(name + '-whole'); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gALtRslt).closeGetAwardUi()); return false; }
      return shown.items;
    }, 'Complete artifact model and every item icon');
    await page.waitForTimeout(1000); await shot(name); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi()); await page.waitForTimeout(500);
  }
  async function draw(expected, times = 10, name = 'original-ten-draw', paid = false) {
    if (expected) await open(); const start = report.packets.length, sent = report.requests.length; await click(times === 10 ? 'onceBtn2' : paid ? 'onceBtn1' : 'freeBtn1');
    if (paid) { await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi)?.confirmBtn?.stage); await page.waitForTimeout(300); await click('paidConfirm'); }
    const reply = await wait(start, 19056); assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 19056)?.data, { times });
    if (expected) await reward(name);
    else { assert.ok(!report.packets.slice(start).some(p => [12011, 17000, 17001, 17021, 20000, 20002, 12391].includes(p.cmd))); await page.waitForTimeout(500); }
    return reply;
  }

  const count = (snapshot, id) => snapshot.bag.items.filter(i => i.base_id === id).reduce((n, i) => n + i.num, 0);
  function added(before, after, reply, times) {
    assert.deepEqual(after.hero, before.hero);
    assert.equal(after.wallet.res[RES_ATTR.hero_exp] - (before.wallet.res[RES_ATTR.hero_exp] ?? 0), 5000 * times);
    assert.equal(after.wallet.res[RES_ATTR.attr_assets_secret] - before.wallet.res[RES_ATTR.attr_assets_secret], times);
    assert.equal(after.eastHanTreasure.total, before.eastHanTreasure.total + times);
    assert.equal(after.eastHanTreasure.dailyUsed, (before.eastHanTreasure.dailyUsed ?? 0) + times);
    assert.deepEqual(after.eastHanTreasure.claimed, before.eastHanTreasure.claimed);
    assert.deepEqual(after.eastHanTreasure.purchases, before.eastHanTreasure.purchases);
    assert.deepEqual(after.eastHanTreasure.metadata, before.eastHanTreasure.metadata);
    const items = new Map(); for(const item of reply.item_list)items.set(item.base_id, (items.get(item.base_id) ?? 0) + 1);
    for(const [id,num] of items)assert.equal(count(after,id) - count(before,id),num);
  }
  function tenResult(role, before, reply) {
    const after = state(role); assert.equal(reply.item_list.length, 10); added(before, after, reply, 10);
    assert.equal(tokens(after), tokens(before)-10); assert.equal(after.wallet.res[RES_ATTR.gold],before.wallet.res[RES_ATTR.gold]);
    assert.equal(after.eastHanTreasure.freeAt,before.eastHanTreasure.freeAt);
    if(before.eastHanTreasure.sinceRed >= 99)assert.equal(Math.floor(reply.item_list[0].base_id/10000),905);
    return after;
  }
  async function openShop() {
    await open(); await click('shopGp');
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.midAutumnActivityShopMainUi)?.m_pageGroup?.[1]?.shopList?.numChildren > 0);
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.midAutumnActivityShopMainUi).m_pageGroup[1].shopList.getChildAt(0).m_itemSlotGroup[0].info.id),shop.id);
  }
  async function buy(expected) {
    await click('shopItem'); await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.midAutumnActivityShopBatchBuyUi)?.okBtn?.stage); await page.waitForTimeout(500);
    const start = report.packets.length, sent=report.requests.length; await click('shopConfirm'); const reply = await wait(start,19059);
    assert.equal(reply.res,expected); assert.deepEqual(report.requests.slice(sent).find(p=>p.cmd===19059)?.data,{shop_id:shop.id,num:1});
    if(expected)await reward('native-shop-one-exact-item');
    else assert.ok(!report.packets.slice(start).some(p=>[12011,17000,17001,17021,20000,20002,12391].includes(p.cmd)));
    return reply;
  }
  try {
    const normal=roles[0], legacy=roles[1], gold=roles[2];
    if(cold) {
      injected={role:normal,original:saved.original}; assert.equal(row(normal).data,saved.damaged); await login(normal,0);
      assert.equal((await (await fetch(rt.origin+'/health')).json()).online,0); assert.equal(row(normal).data,saved.damaged); await shot('cold-json-login-refused');
      write(normal,saved.original); injected=undefined; await login(normal); assert.deepEqual(state(normal),saved.states[normal.rid]);
      const before=state(normal),reply=await draw(1,10,'cold-repaired-native-ten'); tenResult(normal,before,reply);
      const complete=state(normal); assert.equal((await ask(19057,{stage:30})).res,0); assert.equal((await ask(19059,{shop_id:shop.id,num:1})).res,0); assert.deepEqual(state(normal),complete);
      assert.equal((await ask(19058)).buy_list.find(r=>r.shop_id===shop.id).num,1); await shot('cold-shop-cap-and-claimed-preserved');
      await login(legacy); assert.deepEqual(state(legacy),saved.states[legacy.rid]); await login(gold); assert.deepEqual(state(gold),saved.states[gold.rid]);
      report.checks.push('Real stopped-server same-DB restart refuses JSON before binding; row repair restores both pity counters,all items/currencies/daily/claims/purchases; native ten continues;30stage and capped shop cannot duplicate;free orange and paid red stay owned');
    } else {
      await login(normal); await open(); const before=state(normal),original=row(normal),bad=JSON.stringify({...before.eastHanTreasure,total:'30'});
      injected={role:normal,original}; write(normal,{...original,data:bad}); await draw(0);
      assert.equal((await ask(19057,{stage:30})).res,0); const closedShop=await ask(19058);assert.equal(closedShop.status,2);assert.deepEqual(closedShop.buy_list,[]);
      assert.equal((await ask(19059,{shop_id:shop.id,num:1})).res,0); assert.deepEqual(state(normal),{...before,eastHanTreasure:JSON.parse(bad)});await shot('warm-total-draw-and-shop-refused');
      assert.equal((await ask(19002)).activity_list.find(r=>r.activity_id===term.activityId&&r.entrance===term.entrance).status,2);
      assert.deepEqual((await ask(12390)).stat_list.find(r=>r.type===9),{type:9,today_num:0,max:0});
      report.checks.push('Original ten mouse refuses string total behind healthy cache;30stage protocol and shop query/buy refuse without fees/awards;only own directory closes and type9 emits0/0');
      candidate=await makePage();await enter(candidate,normal,0);await candidate.close();candidate=undefined;assert.equal((await(await fetch(rt.origin+'/health')).json()).online,1);
      assert.equal((await ask(11102,{content:JSON.stringify({music:false,sound:true,rfScale:1})})).res,1);assert.equal(row(normal).data,bad);await disconnect();assert.equal(row(normal).data,bad);write(normal,original);injected=undefined;
      report.checks.push('Actual takeover preserves owner and unrelated settings/socket cleanup preserve damaged SQL');
      await login(normal);assert.deepEqual(state(normal),before);const claim=await ask(19057,{stage:30});assert.equal(claim.res,1);await reward('stage30-original-protocol-three-tokens');
      const awarded=state(normal);assert.equal(tokens(awarded),tokens(before)+3);assert.deepEqual(awarded.eastHanTreasure.claimed,[30]);assert.equal((await ask(19057,{stage:30})).res,0);assert.deepEqual(state(normal),awarded);
      const reply=await draw(1,10,'native-token-ten-red-guarantee');tenResult(normal,awarded,reply);
      report.checks.push('Original19057 protocol grants30stage exactly3 tickets once;this shipped tab26 has no stage button. Actual ten mouse spends10 tickets,100th red bag,exact50000EXP/10points and actual daily usage');
      await openShop();const shopBefore=state(normal),shopRow=row(normal),badPurchase=JSON.stringify({...shopBefore.eastHanTreasure,purchases:{[shop.id]:'0'}});
      injected={role:normal,original:shopRow};write(normal,{...shopRow,data:badPurchase});await buy(0);assert.deepEqual(state(normal),{...shopBefore,eastHanTreasure:JSON.parse(badPurchase)});await shot('native-shop-bad-purchase-refused');
      await disconnect();assert.equal(row(normal).data,badPurchase);write(normal,shopRow);injected=undefined;await login(normal);await openShop();await buy(1);
      const bought=state(normal),price=Number(Object.values(shop.price)[0].num),item=Object.values(shop.award)[0];
      assert.equal(bought.wallet.res[RES_ATTR.attr_assets_secret],shopBefore.wallet.res[RES_ATTR.attr_assets_secret]-price);assert.equal(count(bought,item.base_id)-count(shopBefore,item.base_id),item.num);
      assert.deepEqual(bought.eastHanTreasure,{...shopBefore.eastHanTreasure,purchases:{[shop.id]:1}});assert.equal((await ask(19059,{shop_id:shop.id,num:1})).res,0);assert.deepEqual(state(normal),bought);
      report.checks.push('Actual original shop item and quantity-confirm mouse refuse string current purchase count with exact preserved points/items;repair purchases exactly1 configured item for480points,records1 and cap refuses duplicate');
      await login(legacy);const old=state(legacy),oldRow=row(legacy);await ask(19055,{activity_id:2001});assert.deepEqual(row(legacy),oldRow);
      const freeReply=await draw(1,1,'legacy-free-thirtieth-orange'),free=state(legacy);added(old,free,freeReply,1);
      assert.equal(tokens(free),tokens(old));assert.equal(free.wallet.res[RES_ATTR.gold],old.wallet.res[RES_ATTR.gold]);assert.equal(Math.floor(freeReply.item_list[0].base_id/10000),904);
      assert.equal(free.eastHanTreasure.sinceRed,29);assert.equal(free.eastHanTreasure.sinceOrange,0);assert.ok(free.eastHanTreasure.freeAt>world.now());
      report.checks.push('Legacy missing day stays read-only until original free mouse draw30;orange bag exactly owned,red counter29 retained,orange resets,5000EXP/1point,no token/gold cost');
      await login(gold);const paidBefore=state(gold),paidReply=await draw(1,1,'native-paid220-hundredth-red',true),paid=state(gold);added(paidBefore,paid,paidReply,1);
      assert.equal(paid.wallet.res[RES_ATTR.gold],paidBefore.wallet.res[RES_ATTR.gold]-220);assert.equal(Math.floor(paidReply.item_list[0].base_id/10000),905);assert.equal(paid.eastHanTreasure.sinceRed,0);assert.equal(paid.eastHanTreasure.sinceOrange,0);
      report.checks.push('Actual paid single and confirmation cost220,100th red bag owned,both counters reset,5000EXP/1point and full box/item animation render');
      await login(normal);await open();const good=row(normal),damaged='{"total":';injected={role:normal,original:good};write(normal,{...good,data:damaged});const stable=state(normal);await draw(0);assert.deepEqual(state(normal),stable);await disconnect();assert.equal(row(normal).data,damaged);
      await fs.writeFile(fixtureFile,JSON.stringify({roles,states:{[normal.rid]:{...stable,eastHanTreasure:JSON.parse(good.data)},[legacy.rid]:state(legacy),[gold.rid]:state(gold)},original:good,damaged}));
      report.checks.push('Malformed JSON refuses original ten and persists unchanged after actual disconnect for genuine cold restart');
    }
    await disconnect();assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
  } catch(error){report.failure=error.stack;process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await candidate?.close().catch(()=>{});await disconnect().catch(()=>{});if(!report.passed&&injected)write(injected.role,injected.original);await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?String(value):value,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
