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
  const stamp = Date.now(), output = path.join(root, 'online-gift-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const report = { origin: 'http://127.0.0.1:19000', account: 'online_gift_native_' + stamp, checks: [], errors: [], failedRequests: [] };
  const db = new Db(dbFile); try {
    const repo = new Repo(db), account = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const row = repo.createRole({ accountId: account.id, zoneId: 1, name: '领奖' + String(stamp).slice(-6), lev: 180, career: 0, sex: 1, realm: 0, gold: 0 });
    report.rid = row.rid; const player = new Player(repo, row);
    player.set('hero', { heroes: [createHero(105010, 1, 100, 5)], next_id: 2, max_num: 100, buy_count: 0 });
    player.set('formation', { pos: { '6': 1 } });
    player.set('activity', { consume: { total: 100, claimed: [] } }); addItem(player, 1002, 1); player.flush(true);
  } finally { db.close(); }
  const state = () => { const db = new Db(dbFile); try { const repo = new Repo(db);
    return Object.fromEntries(['activity', 'wallet', 'bag', 'recharge', 'welfare', 'olGift'].map(k => [k, repo.loadModule(report.rid, k, {})]));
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
  async function openGifts() {
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); CGCtrl.gInst().openCGUi(); });
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.cGUi); return v?.awardList?.numChildren > 0 && v?.timeLab?.text; });
  }
  async function clickOnline(id) {
    await page.waitForFunction(id => {
      const model = CGCtrl.gInst().getCurlModel(), d = model.scmd_30110Data;
      const need = model.getCGLs().filter(row => row.id <= id).reduce((total, row) => total + row.ol_time, 0);
      return d && NetMgr.gInst().getTime() - d.login_time + d.online_time >= need;
    }, id);
    await page.waitForFunction(id => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.cGUi);
      return v?.awardList && Array.from({ length: v.awardList.numChildren }, (_, i) => v.awardList.getChildAt(i)).some(r => r.itemSlots?.some(item => item.info?.id === id));
    }, id);
    const start = packets.length;
    await page.evaluate(id => {
      const v = ViewMgr.gInst().getViewByName(ViewConst.cGUi);
      for (let i = 0; i < v.awardList.numChildren; i++) {
        const slot = v.awardList.getChildAt(i).itemSlots?.find(slot => slot.info?.id === id);
        if (slot) { slot.btnClick({ currentTarget: slot.group }); return; }
      }
      throw Error('Online reward cell not rendered');
    }, id);
    assert.equal((await waitPacket(start, 30111)).res, 1);
  }
  try {
    await login();
    let info = await ask(30110); assert.equal(info.ol_gift_id, 100001);
    for (const id of [0, 999999, 100001]) assert.equal((await ask(30111, { ol_gift_id: id })).res, 0);
    await openGifts();
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.cGUi)?.timeLab?.text !== '00:00:00');
    await snap('online-initial-countdown.png');
    const firstCount = packets.filter(p => p.cmd === 30110).length;
    await page.waitForTimeout(1200); assert.ok(packets.filter(p => p.cmd === 30110).length - firstCount <= 1);
    const anchor = await ask(10012);
    const at = seconds => new Date((Number(anchor.now) + seconds + 8 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');
    await setClock(at(65)); await ask(30110);
    await page.waitForFunction(() => { const d = CGCtrl.gInst().getCurlModel().scmd_30110Data; return d && NetMgr.gInst().getTime() - d.login_time + d.online_time >= 60; });
    const before = state(); await clickOnline(100001); await reward('online-first-fifty-gold.png');
    assert.equal((state().wallet.res['-3'] || 0) - (before.wallet.res['-3'] || 0), 50);
    assert.equal((await ask(30111, { ol_gift_id: 100001 })).res, 0);
    assert.equal((await ask(30111, { ol_gift_id: 100002 })).res, 0);
    await setClock(at(125)); await ask(30110);
    await page.waitForFunction(() => { const d = CGCtrl.gInst().getCurlModel().scmd_30110Data; return NetMgr.gInst().getTime() - d.login_time + d.online_time >= 120; });
    const beforeCoin = state(); await clickOnline(100002); await reward('online-second-fifty-thousand-coin.png');
    assert.equal((state().wallet.res['-2'] || 0) - (beforeCoin.wallet.res['-2'] || 0), 50000);
    await setClock(at(20000)); await ask(30110);
    await page.waitForFunction(() => { const d = CGCtrl.gInst().getCurlModel().scmd_30110Data; return NetMgr.gInst().getTime() - d.login_time + d.online_time >= 14120; });
    for (let id = 100003; id <= 100012; id++) {
      await openGifts();
      await page.evaluate(id => { const v = ViewMgr.gInst().getViewByName(ViewConst.cGUi); v.awardScroll.viewport.scrollV = Math.floor((id - 100001) / 4) * 150; }, id);
      await clickOnline(id); await reward('online-reward-' + id + '.png');
    }
    info = await ask(30110); assert.equal(info.reward_id_list.length, 12);
    assert.equal(count(state(), 1001010), 1); assert.equal(count(state(), 1001020), 1); assert.equal(count(state(), 1000080), 5);
    const complete = state(); assert.equal((await ask(30111, { ol_gift_id: 100012 })).res, 0); assert.deepEqual(state(), complete);
    await page.waitForFunction(() => CGCtrl.gInst().getCurlModel().getGetAllStatus());
    assert.ok(!await page.evaluate(() => ViewMgr.gInst().viewIsVisible(ViewConst.cGUi)));
    await ask(30101); await ask(30105); await ask(30108); await ask(31501); await ask(12301);
    const final = state(); await login(); assert.deepEqual(state(), final);
    await page.waitForFunction(() => !!CityCtrl.gInst()._hbData);
    await page.waitForTimeout(700); const countHB = packets.filter(p => p.cmd === 19229).length;
    await page.waitForTimeout(1200); assert.equal(packets.filter(p => p.cmd === 19229).length, countHB);
    report.checks.push('Native online reward grid shows a running countdown without request storm; exact first 50 gold and second 50000 coin require cumulative 60/120 seconds; unknown/early/duplicate IDs fail');
    report.checks.push('All twelve real grid buttons claim once, actual 1001010/1001020/1000080 rewards arrive, completed window closes, rewards and markers survive login; expired envelope polling stabilizes after initial response burst');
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
