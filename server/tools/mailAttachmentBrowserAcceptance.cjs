// Native mailbox compatibility and damaged-attachment evidence, with actual same-DB restart.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium, settings} = require('./browserRuntime.cjs');

async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20520');
  assert.equal(process.env.WS_PORT, '20521');
  assert.ok(rt.dbFile.split(path.sep).includes('mail-attachment-validation'));
  const {Db} = await import('../src/db/db.ts');
  const {Repo} = await import('../src/db/repo.ts');
  const {Player} = await import('../src/game/player.ts');
  const {createHero} = await import('../src/game/modules/hero.ts');
  const {addEquipItem} = await import('../src/game/services/item.ts');
  const {decode, ByteReader} = await import('../src/net/codec.ts');
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json')));
  const stamp = Date.now(), output = path.join(rt.outputRoot, 'mail-attachment-browser-' + stamp);
  const fixtureFile = path.join(rt.outputRoot, 'fixture.json');
  await fs.mkdir(output, {recursive: true});
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const role = saved?.role ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0);
    const account = 'mail_attach_' + stamp, a = repo.findOrCreateAccount({account, zoneId: 1});
    const p = new Player(repo, repo.createRole({accountId: a.id, zoneId: 1, name: '邮件格式验收', lev: 180, career: 0, sex: 1, realm: 1, gold: 0}));
    p.set('hero', {heroes: [createHero(105010, 1, 1, 1)], next_id: 2, max_num: 100, buy_count: 0});
    p.set('formation', {pos: {1: 1}});
    const protectedItem = structuredClone(addEquipItem(p, 5008010, [], 10));
    p.read('bag').metadata = {keep: 'mail-attachment'};
    p.set('wallet', {res: {'-3': 500}, metadata: {keep: 'mail-attachment'}});
    assert.ok(p.flush(true));
    const add = (title, raw) => repo.addMail({rid: p.rid, title, content: '保留原附件及内容', sender: '系统', items: raw, created_at: Math.floor(Date.now()/1000), expire_at: Math.floor(Date.now()/1000)+86400});
    const invalid = ['{broken', 'null', '{"assets":{}}', '{"assets":[{"type":-3,"val":-20}]}', '{"items":[{"base_id":999999999,"quantity":2}]}', '{"items":[{"base_id":100030,"quantity":0}]}', '{"items":[{"base_id":100030,"exattr":[null]}]}'];
    const bad = invalid.map((raw, i) => ({id: add('格式异常' + i, raw), raw}));
    const mixedRaw = JSON.stringify([{type: -3, val: 1000}, {type: -2, val: 50000}, {base_id: 1000050, bind: 1, quantity: 10}]);
    const mixed = add('原系统混合附件', mixedRaw), plain = add('普通文本邮件', '[]');
    return {account, rid: p.rid, bad, mixed, mixedRaw, plain, protectedItem};
  });
  const state = () => dbCall(repo => ({wallet: repo.loadModule(role.rid, 'wallet', undefined), bag: repo.loadModule(role.rid, 'bag', undefined), recharge: repo.loadModule(role.rid, 'recharge', undefined), mails: repo.listMails(role.rid).map(m => ({...m}))}));
  const evidence = () => dbCall((_repo, db) => db.all('SELECT * FROM mail WHERE rid=? ORDER BY id', role.rid).map(m => ({...m})));
  const report = {cold, passed: false, checks: [], errors: [], resources: [], packets: []};
  const browser = await chromium.launch({headless: true});
  let page;
  const until = async (check, message) => {
    const end = Date.now() + 120000;
    while (Date.now() < end) { if (await check()) return; await new Promise(r => setTimeout(r, 100)); }
    throw Error(message);
  };
  const wait = async (start, cmd) => {
    let packet; await until(() => !!(packet = report.packets.slice(start).find(p => p.cmd === cmd)), 'Missing ' + cmd); return packet.data;
  };
  const ask = async (cmd, args = {}) => {
    const start = report.packets.length;
    await page.evaluate(({cmd, args}) => {
      // Native int64 writes require the client's Long object, not a JS number.
      const nativeId = id => {
        const mail = EmailCtrl.gInst().mailDat.list.find(m => m.id.dataNum === id);
        if (!mail) throw Error('Native mail ID absent: ' + id);
        return mail.id;
      };
      if (args.id !== undefined) args.id = nativeId(args.id);
      if (args.ids) args.ids = args.ids.map(m => ({id: nativeId(m.id)}));
      NetMgr.gInst().sendMsg(cmd, args);
    }, {cmd, args});
    return wait(start, cmd);
  };
  const noReward = start => assert.ok(!report.packets.slice(start).some(p => [16005, 17021, 17000, 12011].includes(p.cmd)));
  async function login() {
    if (page) { await page.close(); await until(async () => !(await (await fetch(rt.origin + '/health')).json()).online, 'Socket remains online'); }
    page = await browser.newPage({viewport: {width: 900, height: 1000}});
    page.setDefaultTimeout(120000);
    page.on('pageerror', e => report.errors.push(e.stack || String(e)));
    page.on('requestfailed', r => report.resources.push(r.url()));
    page.on('response', r => { if (r.status() >= 400) report.resources.push(r.url()); });
    page.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '20521');
      ws.on('framereceived', frame => {
        if (typeof frame.payload === 'string') return;
        const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4);
        if (recv[cmd]) report.packets.push({cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6)))});
      });
    });
    await page.goto(rt.origin + '/index.html');
    await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account);
    await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    await page.evaluate(() => LoginCtrl.gInst().connectServer());
    await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await page.waitForTimeout(3000);
  }
  const open = async () => {
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]: true}); EmailCtrl.gInst().openElUi(); });
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.emailUi)?.cp9?.numChildren > 0);
    await page.waitForTimeout(600);
  };
  async function click(view, key, title) {
    await page.waitForTimeout(500);
    const pt = await page.evaluate(({view, key, title}) => {
      let button;
      if (title) {
        const list = ViewMgr.gInst().getViewByName(ViewConst.emailUi).cp9;
        for (let i=0; i<list.numChildren; i++) if (list.getChildAt(i).data.sub === title) button = list.getChildAt(i).cp0;
      } else button = ViewMgr.gInst().getViewByName(ViewConst[view])[key];
      if (!button) throw Error('Native mail button absent');
      const b = button.getTransformedBounds(button.stage), c = document.querySelector('canvas').getBoundingClientRect();
      return {x: c.left+(b.x+b.width/2)*c.width/button.stage.stageWidth, y: c.top+(b.y+b.height/2)*c.height/button.stage.stageHeight};
    }, {view, key, title});
    await page.mouse.click(pt.x, pt.y);
  }
  const shot = async name => { await page.waitForTimeout(800); await page.screenshot({path: path.join(output, name+'.png')}); };
  try {
    await login();
    if (cold) {
      assert.deepEqual(state(), saved.state);
      await open();
      assert.equal(await page.evaluate(() => EmailCtrl.gInst().mailDat.list.filter(m => m.fjStatus === 0 && m.sub !== '普通文本邮件').length), 0);
      const start = report.packets.length;
      assert.equal((await ask(16007)).error_code, 1);
      noReward(start); assert.deepEqual(state(), saved.state);
      await page.waitForFunction(items => items.every(i => { const item = BackpackCtrl.gInst().GetItemById(i.id); return item?.quantity === i.num && item.lev === (i.lev ?? 0); }), saved.state.bag.items);
      await shot('actual-restart-mail');
      report.checks.push('Actual same-DB server restart preserves exact rewards, source attachment strings, claim times, native inventory and zero paid counters; replay grants nothing');
    } else {
      await open();
      assert.equal(await page.evaluate(() => EmailCtrl.gInst().mailDat.list.length), role.bad.length+2);
      const original = evidence();
      for (const bad of role.bad) {
        const before = state(), start = report.packets.length;
        assert.equal((await ask(16004, {id: bad.id})).code, 0);
        assert.deepEqual(state(), before); noReward(start);
      }
      assert.deepEqual(evidence(), original);
      report.checks.push('Seven malformed SQL attachments stay visible in the real client; direct claims preserve exact source SQL and give no partial reward');
      let start = report.packets.length, before = state();
      await click('emailUi', 'cp6');
      assert.equal((await wait(start, 16007)).error_code, 2);
      assert.deepEqual(state(), before); noReward(start); await shot('batch-bad-attachment-refused');
      report.checks.push('Original one-key mouse button rejects the entire batch including an earlier valid original mixed attachment; SQL and wallet unchanged');
      assert.equal((await ask(16002, {ids: role.bad.map(m => ({id: m.id}))})).code, 1);
      before = state(); assert.equal((await ask(16001, {ids: role.bad.map(m => ({id: m.id}))})).code, 0);
      assert.deepEqual(state(), before);
      report.checks.push('Reading bad attachments cannot make delete consume their SQL evidence');
      dbCall((_repo, db) => { for (const bad of role.bad) db.run('UPDATE mail SET items=? WHERE id=?', JSON.stringify({assets:[{type:-3,val:20}],items:[{base_id:100030,quantity:2,bind:0}]}), bad.id); });
      await open(); start = report.packets.length;
      await click(null, null, '原系统混合附件'); assert.equal((await wait(start, 16002)).code, 1);
      await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.emailInfoUi)?.cp18?.visible);
      start = report.packets.length; await click('emailInfoUi', 'cp18');
      assert.equal((await wait(start, 16004)).code, 1);
      assert.equal(state().wallet.res['-3'], 1500); assert.equal(state().wallet.res['-2'], 50000);
      assert.deepEqual((await wait(start, 17021)).list, [{base_id:1000050,num:10},{base_id:2,num:1000},{base_id:4,num:50000}]);
      assert.equal(state().mails.find(m => m.id === role.mixed).items, role.mixedRaw);
      await shot('original-mixed-full-reward');
      report.checks.push('Real original single-claim button grants all mixed-system assets and items exactly once with native reward popup');
      await open(); start = report.packets.length; await click('emailUi', 'cp6');
      assert.equal((await wait(start, 16007)).error_code, 1); await wait(start, 17021); await wait(start, 16000);
      const after = state(); assert.equal(after.wallet.res['-3'], 1500+20*role.bad.length);
      assert.equal(after.bag.items.find(i => i.base_id === 100030 && i.bind === 0).num, 2*role.bad.length);
      assert.deepEqual(after.bag.items.find(i => i.id === role.protectedItem.id), role.protectedItem);
      assert.deepEqual(after.bag.metadata, {keep:'mail-attachment'}); assert.deepEqual(after.wallet.metadata, {keep:'mail-attachment'});
      assert.equal(after.recharge?.total_paid ?? 0, 0); assert.equal(after.mails.find(m => m.id === role.plain).status, 0);
      start = report.packets.length; assert.equal((await ask(16007)).error_code, 1); noReward(start); assert.deepEqual(state(), after);
      await login(); assert.deepEqual(state(), after); await open(); await shot('repaired-batch-exact-rewards');
      await fs.writeFile(fixtureFile, JSON.stringify({role, state: after}));
      report.checks.push('Repairing source SQL permits complete original rewards via the real batch button, preserving unbound items, protected equipment, metadata and plain unread mail; relogin and replay agree');
    }
    assert.deepEqual(report.errors, []); assert.deepEqual(report.resources, []); report.passed = true;
  } catch (error) {
    report.failure = error.stack || String(error); process.exitCode = 1;
    await page?.screenshot({path:path.join(output,'failure.png')}).catch(() => {});
  } finally {
    await fs.writeFile(path.join(output,'report.json'), JSON.stringify(report, (_k,v) => typeof v === 'bigint' ? String(v) : v, 2));
    await browser.close();
  }
  console.log(JSON.stringify({output, passed:report.passed, checks:report.checks, failure:report.failure}));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
