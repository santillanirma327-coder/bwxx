// Current-natural-date point-draw mouse flow and genuine same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:21010'); assert.equal(process.env.WS_PORT, '21011'); assert.equal(process.env.OPEN_TIME, '0');
  assert.ok(rt.dbFile.split(path.sep).includes('consume-progress-state'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { legacyDrawPeriod } = await import('../src/game/services/legacyDrawSchedule.ts');
  const { RES_ATTR, resourceLabelOfItem, labelToAttr } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = legacyDrawPeriod(world,'point'); assert.ok(term);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'consume-progress-state-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'point_draw_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '点将保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = kind==='legacy'?{}:{term_start:term.start,term_id:term.id,wish:0,had:{},remain:1,first_red:0,free_at:world.now()+86400,gold_date:new Date((world.now()+28800)*1000).toISOString().slice(0,10),gold_used:0,metadata:{keep:kind}};
      p.set('activity',{pjsets:state,untouched:{keep:7},charger:{marker:'kept'},jade:{marker:'kept'},...(kind==='legacy'?{}:{consume:{total:kind==='gold'?2147483147:1000,claimed:[1],metadata:{keep:kind}}})});p.set('wallet',{res:{[RES_ATTR.gold]:10000,[RES_ATTR.call_score_max]:1000}});
      p.set('bag', { items: kind !== 'legacy' ? [] : [{ id: 1000, base_id: 1000400, num: 30, bind: 0 }], next_id: 1001 }); assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'activity', 'artifact'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'activity'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'activity'));
  const tokens = snapshot => snapshot.bag.items.filter(i => i.base_id === 1000400).reduce((n, i) => n + i.num, 0);
  const report = { cold, term: { start: term.start, id: term.id }, passed: false, checks: [], errors: [], resources: [], nativeErrors: [], packets: [], requests: [] };
  const browser = await chromium.launch({ headless: true, args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'] }); let page, candidate, injected;
  async function until(fn, message) { const end = Date.now() + 120000; while (Date.now() < end) { if (await fn()) return; await new Promise(r => setTimeout(r, 100)); } throw Error(message); }
  async function wait(start, cmd) { let packet; await until(() => !!(packet = report.packets.slice(start).find(p => p.cmd === cmd)), 'Missing response ' + cmd); return packet.data; }
  async function ask(cmd, args = {}) { const start = report.packets.length; await page.evaluate(({ cmd, args }) => NetMgr.gInst().sendMsg(cmd, args), { cmd, args }); return wait(start, cmd); }
  async function makePage() {
    const p = await browser.newPage({ viewport: { width: 900, height: 1000 } }); p.setDefaultTimeout(120000);
    p.on('pageerror', e => report.errors.push(String(e))); p.on('requestfailed', r => report.resources.push(r.url()));
    p.on('response', r => { if (r.status() >= 400) report.resources.push(r.url()); });
    p.on('websocket', ws => {
      assert.equal(new URL(ws.url()).port, '21011');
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
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /累计消费存档异常/); return; }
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
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); DesenoActivityCtrl.gInst().openDesenoActivityUi(12); });
    await page.waitForFunction(() => { const v = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[12]; return v?.m_curModel?.scmd30607Data?.term_id > 0 && v.freeBtn1?.stage && v.onceBtn2?.stage; });
    await ask(30607);
    await page.waitForTimeout(1000);
  }
  async function click(name) {
    const point = await page.evaluate(name => {
      const panel = ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[12];
      let claimButton; if(name==='claim2'){const list=ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[16].shopList;for(let i=0;i<list.numChildren;i++){const r=list.getChildAt(i);if(r.data?.task_id===2)claimButton=r.buyBtn;}}
      const button = name==='claim2'?claimButton:name === 'paidConfirm' ? ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi).confirmBtn : name === 'stageGroup' ? panel.cpG1 : name === 'wishConfirm' ? ViewMgr.gInst().getViewByName(ViewConst.pjSetsWishUi).cpB1 : name === 'wishFirst' ? ViewMgr.gInst().getViewByName(ViewConst.pjSetsWishUi).cpL1.getChildAt(0).m_itemSlotGroup[0].cpCk1 : panel[name];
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
    }, 'Complete consume rewards and every item icon');
    await page.waitForTimeout(1000); await shot(name); await page.evaluate(() => ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi).closeGetAwardUi()); await page.waitForTimeout(500);
  }
  async function draw(expected, times = 10, name = 'original-ten-draw', paid = false) {
    if (expected) await open(); const start = report.packets.length, sent = report.requests.length; await click(times === 10 ? 'onceBtn2' : 'onceBtn1');
    if (paid) {
      let confirmation=false;
      await until(async()=>report.packets.slice(start).some(p=>p.cmd===30609)||(confirmation=await page.evaluate(()=>!!ViewMgr.gInst().getViewByName(ViewConst.recruitTipsUi)?.confirmBtn?.stage)), 'Native paid response or confirmation');
      if(confirmation){await page.waitForTimeout(300);await click('paidConfirm');}
      report.paidControls??=[];report.paidControls.push({name,confirmation});
    }
    const reply = await wait(start, 30609); assert.equal(reply.res, expected); assert.deepEqual(report.requests.slice(sent).find(p => p.cmd === 30609)?.data, { times });
    if (expected) await reward(name);
    else { assert.ok(!report.packets.slice(start).some(p => [12011, 17000, 17001, 17021, 20000, 20002, 12391].includes(p.cmd))); await page.waitForTimeout(500); }
    return reply;
  }

  const point=snap=>snap.activity.pjsets;
  const count=(snap,id)=>snap.bag.items.filter(i=>i.base_id===id).reduce((n,i)=>n+i.num,0);
  async function nativeDraw(role,times,name,paid=false) {
    const before=state(role),start=report.packets.length,reply=await draw(1,times,name,paid),after=state(role);
    assert.deepEqual(after.hero,before.hero);assert.deepEqual(after.activity.charger,before.activity.charger);assert.deepEqual(after.activity.jade,before.activity.jade);assert.deepEqual(after.activity.untouched,before.activity.untouched);
    const popup=report.packets.slice(start).find(p=>p.cmd===17021&&p.data.notice_type===11)?.data;assert.ok(popup);
    for(const item of popup.list){const label=resourceLabelOfItem(item.base_id),attr=label&&labelToAttr(label);if(attr!==undefined&&attr!==false)assert.equal((after.wallet.res[attr]??0)-(before.wallet.res[attr]??0),item.num-(item.base_id===2&&paid?(times===10?5000:500):0));else assert.equal(count(after,item.base_id)-count(before,item.base_id),item.num);}
    return{before,after,reply,start,popup};
  }
  async function openConsume(){
    await ask(19329);await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DesenoActivityCtrl.gInst().openDesenoActivityUi(16);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[16]?.shopList?.numChildren>0);await ask(19329);await page.waitForTimeout(900);
  }
  async function claim(expected,name){const start=report.packets.length,sent=report.requests.length;await click('claim2');const reply=await wait(start,19331);assert.equal(reply.res,expected);assert.deepEqual(report.requests.slice(sent).find(p=>p.cmd===19331)?.data,{task_id:2});if(expected)await reward(name);else assert.ok(!report.packets.slice(start).some(p=>[17021,12011,17001,19330].includes(p.cmd)));}
  try {
    const normal=roles[0],legacy=roles[1],gold=roles[2];
    if(cold){
      injected={role:normal,original:saved.original};assert.equal(row(normal).data,saved.damaged);await login(normal,0);assert.equal(row(normal).data,saved.damaged);await shot('cold-consume-login-refused');write(normal,saved.original);injected=undefined;await login(normal);assert.deepEqual(state(normal),saved.states[normal.rid]);
      const oldClaim=state(normal);assert.equal((await ask(19331,{task_id:2})).res,0);assert.deepEqual(state(normal),oldClaim);const r=await nativeDraw(normal,1,'cold-native-paid-consume-continues',true);assert.equal(r.after.activity.consume.total,r.before.activity.consume.total+500);assert.deepEqual(r.after.activity.consume.claimed,r.before.activity.consume.claimed);
      await login(gold);assert.deepEqual(state(gold),saved.states[gold.rid]);await open();const boundary=state(gold);await draw(0,1,'cold-max-consume-refuses',true);assert.deepEqual(state(gold),boundary);await shot('cold-max-consume-refused');
      await login(legacy);assert.deepEqual(state(legacy),saved.states[legacy.rid]);
      report.checks.push('Actual stopped-server same-DB restart refuses malformed consume before binding;repair restores exact totals/history/resources;paid continues once,claimed tier cannot repeat and max total still refuses with healthy fee quota');
    }else{
      await login(normal);await open();const before=state(normal),original=row(normal),stale=JSON.stringify({...before.activity,consume:{...before.activity.consume,total:1001}});injected={role:normal,original};write(normal,{...original,data:stale});await draw(0,1,'warm-stale-total-refused',true);assert.deepEqual(state(normal),{...before,activity:JSON.parse(stale)});await shot('warm-durable-total-refused');
      candidate=await makePage();await enter(candidate,normal,0);await candidate.close();candidate=undefined;assert.equal((await(await fetch(rt.origin+'/health')).json()).online,1);assert.equal((await ask(11102,{content:JSON.stringify({music:false,sound:true,rfScale:1})})).res,1);assert.equal(row(normal).data,stale);await disconnect();assert.equal(row(normal).data,stale);write(normal,original);injected=undefined;
      report.checks.push('Original paid mouse refuses higher legal SQL behind healthy cache before fees/rewards;actual takeover retains owner and settings/disconnect cannot erase durable total');
      await login(normal);const paid=await nativeDraw(normal,1,'native-paid500-and-consume1500',true);assert.equal(paid.after.activity.consume.total,1500);assert.equal(paid.after.wallet.res[RES_ATTR.gold],9500);assert.deepEqual(paid.after.activity.consume.claimed,[1]);assert.ok(paid.popup.list.filter(i=>i.base_id===13).reduce((n,i)=>n+i.num,0)>=5000);assert.equal(report.packets.slice(paid.start).find(p=>p.cmd===19330)?.data.total,1500);
      report.checks.push('Repair permits original paid confirmation for exact500gold,consume1000to1500 and at least5000promised experience;actual19330 carries1500 and prior history persists');
      await openConsume();await shot('native-consume1500-tier2-ready');const claimBefore=state(normal),claimRow=row(normal),claimed=JSON.stringify({...claimBefore.activity,consume:{...claimBefore.activity.consume,claimed:[1,2]}});injected={role:normal,original:claimRow};write(normal,{...claimRow,data:claimed});await claim(0,'stale-claimed-tier2-refused');assert.deepEqual(state(normal),{...claimBefore,activity:JSON.parse(claimed)});await shot('native-stale-claimed-tier2-refused');await disconnect();assert.equal(row(normal).data,claimed);write(normal,claimRow);injected=undefined;
      await login(normal);await openConsume();const claimGood=state(normal);await claim(1,'native-consume-tier2-exact200');const afterClaim=state(normal);assert.equal(count(afterClaim,1000050)-count(claimGood,1000050),200);assert.equal(afterClaim.activity.consume.total,1500);assert.deepEqual(afterClaim.activity.consume.claimed,[1,2]);const stable=state(normal);assert.equal((await ask(19331,{task_id:2})).res,0);assert.deepEqual(state(normal),stable);
      report.checks.push('Original cumulative tier2 button refuses durable already-claimed history behind old UI with zero duplicate items;repair grants exactly200 recruitment items once and retains total1500');
      await login(gold);const edge=await nativeDraw(gold,1,'native-exact-int32-consume-max',true);assert.equal(edge.after.activity.consume.total,2147483647);assert.equal(edge.after.wallet.res[RES_ATTR.gold],9500);assert.equal(point(edge.after).gold_used,1);const max=state(gold);await draw(0,1,'native-max-plus500-refused',true);assert.deepEqual(state(gold),max);await shot('native-max-plus500-refused');
      report.checks.push('Original paid reaches exact signed-int32 max with500gold;next paid refuses final overflow despite19 remaining paid uses and9500gold,without reward/history/resource changes');
      await login(legacy);const ticket=await nativeDraw(legacy,1,'legacy-ticket-keeps-consume-zero');assert.equal(tokens(ticket.after),tokens(ticket.before)-1);assert.equal(ticket.after.activity.consume.total,0);assert.deepEqual(ticket.after.activity.consume.claimed,[]);
      report.checks.push('Legacy ticket native single spends one ticket and keeps accumulated consumption at zero');
      await login(normal);await open();const goodFinal=row(normal),damaged=JSON.stringify({...state(normal).activity,consume:{...state(normal).activity.consume,total:'1500'}});injected={role:normal,original:goodFinal};write(normal,{...goodFinal,data:damaged});const final=state(normal);await draw(0,1,'bad-consume-refused-before-cold',true);assert.deepEqual(state(normal),final);await disconnect();assert.equal(row(normal).data,damaged);
      await fs.writeFile(fixtureFile,JSON.stringify({roles,states:{[normal.rid]:{...final,activity:JSON.parse(goodFinal.data)},[legacy.rid]:state(legacy),[gold.rid]:state(gold)},original:goodFinal,damaged}));report.checks.push('Malformed consume evidence survives final original paid refusal and disconnect for real same-DB cold restart');
    }
    await disconnect();assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
  }catch(error){report.failure=error.stack;process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await candidate?.close().catch(()=>{});await disconnect().catch(()=>{});if(!report.passed&&injected)write(injected.role,injected.original);await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?String(value):value,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
