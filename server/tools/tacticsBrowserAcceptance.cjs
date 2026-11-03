// Disposable tactics gameplay and true same-database restart.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');

async function main() {
  const rt=settings(), cold=process.argv.includes('--cold');
  assert.equal(rt.origin,'http://127.0.0.1:20710'); assert.equal(process.env.WS_PORT,'20711');
  assert.ok(rt.dbFile.split(path.sep).includes('tactics-gameplay'));
  const fixtureFile=path.join(rt.outputRoot,'fixture.json'), saved=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):undefined;
  const { WsClient } = await import('../src/net/wsClient.ts');
  const { encodeFrame, decode, ByteReader } = await import('../src/net/codec.ts');
  const { Db } = await import('../src/db/db.ts');
  const { Repo } = await import('../src/db/repo.ts');
  const { createHero } = await import('../src/game/modules/hero.ts');
  const send = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/send.json')));
  const recv = JSON.parse(await fs.readFile(path.resolve(__dirname, '../data/protocol/recv.json')));
  const stamp = Date.now(), account = saved?.account ?? `tactics_native_${stamp}`, origin = rt.origin;
  const output = path.join(rt.outputRoot, `tactics-browser-${stamp}`);
  await fs.mkdir(output, { recursive: true });
  const report = { account, origin, errors: [], failedRequests: [], checks: [] };
  const packets = [];
  const watch = frame => {
    const cmd = frame.readUInt16LE(4);
    if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(frame.subarray(6))) });
  };
  const waitPacket = async (start, cmd) => {
    for (let i = 0; i < 200; i++) {
      const found = packets.slice(start).find(p => p.cmd === cmd); if (found) return found.data;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error(`Missing response ${cmd}`);
  };
  const client = new WsClient({ url: 'ws://127.0.0.1:20711' }); client.on('message', watch);
  const ask = async (cmd, data = {}) => { const start = packets.length; client.sendBinary(encodeFrame(cmd, send[cmd], data, { fillDefaults: true })); return waitPacket(start, cmd); };
  let rid=saved?.rid;
  if(!cold) {
  try {
    await client.connect(); await ask(10012); await ask(10000, { account, pf: 'release', zoneid: 1 });
    const created = await ask(10004, { realm: 0, career: 0, sex: 1, name: `战${String(stamp).slice(-6)}`, reg_pf: 'release', zone_id: 1 });
    assert.equal(created.code, 1); rid = Number(created.id);
  } finally { client.close(); }
  const db = new Db(rt.dbFile);
  try {
    const repo = new Repo(db);
    assert.equal(repo.getRole(rid).account_id, repo.findOrCreateAccount({ account, zoneId: 1 }).id);
    repo.updateRoleFields(rid, { lev: 160 });
    const heroes = [createHero(105060, 1, 100, 10), createHero(105070, 2, 100, 10)]; heroes[0].wake_lev = 1;
    repo.saveModule(rid, 'hero', { heroes, next_id: 3, max_num: 100, buy_count: 0 });
    repo.saveModule(rid, 'formation', { pos: { '1': 1, '2': 2 } });
    repo.saveModule(rid, 'bag', { next_id: 1001, items: [{ id: 1000, base_id: 8000900, num: 1000, bind: 1 }] });
    repo.saveModule(rid, 'wallet', { res: { '-3': 5000 } });
    repo.saveModule(rid, 'tactics', { activated: { '8000101': 1, '8000102': 1, '8000103': 1 }, activeByColor: { '4': 3 }, wear: {}, bookTaken: {} });
  } finally { db.close(); }
  }
  const state=()=>{const db=new Db(rt.dbFile);try{const repo=new Repo(db);return Object.fromEntries(['hero','tactics','wallet','bag'].map(key=>[key,repo.loadModule(rid,key,undefined)]));}finally{db.close();}};
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.on('websocket', ws => ws.on('framereceived', frame => { if (typeof frame.payload !== 'string') watch(Buffer.from(frame.payload)); }));
    page.on('pageerror', e => report.errors.push(e.stack || e.message));
    page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    const nativeAsk = async (cmd, data = {}) => { const start = packets.length; await page.evaluate(({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data }); return waitPacket(start, cmd); };
    const login = async () => {
      packets.length = 0; await page.goto(origin + '/index.html');
      await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
      await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
      await page.evaluate(() => LoginCtrl.gInst().connectServer());
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
      await nativeAsk(20000);
    };
    const hero = id => page.evaluate(id => { const h = HeroCtrl.gInst().getHeroDataByHeroId(id); return { id: h.id, slots: h.tac_list.map(s => ({ pos: s.pos, base_id: s.base_id })), fc: Number(h.fc?.dataNum ?? h.fc ?? 0) }; }, id);
    const gold = async () => {
      const value = await page.evaluate(() => { const v = RoleCtrl.gInst().getRoleInfo().gold; return Number(v?.dataNum ?? v); });
      assert.ok(Number.isFinite(value), 'native role gold must be a finite number'); return value;
    };
    const waitSlots = (id, expected) => page.waitForFunction(({ id, expected }) => {
      const slots = HeroCtrl.gInst().getHeroDataByHeroId(id)?.tac_list;
      return slots && JSON.stringify(slots.map(s => ({ pos: s.pos, base_id: s.base_id })).sort((a, b) => a.pos - b.pos)) === JSON.stringify(expected);
    }, { id, expected });
    const waitGold = expected => page.waitForFunction(expected => { const v = RoleCtrl.gInst().getRoleInfo().gold; return Number(v?.dataNum ?? v) === expected; }, expected);
    const waitMain = async () => {
      const reply = await nativeAsk(12701);
      await page.waitForFunction(reply => {
        const v=ViewMgr.gInst().getViewByName(ViewConst.tacMainUi),c=TacticsCtrl.gInst();
        const expected=reply.tactics_list.filter(t=>c.gTacCfg2(t.base_id)?.color===4);
        return v?.listC?.source?.length===expected.length && v.cp12.numChildren>0 &&
          v.cp10.text==='已激活：'+expected.filter(t=>t.status===1).length+'/'+expected.length &&
          expected.every(t=>v.listC.source.some(r=>r.base_id===t.base_id&&r.status===t.status));
      }, reply);
      await page.waitForFunction(() => {
        const v=ViewMgr.gInst().getViewByName(ViewConst.tacMainUi);
        const ready=slot=>{
          const icon=slot?.m_itemView?.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg');
          return icon?.visible && icon.texture?.textureWidth>0 && icon.texture?.textureHeight>0;
        };
        const rows=Array.from({length:v?.cp12?.numChildren??0},(_,i)=>v.cp12.getChildAt(i)).filter(r=>r.data?.item_data);
        return rows.length>0 && rows.every(r=>ready(r.itemSlot)) && ready(v.itemSlot);
      });
      await page.waitForTimeout(800);
    };
    await login();
    report.before = { heroes: await Promise.all([hero(1), hero(2)]), gold: await gold() };
    await page.evaluate(() => TacticsCtrl.gInst().opMain());
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.tacMainUi));
    if(cold) {
      assert.deepEqual(state(),saved.state); assert.deepEqual({heroes:await Promise.all([hero(1),hero(2)]),gold:await gold()},saved.after);
      assert.equal((await nativeAsk(12708)).book_list.find(b=>b.base_id===1).status,2); assert.equal((await nativeAsk(12709,{base_id:1})).res,0);
      assert.equal((await nativeAsk(12701)).tactics_list.filter(t=>t.status===1).length,4);
      assert.equal((await nativeAsk(12703,{hero_id:1,pos:2})).res,0);
      await waitMain();await page.screenshot({path:path.join(output,'actual-cold-tactics-main.png')});
      assert.deepEqual(state(),saved.state);report.checks.push('Actual server stop and same-database restart retain exact tactics activation, unlocked slots, removals, handbook, wallet and physical inventory without duplicate charges or grants');
    } else {
    const initial = await nativeAsk(12701); assert.equal(initial.tactics_list.filter(t => t.status === 1).length, 3);
    const red = initial.progress_list.find(p => p.color === 5); assert.equal(red.progress, 2); assert.equal(red.target, 1);
    await waitMain();await page.screenshot({ path: path.join(output, 'tactics-main.png') });
    const stones = await page.evaluate(() => PropsCtrl.gInst().findGoodsNum(8000900));
    assert.equal((await nativeAsk(12702, { color: 5 })).res, 1);
    await page.waitForFunction(before => PropsCtrl.gInst().findGoodsNum(8000900) === before - 30, stones);
    const beforeUnlock = await gold();
    assert.equal((await nativeAsk(12703, { hero_id: 1, pos: 2 })).res, 1);
    assert.equal((await nativeAsk(12703, { hero_id: 1, pos: 3 })).res, 1);
    await waitSlots(1, [{ pos: 2, base_id: 0 }, { pos: 3, base_id: 0 }]);
    await waitGold(beforeUnlock - 1500); assert.equal(await gold(), beforeUnlock - 1500);
    assert.deepEqual((await hero(1)).slots, [{ pos: 2, base_id: 0 }, { pos: 3, base_id: 0 }]);
    assert.equal((await nativeAsk(12703, { hero_id: 1, pos: 2 })).res, 0); assert.equal(await gold(), beforeUnlock - 1500);
    report.checks.push('native main lists tactics, star progress permits activation, slots cost configured gold once');
    const list = await nativeAsk(12704, { hero_id: 1 }); assert.equal(list.list.find(t => t.base_id === 8000102).is_suit, 0);
    assert.equal((await nativeAsk(12705, { hero_id: 1, pos: 1, base_id: 8000102 })).res, 0);
    assert.equal((await nativeAsk(12705, { hero_id: 1, pos: 2, base_id: 8000101 })).res, 1);
    await waitSlots(1, [{ pos: 2, base_id: 8000101 }, { pos: 3, base_id: 0 }]);
    await page.evaluate(() => { const c = TacticsCtrl.gInst(); c.closeView(ViewConst.tacMainUi); c.opChange(2, 1); });
    await page.waitForFunction(() => TacticsCtrl.gInst()._wearList2?.some(t => t.base_id === 8000101));
    await page.screenshot({ path: path.join(output, 'tactics-transfer-list.png') });
    assert.equal((await nativeAsk(12706, { src_hero_id: 1, src_pos: 2, tar_hero_id: 2, tar_pos: 1 })).res, 1);
    await waitSlots(1, [{ pos: 2, base_id: 0 }, { pos: 3, base_id: 0 }]);
    await waitSlots(2, [{ pos: 1, base_id: 8000101 }]);
    assert.ok((await hero(1)).slots.some(s => s.pos === 2 && s.base_id === 0));
    assert.ok((await hero(2)).slots.some(s => s.pos === 1 && s.base_id === 8000101));
    assert.equal((await nativeAsk(12707, { hero_id: 2, pos: 1 })).res, 1);
    await waitSlots(2, [{ pos: 1, base_id: 0 }]);
    report.checks.push('native slots update on wear, suitability rejection, transfer and removal preserve unlocks');
    const beforeBook = packets.findLast(p => p.cmd === 12011).data.fc;
    assert.equal((await nativeAsk(12709, { base_id: 1 })).res, 1);
    const book = (await nativeAsk(12708)).book_list.find(b => b.base_id === 1); assert.equal(book.status, 2);
    assert.equal((await nativeAsk(12709, { base_id: 1 })).res, 0);
    await page.waitForFunction(before => { const v = RoleCtrl.gInst().getRoleInfo().fc; return Number(v?.dataNum ?? v) > before; }, Number(beforeBook));
    const afterBook = packets.findLast(p => p.cmd === 12011).data.fc; assert.ok(Number(afterBook) > Number(beforeBook));
    await page.evaluate(() => { const c = TacticsCtrl.gInst(); c.closeView(ViewConst.tacWearUi); c.opBook(); });
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.tacBookUi));
    await page.screenshot({ path: path.join(output, 'tactics-book.png') });
    report.after = { heroes: await Promise.all([hero(1), hero(2)]), gold: await gold() };
    await login(); assert.deepEqual({ heroes: await Promise.all([hero(1), hero(2)]), gold: await gold() }, report.after);
    assert.equal((await nativeAsk(12708)).book_list.find(b => b.base_id === 1).status, 2);
    assert.equal((await nativeAsk(12701)).tactics_list.filter(t => t.status === 1).length, 4);
    report.checks.push('book grants durable team FC once; activation slots removal and gold survive re-login');
    await nativeAsk(11102,{content:JSON.stringify({music:true,sound:true,rfScale:1})});
    await fs.writeFile(fixtureFile,JSON.stringify({account,rid,after:report.after,state:state()}));
    }
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); report.packetTail = packets.slice(-25); throw error; }
  finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks }, null, 2));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
