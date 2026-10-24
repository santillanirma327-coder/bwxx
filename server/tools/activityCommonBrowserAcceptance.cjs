// Disposable account, isolated 19000/19001 and runtime-verification/game.db only.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
async function main() {
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const { addItem } = await import('../src/game/services/item.ts');
  const { decode, ByteReader, encodeFrame } = await import('../src/net/codec.ts');
  const { WsClient } = await import('../src/net/wsClient.ts');
  const root = path.resolve(__dirname, '../data/runtime-verification'), dbFile = path.join(root, 'game.db');
  const stamp = Date.now(), output = path.join(root, 'activity-common-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const report = { origin: 'http://127.0.0.1:19000', account: 'common_native_' + stamp, checks: [], errors: [], failedRequests: [] };
  const db = new Db(dbFile); try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '领奖' + String(stamp).slice(-6), lev: 180, career: 0, sex: 1, realm: 0, gold: 0 });
    report.rid = row.rid; const player = new Player(repo, row);
    player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '6': 1 } });
    player.set('activity', { consume: { total: 100, claimed: [] } }); addItem(player, 1002, 1); player.flush(true);
  } finally { db.close(); }
  const state = () => { const db = new Db(dbFile); try { const repo = new Repo(db);
    return Object.fromEntries(['activity', 'wallet', 'bag', 'recharge'].map(k => [k, repo.loadModule(report.rid, k, {})]));
  } finally { db.close(); } };
  const count = (s, id) => s.bag.items.filter(i => i.base_id === id).reduce((n, i) => n + i.num, 0);
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } }), packets = []; let clockChanged = false;
  const watch = buffer => { const b = Buffer.from(buffer), cmd = b.readUInt16LE(4); if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); };
  page.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload !== 'string') watch(f.payload); }));
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  const waitPacket = async (start, cmd) => { for (let i = 0; i < 200; i++) { const p = packets.slice(start).find(p => p.cmd === cmd);
    if (p) return p.data; await new Promise(r => setTimeout(r, 50)); } throw Error('Missing response ' + cmd); };
  const ask = async (cmd, data = {}) => { const start = packets.length; await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data }); return waitPacket(start, cmd); };
  const setClock = async date => { clockChanged = true; await ask(10110, { cmd: '设服务器时间 ' + date }); };
  async function login() {
    await page.goto(report.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), report.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData); await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
  }
  async function tab(index) {
    await page.evaluate(index => DesenoActivityCtrl.gInst().selTab(index), index);
    await page.waitForFunction(index => !!ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[index]?.shopList
      || !!ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[index]?.getBtn1, index);
  }
  async function reward(name) {
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
      return v?.group?.scaleY === 1 && v.itemList?.length > 0 && v.index === v.itemList.length && v.itemList.every(i => {
        const icon = i.itemSlot?.m_itemView?.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg');
        return i.visible && i.nameLabel?.visible && i.nameLabel.text && icon?.visible && icon.texture?.textureWidth > 1; }); });
    await page.evaluate(() => { const alert = ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi);
      if (alert?.visible && /挂机收益/.test(alert.contentLab?.text || alert.descLab?.text || '')) alert.onHide(); });
    await page.screenshot({ path: path.join(output, name) });
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi());
  }
  async function rowClaim(index, idField, id, cmd) {
    await page.waitForFunction(({ index, idField, id }) => { const list = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[index]?.shopList;
      return list && Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).some(r => r.data?.[idField] === id && r.buyBtn?.visible); }, { index, idField, id });
    const start = packets.length; await page.evaluate(({ index, idField, id }) => {
      const list = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[index].shopList;
      const row = Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).find(r => r.data?.[idField] === id);
      row.btnClick({ currentTarget: row.buyBtn }); }, { index, idField, id }); assert.equal((await waitPacket(start, cmd)).res, 1);
  }
  try {
    await login(); await setClock('2026-10-23 23:59:50');
    await ask(19002); await ask(19329); await ask(31501); assert.equal((await ask(19101)).days, 0);
    await tab(6); await page.screenshot({ path: path.join(output, 'charge-before-payment.png') });
    const start = packets.length; await page.evaluate(() => RechargeCtrl.gInst().rechargeMoney(2));
    assert.equal((await waitPacket(start, 12302)).res, 1); assert.equal((await waitPacket(start, 19102)).days, 1);
    await reward('native-product-payment.png');
    assert.equal(state().wallet.res['-3'], 358); assert.equal(state().recharge.total_yuan, 30);
    await rowClaim(6, 'id', 100001, 19103); await reward('charge-day-one-reward.png');
    assert.equal(count(state(), 1000050), 250); assert.deepEqual(state().activity.charge.his, [100001]);
    const claimed = state(); assert.equal((await ask(19103, { id: 100001 })).res, 0); assert.deepEqual(state(), claimed);
    report.checks.push('opening the native panel gives zero charge days; the actual rechargeMoney(2) button delivers product 2 for 30 yuan and 358 gold, pushes day one and permits its reward exactly once');
    await tab(1); await rowClaim(1, 'lev', 15, 19012); await reward('level-fifteen-reward.png');
    assert.equal(count(state(), 1000050), 350);
    const consume = await ask(19331, { task_id: 1 }); assert.equal(consume.res, 1); await reward('consume-first-reward.png');
    const finalBeforeMidnight = state(); await login(); assert.deepEqual(state(), finalBeforeMidnight);
    report.checks.push('level and consumption claims show complete native reward icons, store their markers and survive re-login without duplicate rewards');
    await setClock('2026-10-24 00:00:00'); assert.equal((await ask(19101)).days, 1);
    await ask(31501); await tab(11);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[11]?.giftId1 === 1);
    const weekendStart = packets.length;
    await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[11]; v.btnClick({ currentTarget: v.getBtn1 }); });
    assert.equal((await waitPacket(weekendStart, 31502)).res, 1); await reward('saturday-native-reward.png');
    assert.equal(count(state(), 1000050), 450);
    const saturday = state(); assert.equal((await ask(31502, { id: 1 })).res, 0); assert.deepEqual(state(), saturday);
    await setClock('2026-10-31 00:00:00'); assert.equal((await ask(31502, { id: 1 })).res, 1); await reward('next-week-native-reward.png');
    assert.equal(count(state(), 1000050), 550); assert.equal((await ask(19101)).days, 1);
    const paidStart = packets.length; await page.evaluate(() => RechargeCtrl.gInst().rechargeMoney(1));
    assert.equal((await waitPacket(paidStart, 19102)).days, 2); await reward('second-charge-day.png');
    assert.equal((await ask(19103, { id: 100002 })).res, 1); await reward('charge-day-two-reward.png');
    const daily = await ask(12301); assert.equal(daily.is_reward_dfc, 0);
    assert.equal((await ask(12302, { type: 3, reward_id: 7 })).res, 0);
    const card = state().bag.items.find(i => i.base_id === 1002); assert.ok(card);
    const cardStart = packets.length; await page.evaluate(id => BackpackCtrl.gInst().useGoods(1002, id, 1), card.id);
    assert.equal((await waitPacket(cardStart, 12302)).res, 1); await reward('charge-card-product.png');
    assert.equal(count(state(), 1002), 0); assert.equal(state().recharge.total_yuan, 66);
    assert.equal((await ask(12302, { type: 3, reward_id: 7 })).res, 1); await reward('daily-eighteen-reward.png');
    assert.equal((await ask(12301)).is_reward_dfc, 1);
    assert.equal((await ask(12302, { type: 1, reward_id: 1 })).res, 1); await reward('cumulative-six-day-one.png');
    assert.equal((await ask(12302, { type: 1, reward_id: 3 })).res, 0);
    assert.equal((await ask(12302, { type: 1, reward_id: 2 })).res, 1); await reward('cumulative-six-day-two.png');
    assert.equal((await ask(12302, { type: 1, reward_id: 3 })).res, 1); await reward('cumulative-six-day-three.png');
    await setClock('2026-11-01 00:00:00'); assert.equal((await ask(12301)).is_reward_dfc, 0);
    assert.equal((await ask(12302, { type: 3, reward_id: 7 })).res, 0);
    await ask(31501);
    assert.deepEqual(state().activity.weekend, { date: '2026-11-01', ids: [] });
    const final = state(); await login(); assert.deepEqual(state(), final);
    report.checks.push('native card use deletes its exact stack and fulfills product 2; daily eighteen-yuan claims reset without yesterday credit, cumulative three-day rewards need no additional purchase and enforce earlier tiers');
    report.checks.push('Shanghai midnight does not grant charge credit; Saturday gifts refresh next week without opening info first, native recharge adds only one qualifying day and all claims persist');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (e) { report.passed = false; report.failure = e.stack || String(e); process.exitCode = 1;
    report.ui = await page.evaluate(() => ({ select: ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.select_index,
      charge: DesenoActivityCtrl.gInst().getCurlModel().scmd19101Data, role: { gold: RoleCtrl.gInst().getRoleInfo()?.gold } })).catch(() => null);
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } finally {
    if (clockChanged) { const cleanup = new WsClient({ url: 'ws://127.0.0.1:19001' }); cleanup.on('message', watch);
      const request = async (cmd, data = {}) => { const start = packets.length; cleanup.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true })); return waitPacket(start, cmd); };
      try { await cleanup.connect(); await request(10012); await request(10000, { account: report.account, pf: 'release', zoneid: 1 });
        await request(10006, { rid: report.rid, time: Date.now(), ticket: '', currentpf: 'release' });
        await request(10110, { cmd: '恢复服务器时间' }); report.clockRestored = true;
      } catch (e) { report.clockRestored = false; report.cleanupFailure = String(e); report.passed = false; process.exitCode = 1; } finally { cleanup.close(); }
    }
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    await fs.writeFile(path.join(output, 'packets.json'), JSON.stringify(packets, (_, v) => typeof v === 'bigint' ? String(v) : v, 2));
    await browser.close(); console.log(JSON.stringify({ output, ...report }, null, 2));
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
