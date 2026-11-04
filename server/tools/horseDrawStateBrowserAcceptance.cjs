// Current-natural-date horse-draw mouse flow and genuine same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:20980'); assert.equal(process.env.WS_PORT, '20981'); assert.equal(process.env.OPEN_TIME, '0');
  assert.ok(rt.dbFile.split(path.sep).includes('horse-draw-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { horseDrawSchedule } = await import('../src/game/services/horseDrawSchedule.ts');
  const { RES_ATTR, resourceLabelOfItem, labelToAttr } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = horseDrawSchedule(world); assert.ok(term);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'horse-draw-state-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'horse_draw_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '马庄保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = kind==='legacy'?{}:{term_start:term.start,term_id:term.config.term_id,total:kind==='normal'?30:0,free_at:world.now()+86400,claimed:[],gold_date:new Date((world.now()+28800)*1000).toISOString().slice(0,10),gold_used:kind==='gold'?19:0,metadata:{keep:kind}};
      p.set('activity',{charger:state,untouched:{keep:7},jade:{marker:'kept'},pjsets:{marker:'kept'}});p.set('wallet',{res:{[RES_ATTR.gold]:10000,[RES_ATTR.call_score_max]:1000}});
      p.set('bag', { items: kind === 'gold' ? [] : [{ id: 1000, base_id: 1000410, num: 30, bind: 0 }], next_id: 1001 }); assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'activity', 'artifact'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'activity'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'activity'));
  const tokens = snapshot => snapshot.bag.items.filter(i => i.base_id === 1000410).reduce((n, i) => n + i.num, 0);
  const report = { cold, term: { start: term.start, id: term.config.term_id }, passed: false, checks: [], errors: [], resources: [], nativeErrors: [], packets: [], requests: [] };
  const browser = await chromium.launch({ headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] }); let page, candidate, injected;
  async function until(fn, message) { const end = Date.now() + 120000; while (Date.now() < end) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); } throw Error(message); }
  async function wait(start, cmd) { let packet; await until(() => !!(packet = report.packets.slice(start).find(p => p.cmd === cmd)), 'Missing response ' + cmd); return packet.data; }
  async function ask(cmd, args = {}) { const start = report.packets.length; await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args }); return wait(start, cmd); }
  async function makePage() {
    const p = await browser.newPage({ viewport: { width: 900, height: 1000 } }); p.setDefaultTimeout(120000);
    p.on('pageerror', e => report.errors.push(String(e))); p.on('requestfailed', r => report.resources.push(r.url()));
    p.on('response', r => { if (r.status() >= 400) report.resources.push(r.url()); });
    p.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '20981');
      for (const [event, schemas, target] of [['framereceived', recv, report.packets], ['framesent', send, report.requests]]) ws.on(event, f => {
        if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4);
        if (schemas[cmd]) target.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) });
      });
    });
    return p;
  }
  async function enter(p, role, expected) {
    await p.goto(rt.origin + '/index.html'); await p.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await p.evaluate(a => LoginCtrl.gInst().startLogin(a), role.account); await p.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    const start = report.packets.length; await p.evaluate(() => LoginCtrl.gInst().connectServer()); const reply = await wait(start, 10006);
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /决胜马庄存档异常/); return; }
    await p.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
    await p.evaluate(() => { globalThis.__recruitErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent;
      n.dispatchEvent = function () { try { return dispatch.apply(this, arguments); } catch (e) { __recruitErrors.push(e.stack || String(e)); throw e; } }; });
    await p.waitForTimeout(2500);
  }
  async function disconnect() {
    if (!page) return; report.nativeErrors.push(...await page.evaluate(() => globalThis.__recruitErrors ?? []).catch(() => []));
    await page.close(); page = undefined; await until(async () => !(await (await fetch(rt.origin + '/health')).json()).online, 'Socket cleanup');
  }
  async function login(role, expected = 1) { await disconnect(); page = await makePage(); await enter(page, role, expected);
    if (expected) await ask(11102, { content: JSON.stringify({ music: true, sound: true, rfScale: 1 }) }); }
  async function open() {
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); DesenoActivityCtrl.gInst().openDesenoActivityUi(13); });
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[13]; return v?.m_curModel?.scmd30611Data?.term_id > 0 && v.freeBtn1?.stage && v.onceBtn2?.stage; });
    await page.waitForTimeout(1000);
  }
  async function click(name) {
    const point = await page.evaluate(name => {
      const panel = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[13];
      const button = name === 'paidConfirm' ? ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi).confirmBtn : name === 'stageGroup' ? panel.group.getChildByName('cpG0') : panel[name];
      const stage = button.stage, b = button.getTransformedBounds(stage), c = document.querySelector('canvas').getBoundingClientRect();
      const x = b.x + b.width / 2, y = b.y + b.height / 2; let hit = stage.$hitTest(x, y);
      while (hit && hit !== button) hit = hit.parent; if (hit !== button) throw Error('Original control obscured: ' + name);
      return { x: c.left + x * c.width / stage.stageWidth, y: c.top + y * c.height / stage.stageHeight };
    }, name); await page.mouse.click(point.x, point.y);
  }
  async function shot(name) { await page.screenshot({ path: path.join(output, name + '.png') }); }
  async function reward(name) {
    await until(async () => {
      const shown = await page.evaluate(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.gALtRslt), b = ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);
        return { whole: !!(v?.visible && v.group?.scaleY === 1 && v.hero_bones?.isFinishLoaded && v.nameLab?.text),
          items: !!(b?.visible && b.group?.scaleY === 1 && b.itemList?.length > 0 && b.index === b.itemList.length && b.itemList.every(i => i.visible && i.nameLabel?.text && i.item?.visible && i.item.getChildByName('itemGroup')?.getChildByName('upGroup')?.getChildByName('iconImg')?.texture)) }; });
      if (shown.whole) { await page.waitForTimeout(1000); await shot(name + '-whole'); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.gALtRslt).closeGetAwardUi()); return false; }
      return shown.items;
    }, 'Complete artifact model and every item icon');
    await page.waitForTimeout(1000); await shot(name); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi()); await page.waitForTimeout(500);
  }
  async function draw(expected, times = 10, name = 'original-ten-draw', paid = false) {
    if (expected) await open(); const start = report.packets.length, sent = report.requests.length; await click(times === 10 ? 'onceBtn2' : paid ? 'onceBtn1' : 'freeBtn1');
    if (paid) { await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi)?.confirmBtn?.stage); await page.waitForTimeout(300); await click('paidConfirm'); }
    const reply = await wait(start, 30612); assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 30612)?.data, { times });
    if (expected) await reward(name);
    else { assert.ok(!report.packets.slice(start).some(p => [12011, 17000, 17001, 17021, 20000, 20002, 12391].includes(p.cmd))); await page.waitForTimeout(500); }
    return reply;
  }
  async function claim(expected) {
    if (expected) await open(); const start = report.packets.length, sent = report.requests.length; await click('stageGroup'); const reply = await wait(start, 30613);
    assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 30613)?.data, { stage: 10 });
    if (expected) { const popup = await wait(start, 17021); assert.deepEqual(popup.list, [{ base_id: 1000410, num: 2 }]); await reward('native-stage10-two-tokens'); }
    else assert.ok(!report.packets.slice(start).some(p => [12011, 17000, 17001, 17021, 20000, 20002, 12391].includes(p.cmd)));
    return reply;
  }

  const count=(snap,id)=>snap.bag.items.filter(i=>i.base_id===id).reduce((n,i)=>n+i.num,0);
  const horse=snap=>snap.activity.charger;
  function outcome(before,after,start,times) {
    assert.deepEqual(after.hero,before.hero);assert.equal(horse(after).total,(horse(before).total??0)+times);
    assert.deepEqual(after.activity.untouched,before.activity.untouched);assert.deepEqual(after.activity.jade,before.activity.jade);assert.deepEqual(after.activity.pjsets,before.activity.pjsets);
    const popup=report.packets.slice(start).find(p=>p.cmd===17021&&p.data.notice_type===11)?.data;assert.ok(popup);
    for(const item of popup.list){const label=resourceLabelOfItem(item.base_id),attr=label&&labelToAttr(label);if(attr!==undefined&&attr!==false)assert.equal((after.wallet.res[attr]??0)-(before.wallet.res[attr]??0),item.num);else assert.equal(count(after,item.base_id)-count(before,item.base_id),item.num);}
    return popup;
  }
  async function nativeDraw(role,times,name,paid=false) {const before=state(role),start=report.packets.length,reply=await draw(1,times,name,paid),after=state(role);outcome(before,after,start,times);return{before,after,reply,start};}
  try {
    const normal=roles[0],legacy=roles[1],gold=roles[2];
    if(cold){
      injected={role:normal,original:saved.original};assert.equal(row(normal).data,saved.damaged);await login(normal,0);assert.equal(row(normal).data,saved.damaged);await shot('cold-horse-child-login-refused');
      write(normal,saved.original);injected=undefined;await login(normal);assert.deepEqual(state(normal),saved.states[normal.rid]);
      const r=await nativeDraw(normal,10,'cold-repaired-native-horse-ten');assert.equal(tokens(r.after),tokens(r.before)-10);assert.equal(horse(r.after).gold_used,horse(r.before).gold_used);
      const complete=state(normal);assert.equal((await ask(30613,{stage:10})).res,0);assert.deepEqual(state(normal),complete);
      await login(legacy);assert.deepEqual(state(legacy),saved.states[legacy.rid]);
      await login(gold);assert.deepEqual(state(gold),saved.states[gold.rid]);const exhausted=state(gold);assert.equal((await ask(30612,{times:1})).res,0);assert.deepEqual(state(gold),exhausted);await open();await shot('cold-gold20-exhausted');
      report.checks.push('Real stopped-server same-DB restart rejects damaged horse child before binding;row repair restores whole shared activity,currencies,items/free/paid quota;native ten continues,stage10 cannot duplicate and gold20 stays exhausted');
    }else{
      await login(normal);await open();const before=state(normal),original=row(normal),bad=JSON.stringify({...before.activity,charger:{...horse(before),total:'30'}});injected={role:normal,original};write(normal,{...original,data:bad});await claim(0);assert.deepEqual(state(normal),{...before,activity:JSON.parse(bad)});await shot('warm-horse-total-stage-refused');
      write(normal,original);await open();write(normal,{...original,data:bad});await draw(0);assert.deepEqual(state(normal),{...before,activity:JSON.parse(bad)});
      report.checks.push('Original stage10 and token ten mouse refuse string total behind healthy cache without fee,awards or changing any shared activity evidence');
      candidate=await makePage();await enter(candidate,normal,0);await candidate.close();candidate=undefined;assert.equal((await(await fetch(rt.origin+'/health')).json()).online,1);assert.equal((await ask(11102,{content:JSON.stringify({music:false,sound:true,rfScale:1})})).res,1);assert.equal(row(normal).data,bad);await disconnect();assert.equal(row(normal).data,bad);write(normal,original);injected=undefined;
      report.checks.push('Actual takeover preserves old owner;unrelated settings and real disconnect do not overwrite damaged horse child');
      await login(normal);assert.deepEqual(state(normal),before);await claim(1);const awarded=state(normal);assert.equal(tokens(awarded),tokens(before)+2);assert.deepEqual(horse(awarded).claimed,[10]);assert.equal((await ask(30613,{stage:10})).res,0);assert.deepEqual(state(normal),awarded);
      const ten=await nativeDraw(normal,10,'native-ticket-ten');assert.equal(tokens(ten.after),tokens(ten.before)-10);assert.equal(ten.after.wallet.res[RES_ATTR.gold],ten.before.wallet.res[RES_ATTR.gold]);assert.equal(horse(ten.after).gold_used,0);assert.deepEqual(horse(ten.after).claimed,[10]);
      report.checks.push('Repair permits actual stage10 mouse for exactly2 tickets once;native ten spends10 tickets,preserves gold quota and unrelated jade/point histories,all actual pool quantities persist');
      await login(legacy);const old=state(legacy),oldRow=row(legacy);await ask(30611);assert.deepEqual(row(legacy),oldRow);const free=await nativeDraw(legacy,1,'legacy-empty-child-native-free');assert.equal(tokens(free.after),tokens(old));assert.equal(free.after.wallet.res[RES_ATTR.gold],old.wallet.res[RES_ATTR.gold]);assert.equal(horse(free.after).gold_used,undefined);assert.equal(horse(free.after).claimed,undefined);assert.ok(horse(free.after).free_at>world.now());
      report.checks.push('Legacy empty charger remains unchanged by info;original free mouse initializes only actual term,total,cooldown;no token/gold spending or fabricated claimed/gold quota,other shared histories retained');
      await login(gold);await open();const goodGold=row(gold),goldBefore=state(gold),badGold=JSON.stringify({...goldBefore.activity,charger:{...horse(goldBefore),gold_used:-20}});injected={role:gold,original:goodGold};write(gold,{...goodGold,data:badGold});await draw(0,1,'negative-gold-refused',true);assert.deepEqual(state(gold),{...goldBefore,activity:JSON.parse(badGold)});await disconnect();assert.equal(row(gold).data,badGold);write(gold,goodGold);injected=undefined;await login(gold);
      const paid=await nativeDraw(gold,1,'native-gold19-to20-220-and-grass',true);assert.equal(paid.after.wallet.res[RES_ATTR.gold],paid.before.wallet.res[RES_ATTR.gold]-220);assert.equal(horse(paid.after).gold_used,20);
      const grass=report.packets.slice(paid.start).find(p=>p.cmd===17021&&p.data.notice_type===11).data.list.filter(i=>i.base_id===75).reduce((n,i)=>n+i.num,0);assert.ok(grass>=5000);assert.equal((grass-5000)%10000,0);assert.equal((await ask(30611)).remain_draw_num,0);const stableGold=state(gold);assert.equal((await ask(30612,{times:1})).res,0);assert.deepEqual(state(gold),stableGold);
      report.checks.push('Actual paid mouse and gold confirmation refuse negative counter without spending;repair allows19to20 for exactly220gold with5000promised grass plus actual pool;next request refuses exact exhausted quota');
      await login(normal);await open();const good=row(normal),damaged=JSON.stringify({...state(normal).activity,charger:{...horse(state(normal)),total:'40'}});injected={role:normal,original:good};write(normal,{...good,data:damaged});const stable=state(normal);await draw(0);assert.deepEqual(state(normal),stable);await disconnect();assert.equal(row(normal).data,damaged);
      await fs.writeFile(fixtureFile,JSON.stringify({roles,states:{[normal.rid]:{...stable,activity:JSON.parse(good.data)},[legacy.rid]:state(legacy),[gold.rid]:state(gold)},original:good,damaged}));
      report.checks.push('String child evidence survives final original ten refusal and socket cleanup for real same-DB cold restart');
    }
    await disconnect();assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
  }catch(error){report.failure=error.stack;process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await candidate?.close().catch(()=>{});await disconnect().catch(()=>{});if(!report.passed&&injected)write(injected.role,injected.original);await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?String(value):value,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
