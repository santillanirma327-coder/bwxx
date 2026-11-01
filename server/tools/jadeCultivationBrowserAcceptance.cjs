'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium, settings } = require('./browserRuntime.cjs');
async function main() {
    const rt = settings(), cold = process.argv.includes('--cold');
    assert.equal(rt.origin, 'http://127.0.0.1:20100');
    assert.equal(process.env.WS_PORT, '20101');
    assert.ok(rt.dbFile.replaceAll('\\', '/').includes('/runtime-verification/jade-cultivation-atomic/'));
    const { Db } = await import('../src/db/db.ts'), { Repo } = await import('../src/db/repo.ts'), { Player } = await import('../src/game/player.ts');
    const { createHero } = await import('../src/game/modules/hero.ts'), { decode, ByteReader } = await import('../src/net/codec.ts');
    const recv = JSON.parse(await fs.readFile(path.join(__dirname, '../data/protocol/recv.json'))), fixtureFile = path.join(rt.outputRoot, 'fixture.json');
    const output = path.join(rt.outputRoot, 'jade-cultivation-browser-' + Date.now());
    await fs.mkdir(output, { recursive: true });
    const inDb = action => { const db = new Db(rt.dbFile); try {
        return action(new Repo(db));
    }
    finally {
        db.close();
    } };
    const fixture = cold ? JSON.parse(await fs.readFile(fixtureFile, 'utf8')) : inDb(repo => {
        assert.equal(repo.allRoles(1).length, 0);
        const account = 'jade_cultivation_' + Date.now(), a = repo.findOrCreateAccount({ account, zoneId: 1 });
        const p = new Player(repo, repo.createRole({ accountId: a.id, zoneId: 1, name: '御石培养', lev: 220, career: 1, sex: 1, realm: 1, gold: 0 }));
        const attr = (type,value) => ({type,target:0,value,desc:''});
        const hero = createHero(105010,1,100,6);
        hero.jade_list = [{id:1001,base_id:4000205,pos:1,bind:0,lev:0,exattr:[attr(7,0),attr(8,0),attr(15,0),attr(16,0),attr(17,0)]}];
        p.set('hero',{heroes:[hero],next_id:2,max_num:100,buy_count:0,note:'native-cultivation'});
        p.set('formation',{pos:{1:1}});
        p.set('bag',{next_id:2000,items:[{id:1100,base_id:4000902,num:20,bind:1},{id:1101,base_id:4001001,num:20,bind:1},{id:1102,base_id:4000205,num:2,bind:1,lev:0,exattr:[]}]});
        p.set('wallet', { res: { '-2': 100000, '-3': 1000 } });
        assert.equal(p.flush(true), true);
        return { account, rid: p.rid };
    });
    const state = () => inDb(repo => ({ hero: repo.loadModule(fixture.rid, 'hero', null), bag: repo.loadModule(fixture.rid, 'bag', null), wallet: repo.loadModule(fixture.rid, 'wallet', null) }));
    const report = { cold, checks: [], errors: [], resources: [], nativeErrors: [] }, browser = await chromium.launch({ headless: true });
    let page;
    try {
        page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
        const packets = [];
        page.on('pageerror', e => report.errors.push(e.message));
        page.on('requestfailed', r => report.resources.push(new URL(r.url()).pathname));
        page.on('response', r => { if (r.status() >= 400)
            report.resources.push(new URL(r.url()).pathname); });
        page.on('websocket', ws => { assert.equal(new URL(ws.url()).port, '20101'); ws.on('framereceived', frame => { if (typeof frame.payload === 'string')
            return; const b = Buffer.from(frame.payload), cmd = b.readUInt16LE(4); if ([17000, 20000, 20002, 20054, 20070, 20071, 20072, 20073, 20074].includes(cmd))
            packets.push({ cmd, data: decode(recv[cmd], new ByteReader(b.subarray(6))) }); }); });
        const native = async (cmd, action, arg) => { const start = packets.length; await page.evaluate(action, arg); const end = Date.now() + 15000; while (Date.now() < end) {
            const r = packets.slice(start).find(r => r.cmd === cmd);
            if (r)
                return r.data;
            await page.waitForTimeout(50);
        } throw Error('Missing response ' + cmd); };
        const ask = (cmd, data = {}) => native(cmd, ({ cmd, data }) => NetMgr.gInst().sendMsg(cmd, data), { cmd, data });
        const entry = saved => saved.hero.heroes[0].jade_list[0];
        const value = (saved,type) => entry(saved).exattr.find(a=>a.type===type)?.value ?? 0;
        await page.goto(rt.origin + '/index.html');
        await page.waitForFunction(() => globalThis.LoginCtrl?.gLoginCtrl?.m_sltPoy);
        await page.evaluate(a => LoginCtrl.gInst().startLogin(a), fixture.account);
        await page.waitForFunction(() => !!LoginCtrl.gInst().m_curSelectServerData);
        await page.evaluate(() => LoginCtrl.gInst().connectServer());
        await page.waitForFunction(() => !!RoleCtrl.gInst().getRoleInfo() && HangupCtrl.gInst().m_curStageId > 0);
        await page.evaluate(() => { globalThis.__jadeCultivationErrors = []; const n = NetMgr.gInst(), dispatch = n.dispatchEvent; n.dispatchEvent = function () { try {
            return dispatch.apply(this, arguments);
        }
        catch (e) {
            __jadeCultivationErrors.push(e.stack || String(e));
            throw e;
        } }; ViewMgr.gInst().closeExceptPointView({ [ViewConst.mainUpUi]: true }); HeroCtrl.gInst().opHSysUi(0); });
        await ask(20000);
        await page.waitForFunction(() => !!HeroCtrl.gInst().getHeroDataByHeroId(1));
        await page.evaluate(() => { const h = HeroCtrl.gInst(); h.opHMainFun(h.getHeroDataByHeroId(1)); });
        await page.waitForFunction(() => ViewMgr.gInst().viewIsVisible(ViewConst.heroMainUi));
        await page.evaluate(()=>HeroCtrl.gInst().opHYsQhUi(1,1001));
        await page.waitForFunction(()=>ViewMgr.gInst().viewIsVisible(ViewConst.hYsSysUi) && !!HeroCtrl.gInst().ysQhUiDt?.baseDt);
        const tab = async index => {
          await page.evaluate(i=>ViewMgr.gInst().getViewByName(ViewConst.hYsSysUi).selectTab(i),index);
          await page.waitForFunction(i=>HeroCtrl.gInst()._ysViewType===i+1,index);
          await page.waitForTimeout(400);
        };
        const success = async (cmd,action,arg) => {
          const start=packets.length, result=await native(cmd,action,arg);
          assert.equal(result.res,1,result.msg);
          const order=packets.slice(start).map(p=>p.cmd);
          assert.ok(order.indexOf(20002)>=0 && order.indexOf(20002)<order.indexOf(cmd));
          const saved=state(), target=entry(saved);
          await page.waitForFunction(target=>{
            const dt=HeroCtrl.gInst().ysQhUiDt;
            return dt?.baseId===target.base_id && target.exattr.every(a=>dt.exattr.some(b=>b.type===a.type && b.value===a.value));
          },target);
          return saved;
        };
        const before=state();
        if(cold) {
          assert.deepEqual(before,fixture.state);
          report.checks.push('Same physical database restores exact star, rank, extraction, live/candidate pools, material quantities, binding and charged gold');
        } else {
          let saved=await success(20054,()=>{const h=HeroCtrl.gInst();h.ysQhMsDt={'1100':2};h.send20054();});
          assert.equal(value(saved,7),1);assert.equal(value(saved,8),0);assert.equal(saved.bag.items.find(i=>i.id===1100).num,18);
          report.checks.push('Original strengthen controller consumes two life dust once, persists one star before response and original UI refresh');
          await tab(1);
          saved=await success(20070,()=>HeroCtrl.gInst().cliSjBtn());
          assert.equal(entry(saved).base_id,4000206);assert.equal(value(saved,17),1);assert.ok(value(saved,20)>=6 && value(saved,20)<=10);
          assert.equal(saved.bag.items.find(i=>i.id===1102).num,1);
          saved=await success(20071,()=>HeroCtrl.gInst().cliSjBtn());
          assert.equal(value(saved,17),2);assert.ok(value(saved,21)>=6 && value(saved,21)<=10);
          assert.equal(saved.bag.items.some(i=>i.id===1102),false);
          assert.equal(saved.bag.items.find(i=>i.id===1100).num,118);
          report.checks.push('Original ascend flow converts Supreme to Divine, then rank2 with two valid pool IDs; each fresh Supreme material refunds 50 dust and no gold');
          await tab(2);
          saved=await success(20072,()=>{const h=HeroCtrl.gInst();h.ysTlMsDt={'1101':4};h.sd20072();});
          assert.equal(value(saved,15),1);assert.equal(value(saved,16),0);assert.equal(saved.bag.items.find(i=>i.id===1101).num,16);
          report.checks.push('Original extraction controller consumes four stones once for extraction level1 and refreshes the actual page');
          await tab(3);
          await page.screenshot({path:path.join(output,'01-before-wash.png')});
          saved=await success(20073,()=>HeroCtrl.gInst().cliXlBtn(HeroCtrl.gInst().ysQhUiDt));
          assert.equal(saved.wallet.res['-3'],750);
          for(const t of [25,26]) assert.ok(value(saved,t)>=6 && value(saved,t)<=10);
          const candidates=[value(saved,25),value(saved,26)];
          await page.waitForFunction(()=>HeroCtrl.gInst().ysQhUiDt.xlAttLs?.length===2);
          await page.screenshot({path:path.join(output,'02-native-candidates.png')});
          saved=await success(20074,()=>{const h=HeroCtrl.gInst();h.IsYsXlTip=true;h.cliXlChangeBtn();});
          assert.deepEqual([value(saved,20),value(saved,21)],candidates);
          assert.equal(saved.wallet.res['-3'],750);assert.equal(entry(saved).id,1001);assert.equal(entry(saved).bind,0);
          report.checks.push('Original wash/apply flows charge exactly 250 gold at rank2, generate two real pool candidates and apply both without an extra charge');
        }
        const stable=state();
        for(const [cmd,data] of [[20054,{hero_id:1,pos:1,item_list:[{item_id:1100,num:1},{item_id:1100,num:1}]}],[20072,{hero_id:1,pos:1,item_list:[{item_id:1101,num:0}]}],[20072,{hero_id:1,pos:1,item_list:[{item_id:1101,num:1},{item_id:999999,num:1}]}],[20070,{hero_id:1,pos:1}],[20071,{hero_id:1,pos:1}],[20073,{hero_id:1,pos:8}]]) {
          assert.equal((await ask(cmd,data)).res,0);assert.deepEqual(state(),stable);
        }
        await tab(3);
        await page.waitForFunction(()=>HeroCtrl.gInst().ysQhUiDt.sjAttLs?.length===2 && HeroCtrl.gInst().ysQhUiDt.xlAttLs?.length===2);
        await page.waitForTimeout(700);
        await page.screenshot({path:path.join(output,'03-final-native-wash.png')});
        report.checks.push('Duplicate/zero/unknown materials, repeated first ascend, missing advance material and empty-slot washing all reject without SQL changes; real wash page displays two retained active/candidate lines');
        report.nativeErrors = await page.evaluate(() => __jadeCultivationErrors);
        assert.deepEqual(report.errors, []);
        assert.deepEqual(report.resources, []);
        assert.deepEqual(report.nativeErrors, []);
        report.passed = true;
        if (!cold) {
            fixture.state = state();
            await fs.writeFile(fixtureFile, JSON.stringify(fixture));
        }
    }
    catch (error) {
        report.passed = false;
        report.error = error.stack;
        process.exitCode = 1;
        if (page) {
            report.ui=await page.evaluate(()=>({hero:HeroCtrl.gInst().curHDt?.id,jade:HeroCtrl.gInst().curHDt?.ysList,cultivation:HeroCtrl.gInst().ysQhUiDt,viewType:HeroCtrl.gInst()._ysViewType})).catch(()=>null);
            await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => { });
        }
    }
    finally {
        await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
        await browser.close();
    }
    console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks, error: report.error }));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
