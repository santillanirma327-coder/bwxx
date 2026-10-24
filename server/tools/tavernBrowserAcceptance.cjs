const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
async function main() {
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { addByLabel, getByLabel } = await import('../src/game/services/wallet.ts');
  const { addItem, countItem } = await import('../src/game/services/item.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), root = path.resolve(__dirname, '../data/runtime-verification'), output = path.join(root, 'tavern-browser-' + stamp);
  await fs.mkdir(output, { recursive: true });
  const withRepo = fn => { const db = new Db(path.join(root, 'game.db')); try { return fn(new Repo(db)); } finally { db.close(); } };
  const role = withRepo(repo => {
    const account = 'tavern_native_' + stamp, a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '酒肆' + String(stamp).slice(-5), lev: 200, career: 0, sex: 1, realm: 0, gold: 0 }));
    p.set('hero', { heroes: [], next_id: 1, max_num: 100, buy_count: 0 });
    addByLabel(p, 'gold', 30000); addByLabel(p, 'energy', 1500); addByLabel(p, 'call_score', 1000); addByLabel(p, 'money', 100);
    addItem(p, 1000070, 11); addItem(p, 1000080, 11); p.flush(true);
    return { account, rid: p.rid };
  });
  const state = () => withRepo(repo => {
    const p = new Player(repo, repo.getRole(role.rid));
    return { gold: getByLabel(p, 'gold'), friend: getByLabel(p, 'energy'), exp: getByLabel(p, 'hero_exp'), points: getByLabel(p, 'call_score'), money: getByLabel(p, 'money'),
      war: countItem(p, 1000070), famous: countItem(p, 1000080), hero: repo.loadModule(p.rid, 'hero', {}), recruit: repo.loadModule(p.rid, 'recruit', {}), daily: repo.loadModule(p.rid, 'dailyTask', {}), handbook: repo.loadModule(p.rid, 'heroHandbook', {}) };
  });
  const report = { isolatedFixture: true, role, checks: [], errors: [], failedRequests: [], draws: [] }, packets = [];
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  page.on('pageerror', e => report.errors.push(e.stack || e.message)); page.on('requestfailed', r => report.failedRequests.push(r.url()));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push(r.url()); });
  page.on('websocket', ws => ws.on('framereceived', f => {
    if (typeof f.payload === 'string') return;
    const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
    if (recv[cmd]) packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
  }));
  const waitPacket = async (start, cmd) => {
    const end = Date.now() + 20000;
    while (Date.now() < end) { const p = packets.slice(start).find(p => p.cmd === cmd); if (p) return p.data; await page.waitForTimeout(35); }
    throw Error('Missing native response ' + cmd);
  };
  const clean = async () => { await page.waitForTimeout(500); await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.recruitUi]: true })); };
  const login = async () => {
    await page.goto('http://127.0.0.1:19000/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(account => LoginCtrl.gInst().startLogin(account), role.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await clean(); await page.evaluate(() => RecruitCtrl.gInst().showRecruitView());
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.recruitUi)?.onceBtn1 && !!RecruitCtrl.gInst().m_recruitBaseInfo);
    await clean();
  };
  const reward = async name => {
    const end = Date.now() + 120000;
    while (Date.now() < end) {
      const status = await page.evaluate(() => {
        const p = ViewMgr.gInst().getViewByName(ViewConst.heroPreviewUi), v = ViewMgr.gInst().getViewByName(ViewConst.recruitEffectUi);
        return { preview: !!(p?.visible && p.cp9?.visible && p.cp5?.visible && p.hero_bones?.isFinishLoaded && !p.hero_bones.m_bonesCompleteCb),
          done: !!(v?.confirmBtn?.visible && v.m_heroInfoDatas?.length > 0 && v.m_heroViews?.slice(0, v.m_heroInfoDatas.length).every(r => r.visible && r.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg')?.texture?.textureWidth > 1)) };
      });
      if (status.done) {
        if (name) await page.screenshot({ path: path.join(output, name) });
        const info = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.recruitEffectUi); return { ...v.m_againInfo, countText: v.countLabel.text }; });
        await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.recruitEffectUi).confirmBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true)); await clean(); return info;
      }
      if (status.preview) await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroPreviewUi).cp9.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
      await page.waitForTimeout(100);
    }
    throw Error('Native tavern reveal did not finish');
  };
  const draw = async (button, type, times, paid = false, name) => {
    const before = state(), start = packets.length;
    await page.evaluate(button => ViewMgr.gInst().getViewByName(ViewConst.recruitUi)[button].dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true), button);
    if (paid) {
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi)?.confirmBtn);
      await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi).confirmBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    }
    const reply = await waitPacket(start, 30402); assert.equal(reply.res, 1, reply.msg); assert.equal(reply.type, type); assert.equal(reply.change_list.length, times);
    const effect = await reward(name), after = state(); assert.equal(after.hero.heroes.length, before.hero.heroes.length + times);
    if (type === 1) { assert.equal(after.gold, before.gold); assert.equal(after.war, before.war - (button === 'freeBtn1' ? 0 : times)); }
    if (type === 2) { assert.equal(after.friend, before.friend - times * 100); assert.equal(effect.haveCount, after.friend, 'Native again-recruit friendship balance must be current'); }
    if (type === 3) {
      assert.equal(after.exp, before.exp + 5000 * times);
      assert.equal(after.gold, before.gold - (paid ? (times === 10 ? 2000 : 220) : 0));
      if (paid) assert.equal(effect.haveCount, after.gold, 'Native again-recruit gold balance must be current');
      else assert.equal(after.famous, before.famous - (button === 'freeBtn3' ? 0 : times));
    }
    report.draws.push({ type, times, paid, effect, gold: after.gold, friend: after.friend, points: after.points, wire: packets.slice(start).map(p => p.cmd) });
    console.log(JSON.stringify({ type, times, paid, gold: after.gold, friend: after.friend }));
    return reply;
  };
  try {
    await login();
    await draw('freeBtn1', 1, 1); await draw('freeBtn3', 3, 1);
    await draw('onceBtn1', 1, 1); await draw('tenBtn1', 1, 10, false, '01-war-ten.png');
    assert.equal(state().daily.tasks['3'].progress, 3); assert.equal(state().daily.tasks['3'].status, 1);
    await draw('onceBtn2', 2, 1); await draw('tenBtn2', 2, 10, false, '02-friend-ten.png');
    await draw('onceBtn3', 3, 1); await draw('tenBtn3', 3, 10, false, '03-famous-wine-ten.png');
    await draw('onceBtn3', 3, 1, true); await draw('tenBtn3', 3, 10, true, '04-famous-gold-ten.png');
    report.checks.push('Native free draws, both wine single/ten, friendship single/ten and real 220/2000 gold confirmations');
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.recruitUi).pointBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.recruitPointUi)?.recruitBtn?.touchEnabled);
    const beforePoint = state(), start = packets.length;
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.recruitPointUi).recruitBtn.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    assert.equal((await waitPacket(start, 30402)).res, 1); await reward('05-point-five-star.png');
    const afterPoint = state(); assert.equal(afterPoint.points, beforePoint.points - 1000); assert.equal(afterPoint.money, beforePoint.money); assert.equal(afterPoint.hero.heroes.at(-1).star, 5);
    assert.equal(afterPoint.gold, 27780); assert.equal(afterPoint.friend, 400); assert.equal(afterPoint.exp, 115000); assert.equal(afterPoint.points, 494); assert.equal(afterPoint.hero.heroes.length, 47);
    report.checks.push('1000-point summon gives a real five-star hero, preserves recharge value, and exact final balances for 47 heroes');
    const durable = state(); await login(); assert.deepEqual(state(), durable);
    report.checks.push('Native daily progress and entire roster/cooldowns/pity/handbook/wallet persist after cold login');
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) {
    report.passed = false; report.error = error.stack || error.message;
    report.tail = packets.slice(-12).map(p => ({ cmd: p.cmd, res: p.data.res, msg: p.data.msg }));
    await page.screenshot({ path: path.join(output, 'failure.png') });
  } finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); }
  console.log(JSON.stringify({ output, ...report }, null, 2)); if (!report.passed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
