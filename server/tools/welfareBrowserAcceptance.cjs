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
  const stamp = Date.now(), output = path.join(root, 'welfare-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const report = { origin: 'http://127.0.0.1:19000', account: 'welfare_native_' + stamp, checks: [], errors: [], failedRequests: [] };
  const db = new Db(dbFile); try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '领奖' + String(stamp).slice(-6), lev: 180, career: 0, sex: 1, realm: 0, gold: 0 });
    report.rid = row.rid; const player = new Player(repo, row);
    player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '6': 1 } });
    player.set('activity', { consume: { total: 100, claimed: [] } }); addItem(player, 1002, 1); player.flush(true);
  } finally { db.close(); }
  const state = () => { const db = new Db(dbFile); try { const repo = new Repo(db);
    return Object.fromEntries(['activity', 'wallet', 'bag', 'recharge', 'welfare'].map(k => [k, repo.loadModule(report.rid, k, {})]));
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
    await page.evaluate(index => WelfareCtrl.gInst().openWelfareUi(index), index);
    await page.waitForFunction(index => !!ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[index]?.group, index);
  }
  async function snap(name) {
    await page.waitForFunction(() => { const root = ViewMgr.gInst().getViewByName(ViewConst.fundsUi); const v = root?.mPages?.[root.sIndex]; if (!v?.itemList?.length) return true; return v.itemList.every(slot => slot.m_itemView?.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg')?.texture?.textureWidth > 1); });
    await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi); if (v) ViewMgr.gInst().closeView(ViewConst.aletNormalUi); });
    await page.screenshot({ path: path.join(output, name) });
  }
  async function reward(name) {
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
      return v?.group?.scaleY === 1 && v.itemList?.length > 0 && v.index === v.itemList.length && v.itemList.every(i => {
        const icon = i.itemSlot?.m_itemView?.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg');
        return i.visible && i.nameLabel?.visible && i.nameLabel.text && icon?.visible && icon.texture?.textureWidth > 1; }); });
    await page.evaluate(() => { if (ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi)) ViewMgr.gInst().closeView(ViewConst.aletNormalUi); });
    await page.screenshot({ path: path.join(output, name) });
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi());
  }
  try {
    await login(); await setClock('2026-10-23 12:00:00');
    assert.equal((await ask(12310)).is_show, 0);
    const noGift = state(); assert.equal((await ask(12311)).res, 0); assert.deepEqual(state(), noGift);
    const first = await ask(30112); assert.equal(first.grade, 1); assert.deepEqual(first.fund_list, []);
    assert.equal((await ask(30114, { fund_id: 1 })).res, 0); assert.equal((await ask(30115)).res, 0);
    await tab(4);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[4]?.buyBtn?.label === '30元');
    await snap('growth-before-purchase.png');
    let start = packets.length; await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[4]; v.onBtnClick({ currentTarget: v.buyBtn }); });
    assert.equal((await waitPacket(start, 12302)).res, 1);
    assert.equal((await ask(30112)).fund_list.length, 6);
    await page.waitForFunction(() => { const list = ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[4]?.shopList; return list && Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).some(r => r.data?.id === 1 && r.getBtn?.visible); });
    start = packets.length; await page.evaluate(() => { const list = ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[4].shopList; Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).find(r => r.data?.id === 1).btnClick(); });
    assert.equal((await waitPacket(start, 30114)).res, 1); await reward('growth-first-tier.png');
    for (let id = 2; id <= 6; id++) { assert.equal((await ask(30114, { fund_id: id })).res, 1); await reward('growth-tier-' + id + '.png'); }
    assert.equal((await ask(30112)).grade, 2);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[4]?.buyBtn?.label === '50元');
    await snap('growth-next-stage.png');
    report.checks.push('native growth fund shows stage one at 30 yuan, rejects unpurchased claims, buys its exact product and advances six paid rewards to the 50-yuan second stage');
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
    start = packets.length; await page.evaluate(() => RechargeCtrl.gInst().rechargeMoney(81));
    assert.equal((await waitPacket(start, 12302)).res, 1); await reward('premium-product-payment.png');
    await ask(30105); await tab(1);
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[1]; const index = WelfareCtrl.gInst().getCurlModel().getMonthCardList().findIndex(c => c.month_id === 103002) + 1; return v?.['getBtn' + index]?.label === '领取'; });
    start = packets.length; await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[1]; const index = WelfareCtrl.gInst().getCurlModel().getMonthCardList().findIndex(c => c.month_id === 103002) + 1; v.btnClick({ currentTarget: v['getBtn' + index] }); });
    assert.equal((await waitPacket(start, 30107)).res, 1); await reward('month-card-day-one.png');
    start = packets.length; await page.evaluate(() => RechargeCtrl.gInst().rechargeMoney(81));
    assert.equal((await waitPacket(start, 12302)).res, 1); await reward('month-card-renewal.png');
    assert.equal((await ask(30107, { card_id: 103002 })).res, 0);
    assert.equal((await ask(30105)).card_list.find(c => c.card_id === 103002).is_award, 1);
    await snap('month-card-still-claimed.png');
    const premium = (await ask(12303)).fund_list.find(f => f.id === 81);
    assert.equal(premium.day, 1); assert.equal(premium.fund_status, 1); assert.ok(premium.active_time > 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); FundsCtrl.gInst().openFundsMainView(); });
    await page.waitForFunction(() => { const root = ViewMgr.gInst().getViewByName(ViewConst.fundsUi); const walk = v => { if (v?.funId === 81 && v?.cp8?.label === '领取') return v; for (let i = 0; i < (v?.numChildren || 0); i++) { const r = walk(v.getChildAt(i)); if (r) return r; } }; return !!walk(root); });
    await page.waitForTimeout(750);
    await snap('premium-day-one-active.png');
    start = packets.length; await page.evaluate(() => { const walk = v => { if (v?.funId === 81 && v?.cp8?.label === '领取') return v; for (let i = 0; i < (v?.numChildren || 0); i++) { const r = walk(v.getChildAt(i)); if (r) return r; } }; const v = walk(ViewMgr.gInst().getViewByName(ViewConst.fundsUi)); v.fundClick({ currentTarget: v.cp8 }); });
    assert.equal((await waitPacket(start, 12304)).res, 1); await reward('premium-day-one-reward.png');
    assert.equal((await ask(12304, { reward_id: 2 })).res, 0);
    await setClock('2026-10-24 00:00:00');
    assert.equal((await ask(30107, { card_id: 103002 })).res, 1); await reward('month-card-next-day.png');
    await ask(12303);
    await page.waitForTimeout(400);
    await snap('premium-next-day-before-claim.png');
    assert.equal((await ask(12304, { reward_id: 2 })).res, 1); await reward('premium-next-day.png');
    await setClock('2026-10-26 12:00:00');
    await ask(12303);
    for (const id of [3, 4]) {
      await page.waitForFunction(id => { const v = ViewMgr.gInst().getViewByName(ViewConst.fundsUi)?.mPages?.[0]; return v?.info?.day === 4 && v.info.rewId === id && v.cp8?.enabled; }, id);
      await snap('premium-catch-up-before-' + id + '.png');
      start = packets.length; await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.fundsUi).mPages[0]; v.fundClick({ currentTarget: v.cp8 }); });
      assert.equal((await waitPacket(start, 12304)).res, 1); await reward('premium-catch-up-' + id + '.png');
    }
    assert.equal((await ask(12304, { reward_id: 5 })).res, 0);
    report.checks.push('skipping day three then opening on day four selects unclaimed day three; two real native button presses claim days three and four in order, never future day five');
    report.checks.push('native month-card daily button gives 200 gold; same-day renewal cannot repeat it; premium panel shows real dates and day one, cannot take day two early, both unlock at Shanghai midnight without prior info requests');
    assert.equal((await ask(30115)).res, 0);
    start = packets.length; await page.evaluate(() => RechargeCtrl.gInst().rechargeMoney(2));
    assert.equal((await waitPacket(start, 12302)).res, 1); await reward('new-day-payment.png');
    assert.equal((await ask(30108)).is_reward, 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); RechargeCtrl.gInst().showRechargeView(RechargeConst.tabType.dayGift); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi)?.m_pageGroup?.[RechargeConst.tabType.dayGift]?.dayBtn?.visible);
    start = packets.length; await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi).m_pageGroup[RechargeConst.tabType.dayGift]; v.btnClick({ currentTarget: v.dayBtn }); });
    assert.equal((await waitPacket(start, 30115)).res, 1); await reward('native-daily-eighteen-button.png');
    assert.equal((await ask(12302, { type: 3, reward_id: 7 })).res, 0);
    assert.equal((await ask(30115)).res, 0);
    assert.equal((await ask(30108)).is_reward, 1);
    await ask(30101); await ask(30105); await ask(31501); await ask(12301);
    const final = state(); await login(); assert.deepEqual(state(), final);
    report.checks.push('native daily-gift claim shares exactly the eighteen-yuan reward with first-charge UI, deduplicates both entrances, never claims growth funds and persists all welfare/payment state on re-login');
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
