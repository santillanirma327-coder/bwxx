// Reproduce real S20000 refreshes inside ordinary star/awakening material dialogs.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
 const rt = settings(), cold = process.argv.includes('--cold');
 assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/hero-material-choice/'));
 assert.equal(new URL(rt.origin).hostname, '127.0.0.1');
 const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
 const { createHero } = await import('../src/game/modules/hero.ts'), { addItem } = await import('../src/game/services/item.ts'), { addRes } = await import('../src/game/services/wallet.ts');
 const { decode, ByteReader } = await import('../src/net/codec.ts'), recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
 const stamp = Date.now(), output = path.join(rt.outputRoot, 'hero-material-choice-browser-' + stamp), fixtureFile=path.join(rt.outputRoot,'fixture.json'); await fs.mkdir(output, { recursive: true });
 const saved=cold?JSON.parse(await fs.readFile(fixtureFile,'utf8')):undefined;
 const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db) } finally { db.close() } };
 const roles = saved?.roles ?? ['star', 'wake'].map(kind => dbCall(repo => {
  const account = 'material_' + kind + '_' + stamp, a = repo.findOrCreateAccount({ account, zoneId: 1 });
  const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '材料' + kind + String(stamp).slice(-3), lev: 150, career: 0, sex: 1, realm: 1, gold: 1000 }));
  const heroes = kind === 'star' ? [createHero(105010, 1, 1, 5), ...[105010, 105090, 105020, 105030, 105040].map((bid, i) => createHero(bid, i + 2, 1, 5))] : [createHero(105010, 1, 1, 10), createHero(105010, 2, 1, 6), createHero(105020, 3, 1, 9)];
  p.set('hero', { heroes, next_id: heroes.length + 1, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { 1: 1 } });
  addRes(p, -2, 100000000); addRes(p, -50, 100000000); addItem(p, 1000050, 50000); assert.ok(p.flush(true));
  return { kind, account, rid: p.rid, materials: heroes.slice(1).map(h => h.id) };
 }));
 const state = role => dbCall(repo => { const p = new Player(repo, repo.getRole(role.rid)); return { hero: p.read('hero'), bag: p.read('bag'), wallet: p.read('wallet'), progress:repo.loadModule(role.rid,'achievementProgress',undefined) } });
 const report = { origin: rt.origin, roles, checks: [], errors: [], nativeErrors: [], failedRequests: [], packets: [], sent: [], refreshes: [] };
 const browser = await chromium.launch({ headless: true }); let page;
 const wait = async (start, cmd) => { for (let n = 0; n < 400; n++) { const packet = report.packets.slice(start).find(p => p.cmd === cmd); if (packet) return packet.data; await page.waitForTimeout(50) } throw Error('Missing ' + cmd) };
 const shot = async name => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(output, name + '.png') }) };
 async function login(role) {
  if (page) { report.nativeErrors.push(...await page.evaluate(() => globalThis.__materialErrors || [])); await page.close() }
  page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }) });
  page.on('websocket', ws => {
   assert.equal(new URL(ws.url()).port, process.env.WS_PORT || '19351');
   const parse = (f, schema, list) => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4); if ([20000, 20002, 20003, 20006, 20009, 20015, 17021, 17000, 12011].includes(cmd) && schema[cmd]) list.push({ cmd, data: decode(schema[cmd], new ByteReader(b.subarray(6))) }) };
   ws.on('framereceived', f => parse(f, recv, report.packets)); ws.on('framesent', f => parse(f, send, report.sent));
  });
  await page.goto(rt.origin + '/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
  await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
  await page.evaluate(() => LoginCtrl.gInst().connectServer()); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
  await page.evaluate(() => {
   globalThis.__materialErrors = []; globalThis.__materialTabRefreshes = 0;
   const n = NetMgr.gInst(), dispatch = n.dispatchEvent; n.dispatchEvent = function () { try { return dispatch.apply(this, arguments) } catch (e) { __materialErrors.push(e.stack || String(e)); throw e } };
   const select = HeroMainUi.prototype.selectTab; HeroMainUi.prototype.selectTab = function () { __materialTabRefreshes++; return select.apply(this, arguments) };
   ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true });
  });
 }
 async function open(role, cold = false) {
  await page.evaluate(() => HeroCtrl.gInst().opHSysUi()); await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroSystemUi)?.visible);
  await page.evaluate(() => HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(1)));
  await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.m_data?.id === 1);
  if (cold && role.kind === 'wake') return 'infoui';
  const tab = role.kind === 'star' ? 'starupui' : 'herogodui';
  await page.evaluate(tab => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).tabClick(tab), tab);
  await page.waitForFunction(tab => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.pageG?.[tab]?.itemList?.length > 0, tab);
  return tab;
 }
 const choices = () => page.evaluate(() => {
  const c = HeroCtrl.gInst(), v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceUi);
  return { saved: [c.saveCLs1, c.saveCLs2, c.saveCLs3], temporary: [c.tempCLs1, c.tempCLs2, c.tempCLs3], counter: v.cp3.text, index: [HeroConst.starUpDataType.list1, HeroConst.starUpDataType.list2, HeroConst.starUpDataType.list3].indexOf(v.data.nodeData.listIndex), count: v.data.nodeData.num, context: { type: c.getChoiceUiType(), node: c.curCiceUNDt, selectedCount: c.cCiceUiCNum } };
 });
 async function choose(tab, index, refresh, kind) {
  await page.evaluate(({ tab, index }) => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG[tab].itemList[index].m_itemView.getChildByName('itemGroup').getChildByName('upGroup').dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true), { tab, index });
  await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceUi)?.visible);
  await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceUi).cp2.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
  await page.waitForFunction(() => { const c = HeroCtrl.gInst(), v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceUi), key = 'tempCLs' + ([HeroConst.starUpDataType.list1, HeroConst.starUpDataType.list2, HeroConst.starUpDataType.list3].indexOf(v.data.nodeData.listIndex) + 1); return c[key]?.length === v.data.nodeData.num });
  const before = await choices(); assert.ok(before.temporary[before.index].length);
  if (refresh) {
   const start = report.packets.length, ticks = await page.evaluate(() => __materialTabRefreshes), disk = state(roles.find(r => r.kind === kind));
   await page.evaluate(() => HeroCtrl.gInst().send20000()); await wait(start, 20000);
   await page.waitForFunction(ticks => __materialTabRefreshes > ticks, ticks); await page.waitForTimeout(250);
   const after = await choices(); report.refreshes.push(structuredClone({ kind, before, after })); assert.deepEqual(after, before);
   assert.deepEqual(state(roles.find(r => r.kind === kind)), disk); await shot(kind + '-01-real-modal-selection-after-refresh');
   const id = before.temporary[before.index][0];
   const tap = () => page.evaluate(id => {
    const v = ViewMgr.gInst().getViewByName(ViewConst.heroChoiceUi);
    for (let n = 0; n < v.cp5.numChildren; n++) {
     const renderer = v.cp5.getChildAt(n);
     if (renderer.data?.id === id) { renderer.item.m_itemView.getChildByName('itemGroup').getChildByName('upGroup').dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true); return }
    }
    throw Error('Selected actual material renderer unavailable: ' + id);
   }, id);
   await tap();
   await page.waitForFunction(({ index, count }) => HeroCtrl.gInst()['tempCLs' + (index + 1)].length === count - 1, before);
   const reduced = await choices(); assert.equal(reduced.counter, '已选择：' + (before.count - 1) + '/' + before.count);
   assert.ok(!reduced.temporary[before.index].includes(id));
   await tap(); await page.waitForFunction(({ index, count }) => HeroCtrl.gInst()['tempCLs' + (index + 1)].length === count, before);
   const restored = await choices();
   assert.deepEqual([...restored.temporary[before.index]].sort(), [...before.temporary[before.index]].sort());
   assert.equal(restored.counter, before.counter); before.temporary[before.index] = restored.temporary[before.index];
  }
  await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.heroChoiceUi).cp1.dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true));
  await page.waitForFunction(() => !ViewMgr.gInst().viewIsVisible(ViewConst.heroChoiceUi));
  const committed = await page.evaluate(() => { const c = HeroCtrl.gInst(); return [c.saveCLs1, c.saveCLs2, c.saveCLs3] });
  assert.deepEqual(committed[before.index], before.temporary[before.index]);
 }
 try {
  for (const role of roles) {
   if(cold) {
    await login(role); assert.deepEqual(state(role),role.after); await open(role,true);
    await page.waitForFunction(kind=>{const h=HeroCtrl.gInst().getHeroDataByHeroId(1);return kind==='star'?h?.star===6:h?.wakeLev===1},role.kind);
    const cmd=role.kind==='star'?20006:20015,start=report.packets.length;
    await page.evaluate(({cmd,payload})=>NetMgr.gInst().sendMsg(cmd,payload),{cmd,payload:role.payload});
    assert.equal((await wait(start,cmd)).res,0);assert.deepEqual(state(role),role.after);await shot(role.kind+'-actual-restart-result');
    report.checks.push(role.kind+': actual server stop and same-database restart preserve exact growth, consumed materials, original fees and acquisition history; replay cannot charge or grant again');continue;
   }
   await login(role); const tab = await open(role), before = state(role);
   const count = await page.evaluate(tab => ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG[tab].itemList.length, tab);
   for (let n = 0; n < count; n++) await choose(tab, n, n === count - 1, role.kind);
   report.checks.push(role.kind + ': real material dialog retains every committed and temporary exact ID and visible counter through an authoritative S20000 parent refresh, allows real manual deselection/reselection in the same group, and changes no inventory or currency');
   const selected = await page.evaluate(() => { const c = HeroCtrl.gInst(); return [c.saveCLs1, c.saveCLs2, c.saveCLs3].flat() }); assert.deepEqual([...selected].sort(), [...role.materials].sort());
   const cmd = role.kind === 'star' ? 20006 : 20015, start = report.packets.length, sentAt = report.sent.length;
   await page.evaluate(tab => { const v = ViewMgr.gInst().getViewByName(ViewConst.heroMainUi).pageG[tab]; (tab === 'starupui' ? v.btnGroup : v.btn).dispatchEventWith(egret.TouchEvent.TOUCH_TAP, true) }, tab);
   assert.equal((await wait(start, cmd)).res, 1);
   await page.waitForFunction(kind => { const h = HeroCtrl.gInst().getHeroDataByHeroId(1); return kind === 'star' ? h?.star === 6 : h?.wakeLev === 1 }, role.kind);
   const payload = report.sent.slice(sentAt).find(p => p.cmd === cmd)?.data; assert.ok(payload);
   assert.deepEqual(payload.loss_list.flatMap(g => g.ids.map(h => Number(h.id))).sort(), [...role.materials].sort());
   const after = state(role); assert.equal(after.hero.heroes.length, 1); assert.equal(role.kind === 'star' ? after.hero.heroes[0].star : after.hero.heroes[0].wake_lev, role.kind === 'star' ? 6 : 1);
   if (role.kind === 'wake') { const amount = x => x.bag.items.filter(i => i.base_id === 1000050).reduce((s, i) => s + Number(i.num), 0); assert.equal(amount(before) - amount(after), 20000) }
   await shot(role.kind + '-02-original-success-result');
   const replay = report.packets.length; await page.evaluate(({ cmd, payload }) => NetMgr.gInst().sendMsg(cmd, payload), { cmd, payload }); assert.equal((await wait(replay, cmd)).res, 0); assert.deepEqual(state(role), after);
   report.checks.push(role.kind + ': actual original confirmation sends the exact selected groups, consumes only those heroes and original fee once, persists the upgrade, and refuses replay without further charges');
   await login(role); assert.deepEqual(state(role), after); await open(role, true);
   await page.waitForFunction(kind => { const h = HeroCtrl.gInst().getHeroDataByHeroId(1); return kind === 'star' ? h?.star === 6 : h?.wakeLev === 1 }, role.kind);
   await shot(role.kind + '-03-cold-result'); assert.deepEqual(state(role), after);
   role.after=after;role.payload=payload;
   report.checks.push(role.kind + ': cold login restores the same actual growth, consumed IDs, inventory and wallet with no extra payment');
  }
  if(!cold)await fs.writeFile(fixtureFile,JSON.stringify({roles}));
  report.nativeErrors.push(...await page.evaluate(() => __materialErrors)); assert.deepEqual(report.errors, []); assert.deepEqual(report.nativeErrors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
 } catch (error) {
  report.passed = false; report.error = error.stack || String(error); report.debug = await page?.evaluate(() => ({ hero: HeroCtrl.gInst().getHeroDataByHeroId(1), currentTab: ViewMgr.gInst().getViewByName(ViewConst.heroMainUi)?.cSIdex, choices: [HeroCtrl.gInst().saveCLs1, HeroCtrl.gInst().saveCLs2, HeroCtrl.gInst().saveCLs3], temp: [HeroCtrl.gInst().tempCLs1, HeroCtrl.gInst().tempCLs2, HeroCtrl.gInst().tempCLs3], modal: ViewMgr.gInst().getViewByName(ViewConst.heroChoiceUi)?.data })).catch(() => null); await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); process.exitCode = 1;
 } finally { await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, (_, v) => typeof v === 'bigint' ? String(v) : v, 2)); await browser.close() }
 console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(error => { console.error(error); process.exitCode = 1 });
