// Natural-date shared-activity mouse flow protects weekend evidence; real same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:21050'); assert.equal(process.env.WS_PORT, '21051'); assert.equal(process.env.OPEN_TIME, '0');
  assert.ok(rt.dbFile.split(path.sep).includes('weekend-authority'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const {gainDisplay} = await import('../src/game/modules/activity/util.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { legacyDrawPeriod } = await import('../src/game/services/legacyDrawSchedule.ts');
  const { RES_ATTR, resourceLabelOfItem, labelToAttr } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = legacyDrawPeriod(world,'point'); assert.ok(term);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'weekend-authority-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'point_draw_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '点将保护' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = kind==='legacy'?{}:{term_start:term.start,term_id:term.id,wish:0,had:{},remain:1,first_red:0,free_at:world.now()+86400,gold_date:new Date((world.now()+28800)*1000).toISOString().slice(0,10),gold_used:0,metadata:{keep:kind}};
      p.set('activity',{pjsets:state,untouched:{keep:7},charger:{marker:'kept'},jade:{marker:'kept'},consume:{total:1000,claimed:[1],metadata:{keep:kind}},up_level:[],...(kind==='legacy'?{}:{weekend:{date:kind==='gold'?'2099-12-31':new Date((world.now()+28800)*1000).toISOString().slice(0,10),ids:kind==='gold'?[1,1,3]:[],metadata:{keep:kind}}})});p.set('wallet',{res:{[RES_ATTR.gold]:10000,[RES_ATTR.call_score_max]:1000}});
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
      assert.equal(new URL(ws.url()).port, '21051');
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
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /周末礼包存档异常/); return; }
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
  async function openUp(){
    await ask(19011);await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});DesenoActivityCtrl.gInst().openDesenoActivityUi(1);});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi)?.m_pageGroup?.[1]?.shopList?.numChildren>0);await ask(19011);await page.waitForTimeout(900);
  }
  async function clickUp(lev){
    const point=await page.evaluate(lev=>{
      const list=ViewMgr.gInst().getViewByName(ViewConst.desenoActivityUi).m_pageGroup[1].shopList;
      const renderer=Array.from({length:list.numChildren},(_,i)=>list.getChildAt(i)).find(r=>r.data?.lev===lev),button=renderer?.buyBtn;
      if(!button?.stage||!button.visible||!button.enabled)throw Error('Original upgrade button unavailable: '+lev);
      const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
      let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Original upgrade button obscured: '+lev);
      return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};
    },lev);await page.mouse.click(point.x,point.y);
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
  async function claim(expected,lev,name){const start=report.packets.length,sent=report.requests.length;await clickUp(lev);const reply=await wait(start,19012);assert.equal(reply.res,expected);assert.deepEqual(report.requests.slice(sent).find(p=>p.cmd===19012)?.data,{lev});if(expected)await reward(name);else assert.ok(!report.packets.slice(start).some(p=>[17021,12011,17001,19330].includes(p.cmd)));}
  const count=(snap,id)=>snap.bag.items.filter(i=>i.base_id===id).reduce((n,i)=>n+i.num,0);
  async function nativeClaim(role,lev,name){
    await openUp();const before=state(role),start=report.packets.length;await claim(1,lev,name);const after=state(role);
    assert.deepEqual(after.activity.up_level,[...(before.activity.up_level??[]),lev]);for(const k of ['consume','charger','jade','pjsets','untouched',...(before.activity.weekend?['weekend']:[])])assert.deepEqual(after.activity[k],before.activity[k]);assert.deepEqual(after.hero,before.hero);
    const configured=data.records('op_lev_award_data','1').find(r=>Number(r.lev)===lev);assert.ok(configured);const pairs=gainDisplay(configured.award),popup=report.packets.slice(start).find(p=>p.cmd===17021)?.data;assert.ok(popup);
    assert.deepEqual(popup.list.map(i=>[i.base_id,i.num]).sort((a,b)=>a[0]-b[0]),pairs.map(i=>[i.base_id,i.num]).sort((a,b)=>a[0]-b[0]));
    for(const item of pairs){const label=resourceLabelOfItem(item.base_id),attr=label&&labelToAttr(label);if(attr!==undefined&&attr!==false)assert.equal((after.wallet.res[attr]??0)-(before.wallet.res[attr]??0),item.num);else assert.equal(count(after,item.base_id)-count(before,item.base_id),item.num);}
    return{before,after};
  }
  try {
    const normal=roles[0],legacy=roles[1],history=roles[2];
    if(cold){
      injected={role:normal,original:saved.original};assert.equal(row(normal).data,saved.damaged);await login(normal,0);assert.equal(row(normal).data,saved.damaged);await shot('cold-weekend-login-refused');write(normal,saved.original);injected=undefined;await login(normal);assert.deepEqual(state(normal),saved.states[normal.rid]);
      const old=state(normal);assert.equal((await ask(19012,{lev:15})).res,0);assert.deepEqual(state(normal),old);const next=await nativeClaim(normal,25,'cold-native-level25-weekend-preserved');assert.deepEqual(next.after.activity.up_level,[15,25]);assert.deepEqual(next.after.activity.weekend,next.before.activity.weekend);const stable=state(normal);assert.equal((await ask(19012,{lev:25})).res,0);assert.deepEqual(state(normal),stable);
      await login(legacy);assert.deepEqual(state(legacy),saved.states[legacy.rid]);await login(history);assert.deepEqual(state(history),saved.states[history.rid]);const future=state(history);const info=await ask(31501);assert.equal(info.status,1);assert.equal(info.gift_list.find(g=>g.id===2).status,0);assert.equal((await ask(31502,{id:2})).res,0);assert.deepEqual(state(history),future);await openUp();await shot('cold-future-weekend-date-retained');
      report.checks.push('Actual stopped-server same-DB restart rejects malformed weekend date before binding;repair restores exact state;native level25 grants configured reward once while same-day weekend evidence and future duplicate claims survive,legacy defaults remain durable');
    }else{
      await login(normal);await openUp();const before=state(normal),original=row(normal),stale=JSON.stringify({...before.activity,weekend:{...before.activity.weekend,ids:[1,1,3]}});injected={role:normal,original};write(normal,{...original,data:stale});await claim(0,15,'warm-weekend-already-claimed-refused');assert.deepEqual(state(normal),{...before,activity:JSON.parse(stale)});assert.equal((await ask(31501)).status,0);await shot('warm-weekend-history-refused');assert.equal(row(normal).data,stale);
      candidate=await makePage();await enter(candidate,normal,0);await candidate.close();candidate=undefined;assert.equal((await(await fetch(rt.origin+'/health')).json()).online,1);assert.equal((await ask(11102,{content:JSON.stringify({music:false,sound:true,rfScale:1})})).res,1);assert.equal(row(normal).data,stale);await disconnect();assert.equal(row(normal).data,stale);write(normal,original);injected=undefined;
      report.checks.push('Original level15 mouse refuses to erase durable same-day weekend claims behind healthy old cache;31501 closes stale view,actual takeover retains owner and settings/disconnect preserve SQL evidence');
      await login(normal);const first=await nativeClaim(normal,15,'native-level15-exact-awards-weekend-preserved');assert.deepEqual(first.after.activity.up_level,[15]);assert.deepEqual(first.after.activity.weekend,first.before.activity.weekend);assert.equal(count(first.after,1000050)-count(first.before,1000050),100);const stable=state(normal);assert.equal((await ask(19012,{lev:15})).res,0);assert.deepEqual(state(normal),stable);
      report.checks.push('Repair permits original level15 mouse for configured gold/items/coin/experience with100 advancement pills exactly once and preserves current-day weekend metadata');
      await login(legacy);const oldRow=row(legacy),info=await ask(31501);assert.equal(info.status,1);assert.equal(state(legacy).activity.weekend,undefined);assert.deepEqual(row(legacy),oldRow);const old=await nativeClaim(legacy,15,'legacy-missing-weekend-native-level15');assert.deepEqual(old.after.activity.weekend,{date:'',ids:[]});
      report.checks.push('Missing legacy weekend remains absent on31501 read;real successful upgrade reward initializes only original empty weekend defaults');
      await login(history);const retired=await nativeClaim(history,15,'native-future-weekend-history-preserved');assert.equal(retired.after.activity.weekend.date,'2099-12-31');assert.deepEqual(retired.after.activity.weekend.ids,[1,1,3]);const hist=state(history);assert.equal((await ask(31501)).gift_list.find(g=>g.id===2).status,0);assert.equal((await ask(31502,{id:2})).res,0);assert.deepEqual(state(history),hist);
      report.checks.push('Future weekend date and duplicate valid claim IDs survive original15 reward and refuse weekend2 without date rewind or metadata normalization');
      await login(normal);await openUp();const futureOriginal=row(normal),futureBefore=state(normal),future=JSON.stringify({...futureBefore.activity,weekend:{date:'2099-12-31',ids:[1,2,3],metadata:{keep:'future-injection'}}});injected={role:normal,original:futureOriginal};write(normal,{...futureOriginal,data:future});await claim(0,25,'warm-future-weekend-refused');assert.equal((await ask(31501)).status,0);assert.deepEqual(state(normal),{...futureBefore,activity:JSON.parse(future)});await disconnect();assert.equal(row(normal).data,future);write(normal,futureOriginal);injected=undefined;
      report.checks.push('Original next25 button cannot rewind higher durable weekend date hidden behind earlier cache;31501 and disconnect preserve future record without rewards');
      await login(normal);await openUp();const goodFinal=row(normal),damaged=JSON.stringify({...state(normal).activity,weekend:{date:'2026-02-31',ids:[1]}});injected={role:normal,original:goodFinal};write(normal,{...goodFinal,data:damaged});const final=state(normal);await claim(0,25,'bad-weekend-native25-refused-before-cold');assert.equal((await ask(31501)).status,0);assert.deepEqual(state(normal),final);await disconnect();assert.equal(row(normal).data,damaged);
      await fs.writeFile(fixtureFile,JSON.stringify({roles,states:{[normal.rid]:{...final,activity:JSON.parse(goodFinal.data)},[legacy.rid]:state(legacy),[history.rid]:state(history)},original:goodFinal,damaged}));report.checks.push('Malformed weekend calendar date survives final actual25 refusal and socket cleanup for real same-DB cold restart');
    }
    await disconnect();assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
  }catch(error){report.failure=error.stack;process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await candidate?.close().catch(()=>{});await disconnect().catch(()=>{});if(!report.passed&&injected)write(injected.role,injected.original);await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?String(value):value,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
