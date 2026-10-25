// Fresh dedicated service only: exercise local simulated purchase and a 35-day clock boundary, restoring clock.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const runtime = settings(); assert.ok(runtime.dbFile.replaceAll('\\', '/').includes('/runtime-verification/mingzhao-credential/'));
  assert.equal(new URL(runtime.origin).port, '19030');
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { getMingzhaoSave } = await import('../src/game/modules/mingzhao.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { getByLabel } = await import('../src/game/services/wallet.ts'), { countItem } = await import('../src/game/services/item.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), output = path.join(runtime.outputRoot, 'mingzhao-credential-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const withRepo = fn => { const db = new Db(runtime.dbFile); try { return fn(new Repo(db)); } finally { db.close(); } };
  assert.equal(withRepo(repo => repo.allRoles(1).length), 0, 'Every run needs a fresh dedicated database');
  const role = withRepo(repo => {
    const account = 'mz_credential_' + stamp, a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '凭证验收', lev: 220, career: 0, sex: 1, realm: 0, gold: 0 }));
    p.set('hero', { heroes: [createHero(105010, 1, 220, 9)], next_id: 2, max_num: 200, buy_count: 0 });
    getMingzhaoSave(p).zlExp = 3; p.markDirty('mingzhao'); assert.ok(p.flush(true)); return { account, rid: p.rid };
  });
  const state = () => withRepo(repo => { const p = new Player(repo, repo.getRole(role.rid)); return { save: p.read('mingzhao'), recharge: p.read('recharge'),
    gold: getByLabel(p, 'gold'), fruit: getByLabel(p, 'nether_fruit'), tokens: countItem(p, 90), gifts: countItem(p, 20000039), fragments: countItem(p, 2000175),
    mails: repo.listMails(p.rid).filter(m => m.title.startsWith('冥沼凭证到期补领')) }; });
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), packets = [];
  const report = { isolatedSeededExperience: 3, role, origin: runtime.origin, checks: [], errors: [], failedRequests: [] };
  const browser = await chromium.launch({ headless: true }); let page, clockChanged = false;
  const wait = async (start, cmd, accept = () => true) => {
    for (let i = 0; i < 600; i++) { const p = packets.slice(start).find(p => p.cmd === cmd && accept(p.data)); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing native response ' + cmd);
  };
  const native = async (cmd, fn, args, accept) => { const start = packets.length; await page.evaluate(fn, args); return wait(start, cmd, accept); };
  const gm = cmd => native(10110, cmd => NetMgr.gInst().sendMsg(10110, { cmd }), cmd);
  const login = async () => {
    if (page) await page.close(); page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    page.on('pageerror', e => report.errors.push(e.stack || e.message)); page.on('requestfailed', r => report.failedRequests.push(r.url()));
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, process.env.WS_PORT || '19031'); ws.on('framereceived', frame => {
      if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
      if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
    }); });
    await page.goto(runtime.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), role.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    assert.equal(await page.evaluate(() => PlatformMgr.gInst().isOutside()), false, 'Use local simulated fulfillment only');
  };
  const open = async () => {
    const start = packets.length; await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); SymbolCtrl.gInst().opZlUi(); });
    const info = await wait(start, 20920); await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.symbolZlUi)?.cp4?.numChildren > 0); return info;
  };
  const claim = async exp => {
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.symbolZlUi]: true }));
    return native(20922, exp => { const list = ViewMgr.gInst().getViewByName(ViewConst.symbolZlUi).cp4;
      for (let i = 0; i < list.numChildren; i++) { const row = list.getChildAt(i); if (row.data?.num === exp) { row.cp4.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); return; } } throw Error('Credential step not rendered'); }, exp);
  };
  try {
    await login(); const first = await open(), before = state(); report.initialEnd = first.end_time;
    assert.equal(first.exp, 3); assert.equal(first.status, 1); assert.equal(first.is_adv, 0); assert.equal(Number(first.end_time) - before.save.zlStart, 35 * 86400);
    await page.waitForTimeout(1200); assert.ok(await page.evaluate(() => !ViewMgr.gInst().getViewByName(ViewConst.symbolZlUi).cp7.text.includes('已结束')));
    await page.screenshot({ path: path.join(output, '01-active-35-day.png') }); assert.equal((await claim(0)).res, 1); assert.equal(state().fruit, 300);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.symbolZlUi]: true }); SymbolCtrl.gInst().sActiveUi(); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.symbolZlAdvui)?.cp9?.visible);
    assert.equal((await native(12302, () => ViewMgr.gInst().getViewByName(ViewConst.symbolZlAdvui).cp9.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).res, 1);
    await page.waitForFunction(() => SymbolCtrl.gInst().getZlInfo()?.isAdv === 1); const paid = state();
    assert.equal(paid.gold, 1280); assert.equal(paid.tokens, 10); assert.equal(paid.gifts, 1); assert.equal(paid.recharge.total_yuan, 128); assert.equal(paid.save.zlEnd, Number(first.end_time));
    report.checks.push('Original credential UI shows a real 35-day active epoch; its actual advance button fulfills local SKU1306 once with 1280 gold, ten tokens and one configured gift');
    assert.equal((await claim(0)).res, 1); assert.equal(state().fruit, 3300); assert.equal(state().fragments, 4);
    await page.waitForFunction(() => { const row = SymbolCtrl.gInst().getZlInfo()?.countAward?.find(row => row.exp === 0); return row?.is_reward === 1 && row.is_adv_reward === 1; });
    await page.waitForTimeout(650);
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.symbolZlUi]: true }));
    await page.waitForTimeout(150); await page.screenshot({ path: path.join(output, '02-advanced-only-claimed.png') });
    assert.equal((await native(12302, () => RechargeCtrl.gInst().rechargeMoney(1306))).res, 0);
    assert.equal(state().gold, 1280); assert.equal(state().recharge.total_yuan, 128);
    await login(); await open(); assert.equal(state().save.zlAdv, 1); assert.equal(state().fruit, 3300);
    report.checks.push('Previously claimed normal step can collect only its advanced lane; duplicate purchase is rejected without gold or counter changes through cold login');

    const end = Number(first.end_time), target = new Date((end + 8 * 3600) * 1000).toISOString().slice(0, 19).replace('T', ' ');
    clockChanged = true; await gm('设服务器时间 ' + target);
    // The original native clock synchronizes on login; reconnect after the deliberate 35-day jump.
    await login(); const next = await open();
    assert.equal(next.exp, 0); assert.equal(next.is_adv, 0); assert.ok(Number(next.end_time) >= end + 35 * 86400);
    const expired = state(); assert.equal(expired.mails.length, 1); assert.deepEqual(expired.save.zlClaimed, []); assert.deepEqual(expired.save.zlAdvClaimed, []);
    const mail = expired.mails[0], total = JSON.parse(mail.items).items.filter(i => i.base_id === 88).reduce((sum, i) => sum + i.quantity, 0); assert.equal(total, 900);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); EmailCtrl.gInst().openElUi(); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren > 0);
    assert.equal((await native(16002, title => { const list = ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;
      for (let i = 0; i < list.numChildren; i++) { const row = list.getChildAt(i); if (row.data?.sub === title) { row.cp0.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); return; } } throw Error('Expiry mail not rendered'); }, mail.title)).code, 1);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);
    await page.waitForTimeout(650);
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.emailUi]: true, [ViewConst.emailInfoUi]: true }));
    await page.waitForTimeout(150); await page.screenshot({ path: path.join(output, '03-expired-pending-mail.png') });
    assert.equal((await native(16004, () => ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi).cp18.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true))).code, 1);
    assert.equal(state().fruit, 4200); await open(); assert.equal((await claim(0)).res, 1); assert.equal(state().fruit, 4500);
    const final = state(); await login(); await open(); assert.equal(state().fruit, 4500); assert.equal(state().gold, 1280); assert.equal(state().mails.length, 1);
    assert.equal(state().save.zlEnd, final.save.zlEnd); assert.equal(state().save.zlAdv, 0); assert.equal(state().tokens, 10); assert.equal(state().gifts, 1);
    report.checks.push('Exact expiry mails only the unclaimed earned 300+600 lanes; actual mailbox claims once, then new free step grants once, retaining exact 4500 fruit and activation gifts through cold login');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.passed = false; report.error = error.stack || String(error); if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); }
  finally {
    if (clockChanged) try { await gm('恢复服务器时间'); report.clockRestored = true; } catch (error) { report.clockRestoreError = String(error); report.passed = false; }
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2));
    await fs.writeFile(path.join(output, 'packets.json'), JSON.stringify(packets, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2)); await browser.close();
  }
  console.log(JSON.stringify({ output, ...report })); if (!report.passed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
