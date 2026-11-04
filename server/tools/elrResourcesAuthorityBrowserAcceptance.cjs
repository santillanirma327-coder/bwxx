// Original illusion reward icon, portal and confirmation mouse flow; real same-DB restart.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
  const rt = settings(), cold = process.argv.includes('--cold');
  assert.equal(rt.origin, 'http://127.0.0.1:21090'); assert.equal(process.env.WS_PORT, '21091'); assert.equal(process.env.OPEN_TIME, '0');
  assert.equal(process.env.WORLD_LEVEL, '108');
  assert.ok(rt.dbFile.split(path.sep).includes('elr-resources-authority'));
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const {getElr}=await import('../src/game/modules/activity/kingdom.ts');
  const { GameData } = await import('../src/data/configLoader.ts'), { legacyDrawPeriod } = await import('../src/game/services/legacyDrawSchedule.ts');
  const { RES_ATTR, resourceLabelOfItem, labelToAttr } = await import('../src/game/services/attrs.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
  const data = new GameData(path.join(__dirname, '../data/config'));
  const world = { deps: { data, config: { openTime: 0 } }, now: () => Math.floor(Date.now() / 1000) };
  const term = legacyDrawPeriod(world,'point'); assert.ok(term);
  const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), send = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/send.json')));
  const output = path.join(rt.outputRoot, 'elr-resources-authority-browser-' + Date.now()), fixtureFile = path.join(rt.outputRoot, 'fixture.json'); await fs.mkdir(output, { recursive: true });
  const dbCall = fn => { const db = new Db(rt.dbFile); try { return fn(new Repo(db), db); } finally { db.close(); } };
  const saved = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : undefined;
  const roles = saved?.roles ?? dbCall(repo => {
    assert.equal(repo.allRoles(1).length, 0); return ['normal', 'legacy', 'gold'].map((kind, i) => {
      const account = 'elr_resources_state_' + Date.now() + '_' + i, a = repo.findOrCreateAccount({ account, zoneId: 1 });
      const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '资源验收' + i, lev: 180, career: 0, sex: 1, realm: 1, gold: 0 }));
      p.set('hero', { heroes: [createHero(105010, 1, 100, 6)], next_id: 2, max_num: 100, buy_count: 0 }); p.set('formation', { pos: { '1': 1 } });
      const state = kind==='legacy'?{}:{term_start:term.start,term_id:term.id,wish:0,had:{},remain:1,first_red:0,free_at:world.now()+86400,gold_date:new Date((world.now()+28800)*1000).toISOString().slice(0,10),gold_used:0,metadata:{keep:kind}};
      p.set('activity',{pjsets:state,untouched:{keep:7},charger:{marker:'kept'},jade:{marker:'kept'},consume:{total:1000,claimed:[1],metadata:{keep:kind}},up_level:[],...(kind==='legacy'?{}:{weekend:{date:kind==='gold'?'2099-12-31':new Date((world.now()+28800)*1000).toISOString().slice(0,10),ids:kind==='gold'?[1,1,3]:[],metadata:{keep:kind}}})});p.set('wallet',{res:{[RES_ATTR.gold]:10000,[RES_ATTR.call_score_max]:1000}});
      if(kind==='legacy'){const old=getElr({world},p);p.set('elr',{layer:3,money:1000,set_mod:1,set_award:1,award_sel:1,cells:old.cells,metadata:{keep:kind}});}else{const elr=getElr({world},p);elr.layer=3;elr.money=1000;elr.set_mod=1;elr.set_award=1;elr.tri=kind==='gold'?10:5;elr.had=kind==='gold'?65535:7;elr.eyes=2;elr.gualing=kind==='gold'?12:0;elr.award_sel=kind==='gold'?2:0;elr.shop=kind==='gold'?{'999999':2}:{};elr.metadata={keep:kind};p.markDirty('elr');}
      p.set('bag', { items: kind !== 'legacy' ? [] : [{ id: 1000, base_id: 1000400, num: 30, bind: 0 }], next_id: 1001 }); assert.ok(p.flush(true)); return { account, rid: p.rid, kind };
    });
  });
  const state = role => dbCall(repo => Object.fromEntries(['hero', 'bag', 'wallet', 'activity', 'artifact', 'elr', 'hangup', 'recharge', 'dailyTask'].map(k => [k, repo.loadModule(role.rid, k, undefined)])));
  const row = role => dbCall((_repo, db) => db.get('SELECT data,updated_at FROM role_module WHERE rid=? AND module=?', role.rid, 'elr'));
  const write = (role, value) => dbCall((_repo, db) => db.run('UPDATE role_module SET data=?,updated_at=? WHERE rid=? AND module=?', value.data, value.updated_at, role.rid, 'elr'));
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
      assert.equal(new URL(ws.url()).port, '21091');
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
    assert.equal(reply.code, expected); if (!expected) { assert.match(reply.msg, /幻境商店存档异常/); return; }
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
  async function shot(name){await page.screenshot({path:path.join(output,name+'.png')});}
  const count=(snap,id)=>snap.bag.items.filter(i=>i.base_id===id).reduce((n,i)=>n+i.num,0);
  async function clickButton(view,child){
    const point=await page.evaluate(({view,child})=>{const root=ViewMgr.gInst().getViewByName(ViewConst[view]);const button=child.split('.').reduce((v,k)=>v?.[k],root);if(!button?.stage||!button.visible)throw Error('Original button missing '+view+'/'+child);const stage=button.stage,b=button.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==button)hit=hit.parent;if(hit!==button)throw Error('Original button obscured '+view+'/'+child);return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};},{view,child});await page.mouse.click(point.x,point.y);
  }

  async function openGate(){
    await page.evaluate(()=>{ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true});ElrCtrl.gInst().opMain();});
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.elrMain)?.baseDt);
    await page.waitForTimeout(2000);
    await page.evaluate(()=>ViewMgr.gInst().closeExceptPointView({[ViewConst.mainUpUi]:true,[ViewConst.elrMain]:true}));
    await page.waitForTimeout(500);
  }

  async function eyeDialog(){await clickButton('elrMain','cp38');await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi)?.okBtn?.stage);await page.waitForTimeout(500);}
  async function eye(expected,name){const start=report.packets.length,sent=report.requests.length;await clickButton('aletNormalUi','okBtn');assert.equal((await wait(start,20607)).res,expected);assert.ok(report.requests.slice(sent).some(p=>p.cmd===20607));await page.waitForTimeout(1300);if(name)await shot(name);if(!expected)assert.ok(!report.packets.slice(start).some(p=>[20602,20606,17021,17001].includes(p.cmd)));return start;}
  async function nativeEye(role,name){
    await openGate();await eyeDialog();const before=state(role);await eye(1,name);const after=state(role);assert.equal(after.elr.eyes,(before.elr.eyes??2)-1);
    const changed=after.elr.cells.flatMap((c,i)=>JSON.stringify(c)===JSON.stringify(before.elr.cells[i])?[]:[i]);assert.equal(changed.length,1);assert.equal(before.elr.cells[changed[0]].status,1);assert.equal(after.elr.cells[changed[0]].status,2);
    for(const key of ['tri','had','gualing','money','layer','total'])assert.equal(after.elr[key],before.elr[key]??(key==='layer'?1:0));
    assert.deepEqual(after.elr.metadata,before.elr.metadata);assert.deepEqual(after.elr.shop,before.elr.shop??{});for(const key of ['bag','wallet','hero','activity'])assert.deepEqual(after[key],before[key]);
    assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.elrMain).cp44.text),String(after.elr.eyes));return{before,after};
  }
  async function flip(type,expected,name){
    const point=await page.evaluate(type=>{const l=ViewMgr.gInst().getViewByName(ViewConst.elrMain).cp40,r=Array.from({length:l.numChildren},(_,i)=>l.getChildAt(i)).find(r=>r.data?.eType===type&&[1,2].includes(r.data.status)),b=r?.cp20;if(!b?.stage||!b.visible)throw Error('Original covered reward cell unavailable '+type);const stage=b.stage,box=b.getTransformedBounds(stage),c=document.querySelector('canvas').getBoundingClientRect(),x=box.x+box.width/2,y=box.y+box.height/2;let hit=stage.$hitTest(x,y);while(hit&&hit!==b)hit=hit.parent;if(hit!==b)throw Error('Original reward cell obscured '+type);return{x:c.left+x*c.width/stage.stageWidth,y:c.top+y*c.height/stage.stageHeight};},type);
    const start=report.packets.length,sent=report.requests.length;await page.mouse.click(point.x,point.y);assert.equal((await wait(start,20605)).res,expected);assert.equal(report.requests.slice(sent).find(p=>p.cmd===20605)?.data.op_type,1);await page.waitForTimeout(1600);if(name)await shot(name);if(!expected)assert.ok(!report.packets.slice(start).some(p=>[20602,20606,17021,17001].includes(p.cmd)));return start;
  }
  async function nativeFlip(role,type,name){const before=state(role);await flip(type,1,name);const after=state(role);assert.equal(after.elr.tri,before.elr.tri+(type===2?1:0));assert.equal(after.elr.had,before.elr.had+(type===2?1:0));assert.equal(after.elr.eyes,before.elr.eyes+(type===3?1:0));assert.equal(after.elr.money,before.elr.money+(type===4?20:0));for(const key of ['gualing','layer','total','shop','metadata'])assert.deepEqual(after.elr[key],before.elr[key]);for(const key of ['bag','wallet','hero','activity'])assert.deepEqual(after[key],before[key]);assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.elrMain).cp43.text),String(after.elr.tri));assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.elrMain).cp49.text),after.elr.had+'/宝箱');assert.ok((await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.elrMain).cp53.text)).includes(after.elr.had+'/6'));assert.equal(await page.evaluate(()=>ViewMgr.gInst().getViewByName(ViewConst.elrMain).cp44.text),String(after.elr.eyes));return{before,after};}
  try{
    const normal=roles[0],legacy=roles[1],history=roles[2];
    if(cold){
      injected={role:normal,original:saved.original};assert.equal(row(normal).data,saved.damaged);await login(normal,0);assert.equal(row(normal).data,saved.damaged);await shot('cold-bad-eyes-login-refused');write(normal,saved.original);injected=undefined;await login(normal);assert.deepEqual(state(normal),saved.states[normal.rid]);
      const next=await nativeEye(normal,'cold-native-eye-one-spend-one-cell');await login(normal);assert.deepEqual(state(normal).elr,next.after.elr);await login(legacy);assert.deepEqual(state(legacy),saved.states[legacy.rid]);await login(history);assert.deepEqual(state(history),saved.states[history.rid]);
      report.checks.push('Stopped-server same-DB restart refuses malformed eyes before binding;repair restores exact resources/cells;original eye icon+confirmation spends1reveals1,visible count and another login match durable state');
    }else{
      await login(normal);await openGate();await eyeDialog();const before=state(normal),original=row(normal),damaged=JSON.stringify({...before.elr,eyes:'bad'});injected={role:normal,original};write(normal,{...original,data:damaged});await eye(0,'warm-bad-eyes-confirmation-refused');assert.deepEqual(state(normal),{...before,elr:JSON.parse(damaged)});
      candidate=await makePage();await enter(candidate,normal,0);await candidate.close();candidate=undefined;assert.equal((await(await fetch(rt.origin+'/health')).json()).online,1);assert.equal((await ask(11102,{content:JSON.stringify({music:false,sound:true,rfScale:1})})).res,1);assert.equal(row(normal).data,damaged);await disconnect();assert.equal(row(normal).data,damaged);write(normal,original);injected=undefined;
      report.checks.push('Actual eye icon and alert confirmation reject bad SQL hidden behind warm cache;takeover/settings/disconnect preserve the exact damaged evidence and original cells');
      await login(normal);await nativeEye(normal,'native-eye-one-spend-one-cell');const tri=await nativeFlip(normal,2,'native-trigram-exact-plus1');assert.equal(tri.after.elr.tri,6);assert.equal(tri.after.elr.had,8);const eyes=await nativeFlip(normal,3,'native-eye-cell-exact-plus1');assert.equal(eyes.after.elr.eyes,2);await login(normal);assert.deepEqual(state(normal).elr,eyes.after.elr);
      report.checks.push('Repair permits original eye confirmation,one spend/one reveal;real trigrams and eye cells add exact1tri/1had/1eye,visible counts and relogin match without wallet/bag changes');
      await login(legacy);const old=await nativeEye(legacy,'legacy-missing-resources-native-eye');assert.equal(old.after.elr.eyes,1);assert.equal(old.after.elr.tri,0);assert.equal(old.after.elr.had,0);assert.equal(old.after.elr.metadata.keep,'legacy');
      report.checks.push('Legacy optional resources use original2eyes default and spend1atomically,initial zero counters and metadata remain compatible');
      await login(history);await openGate();const max=state(history);await flip(2,0,'uint16-had-max-refuses-overflow');assert.deepEqual(state(history),max);const coins=await nativeFlip(history,4,'native-max-had-preserved-20coins');assert.equal(coins.after.elr.had,65535);assert.equal(coins.after.elr.gualing,12);assert.equal(coins.after.elr.money,1020);assert.equal(coins.after.elr.shop['999999'],2);
      report.checks.push('Original maxuint16 cumulative count refuses overflowing trigrams cell;unrelated coin cell still adds20and preserves65535had/12gualing/retired shop history');
      await login(normal);await openGate();await eyeDialog();const originalFinal=row(normal),finalDamaged=JSON.stringify({...state(normal).elr,eyes:'bad'});injected={role:normal,original:originalFinal};write(normal,{...originalFinal,data:finalDamaged});const final=state(normal);await eye(0,'bad-eyes-final-refusal-before-cold');assert.deepEqual(state(normal),final);await disconnect();assert.equal(row(normal).data,finalDamaged);
      await fs.writeFile(fixtureFile,JSON.stringify({roles,states:{[normal.rid]:{...final,elr:JSON.parse(originalFinal.data)},[legacy.rid]:state(legacy),[history.rid]:state(history)},original:originalFinal,damaged:finalDamaged}));report.checks.push('Final malformed eyes survive original confirmation refusal and disconnect for genuine cold restart');
    }
    await disconnect();assert.deepEqual(report.errors,[]);assert.deepEqual(report.resources,[]);assert.deepEqual(report.nativeErrors,[]);report.passed=true;
  }catch(error){report.failure=error.stack;process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}
  finally{await candidate?.close().catch(()=>{});await disconnect().catch(()=>{});if(!report.passed&&injected)write(injected.role,injected.original);await fs.writeFile(path.join(output,'report.json'),JSON.stringify(report,(_key,value)=>typeof value==='bigint'?String(value):value,2));await browser.close();}
  console.log(JSON.stringify({output,passed:report.passed,checks:report.checks,failure:report.failure}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
