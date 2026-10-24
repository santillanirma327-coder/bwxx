// Native maze workflow against a fresh role in the isolated verification database.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

async function main() {
  const root = path.resolve(__dirname, '..');
  const origin = process.env.BROWSER_ORIGIN || 'http://127.0.0.1:19000';
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  const account = process.env.BROWSER_ACCOUNT || `maze_native_${Date.now()}`;
  const reenter = process.argv.includes('--reenter-only');
  const output = path.join(root, 'data/runtime-verification', account);
  await fs.mkdir(output, { recursive: true });
  if (!reenter) {
    const { Db } = await import('../src/db/db.ts');
    const { Repo } = await import('../src/db/repo.ts');
    const { Player } = await import('../src/game/player.ts');
    const { createHero } = await import('../src/game/modules/hero.ts');
    const db = new Db(path.join(root, 'data/runtime-verification/game.db'));
    try {
      const repo = new Repo(db);
      const ar = repo.findOrCreateAccount({ account, zoneId: 1 });
      assert.equal(repo.listRoles(ar.id, 1).length, 0, 'fixture account must be fresh');
      const row = repo.createRole({ accountId: ar.id, zoneId: 1, name: `秘境验收${Date.now() % 100000}`, career: 0, sex: 1, realm: 0, lev: 100, gold: 1000 });
      const player = new Player(repo, row);
      const heroes = [205040, 405030, 105020, 305030, 405060, 405020].map((id, i) => {
        const h = createHero(id, i + 1, 100, 10); h.stage = 5; return h;
      });
      player.set('hero', { heroes, next_id: 7, max_num: 100, buy_count: 0 });
      player.set('formation', { pos: Object.fromEntries(heroes.map(h => [h.id, h.id])) });
      player.flush(true);
    } finally { db.close(); }
  }
  const browser = await chromium.launch({ channel: 'msedge', headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  const report = { account, origin, reenter, errors: [], failedRequests: [], steps: [] };
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push(r.url()));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push(r.url()); });
  const shot = name => page.screenshot({ path: path.join(output, name + '.png') });
  async function enter() {
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.mouse.click(10, 10);
    await page.evaluate(() => {
      globalThis.__mazePackets = [];
      for (const cmd of [20201, 20202, 20204, 20205, 20208, 20210, 20211, 20212, 20213, 20214, 20215, 20216, 20217, 20219, 14010, 14012, 14002]) {
        NetMgr.gInst().addEventListener(String(cmd), e => __mazePackets.push({ cmd, data: structuredClone(e.netData) }), globalThis, false, 2147483647);
      }
      GlobalCtrl.gInst().curSpeedIndex = GlobalCtrl.gInst().maxSpeedIndex;
      MzCtrl.gInst().opMzUi();
    });
    await page.waitForFunction(() => !!MzCtrl.gInst().baseDt && !!MzCtrl.gInst().mapDtLs);
  }
  async function state() {
    await page.evaluate(() => { __mazePackets = []; MzCtrl.gInst().sd20201(); MzCtrl.gInst().sd20217(); });
    await page.waitForFunction(() => [20201, 20217].every(cmd => __mazePackets.some(p => p.cmd === cmd)));
    return page.evaluate(() => ({ base: __mazePackets.findLast(p => p.cmd === 20201).data,
      hp: __mazePackets.findLast(p => p.cmd === 20217).data }));
  }
  try {
    await page.goto(origin + '/index.html'); await enter();
    if (reenter) {
      assert.deepEqual(await state(), JSON.parse(await fs.readFile(path.join(output, 'settled.json'), 'utf8')));
    } else {
      for (let step = 0; step < 45; step++) {
        const next = await page.evaluate(() => {
          const m = MzCtrl.gInst();
          const priority = { 3: 0, 4: 0, 7: 1, 5: 2, 6: 3, 1: 4, 2: 5, 8: 6, 10: 7 };
          const cells = m.mapDtLs.filter(p => p.isOpr && m.cEvtDic[p.idx]?.evtSt === 0);
          cells.sort((a, b) => (priority[m.cEvtDic[a.idx].eType] ?? 8) - (priority[m.cEvtDic[b.idx].eType] ?? 8) || a.idx - b.idx);
          const p = cells[0];
          return p ? { index: p.idx, type: m.cEvtDic[p.idx].eType, layer: m.baseDt.layer } : null;
        });
        if (!next) break;
        report.steps.push(next); console.log(JSON.stringify({ begin: next }));
        await page.evaluate(({ index }) => {
          const m = MzCtrl.gInst(); m.gridIndex = index; m.isCanMv = true;
          __mazePackets = []; m.oprEvt(index);
        }, next);
        if ([3, 4].includes(next.type)) {
          await page.waitForFunction(index => !!MzCtrl.gInst().cPubHDic[index]?.length, next.index);
          await shot(`step-${step}-pub`);
          await page.evaluate(index => { const m = MzCtrl.gInst(); m.sd20202(MzConst.EEvtOp.lease, m.cPubHDic[index][0].heroDt.id); }, next.index);
          // The native event refresh automatically completes selected taverns.
          await page.waitForFunction(index => MzCtrl.gInst().cEvtDic[index].evtSt === 3, next.index);
        } else if ([5, 6].includes(next.type)) {
          await page.evaluate(() => MzCtrl.gInst().sd20202(MzConst.EEvtOp.use));
          await page.waitForFunction(index => MzCtrl.gInst().cEvtDic[index].evtSt === 1, next.index);
          await page.evaluate(() => MzCtrl.gInst().sd20215(1));
          await page.waitForFunction(index => MzCtrl.gInst().cEvtDic[index].evtSt === 3, next.index);
        } else if (next.type === 7) {
          await page.waitForFunction(() => __mazePackets.some(p => p.cmd === 20213));
          await page.evaluate(() => MzCtrl.gInst().sd20202(MzConst.EEvtOp.shop));
          await page.waitForFunction(index => MzCtrl.gInst().cEvtDic[index].evtSt === 1, next.index);
          await shot(`step-${step}-shop`);
          const buy = await page.evaluate(() => {
            const g = __mazePackets.findLast(p => p.cmd === 20213).data.goods_list.find(g => g.left_num > 0 && PropsCtrl.gInst().findGoodsNum(g.consume_id) >= g.consume_num);
            if (g) MzCtrl.gInst().sd20214(g.shop_id, 1); return !!g;
          });
          if (buy) await page.waitForFunction(() => __mazePackets.some(p => p.cmd === 20214 && p.data.res === 1));
          await page.evaluate(() => MzCtrl.gInst().sd20205());
          await page.waitForFunction(index => MzCtrl.gInst().cEvtDic[index].evtSt === 3, next.index);
        } else {
          await page.evaluate(() => MzCtrl.gInst().sd20202(MzConst.EEvtOp.fight));
          await page.waitForFunction(index => MzCtrl.gInst().cEvtDic[index].evtSt === 1, next.index);
          await page.evaluate(() => MzCtrl.gInst().opBtle());
          await page.waitForFunction(() => __mazePackets.some(p => p.cmd === 14012));
          // Save a native mixed team. Both requests use the production client methods.
          await page.evaluate(() => {
            const m = MzCtrl.gInst();
            const owned = Object.values(HeroCtrl.gInst().heroScmdDt).sort((a, b) => a.id - b.id);
            const rent = m.leaseLs.find(h => m.gHeroBl(h.id, h.role_id) !== 0);
            const g = rent ? [{ index: 6, hero_data: rent }] : [];
            m.sd20216(g);
            EmbattleCtrl.gInst().send14010(25, owned.slice(0, rent ? 5 : 6).map((h, i) => ({ pos: i + 1, id: h.id })), 14);
          });
          await page.waitForFunction(() => __mazePackets.some(p => p.cmd === 14002));
          const battle = await page.evaluate(() => __mazePackets.find(p => p.cmd === 14002).data);
          next.result = battle.result; next.rounds = battle.round_list.length;
          next.leasedInBattle = battle.role_list[0].hero_list.some(h => h.id >= 500000000);
          console.log(JSON.stringify({ receivedBattle: next }));
          await page.waitForFunction(() => EntityMgr.gInst().m_curRoundIndex > 0, null, { timeout: 45000 });
          await shot(`step-${step}-battle`);
          await page.waitForFunction(() => !EntityMgr.gInst().getIsFighting(), null, { timeout: Math.max(180000, next.rounds * 45000) });
          if (battle.result !== 1) { report.stoppedAtLoss = next; break; }
          await page.waitForFunction(index => [2, 3].includes(MzCtrl.gInst().cEvtDic[index].evtSt), next.index);
          await page.evaluate(index => {
            const m = MzCtrl.gInst(); m.gridIndex = index;
            if (m.cEvtDic[index].evtSt === 2) m.sd20212(m.cEvtDic[index].rmLs[0].index);
          }, next.index);
          await page.waitForFunction(index => MzCtrl.gInst().cEvtDic[index].evtSt === 3, next.index);
        }
        if (next.type === 8) {
          await page.evaluate(() => MzCtrl.gInst().sd20219());
          await page.waitForFunction(() => __mazePackets.some(p => p.cmd === 20219 && p.data.res === 1));
          if (next.layer === 3) { report.cleared = true; break; }
          await page.evaluate(() => MzCtrl.gInst().sd20204(0));
          await page.waitForFunction(layer => MzCtrl.gInst().baseDt.layer > layer, next.layer);
        }
        console.log(JSON.stringify({ completed: next }));
      }
      await fs.writeFile(path.join(output, 'settled.json'), JSON.stringify(await state(), null, 2));
    }
    await shot(reenter ? 'restart' : 'settled');
    const before = await state(); await page.reload(); await enter(); assert.deepEqual(await state(), before);
    await page.setViewportSize({ width: 390, height: 844 }); await shot('mobile-reloaded');
    assert.deepEqual(report.errors.filter(e => !e.includes("play() failed because the user didn't interact")), []);
    assert.deepEqual(report.failedRequests, []);
    report.workflowPassed = true;
  } catch (e) {
    report.failure = e.stack || String(e);
    report.clientState = await page.evaluate(() => ({ fighting: EntityMgr.gInst().getIsFighting(),
      round: EntityMgr.gInst().m_curRoundIndex,
      packets: __mazePackets?.filter(p => p.cmd !== 14002) })).catch(() => null);
    await shot('failure').catch(() => {}); throw e;
  } finally {
    await fs.writeFile(path.join(output, reenter ? 'restart-report.json' : 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ output, ...report })); await browser.close();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
