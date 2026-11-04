// Six actual main-team weapons, native strengthen and achievement submission, isolated DB only.
const assert = require('node:assert/strict'), fs = require('node:fs/promises'), path = require('node:path');
const {chromium,settings}=require('./browserRuntime.cjs');
async function main() {
  const rt=settings(),cold=process.argv.includes('--cold');assert.equal(rt.origin,'http://127.0.0.1:20860');assert.equal(process.env.WS_PORT,'20861');assert.ok(rt.dbFile.replaceAll('\\','/').includes('/runtime-verification/weapon-team-gameplay/'));
  const fixtureFile=path.join(rt.outputRoot,'fixture.json'),saved=cold?JSON.parse(await fs.readFile(fixtureFile)):undefined;
  const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts');
  const { Player } = await import('../src/game/player.ts'), { createHero } = await import('../src/game/modules/hero.ts');
  const { addEquipItem, countItem } = await import('../src/game/services/item.ts');
  const { addByLabel, getByLabel } = await import('../src/game/services/wallet.ts');
  const { decode, ByteReader } = await import('../src/net/codec.ts');
  const stamp=Date.now(),root=rt.outputRoot,dbFile=rt.dbFile;
  const output = path.join(root, 'weapon-team-achievement-browser-' + stamp); await fs.mkdir(output, { recursive: true });
  const report={account:saved?.account??'weapon_team_native_'+stamp,rid:saved?.rid,checks:[],errors:[],failedRequests:[]};
  if(!cold){
  const db = new Db(dbFile);
  try {
    const repo = new Repo(db), a = repo.findOrCreateAccount({ account: report.account, zoneId: 1 });
    const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '六神兵' + String(stamp).slice(-4), lev: 160, career: 0, sex: 1, realm: 0, gold: 0 }));
    report.rid = p.rid;
    const heroes = [105010, 105020, 105030, 105050, 105060, 105130].map((base, i) => createHero(base, i + 1, 100, 6));
    p.set('hero', { heroes, next_id: 7, max_num: 100, buy_count: 0 });
    const config = JSON.parse(await fs.readFile(path.join(__dirname, '../data/config/config/hero_weapon_data.json')));
    for (const h of heroes) {
      const lev = h.id === 6 ? 4 : 5, item = addEquipItem(p, config.base_info[h.base_id].weapon_id, [{ type: 2, target: 0, value: lev, desc: '' }], lev);
      h.weapon_list = [{ id: item.id, base_id: item.base_id, pos: 1, lev, exattr: structuredClone(item.exattr) }];
    }
    p.set('formation', { pos: Object.fromEntries(heroes.map(h => [String(h.id), h.id])) });
    p.set('hangup',{cur_id:602,last_time:Math.floor(stamp/1000),reward_ids:[],free_used:0,buy_used:0,passCount:601});
    addByLabel(p, 'coin', 12000); assert.equal(p.flush(true), true);
  } finally { db.close(); }
  }
  const state = () => { const d = new Db(dbFile); try { const repo = new Repo(d), p = new Player(repo, repo.getRole(report.rid)); return {
    coin: getByLabel(p, 'coin'), universal: countItem(p, 1000150), bag:repo.loadModule(report.rid,'bag',{}),hero: repo.loadModule(report.rid, 'hero', {}), formation: repo.loadModule(report.rid, 'formation', {}), achieve: repo.loadModule(report.rid, 'achieve', {}),
  }; } finally { d.close(); } };
  const schemas = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), packets = [];
  const browser = await chromium.launch({headless:true}), page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
  page.on('pageerror', e => report.errors.push(e.stack || e.message));
  page.on('requestfailed', r => report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }));
  page.on('response', r => { if (r.status() >= 400) report.failedRequests.push({ url: r.url(), status: r.status() }); });
  page.on('websocket', ws => ws.on('framereceived', f => { if (typeof f.payload === 'string') return; const b = Buffer.from(f.payload), cmd = b.readUInt16LE(4); if (schemas[cmd]) packets.push({ cmd, data: decode(schemas[cmd], new ByteReader(b.subarray(6))) }); }));
  const wait = async (start, cmd, predicate = () => true) => { for (let n = 0; n < 400; n++) { const p = packets.slice(start).find(p => p.cmd === cmd && predicate(p.data)); if (p) return p.data; await page.waitForTimeout(50); } throw Error('Missing native response ' + cmd); };
  const native = async (cmd, fn, arg) => { const start = packets.length; await page.evaluate(fn, arg); return wait(start, cmd); };
  const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
  const entry = (list, id) => list.achieve_list.find(r => r.id === id);
  const login = async () => {
    if (page.url() !== 'about:blank') await page.waitForLoadState('networkidle', { timeout: 25000 });
    await page.goto(rt.origin+'/index.html'); await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
    await page.evaluate(a => LoginCtrl.gInst().startLogin(a), report.account); await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
    const enteredAt=packets.length;await page.evaluate(() => LoginCtrl.gInst().connectServer());assert.equal((await wait(enteredAt,10006)).code,1); await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo()&&[1,2,3,4,5,6].every(id=>!!HeroCtrl.gInst().getHeroDataByHeroId(id)));await ask(11102,{content:JSON.stringify({music:true,sound:true,rfScale:1})});
    await page.evaluate(() => ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }));
  };
  async function tap(fn,arg){await page.waitForTimeout(800);const point=await page.evaluate(({source,arg})=>{const o=(0,eval)('('+source+')')(arg),b=o.getTransformedBounds(o.stage),c=document.querySelector('canvas').getBoundingClientRect(),gx=b.x+b.width/2,gy=b.y+b.height/2,hit=o.stage.$hitTest(gx,gy);let target=hit;while(target&&target!==o)target=target.parent;return{x:c.left+gx*c.width/o.stage.stageWidth,y:c.top+gy*c.height/o.stage.stageHeight,targetReached:target===o,hit:hit?.name,control:o.name};},{source:fn.toString(),arg});assert.ok(point.x>0&&point.x<900&&point.y>0&&point.y<1000,JSON.stringify(point));(report.clicks??=[]).push(point);assert.ok(point.targetReached,'Native control is covered: '+JSON.stringify(point));await page.mouse.click(point.x,point.y);}
  try {
    if(cold){
      await login();await ask(11102,{content:JSON.stringify({music:true,sound:true,rfScale:1})});
      assert.equal(entry(await ask(12501),2901).status,2);assert.deepEqual(state(),saved.state);
      for(const id of[2901,2902])assert.equal((await ask(12503,{id})).res,0);
      assert.deepEqual(state(),saved.state);
      assert.equal((await ask(20022,{hero_id:6,pos:1})).res,1);
      const upgraded=state();assert.equal(upgraded.coin,72000);assert.equal(upgraded.universal,0);
      assert.equal(upgraded.hero.heroes.find(h=>h.id===6).weapon_list[0].lev,6);
      const owned=upgraded.bag.items.find(i=>i.id===upgraded.hero.heroes.find(h=>h.id===6).weapon_list[0].id);
      assert.equal(owned.lev,6);assert.equal(owned.exattr.find(a=>a.type===2).value,6);
      for(const hero of upgraded.hero.heroes.filter(h=>h.id!==6))assert.equal(hero.weapon_list[0].lev,5);
      assert.deepEqual(upgraded.achieve,saved.state.achieve);assert.deepEqual(upgraded.formation,saved.state.formation);
      assert.equal((await ask(20022,{hero_id:6,pos:1})).res,0);assert.deepEqual(state(),upgraded);
      await login();
      // Login refreshes combat-power achievement progress after the real upgrade.
      // Calculate that exact expected change while keeping every other field strict.
      const {GameData}=await import('../src/data/configLoader.ts'),{computeFightCapacity}=await import('../src/game/modules/role.ts');
      const data=new GameData(path.join(__dirname,'../data/config')),checkDb=new Db(dbFile),reentered=structuredClone(upgraded);
      try{const repo=new Repo(checkDb),p=new Player(repo,repo.getRole(report.rid)),power=computeFightCapacity(p,data);for(const row of data.records('achieve_data','achieve').filter(row=>row.type===2))reentered.achieve.entries[row.id].progress=Math.max(reentered.achieve.entries[row.id].progress,power);}finally{checkDb.close();}
      assert.deepEqual(state(),reentered);
      await page.evaluate(()=>HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(6)));
      await page.waitForFunction(()=>HeroCtrl.gInst().curHDt?.id===6&&ViewMgr.gInst().viewIsVisible(ViewConst.heroMainUi));
      await page.waitForTimeout(800);
      await page.evaluate(()=>{const h=HeroCtrl.gInst().curHDt,item=BackpackCtrl.gInst().gItemData(h.weapon_list[0]);HeroCtrl.gInst().openShenBingStrengthenUi({base_id:item.base_id,hero_id:h.id,itemShowData:{...item,pos:1}})});
      await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.shenBingStrengthenUi)&&ViewMgr.gInst().getViewByName(ViewConst.shenBingStrengthenUi)?.listC?.length>0);
      await page.waitForTimeout(800);await page.screenshot({path:path.join(output,'actual-cold-original-reward-pays-next-level-six.png')});
      report.checks.push('Actual server stop and same-DB restart retain six weapons and the exact full 2901 reward and claim marker; duplicate and unmet tier refuse');
      report.checks.push('The earned universal weapon and 28000 copper really strengthen the sixth weapon to level6 after restart, leaving72000 copper and zero universal; no-material retry refuses and normal reentry retains exact bag/hero attributes');
      assert.deepEqual(report.errors,[]);assert.deepEqual(report.failedRequests,[]);report.passed=true;return;
    }
    await login(); assert.equal(entry(await ask(12501), 2901).status, 0);
    await page.evaluate(() => EmbattleCtrl.gInst().openEmbattle(EmbattleConst.embattleType.base));
    await page.waitForFunction(() => ViewMgr.gInst().getViewByName(ViewConst.embattleUi)?.m_initOver);
    const formationStart=packets.length;await tap(()=>ViewMgr.gInst().getViewByName(ViewConst.embattleUi).cp10);assert.equal((await wait(formationStart,14010)).res,1);
    assert.equal(entry(await ask(12501), 2901).status, 0);
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHMainFun(HeroCtrl.gInst().getHeroDataByHeroId(6)); });
    await page.waitForFunction(() => HeroCtrl.gInst().curHDt?.id === 6&&ViewMgr.gInst().viewIsVisible(ViewConst.heroMainUi));
    await page.waitForTimeout(800);
    await page.evaluate(() => { const h = HeroCtrl.gInst().curHDt, item = BackpackCtrl.gInst().gItemData(h.weapon_list[0]); HeroCtrl.gInst().openShenBingStrengthenUi({ base_id: item.base_id, hero_id: h.id, itemShowData: { ...item, pos: 1 } }); });
    await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.shenBingStrengthenUi)&&ViewMgr.gInst().getViewByName(ViewConst.shenBingStrengthenUi)?.listC?.length > 0);
    const start = packets.length;
    await tap(()=>ViewMgr.gInst().getViewByName(ViewConst.shenBingStrengthenUi).cp8);assert.equal((await wait(start,20022)).res,1);
    const pushed = await wait(start, 12501, r => entry(r, 2901)?.status === 1);
    assert.equal(entry(pushed, 2902).status, 0); assert.equal(state().coin, 0);
    report.checks.push('Six real main heroes, five level5 plus one level4: native sign-zero save stays incomplete; actual sixth upgrade costs12000 coin and automatically pushes 2901, next tier stays locked');
    await page.evaluate(() => { ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); AcvCtrl.gInst().openAcvAct(1); });
    await page.waitForFunction(()=>ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.some(p=>p instanceof AcvPage&&p.itemCltn?.source?.length));
    await native(12501, () => AcvCtrl.gInst().send12501());
    await page.waitForTimeout(900);
    await page.evaluate(()=>{const p=ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p=>p instanceof AcvPage);p.itemList.validateNow();const index=p.itemCltn.source.findIndex(r=>r.achieveId===2901),stride=p.itemList.getChildAt(1).y-p.itemList.getChildAt(0).y;if(index<0||!(stride>0))throw Error('Original achievement layout missing');p.scroller.stopAnimation();p.scroller.viewport.scrollV=index*stride;});
    await page.waitForTimeout(600);
    await page.waitForFunction(() => {
      const p = ViewMgr.gInst().getViewByName(ViewConst.achieveActUi)?.m_pageGroup?.find(p => p instanceof AcvPage);
      if (!p?.itemList || p.itemList.numChildren < 2) return false;
      p.itemList.validateNow();
      const r = Array.from({ length: p.itemList.numChildren }, (_, i) => p.itemList.getChildAt(i)).find(r => r.data?.achieveId === 2901);
      if (!r?.cp3?.visible) return false; const pt = r.cp3.localToGlobal(0, 0), top = p.scroller.localToGlobal(0, 0), end = p.scroller.localToGlobal(0, p.scroller.height);
      return pt.y >= top.y && pt.y + 30 <= end.y;
    });
    await page.evaluate(() => { const a = ViewMgr.gInst().getViewByName(ViewConst.aletNormalUi); if (a?.visible && /挂机收益/.test(a.contentLab?.text || a.descLab?.text || '')) a.onHide(); });
    await page.waitForTimeout(900); await page.screenshot({ path: path.join(output, '01-six-weapons-achievement.png') });
    const claimStart=packets.length;await tap(()=>{const p=ViewMgr.gInst().getViewByName(ViewConst.achieveActUi).m_pageGroup.find(p=>p instanceof AcvPage);return Array.from({length:p.itemList.numChildren},(_,i)=>p.itemList.getChildAt(i)).find(r=>r.data?.achieveId===2901).cp3;});assert.equal((await wait(claimStart,12503)).res,1);assert.deepEqual((await wait(claimStart,17021)).list,[{base_id:1000150,num:1},{base_id:4,num:100000}]);await page.waitForFunction(()=>{const v=ViewMgr.gInst().getViewByName(ViewConst.backpackGetAwardTipsUi);return v?.visible&&v.index===2&&v.itemList.every(i=>i.visible)});await page.waitForTimeout(800);await page.screenshot({path:path.join(output,'02-full-original-two-part-reward.png')});
    assert.equal(state().coin, 100000); assert.equal(state().universal, 1);
    assert.equal((await ask(12503, { id: 2901 })).res, 0); assert.equal((await ask(12503, { id: 2902 })).res, 0);
    const durable = state(); await login(); assert.equal(entry(await ask(12501), 2901).status, 2); assert.deepEqual(state(), durable);
    report.checks.push('Actual2901 submission grants exactly100000coin and one universal weapon; duplicate/unmet tier refused, six weapons and exact reward survive normal reentry');
    await page.close();for(let i=0;i<200;i++){if(!(await(await fetch(rt.origin+'/health')).json()).online)break;await new Promise(r=>setTimeout(r,50));}assert.equal((await(await fetch(rt.origin+'/health')).json()).online,0);await fs.writeFile(fixtureFile,JSON.stringify({account:report.account,rid:report.rid,state:state()}));
    assert.deepEqual(report.errors, []); assert.deepEqual(report.failedRequests, []); report.passed = true;
  } catch (error) { report.failure = error.stack || String(error); await page.screenshot({ path: path.join(output, 'failure.png') }); throw error; }
  finally { await browser.close(); await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
