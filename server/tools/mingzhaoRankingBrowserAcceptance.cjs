// Requires a fresh, dedicated mingzhao-weekly database/service. Changes its clock, restores it in finally.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const runtime = settings(); assert.ok(runtime.dbFile.replaceAll('\\', '/').includes('/runtime-verification/mingzhao-weekly/'));
  assert.equal(new URL(runtime.origin).port, '19020');
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { getMingzhaoSave, weekStartOf } = await import('../src/game/modules/mingzhao.ts');
  const { createHero } = await import('../src/game/modules/hero.ts'), { getByLabel } = await import('../src/game/services/wallet.ts');
  const { countItem } = await import('../src/game/services/item.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const cutoff = Date.parse('2026-10-25T23:50:00+08:00') / 1000, week = weekStartOf(cutoff), stamp = Date.now();
  const output = path.join(runtime.outputRoot, 'mingzhao-ranking-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const withRepo = fn => { const db = new Db(runtime.dbFile); try { return fn(new Repo(db)); } finally { db.close(); } };
  assert.equal(withRepo(repo => repo.allRoles(1).length), 0, 'Use a fresh dedicated database for every run');
  const roles = withRepo(repo => [60000, 55000].map((score, i) => {
    const account = 'mz_rank_' + stamp + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '周榜' + i, lev: 330, career: 0, sex: 1, realm: 0, gold: 0 }));
    const bases = [105010, 105020, 105030, 105040, 105050, 105060, 105070, 105080, 105130, 105140, 105150, 105160];
    p.set('hero', { heroes: bases.map((base, j) => ({ ...createHero(base, j + 1, 330, 15), stage: 6, wake_lev: 1 })), next_id: 13, max_num: 200, buy_count: 0 });
    const s = getMingzhaoSave(p); s.weekStart = week; s.score = score; s.scoreTime = cutoff - 200;
    p.markDirty('mingzhao'); assert.ok(p.flush(true)); return { rid: p.rid, account, score };
  }));
  const state = role => withRepo(repo => { const p = new Player(repo, repo.getRole(role.rid)); return { save: p.read('mingzhao'), title: p.read('title'),
    fruit: getByLabel(p, 'nether_fruit'), boxes: countItem(p, 2000167), mails: repo.listMails(role.rid).filter(m => m.title.startsWith('冥沼地道排行奖励')) }; });
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), packets = [];
  const report = { isolatedSeededScores: true, origin: runtime.origin, roles, checks: [], errors: [], failedRequests: [] };
  const browser = await chromium.launch({ headless: true }); let page, clockChanged = false;
  const wait = async (start, cmd, accept = () => true) => {
    for (let i = 0; i < 600; i++) { const p = packets.slice(start).find(p => p.cmd === cmd && accept(p.data)); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing response ' + cmd);
  };
  const native = async (cmd, fn, args, accept) => { const start = packets.length; await page.evaluate(fn, args); return wait(start, cmd, accept); };
  const gm = cmd => native(10110, cmd => NetMgr.gInst().sendMsg(10110, { cmd }), cmd);
  const login = async () => {
    if (page) await page.close(); page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    page.on('pageerror', e => report.errors.push(e.stack || e.message)); page.on('requestfailed', r => report.failedRequests.push(r.url()));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, process.env.WS_PORT || '19021'); ws.on('framereceived', frame => {
      if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
      if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
    }); });
    await page.goto(runtime.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), roles[0].account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
  };
  const open = async () => {
    const start = packets.length; await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); SymbolCtrl.gInst().openSymbolUI(); });
    await wait(start, 11150); await wait(start, 11152); await page.waitForTimeout(250);
  };
  const rank = async () => {
    await open(); const value = await native(11154, () => ViewMgr.gInst().getViewByName(ViewConst.symbolui).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(({ score, ownRank, count }) => {
      const view = ViewMgr.gInst().getViewByName(ViewConst.symbolRankUI);
      return view?.visible && view._info?.my_rank === ownRank && view._info.my_score === score &&
        view.listC?.length === count && view.cp6.numChildren >= count &&
        view.cp17.text === RoleCtrl.gInst().getRoleInfo().name && Number(view.cp18.text) === score;
    }, { score: value.my_score, ownRank: value.my_rank, count: value.rank_list.length }); return value;
  };
  try {
    await login(); clockChanged = true; await gm('设服务器时间 2026-10-25 23:49:50');
    const initial = await rank(); assert.equal(initial.my_score, 60000); assert.equal(initial.my_rank, 1);
    assert.equal(Number(initial.rank_list[1].role_id), roles[1].rid); assert.equal(initial.rank_list[1].score, 55000);
    await page.waitForTimeout(500); await page.screenshot({ path: path.join(output, '01-before-cutoff.png') });
    await gm('设服务器时间 2026-10-25 23:50:00');
    let online, offline; const until = Date.now() + 25000;
    while (!online?.mails.length || !offline?.mails.length) { online = state(roles[0]); offline = state(roles[1]); assert.ok(Date.now() < until, 'Heartbeat did not settle both weekly rewards'); if (!online.mails.length || !offline.mails.length) await page.waitForTimeout(200); }
    assert.equal(online.title.owned['3000110'].expire, cutoff + 604799); assert.equal(offline.title.owned['3000217'].expire, cutoff + 604799);
    const titles = await native(12211, () => SettingCtrl.gInst().send12211()); assert.equal(Number(titles.arr.find(t => t.id === 3000110).time), cutoff + 604799);
    report.checks.push('Actual rank button shows seeded online/offline scores; world heartbeat at Sunday 23:50 freezes both rewards and configured timed honors, exposed by native title protocol');

    await open(); const start = packets.length, teams = [46, 47].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: pos + i * 6 })) }));
    await page.evaluate(teams => SymbolCtrl.gInst().cs11156(teams), teams); assert.equal((await wait(start, 11156)).res, 1);
    const win = await wait(start, 11151); assert.equal(win.is_all_win, 1); assert.ok(win.score > 0);
    await page.waitForFunction(() => SymbolCtrl.gInst()._curIndex === 1); await page.evaluate(() => SymbolCtrl.gInst().remainStage());
    await page.waitForFunction(() => SymbolCtrl.gInst()._curIndex === 2); await page.evaluate(() => SymbolCtrl.gInst().remainStage());
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.symbolRwUi)?.visible); await page.evaluate(() => SymbolCtrl.gInst().closeRrUi());
    const frozen = await rank(); assert.equal(frozen.my_score, 60000); assert.equal(state(roles[0]).save.score, 60000 + win.score);
    report.checks.push('A real post-cutoff victory grants normal gameplay rewards but cannot alter frozen rank score or awards');

    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); EmailCtrl.gInst().openElUi(); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren > 0);
    const title = online.mails[0].title;
    assert.equal((await native(16002, title => { const list = ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;
      for (let i = 0; i < list.numChildren; i++) { const row = list.getChildAt(i); if (row.data?.sub === title) { row.cp0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); return; } } throw Error('Weekly rank mail not rendered'); }, title)).code, 1);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);
    await page.waitForTimeout(450); await page.screenshot({ path: path.join(output, '02-weekly-mail.png') });
    const before = state(roles[0]); assert.equal((await native(16004, () => ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi).cp18.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).code, 1);
    const claimed = state(roles[0]); assert.equal(claimed.fruit - before.fruit, 20000); assert.equal(claimed.boxes - before.boxes, 10);
    await login(); assert.equal(state(roles[0]).fruit, claimed.fruit); assert.equal(state(roles[0]).boxes, claimed.boxes);
    await native(16004, id => { const key = new int64(0, 0); key.dataNum = id; EmailCtrl.gInst().send16004(key); }, online.mails[0].id);
    assert.equal(state(roles[0]).fruit, claimed.fruit); assert.equal(state(roles[1]).mails[0].status, 0);
    report.checks.push('Native mailbox read/claim grants configured 20000 fruit and ten boxes once, survives cold login, and leaves offline reward unclaimed');

    await gm('设服务器时间 2026-10-26 00:00:00'); await open();
    const next = await native(11150, () => SymbolCtrl.gInst().send11150()); assert.equal(next.week_score, 0);
    await gm('设服务器时间 2026-10-25 23:49:59'); await open();
    assert.equal(state(roles[0]).mails.length, 1); assert.equal(state(roles[1]).mails.length, 1);
    assert.equal(state(roles[0]).title.owned['3000110'].expire, cutoff + 604799);
    report.checks.push('Monday starts a new score week, while backwards clock preserves exactly one mail and the same honor expiry');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.passed = false; report.error = error.stack || String(error); if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  finally {
    if (clockChanged) try { await gm('恢复服务器时间'); report.clockRestored = true; } catch (error) { report.clockRestoreError = String(error); report.passed = false; }
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2));
    await fs.writeFile(path.join(output, 'packets.json'), JSON.stringify(packets, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2)); await browser.close();
  }
  console.log(JSON.stringify({ output, ...report })); if (!report.passed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
