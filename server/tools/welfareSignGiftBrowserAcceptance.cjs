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
  const stamp = Date.now(), output = path.join(root, 'welfare-sign-gift-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const report = { origin: 'http://127.0.0.1:19000', account: 'welfare_sign_gift_' + stamp, checks: [], errors: [], failedRequests: [] };
  const db = new Db(dbFile); try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '领奖' + String(stamp).slice(-6), lev: 180, career: 0, sex: 1, realm: 0, gold: 0 });
    report.rid = row.rid; const player = new Player(repo, row);
    player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '6': 1 } });
    player.set('activity', { consume: { total: 100, claimed: [] } }); addItem(player, 1002, 1); player.set('welfare', { lastSignDay: '2026-10-20', accDays: 2, contDays: 0, cycleKey: '2026-10', dailyKey: '2026-10-21' }); player.flush(true);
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
  async function clickSign() {
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
    await tab(0);
    await page.waitForFunction(() => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[0];
      const info = WelfareCtrl.gInst().getCurlModel().scmd30101Data;
      if (!info) return false;
      const day = info.acc_days + 1;
      return v?.shopList && Array.from({ length: v.shopList.numChildren }, (_, i) => v.shopList.getChildAt(i)).some(r => r.m_itemSlot?.some(item => item.info?.day === day));
    });
    const start = packets.length;
    await page.evaluate(() => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[0];
      const day = WelfareCtrl.gInst().getCurlModel().scmd30101Data.acc_days + 1;
      for (let i = 0; i < v.shopList.numChildren; i++) {
        const item = v.shopList.getChildAt(i).m_itemSlot?.find(item => item.info?.day === day);
        if (item) { item.btnClick({ currentTarget: item.group }); return; }
      }
      throw Error('Current sign cell is not rendered');
    });
    assert.equal((await waitPacket(start, 30102)).res, 1);
  }
  async function clickGift(tabIndex, giftId) {
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
    await tab(tabIndex);
    await page.waitForFunction(({ tabIndex, giftId }) => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[tabIndex];
      return v?.listCollection?.source?.some(row => row.gift_id === giftId);
    }, { tabIndex, giftId });
    await page.evaluate(({ tabIndex, giftId }) => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[tabIndex];
      v.content.viewport.scrollV = Math.max(0, v.listCollection.source.findIndex(row => row.gift_id === giftId) * 130);
    }, { tabIndex, giftId });
    await page.waitForFunction(({ tabIndex, giftId }) => {
      const list = ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[tabIndex]?.shopList;
      return list && Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).some(row => row.data?.gift_id === giftId && row.buyBtn?.touchEnabled);
    }, { tabIndex, giftId });
    const start = packets.length;
    await page.evaluate(({ tabIndex, giftId }) => {
      const list = ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[tabIndex].shopList;
      Array.from({ length: list.numChildren }, (_, i) => list.getChildAt(i)).find(row => row.data?.gift_id === giftId).btnClick();
    }, { tabIndex, giftId });
    assert.equal((await waitPacket(start, 12302)).res, 1);
    assert.equal((await waitPacket(start, 30109)).gift_id, giftId);
  }
  try {
    await login(); await setClock('2026-10-23 12:00:00');
    if (process.env.CHECK_MONTH_CARD === '1') {
      await tab(1);
      for (let i = 0; i < 4; i++) {
        const begin = packets.length; await page.evaluate(() => RechargeCtrl.gInst().rechargeMoney(1));
        assert.equal((await waitPacket(begin, 12302)).res, 1); await reward('card-progress-' + i + '.png');
      }
      await page.waitForFunction(() => { const model = WelfareCtrl.gInst().getCurlModel(); return model.getMonthCardDataById(103001)?.charge === 24; });
      await snap('month-card-progress-24.png');
      const begin = packets.length; await page.evaluate(() => RechargeCtrl.gInst().rechargeMoney(1));
      assert.equal((await waitPacket(begin, 12302)).res, 1); await reward('card-threshold-payment.png');
      await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[1]; const model = WelfareCtrl.gInst().getCurlModel(); const index = model.getMonthCardList().findIndex(c => c.month_id === 103001) + 1; return model.getMonthCardDataById(103001)?.charge === 30 && v?.['getBtn' + index]?.visible && v['getBtn' + index].label === '领取'; });
      await snap('month-card-thirty-activated.png');
      const beforeCard = state(), claimStart = packets.length;
      await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[1]; const index = WelfareCtrl.gInst().getCurlModel().getMonthCardList().findIndex(c => c.month_id === 103001) + 1; v.btnClick({ currentTarget: v['getBtn' + index] }); });
      assert.equal((await waitPacket(claimStart, 30107)).res, 1); await reward('ordinary-card-daily-120.png');
      assert.equal((state().wallet.res['-3'] || 0) - (beforeCard.wallet.res['-3'] || 0), 120);
      const highStart = packets.length; await page.evaluate(() => RechargeCtrl.gInst().rechargeMoney(3));
      assert.equal((await waitPacket(highStart, 12302)).res, 1); await reward('card-ninety-eight-payment.png');
      await ask(30105);
      const cards = state().welfare.cards;
      assert.equal(cards.find(c => c.cardId === 103002).buyTimes, 1);
      assert.equal(cards.find(c => c.cardId === 103001).expire, beforeCard.welfare.cards.find(c => c.cardId === 103001).expire);
      assert.equal((await ask(30107, { card_id: 103001 })).res, 0);
      await snap('both-ordinary-cards-active.png');
      report.checks.push('Real six-yuan payment buttons accumulate 24/30, the fifth activates the 120-gold daily card; an actual 68-yuan button reaches cumulative 98 and opens the supreme card without extending the first card or reopening its claimed daily reward');
    }
    let before = state(); await clickSign(); await reward('sign-cumulative-day-three.png');
    assert.equal((state().wallet.res?.["-3"] || 0) - (before.wallet.res?.["-3"] || 0), 200);
    let info = await ask(30101); assert.equal(info.acc_days, 3); assert.equal(info.cont_days, 1);
    assert.equal((await ask(30102)).res, 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); RechargeCtrl.gInst().showRechargeView(RechargeConst.tabType.dayGift); });
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi)?.m_pageGroup?.[RechargeConst.tabType.dayGift]; return v?.cp1?.text === '现价：18' && v.qkBtn.enabled; });
    await snap('daily-bundle-before.png'); before = state();
    let start = packets.length;
    await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.rechargeHallUi).m_pageGroup[RechargeConst.tabType.dayGift]; v.btnClick({ currentTarget: v.qkBtn }); });
    assert.equal((await waitPacket(start, 12302)).res, 1); await reward('daily-bundle-awards.png');
    assert.equal(state().recharge.total_yuan - (before.recharge.total_yuan || 0), 18);
    assert.equal((state().wallet.res?.["-3"] || 0) - (before.wallet.res?.["-3"] || 0), 380);
    assert.deepEqual(state().welfare.giftBought, { '11': 1, '12': 1, '13': 1 });
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
    await tab(0);
    await page.waitForFunction(() => WelfareCtrl.gInst().getCurlModel().scmd30101Data?.is_crg_award === 0);
    await page.waitForFunction(() => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[0];
      const day = WelfareCtrl.gInst().getCurlModel().scmd30101Data.acc_days;
      return v?.shopList && Array.from({ length: v.shopList.numChildren }, (_, i) => v.shopList.getChildAt(i)).some(r => r.m_itemSlot?.some(item => item.info?.day === day));
    });
    const bonusBefore = state(), bonusStart = packets.length;
    await page.evaluate(() => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[0];
      const day = WelfareCtrl.gInst().getCurlModel().scmd30101Data.acc_days;
      for (let i = 0; i < v.shopList.numChildren; i++) {
        const item = v.shopList.getChildAt(i).m_itemSlot?.find(item => item.info?.day === day);
        if (item) { item.btnClick({ currentTarget: item.group }); return; }
      }
      throw Error('Current signed bonus cell not rendered');
    });
    assert.equal((await waitPacket(bonusStart, 30104)).res, 1); await reward('native-sign-paid-extra-copy.png');
    assert.equal((state().wallet.res['-3'] || 0) - (bonusBefore.wallet.res['-3'] || 0), 200);
    assert.deepEqual(state().activity, bonusBefore.activity);
    const bonusAfter = state(); assert.equal((await ask(30104)).res, 0); assert.deepEqual(state(), bonusAfter);
    const paid = state(); assert.equal((await ask(12302, { type: 0, reward_id: 16 })).res, 0); assert.deepEqual(state(), paid);
    report.checks.push('Native cumulative day-three sign gives 200 gold after a broken streak; real all-purchase button charges 18 yuan and delivers three rows atomically; duplicate payment changes nothing');
    before = state(); await clickGift(2, 3505); await reward('weekly-alternate-3505.png');
    assert.equal(count(state(), 2000158) - count(before, 2000158), 1); assert.equal(state().welfare.giftBought['21'], undefined);
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi)?.m_pageGroup?.[2]; return v?.timeLab?.text?.includes('剩余时间') && !v.timeLab.text.includes('已结束'); });
    await snap('weekly-countdown.png');
    before = state(); await clickGift(3, 10003); await reward('monthly-exact-10003.png');
    assert.equal(state().recharge.total_yuan - before.recharge.total_yuan, 198);
    for (let i = 0; i < 2; i++) {
      assert.equal((await ask(12302, { type: 0, reward_id: 3505 })).res, 1); await reward('weekly-cap-' + i + '.png');
      assert.equal((await ask(12302, { type: 0, reward_id: 10003 })).res, 1); await reward('monthly-cap-' + i + '.png');
    }
    const caps = state();
    assert.equal((await ask(12302, { type: 0, reward_id: 3505 })).res, 0); assert.equal((await ask(12302, { type: 0, reward_id: 10003 })).res, 0);
    assert.deepEqual(state(), caps);
    report.checks.push('Real weekly 3505 gives unique 2000158 instead of same-price 21; monthly 10003 charges 198; both enforce three purchases and countdown displays a future endpoint');
    for (let day = 24; day <= 29; day++) {
      await setClock('2026-10-' + day + ' 12:00:00'); await clickSign(); await reward('sign-' + day + '.png');
      if (day === 25 || day === 29) {
        await page.waitForFunction(expected => WelfareCtrl.gInst().getCurlModel().scmd30101Data.cont_days === expected, day === 25 ? 3 : 7);
        before = state(); start = packets.length;
        await page.evaluate(index => { const v = ViewMgr.gInst().getViewByName(ViewConst.welfareUi).m_pageGroup[0]; v.btnClick({ currentTarget: v['boxGroup' + index] }); }, day === 25 ? 1 : 2);
        assert.equal((await waitPacket(start, 30103)).res, 1); await reward('milestone-' + (day === 25 ? 3 : 7) + '.png');
        assert.equal((state().wallet.res?.["-2"] || 0) - (before.wallet.res?.["-2"] || 0), day === 25 ? 1000000 : 2000000);
      }
    }
    assert.equal((await ask(30101)).cont_days, 7); assert.deepEqual(state().welfare.contAwardGot, [3, 7]);
    assert.equal((await ask(12302, { type: 0, reward_id: 3505 })).res, 1); await reward('weekly-new-period.png');
    assert.equal(state().welfare.giftBought['3505'], 1); assert.equal((await ask(12302, { type: 0, reward_id: 10003 })).res, 0);
    await setClock('2026-11-01 12:00:00'); assert.equal((await ask(30101)).acc_days, 0);
    await clickSign(); await reward('sign-new-month-day-one.png'); assert.equal((await ask(30101)).acc_days, 1);
    assert.equal((await ask(12302, { type: 0, reward_id: 10003 })).res, 1); await reward('monthly-new-period.png');
    assert.equal(state().welfare.giftBought['10003'], 1);
    report.checks.push('Native day-three and day-seven chests give current-cycle one/two million coins; new weekly/monthly periods reset matching purchase caps and next-month sign starts at day one');
    await ask(30101); await ask(30105); await ask(30108); await ask(31501); await ask(12301);
    const final = state(); await login(); assert.deepEqual(state(), final);
    const envelopes = packets.filter(p => p.cmd === 19229);
    assert.ok(envelopes.length >= 1);
    assert.ok(envelopes.every(p => p.data.status === 2 && p.data.is_show === 0));
    await page.waitForFunction(() => !!CityCtrl.gInst()._hbData);
    // Initial role-data updates can queue several requests before the first
    // response arrives. Drain that finite burst, then measure steady state.
    await page.waitForTimeout(700);
    const envelopeCount = packets.filter(p => p.cmd === 19229).length;
    await page.waitForTimeout(1200);
    assert.equal(packets.filter(p => p.cmd === 19229).length, envelopeCount);
    report.checks.push('Native signed day-three cell grants exactly one extra 200-gold copy after payment, never changes cumulative charge-day reward state; expired red-envelope snapshot stops per-frame requests');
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
