// Original rune shop controls, forged ineligible purchases, and same-database restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold'), authority = process.env.MINGZHAO_SCORE_AUTHORITY === '1';
  assert.equal(rt.origin, authority ? 'http://127.0.0.1:21120' : 'http://127.0.0.1:21110');
  assert.equal(process.env.WS_PORT, authority ? '21121' : '21111');
  assert.ok(rt.dbFile.split(path.sep).includes(authority ? 'mingzhao-score-authority' : 'shop-qualification'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { getMingzhaoSave } = await import('../src/game/services/mingzhaoState.ts');
  const { weekStartOf } = await import('../src/game/services/mingzhaoRules.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts');
  const { ByteReader, decode } = await import('../src/net/codec.ts');
  const stamp = Date.now(), output = path.join(rt.outputRoot, 'shop-browser-' + stamp), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db)); } finally { db.close(); } };
  const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : dbCall(repo => {
    const roles = (authority ? [0, 30000, -1] : [0, 30000]).map(score => {
      const account = 'shop_qualification_' + stamp + '_' + score, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '商城' + score, lev: 330, career: 0, sex: 1, realm: 0, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 160, 10)], next_id: 2, max_num: 100, buy_count: 0 });
      p.set('formation', { pos: { 1: 1 } });
      p.set('wallet', { res: { [RES_ATTR.nether_fruit]: 6000, [RES_ATTR.honour]: 50000 } });
      const s = getMingzhaoSave(p); s.weekStart = weekStartOf(Math.floor(stamp / 1000)); s.score = Math.max(0, score); p.markDirty('mingzhao');
      assert.ok(p.flush(true)); return { account, rid: p.rid, score, broken: score === -1 };
    }); return { roles };
  });
  const state = role => dbCall(repo => Object.fromEntries(['wallet', 'bag', 'shop'].map(k => [k, repo.loadModule(role.rid, k, null)])));
  const count = (s, id) => (s.bag?.items ?? []).filter(i => i.base_id === id).reduce((n, i) => n + i.num, 0);
  const report = { passed: false, cold, authority, checks: [], packets: [], errors: [], failedRequests: [] };
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'), 'utf8'));
  const browser = await chromium.launch({ headless: true }); let page;
  const wait = async (start, cmd) => {
    for (let i = 0; i < 400; i++) { const p = report.packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing response ' + cmd);
  };
  const ask = async (cmd, args = {}) => { const start = report.packets.length; await page.evaluate(([cmd, args]) => NetMgr.gInst().sendMsg(cmd, args), [cmd, args]); return wait(start, cmd); };
  const click = async confirm => {
    const point = await page.evaluate(confirm => {
      const button = confirm ? ViewMgr.gInst().getViewByName(ViewConst.shopBatchBuyUi).okBtn : __shopRow().priceGroup1;
      if (!button?.stage || !button.visible || !button.touchEnabled) throw Error('Shop control unavailable');
      const stage = button.stage, b = button.getTransformedBounds(stage), c = document.querySelector('canvas').getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2; let hit = stage.$hitTest(x, y);
      while (hit && hit !== button) hit = hit.parent; if (hit !== button) throw Error('Shop control obscured');
      return { x: c.left + x * c.width / stage.stageWidth, y: c.top + y * c.height / stage.stageHeight };
    }, confirm); await page.mouse.click(point.x, point.y);
  };
  try {
    for (const role of fixture.roles) {
      if (role.broken && !cold) continue;
      if (page) await page.close(); page = await browser.newPage({ viewport: { width: 900, height: 1100 } });
      page.on('pageerror', e => report.errors.push(e.stack || e.message));
      page.on('requestfailed', r => report.failedRequests.push(r.url()));
      page.on('response', r => { if (r.status() >= 400) report.failedRequests.push(r.url()); });
      page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, process.env.WS_PORT); ws.on('framereceived', f => {
        if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
        if ([10006,11150,12100,12101,17021].includes(cmd)) report.packets.push({ account: role.account, cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
      }); });
      await page.goto(rt.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
      await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
      const loginStart = report.packets.length; await page.evaluate(() => LoginCtrl.gInst().connectServer());
      if (role.broken) {
        const login = await wait(loginStart, 10006); assert.equal(login.code, 0); assert.match(login.msg, /冥沼积分存档异常/);
        const raw = dbCall(repo => repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?', role.rid, 'mingzhao').data);
        assert.equal(raw, role.badRaw); await page.waitForTimeout(1000);
        await page.screenshot({ path: path.join(output, 'cold-bad-score-login-refused.png') });
        report.checks.push('Actual stopped-server restart refuses malformed score before role binding and preserves original SQL bytes'); continue;
      }
      await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0, null, { timeout: 120000 });
      await page.waitForTimeout(1500);
      await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
      assert.equal((await ask(11150)).week_score, role.score);
      const goods = (await ask(12100, { type: 1701 })).goods;
      assert.equal(goods.find(g => g.id === 1701001).check_cond, 1);
      assert.equal(goods.find(g => g.id === 1701009).check_cond, role.score === 30000 ? 1 : 0);
      assert.equal(goods.find(g => g.id === 1701015).check_cond, 0);
      const rank = (await ask(12100, { type: 1001 })).goods;
      assert.equal(rank.find(g => g.id === 1001001).check_cond, 1); assert.equal(rank.find(g => g.id === 1001014).check_cond, 0);
      const before = state(role), start = report.packets.length;
      const blockedId = role.score === 0 ? 1701009 : 1701015;
      assert.equal((await ask(12101, { type: 1701, id: blockedId, num: 1, use_type: 0 })).today_buy_count, 0);
      assert.equal((await ask(12101, { type: 1001, id: 1001014, num: 1, use_type: 0 })).today_buy_count, 0);
      assert.deepEqual(state(role), before); assert.ok(!report.packets.slice(start).some(p => p.cmd === 17021));
      await page.evaluate(() => {
        globalThis.__findShop = (root, predicate) => { if (!root) return; if (predicate(root)) return root; for (let i = 0; i < (root.numChildren || 0); i++) { const found = __findShop(root.getChildAt(i), predicate); if (found) return found; } };
        globalThis.__shopRow = () => __findShop(ViewMgr.gInst().getViewByName(ViewConst.shopUi), v => v instanceof ShopListItem && v.info?.id === 1701009);
        ShopCtrl.gInst().openShopUi(ShopConst.tabType.symbol);
      });
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.shopUi)?.m_pageGroup?.[8]?.shopList3?.dataProvider?.length > 0);
      await page.evaluate(() => { const list = ViewMgr.gInst().getViewByName(ViewConst.shopUi).m_pageGroup[8].shopList3; list.scrollV = 2 * 220; });
      await page.waitForFunction(() => !!__shopRow()?.priceGroup1?.stage); await page.waitForTimeout(1200);
      report.ui ??= []; report.ui.push(await page.evaluate(() => ({ info: __shopRow().info, nowConds: SymbolCtrl.gInst().nowConds,
        touchEnabled: __shopRow().priceGroup1.touchEnabled, text: __shopRow().butCountLab.text,
        scoreLabel: ViewMgr.gInst().getViewByName(ViewConst.shopUi).m_pageGroup[8].cp1.text })));
      await page.screenshot({ path: path.join(output, `score-${role.score}-shop.png`) });
      assert.equal(await page.evaluate(() => __shopRow().priceGroup1.touchEnabled), role.score === 30000);
      if (role.score === 30000) {
        if (authority && !cold) {
          const original = dbCall(repo => repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?', role.rid, 'mingzhao').data);
          const corrupt = JSON.stringify({ ...JSON.parse(original), score: '30000' });
          dbCall(repo => repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?', corrupt, role.rid, 'mingzhao'));
          const unchanged = state(role); await click(false);
          await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.shopBatchBuyUi)?.shopData?.id === 1701009);
          await page.waitForTimeout(800); const rejected = report.packets.length; await click(true);
          assert.equal((await wait(rejected,12101)).total_buy_count,0); assert.deepEqual(state(role),unchanged);
          assert.ok(!report.packets.slice(rejected).some(p=>p.cmd===17021));
          assert.equal(dbCall(repo=>repo.db.get('SELECT data FROM role_module WHERE rid=? AND module=?',role.rid,'mingzhao').data),corrupt);
          assert.equal((await ask(12100,{type:1701})).goods.find(g=>g.id===1701009).check_cond,0);
          await page.waitForTimeout(800); await page.screenshot({path:path.join(output,'warm-stale-score-native-refused.png')});
          dbCall(repo=>repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',original,role.rid,'mingzhao'));
          await page.evaluate(()=>ViewMgr.gInst().closeView(ViewConst.shopBatchBuyUi));
          assert.equal((await ask(12100,{type:1701})).goods.find(g=>g.id===1701009).check_cond,1);
          await page.waitForFunction(()=>__shopRow()?.priceGroup1?.touchEnabled);
          report.checks.push('Stale native eligible row and confirmation cannot spend1500 fruit with malformed real SQL; exact evidence preserved; repair restores eligibility');
        }
        const current = state(role), oldCount = current.shop?.buy?.['1701009']?.total ?? 0;
        if (cold) assert.equal(oldCount, 1); else assert.equal(oldCount, 0);
        await click(false); await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.shopBatchBuyUi)?.shopData?.id === 1701009);
        await page.waitForTimeout(800); const purchaseStart = report.packets.length; await click(true);
        const bought = await wait(purchaseStart, 12101); assert.equal(bought.total_buy_count, oldCount + 1);
        const after = state(role); assert.equal(after.wallet.res[RES_ATTR.nether_fruit], current.wallet.res[RES_ATTR.nether_fruit] - 1500);
        const { GameData } = await import('../src/data/configLoader.ts'); const row = new GameData(path.join(__dirname, '../data/config')).record('shop_data', '1', 1701009);
        assert.equal(count(after, row.base_id) - count(current, row.base_id), row.num);
        await page.waitForTimeout(1800); await page.screenshot({ path: path.join(output, 'native-exact-purchase.png') });
      }
      report.checks.push(`${cold ? 'Cold' : 'Warm'} score${role.score}: native row state matches12100; forged score/rank purchases preserve SQL` +
        (role.score === 30000 ? '; native mouse purchase costs exact1500 fruit and grants original goods' : '; original30000-score button disabled'));
    }
    if (!cold) {
      if (authority) for (const role of fixture.roles.filter(r=>r.broken)) {
        role.badRaw=dbCall(repo=>{const save=repo.loadModule(role.rid,'mingzhao',null),raw=JSON.stringify({...save,score:'30000'});
          repo.db.run('UPDATE role_module SET data=? WHERE rid=? AND module=?',raw,role.rid,'mingzhao');return raw;});
      }
      await fs.writeFile(fixtureFile, JSON.stringify(fixture, null, 2));
    }
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); }
  console.log(JSON.stringify({ passed: true, cold, output, checks: report.checks }, null, 2));
}
main().catch(e => { console.error(e); process.exitCode = 1; });
