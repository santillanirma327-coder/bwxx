// Isolated settlement acceptance. Remaining NPC/reward/season restoration is a separate audit.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const runtime = settings(); assert.ok(runtime.dbFile.replaceAll('\\', '/').includes('/runtime-verification/'));
  const combat = process.argv.includes('--combat');
  const playable = process.argv.includes('--playable') || process.env.MINGZHAO_PLAYABLE === '1';
  if (combat) assert.ok(runtime.dbFile.replaceAll('\\', '/').includes('/runtime-verification/mingzhao-combat/'), 'Clock tests require their dedicated database');
  if (process.argv.includes('--monday')) assert.ok(runtime.dbFile.replaceAll('\\', '/').includes('/runtime-verification/mingzhao-records/'), 'Monday replay clock requires its dedicated database');
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
  const { createHero } = await import('../src/game/modules/hero.ts'), { addRes, getByLabel } = await import('../src/game/services/wallet.ts');
  const { getMingzhaoSave } = await import('../src/game/modules/mingzhao.ts');
  const { RES_ATTR } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp = Date.now(), output = path.join(runtime.outputRoot, 'mingzhao-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const withRepo = fn => { const db = new Db(runtime.dbFile); try { return fn(new Repo(db)); } finally { db.close(); } };
  const create = weak => withRepo(repo => {
    const account = 'mingzhao_native_' + stamp + (weak ? '_loss' : '_win'), a = repo.findOrCreateAccount({ account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: (weak ? '沼败' : '沼胜') + String(stamp).slice(-5), lev: weak ? 220 : 330, career: 0, sex: 1, realm: 0, gold: 0 }));
    const bases = [105010, 105020, 105030, 105040, 105050, 105060, 105070, 105080, 105130, 105140, 105150, 105160];
    p.set('hero', { heroes: bases.map((id, i) => ({ ...createHero(id, i + 1, weak ? 1 : 330, weak ? 1 : 15), stage: weak ? 0 : 6, wake_lev: weak ? 0 : 1 })), next_id: 13, max_num: 200, buy_count: 0 });
    p.set('formation', { pos: { '1': 1 } }); addRes(p, RES_ATTR.gold, 600);
    // Explicit fixture unlocks let the weak roster exercise a real final-floor defeat on any weekday.
    if (weak) for (let day = 1; day <= 7; day++) for (let floor = 1; floor < 24; floor++) getMingzhaoSave(p).floors[day * 1000 + floor] = 1;
    assert.ok(p.flush(true)); return { account, rid: p.rid, weak };
  });
  const strong = create(false), weak = create(true), report = { isolatedFixture: true, origin: runtime.origin, strong, weak, checks: [], packets: [], errors: [], failedRequests: [] };
  const saved = f => withRepo(repo => { const p = new Player(repo, repo.getRole(f.rid)); return { save: p.read('mingzhao'), gold: getByLabel(p, 'gold'), fruit: getByLabel(p, 'nether_fruit'), formation: p.read('formation') }; });
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const browser = await chromium.launch({ headless: true }); let page, current, clockChanged = false;
  const wait = async (start, cmd, predicate = () => true) => {
    for (let i = 0; i < 400; i++) { const p = report.packets.slice(start).find(p => p.account === current.account && p.cmd === cmd && predicate(p.data)); if (p) return p.data; await page.waitForTimeout(50); }
    throw Error('Missing response ' + cmd);
  };
  const native = async (cmd, fn, args) => { const start = report.packets.length; await page.evaluate(fn, args); return wait(start, cmd); };
  const open = async () => {
    const start = report.packets.length;
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); SymbolCtrl.gInst().openSymbolUI(); });
    await wait(start, 11150); await wait(start, 11152);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.symbolui)?.visible && SymbolCtrl.gInst().getCurlModel().missonDetail?.floor_id > 0);
    // Finish the original return-to-mode detail refresh before selecting another floor.
    await page.waitForTimeout(200);
  };
  const login = async fixture => {
    if (page) {
      (report.nativeEventErrors ??= []).push(...await page.evaluate(() => (globalThis.__mzPlayback ?? []).filter(p => p.error)));
      page.__acceptanceClosing = true;
      await page.close();
    }
    current = fixture; page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    const owner = page;
    page.on('pageerror', e => report.errors.push(e.stack || e.message)); page.on('requestfailed', r => {
      const failure = { url: r.url(), error: r.failure()?.errorText };
      if (owner.__acceptanceClosing && failure.error === 'net::ERR_ABORTED') (report.navigationCancellations ??= []).push(failure);
      else report.failedRequests.push(failure);
    });
    page.on('console', m => { if (['warning', 'error'].includes(m.type())) (report.consoleWarnings ??= []).push(m.text()); });
    page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
    page.on('websocket', ws => { report.ws = ws.url(); ws.on('framereceived', frame => {
      if (typeof frame.payload === 'string') return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
      if ((cmd >= 11150 && cmd <= 11157) || [10110, 14002, 17021, 20920, 20921, 20922].includes(cmd)) report.packets.push({ account: fixture.account, cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) });
    }); });
    await page.goto(runtime.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), fixture.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    assert.equal(new URL(report.ws).port, process.env.WS_PORT || '19011'); await open();
    await page.evaluate(() => {
      globalThis.__mzPlayback = [];
      globalThis.__mzFinished = [];
      const mgr = EntityMgr.gInst(), finish = mgr.finishRoundFight;
      mgr.finishRoundFight = function() {
        const record = FightCtrl.gInst().m_roundFightData;
        if (this.getIsFighting() && record?.type === FightConst.ERoundFightType.symbol) {
          const actors = record.role_list.flatMap(role => role.hero_list.map(h => {
            const actor = this.getHeroById(h.id, role.group), hp = actor?.getFightAttri('curHp');
            return { id: h.id, group: role.group, hp: Number(hp?.dataNum ?? hp ?? 0), dead: !actor || actor.getIsDead() };
          }));
          __mzFinished.push({ result: record.result, actors, stats: record.hero_stat });
        }
        return finish.apply(this, arguments);
      };
      const net = NetMgr.gInst(), dispatch = net.dispatchEvent;
      net.dispatchEvent = function(event) {
        try { return dispatch.apply(this, arguments); }
        catch (error) { __mzPlayback.push({ event: event.type, error: error.stack || String(error) }); throw error; }
      };
      NetMgr.gInst().addEventListener('14002', event => __mzPlayback.push({ received: true, type: event.netData?.type,
        fighting: EntityMgr.gInst().getIsFighting(), fightType: FightCtrl.gInst().m_fightType, endless: FightCtrl.gInst().m_isShowEndless }));
      const f = FightCtrl.gInst(), original = f.executeShowRoundFight;
      f.executeShowRoundFight = function(...args) {
        const before = { type: args[0]?.type, node: !!EntityMgr.gInst().m_roundFightNode, fighting: EntityMgr.gInst().getIsFighting() };
        const result = original.apply(this, args);
        __mzPlayback.push({ ...before, result, afterNode: !!EntityMgr.gInst().m_roundFightNode, afterFighting: EntityMgr.gInst().getIsFighting() });
        return result;
      };
    });
  };
  const teams = [46, 47].map((type, i) => ({ type, pos_list: [1, 2, 3, 4, 5, 6].map(pos => ({ pos, id: pos + i * 6 })) }));
  const challenge = async floor => {
    const detail = await native(11152, floor => SymbolCtrl.gInst().send11152(floor), floor); assert.equal(detail.res, 1);
    await page.waitForFunction(floor => SymbolCtrl.gInst().getCurlModel().missonIndex === floor, floor);
    assert.equal(detail.enemy_index_list.length, 2); assert.ok(detail.enemy_index_list.every(e => e.enemy_list.length === 6));
    await page.evaluate(() => SymbolCtrl.gInst().openChanll()); await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.symbolChallUi)?.info?.floor_id > 0);
    await page.waitForTimeout(250); await page.screenshot({ path: path.join(output, current.weak ? '04-loss-opponents.png' : '01-opponents.png') });
    const start = report.packets.length; await page.evaluate(teams => SymbolCtrl.gInst().cs11156(teams), teams);
    assert.equal((await wait(start, 11156)).res, 1); const result = await wait(start, 11151); assert.equal(result.res, 1);
    assert.equal(result.index_list.length, 2);
    for (let i = 0; i < 2; i++) assert.deepEqual(result.index_list[i].hero_stat.filter(h => h.group === 1 && h.id > 0).map(h => h.id), teams[i].pos_list.map(s => s.id));
    await page.waitForFunction(() => SymbolCtrl.gInst()._curIndex === 1 && FightCtrl.gInst().m_fightType === FightConst.ERoundFightType.symbol && EntityMgr.gInst().getIsFighting());
    await page.waitForFunction(() => { const m = EntityMgr.gInst(), r = FightCtrl.gInst().m_roundFightData;
      return r?.role_list?.some(role => role.hero_list.some(h => !!m.getHeroById(h.id, role.group))); });
    await page.waitForTimeout(500); await page.screenshot({ path: path.join(output, current.weak ? '07-native-defeat-battle.png' : '06-native-first-battle.png') });
    // Let native animation completion request encounter 2 and open the final result itself.
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.symbolRwUi)?.visible && !EntityMgr.gInst().getIsFighting(), null, { timeout: 180000 });
    const played = report.packets.slice(start).filter(p => p.cmd === 14002 && p.data.type === 33);
    assert.equal(played.length, 2); assert.ok(played.every(p => p.data.round_list.length > 0));
    assert.deepEqual(played.map(p => p.data.result), result.index_list.map(r => r.is_win));
    const endings = await page.evaluate(() => __mzFinished.slice(-2)); assert.equal(endings.length, 2);
    const storedRecords = withRepo(repo => saved(current).save.lastBattle.records.map(id => repo.getBattleRecord(1, id)));
    for (const [index, ending] of endings.entries()) {
      for (const actor of ending.actors) {
        const stat = ending.stats.find(s => s.id === actor.id && s.group === actor.group);
        assert.ok(stat); assert.equal(actor.dead || actor.hp <= 0, stat.is_die === 1, `native actor ${actor.group}/${actor.id} differs from settlement`);
        if (actor.group === 1) assert.equal(Math.max(0, actor.hp), Math.max(0, Number(storedRecords[index].our_hp_left[actor.id])), `native final HP differs for ${actor.id}`);
      }
      assert.equal(ending.actors.some(a => a.group === 1 && !a.dead && a.hp > 0) && !ending.actors.some(a => a.group === 2 && !a.dead && a.hp > 0), ending.result === 1);
    }
    (report.nativeEndings ??= []).push(...endings.map(e => ({ result: e.result, actors: e.actors })));
    await page.waitForTimeout(400); await page.screenshot({ path: path.join(output, current.weak ? '05-loss-result.png' : '02-win-result.png') });
    if (process.argv.includes('--records') && !current.weak) {
      const before = saved(current);
      for (const index of [1, 2]) {
        const start = report.packets.length;
        await page.evaluate(index => {
          const list = ViewMgr.gInst().getViewByName(ViewConst.symbolRwUi).cp10;
          for (let i = 0; i < list.numChildren; i++) { const row = list.getChildAt(i);
            if (row.data?.num === index) { row.cp11.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); return; } }
          throw Error('Native replay row not rendered: ' + index);
        }, index);
        assert.equal((await wait(start, 11155)).res, 1);
        const replay = await wait(start, 14002); assert.equal(replay.type, 33);
        assert.deepEqual(replay.role_list[0].hero_list.map(h => h.id), teams[index - 1].pos_list.map(s => s.id));
        await page.waitForFunction(() => EntityMgr.gInst().getIsFighting());
        await page.screenshot({ path: path.join(output, `08-native-replay-${index}.png`) });
        await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.symbolRwUi)?.visible && !EntityMgr.gInst().getIsFighting(), null, { timeout: 180000 });
        assert.deepEqual(saved(current), before);
      }
      report.checks.push('Both actual native replay-row buttons play their saved team animations and return to the result without changing attempts, score, drops, experience or navigation');
    }
    await page.evaluate(() => SymbolCtrl.gInst().closeRrUi()); await open(); return result;
  };
  try {
    await login(strong); assert.equal(saved(strong).save.fightTimes, 2);
    if (process.argv.includes('--monday')) {
      clockChanged = true;
      await native(10110, () => NetMgr.gInst().sendMsg(10110, { cmd: '设服务器时间 2026-10-26 12:00:00' }));
      await login(strong);
    }
    const firstFloor = await page.evaluate(() => SymbolCtrl.gInst().getCurlModel().missonIndex);
    const win = await challenge(firstFloor); assert.equal(win.is_all_win, 1); assert.ok(win.score > 0);
    let fruits = saved(strong).fruit;
    assert.equal(saved(strong).save.fightTimes, 1); assert.equal(saved(strong).save.floors[firstFloor], 1); assert.deepEqual(saved(strong).formation, { pos: { '1': 1 } });
    // The native response fills ComEmbattleCtrl's active editor; open that editor first.
    assert.deepEqual((await native(11157, () => SymbolCtrl.gInst().opEmb())).list, teams);
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.comEmbattleUi)?.modelItemList?.filter(i => i.getItemData()).length === 6);
    assert.deepEqual(await page.evaluate(() => ComEmbattleCtrl.gInst().getSendList()), teams);
    await page.screenshot({ path: path.join(output, '09-native-saved-formation.png') });
    await page.evaluate(() => ComEmbattleCtrl.gInst().closeComEmbattleUi());
    report.checks.push('Native detail and team-save resolve two actual saved teams; a real victory durably consumes one attempt and leaves the main formation intact');
    for (let i = 0; i < 3; i++) { const r = await native(11153, () => SymbolCtrl.gInst().send11153()); assert.equal(r.res, 1); assert.equal(r.buy_times, 2 - i); }
    assert.equal(saved(strong).gold, 250); assert.equal(saved(strong).save.fightTimes, 4); assert.equal((await native(11153, () => SymbolCtrl.gInst().send11153())).res, 0);
    report.checks.push('Three native purchases charge 50/100/200 gold durably and reject the fourth without another debit');
    if (playable) {
      assert.ok(fruits > 0); assert.equal(win.award.find(a => a.base_id === 88).quantity, fruits); assert.ok(win.round_score > 0);
      for (const floor of [firstFloor + 1, firstFloor + 2]) { const result = await challenge(floor); assert.equal(result.is_all_win, 1); assert.ok(result.round > 0); assert.ok(result.round_score > 0); }
      fruits = saved(strong).fruit; assert.equal(saved(strong).save.zlExp, 3);
      report.checks.push('Three genuine victories grant actual condition-adjusted drops, real round bonuses and three durable credential experience on the current weekday');
    }
    const rank = await native(11154, () => ViewMgr.gInst().getViewByName(ViewConst.symbolui).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    assert.ok(rank.my_rank > 0); assert.equal(rank.my_score, saved(strong).save.score); await open();
    await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.symbolui).cp21.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.symbolZlUi)?.cp4?.numChildren > 0);
    const claim = await native(20922, () => { const list = ViewMgr.gInst().getViewByName(ViewConst.symbolZlUi).cp4;
      for (let i = 0; i < list.numChildren; i++) { const row = list.getChildAt(i); if (row.data?.num === 0) { row.cp4.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); return; } } throw Error('Order reward row not rendered'); });
    assert.equal(claim.res, 1); assert.equal(saved(strong).fruit, fruits + 300);
    await page.waitForFunction(() => SymbolCtrl.gInst().getZlInfo().countAward.some(a => a.exp === 0 && a.is_reward === 1));
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.symbolZlUi]: true }));
    await page.waitForTimeout(450); await page.screenshot({ path: path.join(output, '03-order-claimed.png') });
    assert.equal((await native(20922, () => SymbolCtrl.gInst().sd20922(0))).res, 0);
    if (playable) {
      await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true, [ViewConst.symbolZlUi]: true }));
      assert.equal((await native(20922, () => { const list = ViewMgr.gInst().getViewByName(ViewConst.symbolZlUi).cp4;
        for (let i = 0; i < list.numChildren; i++) { const row = list.getChildAt(i); if (row.data?.num === 3) { row.cp4.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); return; } } throw Error('Three-exp reward row missing'); })).res, 1);
      assert.equal(saved(strong).fruit, fruits + 600);
      await page.waitForFunction(() => SymbolCtrl.gInst().getZlInfo().countAward.some(a => a.exp === 3 && a.is_reward === 1));
      report.checks.push('Victory-earned experience unlocks the actual three-exp credential row and grants its configured reward once');
    }
    const before = saved(strong); await login(strong); assert.deepEqual(saved(strong), before);
    report.checks.push('Actual rank button shows durable score and native credential row grants its configured 300 fruit once, preserving claims and exact inventory through cold login');
    if (combat) {
      report.dailyCombat = [];
      for (let day = 1; day <= 7; day++) {
        const date = new Date(Date.UTC(2026, 9, 26 + day - 1, 4)).toISOString().slice(0, 19).replace('T', ' ');
        const localTime = date.slice(0, 11) + '12:00:00';
        clockChanged = true;
        await native(10110, cmd => NetMgr.gInst().sendMsg(10110, { cmd }), '设服务器时间 ' + localTime);
        await login(strong); const r = await challenge(day * 1000 + 1);
        assert.equal(r.is_all_win, 1); assert.equal(r.index_list.length, 2);
        for (const team of r.index_list) assert.ok(team.s_hero_list.every(h => h.stage === 6 && h.weak_lev === 1 && h.realm === 1));
        if (day === 1) assert.ok(r.index_list.every(team => team.hero_stat.some(h => h.group === 2 && h.total_heal > 0)), 'Day 1 guards must really resurrect');
        report.dailyCombat.push({ day, round: r.round, score: r.score, conditions: r.cond_num,
          foeHealing: r.index_list.map(team => team.hero_stat.filter(h => h.group === 2).reduce((sum, h) => sum + BigInt(h.total_heal), 0n)) });
        await fs.copyFile(path.join(output, '02-win-result.png'), path.join(output, `combat-${day}-result.png`));
      }
      report.checks.push('All seven native first-floor categories resolve two genuine victories and retain stage6, awakening1 and faction1; Monday guards really revive before losing');
    }
    await login(weak); const initial = saved(weak), highest = await page.evaluate(() => Math.floor(SymbolCtrl.gInst().getCurlModel().missonIndex / 1000) * 1000 + 24);
    const loss = await challenge(highest); assert.equal(loss.is_all_win, 0); assert.equal(loss.score, 0); assert.deepEqual(loss.award, []);
    const after = saved(weak); assert.equal(after.save.fightTimes, initial.save.fightTimes); assert.equal(after.save.score, 0); assert.deepEqual(after.save.floors, initial.save.floors);
    await login(weak); assert.deepEqual(saved(weak), after);
    report.checks.push('Actual native defeat returns two real records without consuming attempts, adding score, advancing progress or granting rewards, including cold login');
    (report.nativeEventErrors ??= []).push(...await page.evaluate(() => (globalThis.__mzPlayback ?? []).filter(p => p.error)));
    // The audio engine may cancel a sound when switching playback, even while
    // its page remains open. Accept only an explicitly aborted audio request
    // whose complete HTTP body is independently verified from this same server.
    const failures = [];
    for (const failure of report.failedRequests) {
      if (failure.error === 'net::ERR_ABORTED' && /\.(m4a|mp3|ogg)$/i.test(new URL(failure.url).pathname)) {
        const response = await fetch(failure.url), contentType = response.headers.get('content-type');
        assert.equal(response.status, 200); assert.match(contentType ?? '', /^audio\//);
        const bytes = (await response.arrayBuffer()).byteLength; assert.ok(bytes > 0);
        (report.verifiedAudioCancellations ??= []).push({ ...failure, status: response.status, contentType, bytes });
      } else failures.push(failure);
    }
    report.failedRequests = failures;
    assert.deepEqual(report.nativeEventErrors, []); assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.passed = false; report.error = error.stack || String(error); if (page) {
    report.debug = await page.evaluate(() => ({ model: SymbolCtrl.gInst().getCurlModel().missonIndex, stage: SymbolCtrl.gInst()._curIndex,
      info: SymbolCtrl.gInst()._fightInfo, playback: globalThis.__mzPlayback, fighting: EntityMgr.gInst().getIsFighting(), fightType: FightCtrl.gInst().m_fightType,
      node: !!EntityMgr.gInst().m_roundFightNode, visible: Object.entries(ViewConst).filter(([key, name]) => typeof name === 'string' && ViewMgr.gInst().getViewByName(name)?.visible).map(([key]) => key) })).catch(() => null);
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  } }
  finally {
    if (clockChanged) try { await native(10110, () => NetMgr.gInst().sendMsg(10110, { cmd: '恢复服务器时间' })); report.clockRestored = true; }
    catch (error) { report.clockRestoreError = String(error); report.passed = false; }
    await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2)); await browser.close();
  }
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error })); if (!report.passed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
