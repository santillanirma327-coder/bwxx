// Native inventory/cultivation verification; fixed isolated server and a disposable account only.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const { WsClient } = await import('../src/net/wsClient.ts');
  const { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const output = path.resolve(__dirname, '../data/runtime-verification', `artifact-browser-${Date.now()}`);
  await fs.mkdir(output, { recursive: true });
  const account = `artifact_native_${Date.now()}`; const id = 13020010;
  const packets = []; const client = new WsClient({ url: 'ws://127.0.0.1:19001' });
  client.on('message', frame => {
    const cmd = frame.readUInt16LE(4); if (!recv[cmd]) return;
    packets.push({ cmd, data: decode(recv[cmd], new ByteReader(frame.subarray(6))) });
  });
  async function ask(cmd, data = {}) {
    const start = packets.length; client.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true }));
    for (let i = 0; i < 100; i++) {
      const found = packets.slice(start).find(p => p.cmd === cmd); if (found) return found.data;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error(`No response for ${cmd}`);
  }
  try {
    await client.connect(); await ask(10012); await ask(10000, { account, pf: 'release', zoneid: 1 });
    const created = await ask(10004, { realm: 0, career: 0, sex: 1, name: `A${Date.now() % 1000000}`, reg_pf: 'release', zone_id: 1 });
    await ask(10006, { rid: created.id, time: Date.now(), ticket: '', currentpf: 'release' });
    for (const cmd of ['设等级 160', `获得物品 ${id} 8`, '获得物品 63 200', '获得物品 1000260 10', '获得物品 14030010 30', '获得非绑元宝 1000']) {
      await ask(10110, { cmd });
    }
  } finally { client.close(); }
  const report = { account, origin: 'http://127.0.0.1:19000', errors: [], failedRequests: [], checks: [] };
  const nativePackets = [];
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('websocket', ws => ws.on('framereceived', frame => {
      if (typeof frame.payload === 'string') return;
      const buffer = Buffer.from(frame.payload); if (buffer.length < 6) return;
      const cmd = buffer.readUInt16LE(4); if (!recv[cmd]) return;
      nativePackets.push({ cmd, data: decode(recv[cmd], new ByteReader(buffer.subarray(6))) });
    }));
    async function nativeAsk(cmd, data = {}) {
      const start = nativePackets.length; await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
      for (let i = 0; i < 100; i++) {
        const found = nativePackets.slice(start).find(p => p.cmd === cmd); if (found) return found.data;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw new Error(`Native response missing for ${cmd}`);
    }
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    async function login() {
      await page.goto(report.origin + '/index.html');
      await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
      await page.waitForFunction(id => !!BackpackCtrl.gInst().GetGodAnimalById(id), id);
    }
    async function snapshot() {
      return page.evaluate(id => {
        const bag = BackpackCtrl.gInst(); const props = PropsCtrl.gInst();
        return { types: { backpack: BackpackConst.storageTypeGroup.backpack, artifact: BackpackConst.storageTypeGroup.godAnimal },
          artifacts: bag.gGodData().filter(i => i.base_id === id).map(i => ({ id: i.id, quantity: i.quantity, lev: bag.getExattrVByK(i.exattr, 5), star: bag.getExattrVByK(i.exattr, 6) })),
          stones: RoleCtrl.gInst().getRoleInfo().knife_stone, souls: props.findGoodsNum(1000260) };
      }, id);
    }
    await login(); report.before = await snapshot();
    assert.deepEqual(report.before.types, { backpack: 2, artifact: 4 });
    assert.equal(report.before.artifacts.reduce((n, i) => n + i.quantity, 0), 8);
    assert.equal(report.before.stones, 200); assert.equal(report.before.souls, 10);
    await page.evaluate(id => NetMgr.gInst().sendMsg(31307, { id, pos: 1 }), id);
    await page.waitForFunction(id => GACtrl.gInst().getIdByPos(1) === id, id);
    await page.evaluate(id => GACtrl.gInst().send31303(id), id);
    await page.waitForFunction(id => BackpackCtrl.gInst().getExattrVByK(BackpackCtrl.gInst().GetGodAnimalById(id).exattr, 5) === 2, id);
    await page.evaluate(id => GACtrl.gInst().send31304(id), id);
    await page.waitForFunction(id => BackpackCtrl.gInst().getExattrVByK(BackpackCtrl.gInst().GetGodAnimalById(id).exattr, 6) === 1, id);
    await page.waitForFunction(() => RoleCtrl.gInst().getRoleInfo().knife_stone === 0 && PropsCtrl.gInst().findGoodsNum(1000260) === 0);
    report.after = await snapshot();
    assert.equal(report.after.artifacts.reduce((n, i) => n + i.quantity, 0), 7);
    report.checks.push('native warehouse/progress, equip, upgrade current-level cost, star-up payment and copy count');
    await page.evaluate(() => NetMgr.gInst().sendMsg(17055, { pieces_bid: 14030010, num: 1 }));
    await page.waitForFunction(() => !!BackpackCtrl.gInst().GetGodAnimalById(13030010) && PropsCtrl.gInst().findGoodsNum(14030010) === 0);
    report.checks.push('thirty purple fragments combine into a native artifact and disappear when exhausted');
    await page.evaluate(id => NetMgr.gInst().sendMsg(10110, { cmd: `获得物品 ${id} 1` }), id);
    await page.waitForFunction(id => BackpackCtrl.gInst().gGodData().filter(i => i.base_id === id).reduce((n, i) => n + i.quantity, 0) === 8, id);
    report.after = await snapshot();
    report.checks.push('new same-type reward increases post-cultivation copies without loss or duplication');
    report.nativeContribution = await page.evaluate(id => {
      const ctrl = GACtrl.gInst(); const bag = BackpackCtrl.gInst(); const item = bag.GetGodAnimalById(id);
      let contribution; const sendEvent = ctrl.sendEvent;
      ctrl.sendEvent = function(name, ...args) { if (name === GAConst.ADTN_EVT) contribution = args[0]; return sendEvent.call(this, name, ...args); };
      try { ctrl.showGAAdtnUi(); } finally { ctrl.sendEvent = sendEvent; }
      return { contribution, full: ctrl.getLvAttrLs(id, bag.getExattrVByK(item.exattr, 5), bag.getExattrVByK(item.exattr, 6), false, 0) };
    }, id);
    for (const attr of report.nativeContribution.full) {
      const shared = report.nativeContribution.contribution.find(a => a.key === attr.key);
      assert.equal(shared.value, Math.floor(.2 * attr.value / 6));
    }
    report.checks.push('native contribution panel matches aggregate twenty percent divided by six');
    await nativeAsk(10110, { cmd: '获得物品 13020020 1' });
    await page.waitForFunction(() => !!BackpackCtrl.gInst().GetGodAnimalById(13020020));
    report.handbookBefore = await nativeAsk(31302);
    assert.deepEqual(report.handbookBefore.handbook_list.map(r => r.handbood_id), [1,2,3,4,7,8,9,10,11,12,13,14,15,16,17,18]);
    assert.equal(report.handbookBefore.handbook_list.find(r => r.handbood_id === 1).status, 1);
    assert.equal((await nativeAsk(31308, { id: 1 })).res, 1);
    report.handbookAfter = await nativeAsk(31302);
    assert.equal(report.handbookAfter.handbook_list.find(r => r.handbood_id === 1).status, 2);
    assert.equal(await page.evaluate(() => GACtrl.gInst().getIdByPos(1)), id);
    report.checks.push('native handbook activates once using sparse configuration IDs and preserves formation');
    await page.screenshot({ path: path.join(output, 'star-up.png') });
    await login(); report.reloaded = await snapshot();
    assert.deepEqual(report.reloaded, report.after);
    await page.waitForFunction(id => GACtrl.gInst().getIdByPos(1) === id, id);
    assert.equal(await page.evaluate(() => GACtrl.gInst().getIdByPos(1)), id);
    report.checks.push('full reload retains artifact progress, copies, formation and materials');
    assert.equal((await nativeAsk(31302)).handbook_list.find(r => r.handbood_id === 1).status, 2);
    const rejected = await nativeAsk(31306, { id }); assert.equal(rejected.res, 0); assert.match(rejected.msg, /已上阵/);
    assert.deepEqual(await snapshot(), report.after);
    report.checks.push('equipped reset is rejected without consuming inventory or training');
    await page.evaluate(id => GACtrl.gInst().send31309(id), id);
    await page.waitForFunction(() => !GACtrl.gInst().getIdByPos(1));
    report.checks.push('native 31309 unequip preserves training progress before reset');
    await page.evaluate(id => GACtrl.gInst().send31306(id), id);
    await page.waitForFunction(id => {
      const bag = BackpackCtrl.gInst(); const relic = bag.GetGodAnimalById(id);
      return relic && bag.getExattrVByK(relic.exattr, 5) === 1 && bag.getExattrVByK(relic.exattr, 6) === 0 &&
        PropsCtrl.gInst().findGoodsNum(14020010) === 40 && RoleCtrl.gInst().getRoleInfo().knife_stone === 200 &&
        PropsCtrl.gInst().findGoodsNum(1000260) === 10 && !GACtrl.gInst().getIdByPos(1);
    }, id);
    report.reset = await snapshot();
    assert.equal(report.reset.artifacts.reduce((n, i) => n + i.quantity, 0), 7);
    const fragments = await page.evaluate(() => PropsCtrl.gInst().findGoodsNum(14020010));
    await login(); await page.waitForFunction(() => !!GACtrl.gInst().posLs);
    assert.deepEqual(await snapshot(), report.reset);
    assert.equal(await page.evaluate(() => PropsCtrl.gInst().findGoodsNum(14020010)), fragments);
    assert.equal((await nativeAsk(31302)).handbook_list.find(r => r.handbood_id === 1).status, 2);
    report.checks.push('native reset refunds exact materials and invested-copy fragments, clears formation, and survives reload');
    for (const cmd of ['获得物品 13040010 18', '获得物品 1000260 2150', '获得物品 13040080 7'])
      await nativeAsk(10110, { cmd });
    await page.waitForFunction(() => !!BackpackCtrl.gInst().GetGodAnimalById(13040010));
    for (let star = 1; star <= 3; star++) assert.equal((await nativeAsk(31304, { id: 13040010 })).lev, star);
    assert.equal((await nativeAsk(31310, { id: 13040010 })).res, 1);
    await page.waitForFunction(() => BackpackCtrl.gInst().getExattrVByK(BackpackCtrl.gInst().GetGodAnimalById(13040010).exattr, 13) === 1);
    for (let star = 4; star <= 7; star++) assert.equal((await nativeAsk(31304, { id: 13040010 })).lev, star);
    assert.equal((await nativeAsk(31304, { id: 13040010 })).res, 0);
    await page.waitForFunction(() => {
      const bag = BackpackCtrl.gInst(); const it = bag.GetGodAnimalById(13040010);
      return it && bag.getExattrVByK(it.exattr, 6) === 7 && PropsCtrl.gInst().findGoodsNum(13040080) === 0;
    });
    report.transformed = await page.evaluate(() => {
      const ctrl = GACtrl.gInst(); const bag = BackpackCtrl.gInst(); const it = bag.GetGodAnimalById(13040010);
      return { change: bag.getExattrVByK(it.exattr, 13), star: bag.getExattrVByK(it.exattr, 6),
        attrs: ctrl.getLvAttrLs(it.base_id, 1, 7, true, 0), copies: bag.gGodData().filter(i => i.base_id === it.base_id).reduce((n, i) => n + i.quantity, 0),
        souls: PropsCtrl.gInst().findGoodsNum(1000260), transformStones: PropsCtrl.gInst().findGoodsNum(13040080) };
    });
    assert.equal(report.transformed.change, 1); assert.equal(report.transformed.star, 7);
    assert.equal(report.transformed.copies, 1); assert.equal(report.transformed.souls, 10); assert.equal(report.transformed.transformStones, 0);
    const battleIds = [13040010,13020010,13020020,13030010,13030020,13040020];
    for (const bid of [13030020,13040020,13040030]) await nativeAsk(10110, { cmd: `获得物品 ${bid} 1` });
    for (let i = 0; i < battleIds.length; i++) assert.equal((await nativeAsk(31307, { id: battleIds[i], pos: i + 1 })).res, 1);
    const helper = await nativeAsk(31311, { pos: 1, id: 13040030 }); assert.equal(helper.res, 1); assert.equal(helper.id, 13040010);
    assert.equal((await nativeAsk(31312, { pos: 1, type: 1 })).res, 1);
    assert.equal((await nativeAsk(31311, { pos: 1, id: 13040030 })).res, 1);
    assert.equal((await nativeAsk(31312, { pos: 1, type: 2 })).res, 1);
    report.checks.push('native transformation, seven stars and both helper unequip buttons work with exact material consumption');
    await login(); await page.waitForFunction(() => GACtrl.gInst().getIdByPos(1) === 13040010);
    assert.equal(await page.evaluate(() => BackpackCtrl.gInst().getExattrVByK(BackpackCtrl.gInst().GetGodAnimalById(13040010).exattr, 13)), 1);
    assert.equal((await nativeAsk(31309, { id: 13040010 })).res, 1);
    assert.equal((await nativeAsk(31306, { id: 13040010 })).res, 1);
    await page.waitForFunction(() => PropsCtrl.gInst().findGoodsNum(14040010) === 1440 && PropsCtrl.gInst().findGoodsNum(13040080) === 7);
    assert.equal(await page.evaluate(() => PropsCtrl.gInst().findGoodsNum(1000260)), 2160);
    report.checks.push('transformed progress survives reload and reset returns all seven transformation stones and eighteen invested artifacts as fragments');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); throw error; }
  finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); console.log(JSON.stringify({ output, ...report })); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
